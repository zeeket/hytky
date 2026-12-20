"""Retain versioned release images, preferring complete rollback pairs."""
from dataclasses import dataclass
import os
import re
import subprocess
import sys


@dataclass(frozen=True)
class Retention:
    app: int = 2
    dbsync: int = 2

    def __post_init__(self):
        if any(type(n) is not int or n < 1 for n in (self.app, self.dbsync)):
            raise ValueError("Keep at least the deployed image of each kind")


# Exact release tags only. Never carry an exception into the next release.
EXCEPTIONS = {
    "v0.7.14": Retention(dbsync=1),  # First slim migration runner.
}


def obsolete_tags(tags, current):
    releases = {}
    for tag in tags:
        match = re.fullmatch(r"(?:dbsync-)?(v[0-9]+\.[0-9]+\.[0-9]+)", tag)
        if match:
            releases.setdefault(match[1], set()).add(tag)

    policy = EXCEPTIONS.get(current, Retention())
    if len(releases.get(current, ())) != 2:
        raise RuntimeError("Missing deployed release pair")

    # Prefer matching versions even if a newer, incomplete release was pulled.
    def priority(version):
        return len(releases[version]), tuple(map(int, version[1:].split(".")))

    versions = sorted(releases.keys() - {current}, key=priority, reverse=True)
    if sum(len(releases[v]) == 2 for v in versions) < min(policy.app, policy.dbsync) - 1:
        return []
    keep = set(releases[current])
    for prefix, count in (("", policy.app), ("dbsync-", policy.dbsync)):
        candidates = [prefix + v for v in versions if prefix + v in releases[v]]
        if len(candidates) < count - 1:
            return []
        keep.update(candidates[:count - 1])
    return sorted(tag for pair in releases.values() for tag in pair if tag not in keep)


if __name__ == "__main__":
    image = sys.argv[1]
    tags = subprocess.check_output(
        ["docker", "image", "ls", image, "--format", "{{.Tag}}"], text=True)
    for tag in obsolete_tags(tags.splitlines(), os.environ["HYTKY_IMAGE_TAG"]):
        subprocess.run(["docker", "image", "rm", f"{image}:{tag}"], check=True)
