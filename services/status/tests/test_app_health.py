#!/usr/bin/env python3
"""Tests for the `health_url` / `api_key_file` part of the docker probe.

A container can be running while the app inside it is cut off from the
network (the 2026 snapd/AppArmor outages). These tests pin down that the
probe then asks the app itself, and turns the card amber - which is what the
Slack sweep alerts on.
"""

import http.server
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cockpit import probes  # noqa: E402
from cockpit.config import UP, WARN, load_checks  # noqa: E402

API_KEY = "abc123"


class _Handler(http.server.BaseHTTPRequestHandler):
    # path -> (status, body); set per test
    routes = {}
    seen_keys = []

    def do_GET(self):
        _Handler.seen_keys.append(self.headers.get("X-Api-Key"))
        status, body = self.routes.get(self.path, (404, "not found"))
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(status)
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class AppHealthTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.HTTPServer(("127.0.0.1", 0), _Handler)
        cls.base = "http://127.0.0.1:%d" % cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        _Handler.routes = {}
        _Handler.seen_keys = []
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.key_file = Path(self.tmp.name) / "config.xml"
        self.key_file.write_text(
            "<Config>\n  <Port>9696</Port>\n  <ApiKey>%s</ApiKey>\n</Config>\n" % API_KEY
        )

    def _docker(self, status="Up 4 days", state="running", **check):
        """Run check_docker with `docker ps` faked to report one container."""
        base = {"name": "prowlarr", "type": "docker", "container": "prowlarr"}
        base.update(check)
        fake = mock.Mock(stdout="%s\t%s\n" % (state, status))
        with mock.patch.object(probes, "_run", return_value=fake):
            return probes.check_docker(base)

    # --- plain health endpoints ------------------------------------------ #
    def test_no_health_url_keeps_old_behaviour(self):
        res = self._docker()
        self.assertEqual(res["state"], UP)
        self.assertEqual(res["detail"], "Up 4 days")

    def test_healthy_endpoint_is_up(self):
        _Handler.routes = {"/health": (200, "Healthy")}
        res = self._docker(health_url=self.base + "/health")
        self.assertEqual(res["state"], UP)

    def test_non_2xx_endpoint_is_warn(self):
        _Handler.routes = {"/health": (503, "Unhealthy")}
        res = self._docker(health_url=self.base + "/health")
        self.assertEqual(res["state"], WARN)
        self.assertIn("health HTTP 503", res["detail"])

    def test_auth_refusal_is_warn_not_up(self):
        _Handler.routes = {"/health": (401, "no")}
        res = self._docker(health_url=self.base + "/health")
        self.assertEqual(res["state"], WARN)

    def test_unreachable_endpoint_is_warn(self):
        res = self._docker(health_url="http://127.0.0.1:1/health")
        self.assertEqual(res["state"], WARN)
        self.assertIn("health unreachable", res["detail"])

    def test_stopped_container_is_not_asked(self):
        _Handler.routes = {"/health": (200, "Healthy")}
        res = self._docker(state="exited", status="Exited (0)", health_url=self.base + "/health")
        self.assertEqual(res["state"], "down")
        self.assertEqual(_Handler.seen_keys, [])

    # --- Servarr health lists -------------------------------------------- #
    def _servarr(self, items):
        _Handler.routes = {"/api/v1/health": (200, items)}
        return self._docker(
            health_url=self.base + "/api/v1/health", api_key_file=str(self.key_file)
        )

    def test_servarr_sends_api_key(self):
        self._servarr([])
        self.assertEqual(_Handler.seen_keys, [API_KEY])

    def test_servarr_no_items_is_up(self):
        self.assertEqual(self._servarr([])["state"], UP)

    def test_servarr_warnings_only_is_up(self):
        res = self._servarr([
            {"type": "warning", "message": "New update is available"},
            {"type": "warning", "message": "Allowed Hosts is not configured"},
        ])
        self.assertEqual(res["state"], UP)

    def test_servarr_error_is_warn_with_message(self):
        # The exact message Prowlarr showed through the December 2026 outage.
        res = self._servarr([
            {"type": "error", "message": "All indexers are unavailable due to failures for more than 6 hours"},
            {"type": "error", "message": "All applications are unavailable due to failures for more than 6 hours"},
            {"type": "warning", "message": "New update is available"},
        ])
        self.assertEqual(res["state"], WARN)
        self.assertIn("All indexers are unavailable", res["detail"])
        self.assertIn("(+1 more)", res["detail"])

    def test_servarr_missing_key_file_is_warn(self):
        _Handler.routes = {"/api/v1/health": (200, [])}
        res = self._docker(
            health_url=self.base + "/api/v1/health",
            api_key_file=str(Path(self.tmp.name) / "missing.xml"),
        )
        self.assertEqual(res["state"], WARN)
        self.assertIn("no API key", res["detail"])

    def test_servarr_non_json_is_warn(self):
        _Handler.routes = {"/api/v1/health": (200, "<html>login</html>")}
        res = self._docker(
            health_url=self.base + "/api/v1/health", api_key_file=str(self.key_file)
        )
        self.assertEqual(res["state"], WARN)

    def test_read_api_key(self):
        self.assertEqual(probes.read_api_key(str(self.key_file)), API_KEY)
        self.assertEqual(probes.read_api_key("/nonexistent"), "")


class ConfigTest(unittest.TestCase):
    def test_keys_parsed_and_key_file_resolved_from_repo_root(self):
        with tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False) as handle:
            handle.write(
                "[prowlarr]\ntype = docker\n"
                "health_url = http://x:9696/api/v1/health\n"
                "api_key_file = services/media/prowlarr/config.xml\n"
                "[plain]\ntype = docker\n"
            )
        self.addCleanup(Path(handle.name).unlink)
        checks = {c["name"]: c for c in load_checks(handle.name)}
        self.assertEqual(checks["prowlarr"]["health_url"], "http://x:9696/api/v1/health")
        self.assertTrue(checks["prowlarr"]["api_key_file"].endswith("services/media/prowlarr/config.xml"))
        self.assertTrue(Path(checks["prowlarr"]["api_key_file"]).is_absolute())
        self.assertEqual(checks["plain"]["health_url"], "")
        self.assertEqual(checks["plain"]["api_key_file"], "")

    def test_real_config_servarr_entries_have_key_files(self):
        """Every entry in the live services.conf that queries a Servarr API
        also names the config.xml its key comes from."""
        for check in load_checks():
            if "/api/v" in check.get("health_url", ""):
                self.assertTrue(check["api_key_file"], check["name"])


if __name__ == "__main__":
    unittest.main()
