"""Inspect a saved production plan without logging its secret values."""
import json
import os
import sys


def check(plan, recovery):
    creating = False
    for resource in plan["resource_changes"]:
        actions = resource["change"]["actions"]
        protected = resource["address"].startswith(("digitalocean_droplet.", "digitalocean_domain."))
        if (protected or recovery) and ("delete" in actions or "forget" in actions):
            raise ValueError("Deletion or replacement blocked. Review docs/disaster-recovery.md")
        if resource["address"] == "digitalocean_droplet.webserver":
            creating = "create" in actions
    if recovery not in ("", "RECOVER") or creating != (recovery == "RECOVER"):
        raise ValueError("Use RECOVER only for a missing server. See docs/disaster-recovery.md")


if __name__ == "__main__":
    check(json.load(sys.stdin), os.environ.get("RECOVERY", ""))
