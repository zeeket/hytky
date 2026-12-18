"""One encrypted archive per UTC day. Run as the production Compose operator."""
import base64
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess as sp
import sys
import tempfile
import uuid

import deploy

ROOT = Path.home() / ".config/hytky-backup-service"
QUEUE = ROOT / "pending"
DONE = ROOT / "verified"
AGE = "/usr/local/bin/hytky-age"
CHUNK = 4 * 1024 * 1024
PG = [*deploy.COMPOSE, "exec", "-T", "postgres", "pg_dump", "-Fc", "-U", "postgres", "postgres"]


def save(path, data):
    # Keep interrupted writes out of validated queue items and receipt listings.
    with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)
    sync_dir(path.parent)
    if path.parent != ROOT:
        sync_dir(ROOT)


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def configure():
    recipient = os.environ["BACKUP_AGE_RECIPIENT"].strip()
    drive = os.environ["BACKUP_DRIVE_ID"].strip()
    image = os.environ["BACKUP_IMAGE"]
    credentials = base64.b64decode(os.environ["BACKUP_DRIVE_CREDENTIALS"].strip(), validate=True)
    account = json.loads(credentials)
    if (not re.fullmatch("age1[a-z0-9]+", recipient)
            or not re.fullmatch("[a-zA-Z0-9_-]+", drive)
            or not re.fullmatch("ghcr.io/zeeket/hytky/hytky@sha256:[0-9a-f]{64}", image)
            or account.get("type") != "authorized_user"
            or not all(isinstance(account.get(key), str) and account[key].strip()
                       for key in ("client_id", "client_secret", "refresh_token"))):
        raise ValueError("Invalid backup configuration")
    sp.run([AGE, "-r", recipient], input=b"probe", stdout=sp.DEVNULL, check=True)
    previous = ROOT / "config"
    if previous.exists():
        old = json.loads(previous.read_bytes())
        if old["drive"] != drive or old["recipient"] != recipient:
            raise ValueError("Review and authorize recipient or drive rotation on host first")
    sp.run(["docker", "pull", image], check=True)
    # Keep the active digest reachable through deployment image cleanup.
    sp.run(["docker", "tag", image, "hytky-backup:active"], check=True)
    if not (ROOT / "sign.pem").exists():
        if any(QUEUE.iterdir()):
            raise RuntimeError("Recover the signing key for pending archives first")
        save(ROOT / "sign.pem", sp.check_output(["openssl", "genpkey", "-algorithm", "Ed25519"]))
    save(ROOT / "verify.pem", sp.check_output(["openssl", "pkey", "-in", ROOT / "sign.pem", "-pubout"]))
    save(ROOT / "credentials.json", credentials)
    config = dict(drive=drive, recipient=recipient, image=image)
    if not previous.exists():
        rebuild_receipts(worker(config))
    save(previous, json.dumps(config).encode())
    print("Recipient SHA-256", hashlib.sha256((recipient + "\n").encode()).hexdigest())


def rebuild_receipts(listing):
    # A replacement host trusts Drive as its initial baseline.
    days = {}
    for row in listing.splitlines():
        match = re.fullmatch(r"hytky-(\d{4}-\d{2}-\d{2})\.dump\.age [\w-]+ [a-f0-9]{64}", row, re.ASCII)
        if not match:
            raise ValueError("Invalid Drive inventory")
        day = dt.date.fromisoformat(match[1]).isoformat()
        if day in days or (QUEUE / day).exists():
            raise ValueError("Ambiguous Drive backup day")
        days[day] = row
    for path in DONE.iterdir():
        if days.get(path.name) != path.read_text().strip():
            raise ValueError("Existing receipt conflicts with Drive")
    for day, row in days.items():
        save(DONE / day, (row + "\n").encode())


def envelope_space(size):
    # Allow 1% for age framing plus a fixed margin.
    return size + (size + 99) // 100 + 65536


