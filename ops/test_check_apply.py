import unittest

from check_apply import check


def plan(*actions, address="digitalocean_droplet.webserver"):
    return {"resource_changes": [{"address": address, "change": {"actions": actions}}]}


class ApplyTests(unittest.TestCase):
    def test_routine(self):
        for action in ("no-op", "update"):
            check(plan(action), "")
        check(plan("create", address="digitalocean_record.www"), "")

    def test_new_host_requires_explicit_recovery(self):
        check(plan("create"), "RECOVER")
        for mode in ("", "recover"):
            with self.assertRaises(ValueError):
                check(plan("create"), mode)
        with self.assertRaises(ValueError):
            check(plan("no-op"), "RECOVER")

    def test_record_maintenance_only_outside_recovery(self):
        record = plan("delete", address="digitalocean_record.www")
        check(record, "")
        record["resource_changes"].extend(plan("create")["resource_changes"])
        with self.assertRaises(ValueError):
            check(record, "RECOVER")
        with self.assertRaises(ValueError):
            check(plan("delete", address="digitalocean_domain.hytky"), "")

    def test_never_destroy_host(self):
        for mode in ("", "RECOVER"):
            for actions in (("delete",), ("delete", "create"), ("create", "delete"), ("forget",)):
                with self.assertRaises(ValueError):
                    check(plan(*actions), mode)
