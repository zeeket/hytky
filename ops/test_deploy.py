import json
import subprocess
import unittest
from unittest.mock import patch

import deploy


def container(image, tag="v1"):
    return {
        "Image": "sha256:" + image,
        "Config": {"Image": "registry/app:" + tag, "Labels": {}},
        "State": {"StartedAt": "1970-01-01T00:00:00.123456789Z"},
    }


class DeploymentTests(unittest.TestCase):
    @patch("deploy.subprocess.run")
    @patch("deploy.time.time", return_value=90061)
    @patch("deploy.snapshot")
    @patch("deploy.announce")
    def test_release(self, announce, snapshot, clock, run):
        old = container("old")
        snapshot.side_effect = [
            {"hytky": old, "nginx": old, "hytkybot": old},
            {"hytky": container("new", "v2"), "nginx": old,
             "hytkybot": container("abcdef123456789", "latest")},
        ]
        deploy.deploy([])
        self.assertEqual(announce.call_count, 2)
        self.assertIn("version v2 of hytky!", announce.call_args_list[0].args[0])
        self.assertIn("1d 1h 1m 1s", announce.call_args_list[0].args[0])
        self.assertIn("abcdef123456 of hytkybot", announce.call_args_list[1].args[0])

    @patch("deploy.subprocess.run")
    @patch("deploy.snapshot")
    @patch("deploy.announce")
    def test_calendar(self, announce, snapshot, run):
        new = container("new", "main")
        new["Config"]["Labels"]["org.opencontainers.image.revision"] = "123456789abcdef"
        snapshot.side_effect = [{}, {"gcalservice": new}]
        deploy.deploy(["gcalservice"])
        run.assert_called_once_with(deploy.COMPOSE + ["up", "-d", "--no-deps", "gcalservice"], check=True)
        announce.assert_called_once_with("🎉 Congratulations on deploying version 123456789abc of gcalservice!")

    @patch("deploy.subprocess.run", side_effect=subprocess.CalledProcessError(1, "compose"))
    @patch("deploy.snapshot", return_value={})
    @patch("deploy.announce")
    def test_failed_update(self, announce, snapshot, run):
        with self.assertRaises(subprocess.CalledProcessError):
            deploy.deploy([])
        announce.assert_not_called()

    @patch.dict(deploy.os.environ, {"TELEGRAM_ALERT_CHAT_ID": "123"})
    @patch("deploy.snapshot")
    @patch("deploy.http.client.HTTPConnection")
    def test_private_message(self, http, snapshot):
        snapshot.return_value = {"hytkybot": {"NetworkSettings": {
            "Networks": {"default": {"IPAddress": "172.20.0.2"}}}}}
        response = http.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"results":[{"userId":123,"success":true}]}'
        deploy.announce("hello")
        snapshot.assert_called_once_with(["hytkybot"])
        http.assert_called_once_with("172.20.0.2", 3000, timeout=5)
        method, path, body, headers = http.return_value.request.call_args.args
        self.assertEqual((method, path), ("POST", "/announce"))
        self.assertEqual(json.loads(body), {"message": "hello", "user": "123"})

        for body in (b'{"results":[{"userId":123,"success":false}]}',
                     b'{"results":[{"userId":456,"success":true}]}',
                     b'{"results":[]}'):
            response.read.return_value = body
            with self.assertRaises(RuntimeError):
                deploy.announce("hello")

    @patch.dict(deploy.os.environ, {"TELEGRAM_ALERT_CHAT_ID": ""})
    def test_no_broadcast(self):
        with self.assertRaises(ValueError):
            deploy.announce("hello")
