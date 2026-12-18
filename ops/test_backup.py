import base64
import contextlib
import datetime
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import backup


class BackupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.queue = self.root / "pending"
        self.done = self.root / "verified"
        self.queue.mkdir()
        self.done.mkdir()
        self.age = self.root / "age"
        self.day = "2026-12-17"
        for name, value in dict(ROOT=self.root, QUEUE=self.queue, DONE=self.done,
                                AGE=self.age).items():
            replacement = patch.object(backup, name, value)
            replacement.start()
            self.addCleanup(replacement.stop)

    @patch("backup.sp.run")
    @patch("backup.sp.check_output", return_value=b"test signing key")
    @patch("backup.worker")
    def test_configure_with_drive_and_recipient_only(self, worker, output, run):
        row = f"hytky-{self.day}.dump.age file_id " + "a"*64
        worker.return_value = row
        account = json.dumps(dict(type="authorized_user", client_id="test-client",
                                  client_secret="fixture", refresh_token="fixture")).encode()
        image = "ghcr.io/zeeket/hytky/hytky@sha256:" + "a" * 64
        with patch.dict("os.environ", clear=True, BACKUP_IMAGE=image,
                        BACKUP_DRIVE_ID="drive", BACKUP_AGE_RECIPIENT="age1test",
                        BACKUP_DRIVE_CREDENTIALS=base64.b64encode(account).decode()):
            backup.configure()
            backup.configure()
        worker.assert_called_once()
        self.assertEqual((self.done / self.day).read_text().strip(), row)
        self.assertEqual(json.loads((self.root / "config").read_bytes()),
                         dict(image=image, drive="drive", recipient="age1test"))
        self.assertEqual((self.root / "credentials.json").read_bytes(), account)

    def test_rebuild_refuses_ambiguous_dates_and_pending_uploads(self):
        row = f"hytky-{self.day}.dump.age file_id " + "a"*64
        for bad in [row + "\n" + row, row.replace(self.day, "2026-02-30"), row[:-1]]:
            with self.assertRaises(ValueError):
                backup.rebuild_receipts(bad)
        self.pending_item()
        with self.assertRaises(ValueError):
            backup.rebuild_receipts(row)
        self.assertFalse(any(self.done.iterdir()))

    @patch("backup.worker")
    @patch("backup.check_space")
    def test_bad_encryptor_never_publishes_or_calls_drive(self, space, worker):
        for command in ["cat", "printf 'age-encryption.org/v1\\n'; cat", "exit 1", "exit 0"]:
            self.age.write_text("#!/bin/sh\n" + command + "\n")
            self.age.chmod(0o700)
            with self.assertRaises((ValueError, RuntimeError)):
                backup.produce(self.day, "recipient", ["printf", "PGDMP private"])
            self.assertEqual(list(self.queue.iterdir()), [])
        worker.assert_not_called()

    @patch("backup.check_space")
    def test_dump_failure_after_apparent_encryption_success(self, space):
        self.age.write_text("#!/bin/sh\ncat >/dev/null\nprintf '%s' " + "x"*300)
        self.age.chmod(0o700)
        with patch.object(backup, "validate_header"), self.assertRaises(RuntimeError):
            backup.produce(self.day, "recipient", ["sh", "-c", "echo partial; exit 1"])
        self.assertEqual(list(self.queue.iterdir()), [])

    @patch("backup.shutil.disk_usage", return_value=type("Usage", (), {"free": 1, "total": 100}))
    @patch("backup.sp.Popen")
    def test_disk_guard_before_dump(self, popen, usage):
        with self.assertRaises(RuntimeError):
            backup.produce(self.day, "recipient")
        popen.assert_not_called()

    @patch("backup.shutil.disk_usage")
    def test_dump_leaves_room_for_largest_outer_envelope(self, usage):
        self.age.write_text("#!/bin/sh\ncat\n")
        self.age.chmod(0o700)
        usage.return_value.total = 1024**3
        for pending in (0, 8192):
            if pending:
                old = self.queue / "2026-01-01"
                old.mkdir()
                (old / "archive").write_bytes(b"x" * pending)
            # One byte short after writing the incoming block.
            reserve = backup.envelope_space(max(pending, 1024))
            usage.return_value.free = 512 * 1024**2 + reserve + 1023
            with self.assertRaisesRegex(RuntimeError, "disk threshold"):
                backup.produce(self.day, "recipient", ["printf", "x" * 1024])
            self.assertFalse((self.queue / self.day).exists())

    @patch("backup.transfer")
    @patch("backup.produce")
    def test_pending_upload_precedes_dump_and_new_upload(self, produce, transfer):
        old = self.queue / "2000-01-01"
        old.mkdir()
        events = []
        produce.side_effect = lambda day, recipient: events.append(("dump", day))

        def verify(config, item):
            events.append(("upload", item.name))
            (self.done / item.name).touch()

        transfer.side_effect = verify
        backup.run({"recipient": "public"}, manual=True)
        today = produce.call_args.args[0]
        self.assertEqual(events, [("upload", old.name), ("dump", today), ("upload", today)])

    @patch("backup.worker")
    def test_queue_rejects_plain_files_links_and_unexpected_contents(self, worker):
        item = self.queue / self.day
        item.mkdir()
        for filename in ["archive", "manifest", "signature", "dump.sql"]:
            (item / filename).write_text("plaintext")
        with self.assertRaises(ValueError):
            backup.transfer({}, item)
        (item / "dump.sql").unlink()
        (item / "archive").unlink()
        (item / "archive").symlink_to(item / "manifest")
        with self.assertRaises(ValueError):
            backup.transfer({}, item)
        worker.assert_not_called()

    @patch("backup.sp.check_output", return_value="result")
    def test_container_isolation(self, output):
        backup.worker(dict(image="pinned", drive="id", recipient="public"), self.queue / self.day)
        args = output.call_args.args[0]
        self.assertIn("--read-only", args)
        self.assertIn("--cap-drop=ALL", args)
        mounts = [args[i+1] for i, arg in enumerate(args) if arg == "-v"]
        self.assertEqual({m.split(":", 1)[1] for m in mounts},
                         {"/queue:ro", "/scratch:rw", "/verify.pem:ro", "/credentials.json:ro"})
        for forbidden in ["docker.sock", "sign.pem", ".env", "postgres", "identity.age"]:
            self.assertNotIn(forbidden, " ".join(args))

    @patch("backup.sp.run")
    @patch("backup.sp.check_output")
    def test_interrupted_workers_are_removed_by_unique_name(self, output, cleanup):
        names = set()
        for error in (subprocess.TimeoutExpired("docker", 1200), KeyboardInterrupt(), SystemExit(143)):
            output.side_effect = error
            with self.assertRaises(type(error)):
                backup.worker(dict(image="pinned", drive="id", recipient="public"),
                              self.queue / self.day, "reserved")
            args = output.call_args.args[0]
            name = args[args.index("--name") + 1]
            self.assertNotIn(name, names)
            names.add(name)
            self.assertEqual(cleanup.call_args.args[0], ["docker", "rm", "-f", name])

    def pending_item(self):
        item = self.queue / self.day
        item.mkdir()
        (item / "manifest").write_text(json.dumps({"name": f"hytky-{self.day}.dump.age", "size": 20}))
        (item / "archive").touch()
        (item / "signature").touch()
        return item

    @patch("backup.check_space")
    @patch("backup.worker", side_effect=["lost", "reserved", "a"*64])
    def test_interrupted_id_rename_allows_retry(self, worker, space):
        item = self.pending_item()
        with patch("backup.os.replace", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            backup.transfer({}, item)
        self.assertEqual({f.name for f in item.iterdir()}, {"archive", "manifest", "signature"})
        backup.transfer({}, item)
        self.assertEqual(worker.call_args.args[-1], "reserved")
        self.assertTrue((self.done / self.day).exists())

    @patch("backup.shutil.disk_usage", return_value=type("Usage", (), {"free": 10**10, "total": 10**10}))
    @patch("backup.worker", side_effect=["reserved", subprocess.CalledProcessError(1, "worker"), "a"*64])
    def test_retry_reuses_id_and_preserves_pending_until_verified(self, worker, disk):
        item = self.pending_item()
        with self.assertRaises(subprocess.CalledProcessError):
            backup.transfer({}, item)
        self.assertFalse((self.done / self.day).exists())
        self.assertTrue(item.exists())
        backup.transfer({}, item)
        self.assertEqual(worker.call_args.args[-1], "reserved")
        self.assertTrue((self.done / self.day).exists())
        self.assertFalse(item.exists())

    def test_retention_reuses_first_daily_each_month(self):
        rows = []
        for n in range(400):
            day = datetime.date(2025, 1, 1) + datetime.timedelta(days=n)
            rows.append(f"hytky-{day}.dump.age id checksum")
            (self.done / str(day)).write_text(rows[-1])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            backup.retention("\n".join(rows))
        lines = out.getvalue().splitlines()
        self.assertEqual(sum(row.startswith("monthly ") for row in lines), 12)
        self.assertTrue(all("-01.dump" in row for row in lines if row.startswith("monthly ")))
        self.assertTrue(all(not row.startswith("review ") for row in lines[-30:]))
        with self.assertRaises(ValueError):
            backup.retention("\n".join(rows[:-1]))

    @patch.dict("os.environ", {"TELEGRAM_ALERT_CHAT_ID": "test"})
    @patch("backup.produce", side_effect=RuntimeError("failed"))
    @patch("backup.deploy.announce")
    def test_failed_day_alerts_once(self, announce, produce):
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                backup.run({"recipient": "public"}, manual=True)
        self.assertEqual(produce.call_count, 2)
        announce.assert_called_once()

    @patch("backup.produce")
    def test_verified_day_never_creates_an_extra_monthly_or_manual_dump(self, produce):
        day = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        (self.done / day).touch()
        backup.run({}, manual=True)
        produce.assert_not_called()
