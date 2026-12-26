import io
import json
import os
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from server import app, catalog, kind, opendart, store

HOST = "https://task-hj2.uaysk.com"


class ClassicTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.enterContext(patch.multiple(store, DATA=base, DB=base / "market.sqlite3"))
        self.enterContext(patch.object(app, "cache", {}))
        store.init()
        self.client = app.app.test_client()

    def test_classic_route(self):
        with self.client.get("/classic") as page:
            self.assertIn('id="searchInput"', page.text)
            self.assertIn("/classic/backend.js", page.text)
        self.assertEqual(self.client.get("/classic/../.env").status_code, 404)

    def test_classic(self):
        with self.client.get("/", base_url=HOST) as page:
            self.assertIn('id="dartKey"', page.text)
            self.assertEqual(self.client.post("/api/opendart", base_url=HOST, json={}).status_code, 405)
            self.assertNotIn("onclick=", page.text)
            self.assertIn('class="app-header"', page.text)
        for name in ("ui.js", "backend.js"):
            with self.client.get("/classic/" + name, base_url=HOST) as result:
                self.assertEqual(result.status_code, 200)
                for forbidden in ("SEED_VER", "PATCH_VER", "PRICES=", "FEAT_VER", "company_lookup_dartkey"):
                    self.assertNotIn(forbidden, result.text)
        self.assertEqual(
            self.client.get("/api/classic/accounts?codes=" + ",".join(["123456"] * 101)).status_code, 400
        )
        self.assertEqual(self.client.get("/api/classic/accounts?codes=12345/").status_code, 400)

    @patch.object(opendart, "download")
    def test_key_and_collection(self, download):
        key = "A" * 40
        receipt = store.now().strftime("%Y%m%d") + "000111"
        listing = json.dumps(
            {
                "status": "000",
                "total_page": 1,
                "list": [{"report_nm": "현금ㆍ현물배당결정", "stock_code": "123450", "rcept_no": receipt}],
            }
        ).encode()
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, "w") as arc:
            arc.writestr(
                "main.xml",
                """<DOCUMENT><TABLE><TR><TD>1. 배당구분</TD><TE>결산배당</TE></TR>
              <TR><TD>2. 배당종류</TD><TE>현금배당</TE></TR>
              <TR><TD>3. 1주당 배당금(원)</TD><TD>보통주식</TD><TU>1,250</TU></TR>
              <TR><TD>6. 배당기준일</TD><TU>2026년 06월 30일</TU></TR></TABLE></DOCUMENT>""",
            )
        download.side_effect = [listing, raw.getvalue(), listing]
        token = catalog.revision()
        opendart.collect(key, threading.Event())
        self.assertNotEqual(token, catalog.revision())
        download.assert_called_with(key, "document.xml", rcept_no=receipt)
        opendart.collect(key, threading.Event())
        result = catalog.dividends(
            [
                {"name": "테스트", "primary": "123450", "code": "123450"},
                {"name": "테스트우", "primary": "123450", "code": "123455"},
            ]
        )
        self.assertEqual(result["123450"][0]["amount"], 1250)
        self.assertNotIn("123455", result)
        self.assertNotIn(key, self.client.get("/api/status").text)
        self.assertNotIn(key.encode(), store.DB.read_bytes())

    @patch.object(opendart, "download", return_value=b'{"status":"010"}')
    def test_invalid(self, download):
        with self.assertRaises(opendart.FeedError):
            opendart.listing("A" * 40, "20261101", "20261130", 1)

    @patch.dict(os.environ, {"OPENDART_API": "B" * 40})
    def test_worker_uses_server_credential(self):
        stop = threading.Event()
        with patch.object(opendart, "collect", side_effect=lambda *_: stop.set()) as fetch:
            opendart.run(stop)
            fetch.assert_called_once_with("B" * 40, stop)

    def seed(self):
        store.put("prices", {"stocks": [{"name": "가나다", "code": "123450"}]})
        with store.database() as db:
            db.executemany(
                """INSERT INTO filings(receipt,day,kind,issuer)
                VALUES(?, '2025-02-12','decision',?)""",
                [
                    ("20250212000001", "가나다"),
                    ("20250212000002", "다른기업"),
                    ("20250212000003", "가나다"),
                ],
            )
        return {
            "id": "dart-20250212900001",
            "code": "123450",
            "source": "OpenDART",
            "amount": 990,
            "date": "2025-03-31",
            "kind": "decision",
            "method": "현금배당",
        }

    @patch.object(opendart, "fetch_one")
    @patch.object(opendart, "listing")
    def test_history_reconciles_once_and_kind_handles_only_gaps(self, listing, fetch_one):
        event = self.seed()
        listing.return_value = (
            [
                {
                    "rcept_no": "2025021290000" + str(n),
                    "stock_code": "123450",
                    "report_nm": "현금ㆍ현물배당결정",
                }
                for n in [1, 1, 2, 3]
            ],
            1,
        )
        fetch_one.side_effect = lambda k, item: event if item[0].endswith("1") else None
        with patch.object(kind, "fetch") as original:
            self.assertEqual(kind.drain(None, fallback_only=True), 0)
            original.assert_not_called()
        before = catalog.revision()
        opendart.collect("unused", threading.Event(), recent=False)
        opendart.collect("unused", threading.Event(), recent=False)
        listing.assert_called_once_with("unused", "20250212", "20250212", 1)
        self.assertEqual(fetch_one.call_count, 2)
        self.assertEqual(catalog.changed_issuers(before[3], catalog.revision()[3]), {"123450"})
        job = catalog.job_status()["jobs"]["filings"]
        self.assertEqual((job["total"], job["opendart"], job["done"], job["fallback"]), (3, 1, 1, 2))
        with patch.object(kind, "process_filing", return_value=True) as process:
            self.assertEqual(kind.drain(None, fallback_only=True), 2)
            self.assertEqual(
                {c.args[1]["receipt"] for c in process.call_args_list}, {"20250212000002", "20250212000003"}
            )
        self.assertEqual(
            catalog.dividends([{"code": "123450", "primary": "123450"}])["123450"][0]["amount"], 990
        )

    def test_cache_reuse_and_identity(self):
        event = self.seed()
        store.put("opendart", {"20250212900001": event})
        opendart.Queue()
        opendart.Queue()
        self.assertEqual(store.read("opendart"), {})
        self.assertEqual(catalog.job_status()["jobs"]["filings"]["done"], 1)
        with store.reader() as db:
            row = db.execute("SELECT * FROM filings WHERE payload IS NOT NULL").fetchone()
        self.assertFalse(opendart.matches(row, "20250212900001", {**event, "kind": "notice"}, {}))
        self.assertFalse(opendart.matches(row, "20250212900001", {**event, "code": "123455"}, {}))
        self.assertFalse(opendart.matches(row, "20250213900001", event, {}))
        with patch.object(kind, "fetch") as original:
            kind.process_filing(None, row)
            original.assert_not_called()

    @patch.object(opendart, "listing", side_effect=opendart.FeedError("quota"))
    def test_interrupted_scan_is_resumable(self, listing):
        self.seed()
        with self.assertRaises(opendart.FeedError):
            opendart.collect("unused", threading.Event(), recent=False)
        self.assertEqual(catalog.job_status()["jobs"]["filings"]["fallback"], 0)
        self.assertEqual(len(opendart.Queue().pending["20250212"]), 3)
        self.assertEqual(catalog.combined_eta(list(range(60, 0, -1)), 100, 4, 61, 0), 100)
        self.assertIsNone(catalog.combined_eta([100] * 100, 100, 4, 101, 0))