def check_space(required=0):
    usage = shutil.disk_usage(ROOT)
    if usage.free - required < max(512 * 1024**2, usage.total // 5):
        raise RuntimeError("Backup disk threshold reached")


def validate_header(block):
    header = re.match(
        rb"age-encryption[.]org/v1\n-> (?:mlkem768x25519 [A-Za-z0-9+/]{1494}|X25519 [A-Za-z0-9+/]{43})\n"
        rb"[A-Za-z0-9+/]{43}\n--- [A-Za-z0-9+/]{43}\n", block)
    if not header or len(block) < header.end() + 32:
        raise ValueError("Refusing to sign invalid age output")


def produce(day, recipient, pg=PG):
    # Uploads are serial, so one outer envelope must fit even during an outage.
    largest = 0
    for item in QUEUE.iterdir():
        pending = item / "archive"
        if not item.is_symlink() and not pending.is_symlink() and pending.is_file():
            largest = max(largest, pending.stat().st_size)
    check_space(envelope_space(largest))
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        staging = Path(temp)
        archive = staging / "archive"
        sha = hashlib.sha256()
        chunks = []
        with archive.open("xb") as out, sp.Popen(pg, stdout=sp.PIPE) as dump:
            try:
                with sp.Popen([AGE, "-r", recipient], stdin=dump.stdout, stdout=sp.PIPE) as age:
                    dump.stdout.close()
                    try:
                        while block := age.stdout.read(CHUNK):
                            size = out.tell() + len(block)
                            check_space(len(block) + envelope_space(max(largest, size)))
                            if not chunks:
                                validate_header(block)
                            out.write(block)
                            chunks.append(hashlib.sha256(block).hexdigest())
                            sha.update(block)
                        if age.wait() or dump.wait() or not chunks:
                            raise RuntimeError("Dump or encryption failed")
                    except BaseException:
                        age.kill()
                        raise
            except BaseException:
                dump.kill()
                raise
            out.flush()
            os.fsync(out.fileno())
        data = dict(name=f"hytky-{day}.dump.age", size=archive.stat().st_size,
                    sha256=sha.hexdigest(), chunks=chunks)
        save(staging / "manifest", json.dumps(data).encode())
        save(staging / "signature", sp.check_output([
            "openssl", "pkeyutl", "-sign", "-rawin", "-inkey", ROOT / "sign.pem",
            "-in", staging / "manifest"]))
        check_space(envelope_space(max(largest, data["size"])))
        staging.rename(QUEUE / day)
        sync_dir(QUEUE)


def worker(config, item=None, file_id=None):
    name = f"hytky-backup-{uuid.uuid4().hex}"
    command = ["docker", "run", "--rm", "--name", name, "--pull=never", "--read-only",
               "--user", f"{os.getuid()}:{os.getgid()}", "--cap-drop=ALL",
               "--security-opt=no-new-privileges", "--memory=192m", "--memory-swap=192m",
               "--pids-limit=64", "--log-driver=none",
               "-v", f"{ROOT}/credentials.json:/credentials.json:ro"]
    if item:
        scratch = ROOT / "scratch" / item.name
        scratch.mkdir(mode=0o700,parents=True,exist_ok=True)
        if scratch.is_symlink():
            raise ValueError("Invalid scratch directory")
        command.extend(["-v", f"{scratch}:/scratch:rw", "-v", f"{item}:/queue:ro", "-v", f"{ROOT}/verify.pem:/verify.pem:ro"])
    command.extend([config["image"], "node", "dist/backup.js",
                    "upload" if item else "list", config["drive"]])
    if item:
        command.append(config["recipient"])
    if file_id:
        command.append(file_id)
    try:
        return sp.check_output(command, text=True, timeout=1200).strip()
    except BaseException:
        # Killing the attached CLI can leave the daemon's worker running.
        sp.run(["docker", "rm", "-f", name], stdout=sp.DEVNULL, timeout=30)
        raise


def transfer(config, item):
    if item.is_symlink() or not item.is_dir() or dt.date.fromisoformat(item.name).isoformat() != item.name:
        raise ValueError("Unexpected queue item")
    files = {f.name for f in item.iterdir()}
    required = {"archive", "manifest", "signature"}
    if files - required - {"id"} or any(f.is_symlink() or not f.is_file() for f in item.iterdir()):
        raise ValueError("Unexpected queue contents")
    receipt = DONE / item.name
    if not receipt.exists():
        if not required <= files:
            raise ValueError("Incomplete backup")
        meta = json.loads((item / "manifest").read_bytes())
        if meta["name"] != f"hytky-{item.name}.dump.age":
            raise ValueError("Unexpected name")
        if not (item / "id").exists():
            file_id = worker(config, item)
            if not re.fullmatch("[a-zA-Z0-9_-]+", file_id):
                raise ValueError("Invalid file ID")
            save(item / "id", file_id.encode())
        file_id = (item / "id").read_text()
        if not re.fullmatch("[a-zA-Z0-9_-]+", file_id):
            raise ValueError("Invalid file ID")
        check_space(envelope_space(meta["size"]))
        checksum = worker(config, item, file_id)
        if not re.fullmatch("[a-f0-9]{64}", checksum):
            raise ValueError("Unverified transfer")
        save(receipt, f"{meta['name']} {file_id} {checksum}\n".encode())
    scratch = ROOT / "scratch" / item.name
    if scratch.exists():
        shutil.rmtree(scratch)
    shutil.rmtree(item)


def run(config, manual=False):
    now = dt.datetime.now(dt.timezone.utc)
    day = now.date().isoformat()
    failures = []

    def attempt_transfer(item):
        try:
            transfer(config, item)
        except Exception:
            failures.append("queue integrity or Drive upload")

    for item in sorted(QUEUE.iterdir(), reverse=True):
        attempt_transfer(item)
    if (manual or now.hour >= 2) and not (DONE / day).exists() and not (QUEUE / day).exists():
        try:
            produce(day, config["recipient"])
        except Exception:
            failures.append("dump/encryption or disk capacity")
        else:
            attempt_transfer(QUEUE / day)
    if now.hour >= 4 and not (DONE / day).exists():
        failures.append("stale backup")
    if failures:
        reason = ", ".join(sorted(set(failures)))
        alert = ROOT / "alert"
        if not alert.exists() or alert.read_text() != reason:
            if not os.environ.get("TELEGRAM_ALERT_CHAT_ID"):
                raise RuntimeError(reason)
            deploy.announce("Hytky backup failed: " + reason)
            save(alert, reason.encode())
        raise RuntimeError(reason)
    (ROOT / "alert").unlink(missing_ok=True)
    print("Last verified UTC day:", max((x.name for x in DONE.iterdir()), default="none"))


def retention(listing):
    # Only recommend expiry for complete inventories that match local receipts.
    receipts = {path.read_text().strip() for path in DONE.iterdir()}
    rows = listing.splitlines()
    if not receipts or not set(rows) <= receipts or len(rows) != len(set(rows)):
        raise ValueError("Inventory mismatch. Do not expire backups.")
    days = sorted(receipts)
    monthly = {}
    for row in days:
        monthly.setdefault(row.removeprefix("hytky-")[:7], row)
    keep_months = list(monthly.values())[-12:]
    if not (set(keep_months) | set(days[-30:])) <= set(rows):
        raise ValueError("Missing retained backup. Do not expire backups.")
    for row in sorted(rows):
        label = "monthly" if row in keep_months else "daily" if row in days[-30:] else "review"
        print(label, row)


def main(action):
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    for folder in (QUEUE, DONE):
        folder.mkdir(exist_ok=True)
    with (ROOT / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if action == "configure":
            configure()
            return
        config = json.loads((ROOT / "config").read_bytes())
        if action == "list":
            print(worker(config))
        elif action == "retention":
            retention(worker(config))
        elif action == "status":
            print("Pending:", sorted(x.name for x in QUEUE.iterdir()))
            for path in sorted(DONE.iterdir())[-12:]:
                print(path.read_text().strip())
        elif action in ("daily", "manual"):
            run(config, action == "manual")
        else:
            raise ValueError("Invalid action")


if __name__ == "__main__":
    # Unwind worker cleanup and the lock on systemd stop or SSH disconnect.
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda signum, frame: sys.exit(128 + signum))
    main(sys.argv[1])
