"""Preflight the running production database before replacing application containers."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def verify(rows, directory):
    files = {f.parent.name: hashlib.sha256(f.read_bytes()).hexdigest()
             for f in directory.glob("*/migration.sql")}
    applied = set()
    for line in rows.splitlines():
        name, digest, finished = line.split("|")
        if finished != "t" or files.get(name) != digest:
            raise RuntimeError(f"Unfinished, missing or changed migration: {name}")
        applied.add(name)
    if not files or not applied:
        raise RuntimeError("Expected an initialized production database")
    return files.keys() - applied


def backup(pg):
    directory = Path.home() / "hytky-backups"
    directory.mkdir(mode=0o700, exist_ok=True)
    tag = os.environ["HYTKY_IMAGE_TAG"]
    with tempfile.NamedTemporaryFile(dir=directory, prefix=tag+"-", delete=False) as f:
        subprocess.run([*pg, "pg_dump", "-Fc", "-U", "postgres", "postgres"],
                       stdout=f, check=True)
        f.flush()
        os.fsync(f.fileno())
    path = Path(f.name)
    with path.open("rb") as source:
        subprocess.run([*pg, "pg_restore", "--file=/dev/null", "--exit-on-error"],
                       stdin=source, check=True)
    path.rename(path.with_suffix(".dump"))
    print("Verified pre-migration archive", path.with_suffix(".dump"), flush=True)


def migrate(compose):
    mem = {parts[0]: int(parts[1]) for parts in
           (line.split() for line in Path("/proc/meminfo").read_text().splitlines())}
    if mem["MemAvailable:"] < 160*1024 or mem["SwapFree:"] < 512*1024:
        raise RuntimeError("Insufficient available memory or swap for migration")
    pg = [*compose, "exec", "-T", "postgres"]

    def pending():
        sql = ("SELECT migration_name, checksum, finished_at IS NOT NULL "
               "FROM _prisma_migrations WHERE rolled_back_at IS NULL")
        rows = subprocess.check_output([*pg, "psql", "-XAt", "-U", "postgres",
                                        "-v", "ON_ERROR_STOP=1", "-c", sql], text=True)
        return verify(rows, ROOT / "prisma/migrations")

    if pending():
        backup(pg)
        subprocess.run([*compose, "run", "--rm", "-T", "--no-deps",
                        "--pull", "never", "dbsync"], check=True)
        if pending():
            raise RuntimeError("Release still has pending migrations")
    else:
        print("All release migrations already applied")
