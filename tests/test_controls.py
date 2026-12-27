"""Offline checks for the web and collector security policies."""

import io
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import requests

from server import app, dart, sources


class WebPolicy(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()

    def test_service_hosts_and_policies(self):
        for domain in [app.PUBLIC_HOST, app.CLASSIC_HOST]:
            with self.client.get("/", base_url=f"https://{domain}") as response:
                self.assertEqual(response.headers["Cross-Origin-Resource-Policy"], "same-origin")
                self.assertEqual(response.headers["Cross-Origin-Opener-Policy"], "same-origin")
                self.assertEqual(response.headers["X-Frame-Options"], "DENY")
                self.assertIn("max-age=", response.headers["Strict-Transport-Security"])
                csp = response.headers["Content-Security-Policy"]
                self.assertIn("form-action 'none'", csp)
                self.assertIn("frame-ancestors 'none'", csp)
                self.assertEqual("https://api.anthropic.com" in csp, domain == app.CLASSIC_HOST)
        self.assertEqual(self.client.get("/", base_url="https://other.example").status_code, 403)
        self.assertEqual(self.client.get("/healthz", base_url="http://192.0.2.1").status_code, 200)
        with self.client.get("/classic") as local:
            self.assertNotIn("Strict-Transport-Security", local.headers)

    def test_only_published_file_types(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, "DIST", Path(folder)):
            for name in ["logo.svg", "draft.txt", "assets/site.js.map", "assets/ui.woff2"]:
                path = Path(folder) / name
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(b"sample")
                with self.client.get("/" + name) as result:
                    expected = 200 if name.endswith((".svg", ".woff2")) else 404
                    self.assertEqual(result.status_code, expected)

    @patch.object(app.credentials, "request_rotation", return_value=200)
    def test_rotation_request_contract(self, rotate):
        origin = f"https://{app.PUBLIC_HOST}"
        body = dict(new="B" * 40)

        def submit(data):
            return self.client.post(
                "/api/opendart/rotate", base_url=origin, headers={"Origin": origin}, json=data
            )

        with patch.dict(os.environ, STOCK_LOCAL="1"):
            self.assertEqual(submit(body).status_code, 403)
        with patch.dict(os.environ, STOCK_LOCAL="0"):
            self.assertEqual(submit({**body, "note": "extra"}).status_code, 400)
            self.assertEqual(submit(dict(new="X" * 512)).status_code, 400)
            self.assertEqual(submit({**body, "current": "A" * 40}).status_code, 400)
            rotate.assert_not_called()
            self.assertEqual(submit(body).status_code, 200)
            rotate.assert_called_once_with(body["new"])


class CollectorPolicy(unittest.TestCase):
    def test_origin_policy_before_transport(self):
        with sources.FeedSession() as session, patch.object(requests.Session, "send") as send:
            for url in ("http://kind.krx.co.kr/", "https://other.example/"):
                with self.assertRaises(ValueError):
                    session.get(url)
            send.assert_not_called()
            session.get(sources.KIND)
            send.assert_called_once()

    def test_decoded_bytes_limit(self):
        response = Mock()
        response.iter_content.return_value = [b"stock", b"data"]
        self.assertEqual(sources.read_body(response, 9), b"stockdata")
        with self.assertRaises(ValueError):
            sources.read_body(response, 8)

    def test_aggregate_archive_and_row_limits(self):
        sample = io.BytesIO()
        with zipfile.ZipFile(sample, "w") as z:
            z.writestr("A.txt", b"data")
            z.writestr("B.txt", b"data")
        with patch.object(dart, "MAX_ARCHIVE_BYTES", 7), self.assertRaisesRegex(ValueError, "archive"):
            dart.statement(sample.getvalue())
        with patch.object(dart, "MAX_ROW_BYTES", 3), self.assertRaisesRegex(ValueError, "row"):
            list(dart.statement_lines(io.BytesIO(b"data")))
