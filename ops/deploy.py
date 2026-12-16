"""Run production Compose updates and privately announce changed images."""

import datetime
import http.client
import json
import os
import subprocess
import sys
import time

COMPOSE = ["docker", "compose", "--env-file", "/opt/webapp/.env",
           "-f", "docker-compose.prod.tls-registry.yml"]


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def snapshot(services):
    ids = output(*COMPOSE, "ps", "-q", *services).split()
    if not ids:
        return {}
    containers = json.loads(output("docker", "inspect", *ids))
    return {c["Config"]["Labels"]["com.docker.compose.service"]: c
            for c in containers if c["State"]["Running"]}


def version(container):
    config = container["Config"]
    image = config["Image"].split("@")[0].split("/")[-1]
    tag = image.partition(":")[2]
    if tag and tag not in ("main", "latest"):
        return tag
    labels = config["Labels"]
    revision = labels.get("org.opencontainers.image.revision")
    return (revision or container["Image"].split(":")[-1])[:12]


def uptime(container, end):
    started = container["State"]["StartedAt"].split(".")[0].rstrip("Z")
    start = datetime.datetime.fromisoformat(started).replace(tzinfo=datetime.timezone.utc)
    days, seconds = divmod(max(0, int(end - start.timestamp())), 86400)
    hours, seconds = divmod(seconds, 3600)
    minutes, seconds = divmod(seconds, 60)
    return f"{days}d {hours}h {minutes}m {seconds}s"


def announce(message):
    user = os.environ.get("TELEGRAM_ALERT_CHAT_ID", "")
    if not user.isascii() or not user.isdecimal() or int(user) <= 0:
        raise ValueError("Missing or invalid private Telegram recipient")
    payload = json.dumps({"message": message, "user": user})
    # The bot itself may have just been replaced. Retry only before sending.
    for attempt in range(6):
        bot = snapshot(["hytkybot"]).get("hytkybot")
        networks = bot["NetworkSettings"]["Networks"] if bot else {}
        ip = next((n["IPAddress"] for n in networks.values() if n["IPAddress"]), None)
        if ip:
            connection = http.client.HTTPConnection(ip, 3000, timeout=5)
            try:
                connection.connect()
                break
            except OSError:
                connection.close()
        if attempt < 5:
            time.sleep(2)
    else:
        raise RuntimeError("hytkybot unavailable")
    try:
        connection.request("POST", "/announce", payload, {"Content-Type": "application/json"})
        response = connection.getresponse()
        results = json.load(response).get("results", []) if response.status == 200 else []
        if (len(results) != 1 or str(results[0].get("userId")) != user
                or results[0].get("success") is not True):
            raise RuntimeError("hytkybot did not confirm delivery")
    finally:
        connection.close()


def deploy(services):
    try:
        before = snapshot(services)
    except Exception as error:
        print(f"Could not capture previous containers: {error}", file=sys.stderr)
        before = None
    end = time.time()
    options = ["--no-deps", *services] if services else [
        "--no-build", "--pull", "never", "--no-deps",
        "hytky", "nginx", "gcalservice", "hytkybot",
    ]
    subprocess.run([*COMPOSE, "up", "-d", *options], check=True)
    if not services:
        subprocess.run([*COMPOSE, "restart", "nginx"], check=True)

    # Notification failures must not block release cleanup or trigger redeployment.
    if before is None:
        return
    try:
        after = snapshot(services)
    except Exception as error:
        print(f"Could not inspect deployed containers: {error}", file=sys.stderr)
        return
    for name, current in after.items():
        previous = before.get(name)
        if previous and previous["Image"] == current["Image"]:
            continue
        try:
            message = f"🎉 Congratulations on deploying version {version(current)} of {name}!"
            if previous:
                message += f" The previous version had been running for {uptime(previous, end)}."
            announce(message)
        except Exception as error:
            print(f"Could not announce {name}: {error}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        from release import migrate
        migrate(COMPOSE)
    deploy(sys.argv[1:])
