import unittest

from cleanup_images import Retention, obsolete_tags


class CleanupTests(unittest.TestCase):
    def test_keep_deployed_and_newest_complete_pair(self):
        tags = ["latest", "dbsync-latest", "backup-v0.7.9", "v0.7.12-rc",
                "v0.7.8", "dbsync-v0.7.8", "v0.7.9", "dbsync-v0.7.9",
                "v0.7.10", "dbsync-v0.7.10", "v0.7.11", "dbsync-v0.7.12"]
        self.assertEqual(obsolete_tags(tags, "v0.7.8"),
                         ["dbsync-v0.7.12", "dbsync-v0.7.9", "v0.7.11", "v0.7.9"])

    def test_no_cleanup_without_two_pairs(self):
        tags = ["v1.0.0", "dbsync-v1.0.0", "v0.9.0"]
        self.assertEqual(obsolete_tags(tags, "v1.0.0"), [])
        with self.assertRaises(RuntimeError):
            obsolete_tags(tags, "v0.9.0")

    def test_slim_release_then_restore_default(self):
        tags = {prefix + f"v0.7.{n}" for n in range(11, 15) for prefix in ("", "dbsync-")}
        tags.difference_update(obsolete_tags(tags, "v0.7.14"))
        self.assertEqual(tags, {"v0.7.13", "v0.7.14", "dbsync-v0.7.14"})
        self.assertEqual(obsolete_tags(tags, "v0.7.14"), [])
        tags.update({"v0.7.15", "dbsync-v0.7.15"})
        self.assertEqual(obsolete_tags(tags, "v0.7.15"), ["v0.7.13"])

    def test_invalid_counts(self):
        for count in (0, -1, 1.5, True):
            with self.assertRaises(ValueError):
                Retention(app=count)
            with self.assertRaises(ValueError):
                Retention(dbsync=count)
