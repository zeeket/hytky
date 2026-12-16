import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name in ("first", "second"):
            folder = self.root / name
            folder.mkdir()
            (folder / "migration.sql").write_bytes(name.encode())
        self.first = "first|" + hashlib.sha256(b"first").hexdigest() + "|t"

    def test_history(self):
        self.assertEqual(release.verify(self.first, self.root), {"second"})
        for rows in ("", "first|bad|t", "missing|bad|t", self.first[:-1]+"f"):
            with self.assertRaises(RuntimeError):
                release.verify(rows, self.root)

    @patch("release.Path.read_text", return_value="MemAvailable: 300000 kB\nSwapFree: 800000 kB")
    @patch("release.subprocess.check_output", return_value="")
    @patch("release.subprocess.run")
    @patch("release.backup")
    @patch("release.verify")
    def test_migrations(self, verify, backup, run, *_):
        verify.side_effect = [set(), {"second"}, set(), {"second"}]
        release.migrate([])
        backup.assert_not_called()
        run.assert_not_called()
        release.migrate([])
        backup.assert_called_once()
        run.assert_called_once()
        backup.side_effect = RuntimeError("archive failed")
        with self.assertRaises(RuntimeError):
            release.migrate([])
        run.assert_called_once()
