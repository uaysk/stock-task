"""Synthetic documents exercise cases that should never be inferred from a price."""

import io
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from server import calendar_feed, catalog, dart, kind, market, sources, store


def report(*lines):
    return (
        "<table>"
        + "".join("<tr>" + "".join("<td>" + v + "</td>" for v in row) + "</tr>" for row in lines)
        + "</table>"
    ).encode()


class DisclosureTests(unittest.TestCase):
    def test_date_and_amount_are_distinct(self):
        doc = report(
            ["정정 전", "1주당 배당금(원)", "999"],
            ["1. 배당구분", "분기배당"],
            ["2. 배당종류", "현금배당"],
            ["3. 1주당 배당금(원)", "보통주식", "1,250.5"],
            ["4. 시가배당율(%)", "보통주식", "3.25"],
            ["6. 배당기준일", "2026년 03월 31일"],
            ["7. 배당금지급 예정일자", "2026-05-10"],
            ["종류주식명", "유형", "주당배당", "시가배당률"],
            ["제1종우선주식", "분기", "1400", "3.5"],
            ["2우선주", "분기", "1500", "4"],
        )
        filing = kind.parse_report(doc, "decision")
        self.assertEqual(filing["date"], "2026-03-31")
        self.assertEqual(filing["payment"], "2026-05-10")
        self.assertEqual(filing["amount"], 1250.5)
        self.assertEqual(filing["rate"], 3.25)
        self.assertEqual(catalog.preferred_detail("예시 우", filing["special"]), [1400, 3.5])
        self.assertEqual(catalog.preferred_detail("예시2우B", filing["special"]), [1500, 4])
        self.assertIsNone(catalog.preferred_detail("예시3우B", filing["special"]))
        self.assertIsNone(catalog.preferred_detail("예시우", {"상환전환우선주": [100, 1]}))
        self.assertIsNone(catalog.preferred_detail("예시우", {"우선주": [100, 1], "1우선주": [200, 2]}))

    def test_notice_has_no_amount(self):
        result = kind.parse_report(report(["1. 기준일", "2026.12.31"]), "notice")
        self.assertIsNone(result["amount"])
        self.assertEqual(result["date"], "2026-12-31")
        self.assertIsNone(kind.parse_date("2026-02-29"))
        with self.assertRaises(ValueError):
            kind.parse_report(b"<html></html>", "decision")

    def test_current_version(self):
        raw = """<header><h1>예시 (0012A0)</h1></header><select id="mainDoc">
          <option value="20260331000111|N">최초</option>
          <option value="20260402000333|Y">정정</option>
        </select>""".encode()
        self.assertEqual(kind.parse_viewer(raw), ("0012A0", "20260331000111", "20260402000333", "정정"))

    def test_skip_subsidiary(self):
        raw = """<section class="paging-group"><em>2</em></section><table><tbody>
        <tr><td>1</td><td>2026-04-02</td><td><a id="companysum">예시</a></td>
        <td><a href="#viewer" onclick="openDisclsViewer('20260402000001')">현금배당</a></td></tr>
        <tr><td>2</td><td>2026-04-02</td><td><a id="companysum">예시</a></td>
        <td><a href="#viewer" onclick="openDisclsViewer('20260402000002')">현금배당(자회사)</a></td></tr>
        </tbody></table>""".encode()
        self.assertEqual(kind.parse_list(raw), (2, 2, [("20260402000001", "2026-04-02", "예시")]))

    def test_cash_window_and_missing(self):
        events = [
            {"date": day, "method": method, "amount": amt}
            for day, method, amt in (
                ("2026-12-31", "현금배당", 900),
                ("2026-01-02", "금전배당", 400),
                ("2026-01-02", "현물배당", 700),
                ("2026-01-03", "현금배당", None),
                ("2025-01-04", "현금배당", 300),
                ("2025-01-03", "현금배당", 500),
            )
        ]
        self.assertEqual(catalog.amounts(events, 10000, "2026-01-03"), {"annual": 700, "yield": 7.0})
        self.assertEqual(catalog.amounts([], 10000, "2026-01-03"), {"annual": None, "yield": None})
        self.assertIsNone(catalog.amounts(events, None, "2026-01-03")["yield"])

    def test_monthly_calendar(self):
        html = """<html><title>배당 달력</title><body><section id="record-2026-12-31"><p><a href="/stocks/0123A0">예시</a><b>1,002원</b></p></section></body></html>""".encode()
        self.assertEqual(next(calendar_feed.month_rows(html, "2026-12"))["amount"], 1002)
        with self.assertRaises(ValueError):
            list(calendar_feed.month_rows(html, "2026-11"))

    def test_retry_and_time(self):
        self.assertEqual(sources.retry_seconds("3600"), 3600)
        self.assertEqual(sources.retry_seconds("unknown"), 300)
        self.assertEqual(catalog.elapsed_eta([4008, 4004, 4000, 100, 96], 5, 4010, 4020), 30)
        self.assertIsNone(catalog.elapsed_eta([10, 6, 2], 5, 4010))
        self.assertEqual(catalog.elapsed_eta([], 0, 0), 0)
        gate = sources.Gate(0)
        gate.until = time.time() + 30
        with self.assertRaises(sources.Backoff):
            gate.wait()

    def test_disabled_and_zero_prices(self):
        quote = {
            "stockEndType": "stock",
            "itemCode": "9876A0",
            "stockName": "예시",
            "closePriceRaw": 0,
            "localTradedAt": "2026-01-02",
            "tradeStopType": {"name": "HALT"},
        }
        result = market.quote(quote, "KOSDAQ")
        self.assertIsNone(result["price"])
        self.assertTrue(result["halted"])
        self.assertIsNone(market.quote({**quote, "stockEndType": "etf"}, "KOSPI"))


class StatementsTests(unittest.TestCase):
    def test_read_zip_scope_and_period(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for kind_name, value in [("별도", 90), ("연결", 100)]:
                header = ["필드"] * 12 + ["당기 3개월", "당기 누적"]
                row = [
                    "",
                    "[098760]",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "2026-06-30",
                    "",
                    "KRW",
                    "ifrs-full_ProfitLoss",
                    "",
                    str(value),
                    "175",
                ]
                z.writestr(kind_name + ".txt", ("\t".join(header) + "\n" + "\t".join(row)).encode("cp949"))
        result = dart.statement(buf.getvalue())["098760"]
        self.assertEqual((result["scope"], result["net"], result["qnet"]), ("연결", 175, 100))

    def test_annual_subtract_and_missing_quarter(self):
        periods = {}
        for i, n in enumerate([12, 28, 49, 80], 1):
            end = ["03-31", "06-30", "09-30", "12-31"][i - 1]
            periods[f"2025_{i}Q_PL"] = {"EX": {"scope": "연결", "date": "2025-" + end, "net": n}}
        result = dart.merge(periods)["EX"]
        self.assertEqual([q["net"] for q in result["quarters"]], [12, 16, 21, 31])
        self.assertEqual(result["years"][0]["net"], 80)
        periods["2025_3Q_PL"]["EX"]["scope"] = "별도"
        self.assertNotIn("2025-12-31", [q["date"] for q in dart.merge(periods)["EX"]["quarters"]])

    def test_ttm_fiscal_ratio_and_scope(self):
        qs = [
            {"date": d, "quarter": q, "scope": "연결", "net": 20, "equity": 200}
            for d, q in [
                ("2025-03-31", 1),
                ("2025-06-30", 2),
                ("2025-09-30", 3),
                ("2025-12-31", 4),
                ("2026-03-31", 1),
            ]
        ]
        data = {"quarters": qs, "years": [{**qs[3], "net": 80}]}
        m = catalog.metrics(data, 400)
        self.assertEqual((m["per"], m["pbr"], m["roe"], m["yoy"], m["annualRatio"]), (5, 2, 40, 0, 25))
        qs[2]["scope"] = "별도"
        self.assertIsNone(catalog.metrics(data, 400)["per"])


class DataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        patches = patch.multiple(store, DB=base / "market.sqlite3", DATA=base)
        patches.start()
        self.addCleanup(patches.stop)
        store.init()

    def test_corrections_preferred_and_fallback(self):
        day = "2026-06-30"
        stocks = [
            {"primary": "123450", "code": code, "name": name}
            for code, name in [("123450", "예시"), ("123455", "예시우"), ("123457", "예시2우B")]
        ]
        with store.database() as db:
            for uid, amt, kind_name in [
                ("01", 200, "decision"),
                ("02", 160, "decision"),
                ("03", None, "notice"),
            ]:
                doc = {
                    "id": uid,
                    "date": day,
                    "amount": amt,
                    "method": "현금배당",
                    "special": {"예시우": [180, 1.8]},
                }
                db.execute(
                    "INSERT INTO filings(receipt,day,kind,issuer,code,payload,version,created) VALUES (?,?,?,?,?,?,?,?)",
                    (uid, day, kind_name, "예시", "123450", store.encode(doc), kind_name, time.time_ns()),
                )
        store.put(
            "months", {"2026-06": [{"code": "123450", "date": day, "amount": 444, "id": "month-2026-06"}]}
        )
        events = catalog.dividends(stocks)
        self.assertEqual([e["amount"] for e in events["123450"]], [160])
        self.assertEqual([e["amount"] for e in events["123455"]], [180])
        self.assertIsNone(events["123457"][0]["amount"])
        self.assertEqual(catalog.job_status()["jobs"]["filings"]["phase"], "ready")

    def test_last_valid_observation_survives_upstream_failure(self):
        store.put("prices", {"stocks": [], "date": "2026-03-31"})
        store.checked("prices")
        success = store.status()["prices"]["success"]
        store.checked("prices", ValueError("upstream"))
        self.assertEqual(store.status()["prices"]["success"], success)
        self.assertEqual(store.read("prices")["date"], "2026-03-31")
        self.assertEqual(catalog.job_status()["jobs"]["prices"]["phase"], "failed")

    def test_api_revisions_and_files(self):
        from server import app

        app.cache = {}
        client = app.app.test_client()
        store.put("listings", {"123450": {"corp": "예시", "industry": "예시업종", "products": "부품"}})
        q = {"code": "123450", "price": 200, "cap": 400, "name": "예시"}
        store.put("prices", {"stocks": [q], "date": "2026-05-15"})
        result = client.get("/api/market")
        self.assertEqual(result.json["stocks"][0]["price"], 200)
        etag = result.headers["ETag"]
        self.assertEqual(client.get("/api/market", headers={"If-None-Match": etag}).status_code, 304)
        rev = client.get("/api/status").json["revision"]
        store.put("prices", {"stocks": [{**q, "price": 230}], "date": "2026-05-16"})
        new = client.get("/api/market", headers={"If-None-Match": etag})
        self.assertEqual(new.json["stocks"][0]["price"], 230)
        self.assertNotEqual(rev, client.get("/api/status").json["revision"])
        self.assertEqual(client.get("/api/stocks/123450").json["code"], "123450")
        for path in ["/api/stocks/XYZ", "/기업조회.html", "/data/market.sqlite3", "/server/app.py"]:
            self.assertEqual(client.get(path).status_code, 404)
        app.cache = {}

    def test_history_offsets_and_legacy_volume(self):
        real = {
            "123450": {
                "quarters": [{"quarter": 1, "date": "2026-03-31", "scope": "연결", "net": -150}],
                "years": [],
            },
            "123460": {
                "quarters": [{"quarter": 2, "date": "2026-06-30", "scope": "별도", "net": 0}],
                "years": [],
            },
        }
        store.put("financials", real)
        catalog.migrate_accounts()
        self.assertEqual(store.read("financials"), real)
        for code, row in real.items():
            self.assertEqual(catalog.account(code), row)
        token = catalog.revision()
        catalog.migrate_accounts()
        self.assertEqual(token, catalog.revision())
        catalog.publish_accounts({"123460": real["123460"]})
        self.assertEqual(catalog.account("123450"), {"quarters": [], "years": []})
        self.assertEqual(catalog.account("123460"), real["123460"])

    def test_incremental_update_replays_and_full_reset(self):
        from server import app

        app.cache = {}
        client = app.app.test_client()
        listings = {
            code: {"corp": "기업" + code, "industry": "산업", "products": "제품"}
            for code in ["123450", "888880"]
        }
        prices = {
            "stocks": [
                {"name": name, "code": code, "price": 1000, "cap": 5000}
                for name, code in [("테스트", "123450"), ("테스트우", "123455"), ("다른종목", "888880")]
            ],
            "date": "2026-09-01",
        }
        store.put("prices", prices)
        store.put("listings", listings)
        start = client.get("/api/market")
        rev = start.headers["X-Market-Revision"]
        store.put("prices", prices)
        self.assertEqual(client.get("/api/status").json["revision"], rev)
        store.put("indices", [{"code": "KOSPI", "price": 1234}])
        patch = client.get("/api/market?since=" + rev)
        self.assertTrue(patch.json["partial"])
        self.assertEqual(patch.json["stocks"], [])
        self.assertEqual(patch.json["indices"][0]["price"], 1234)
        with store.database() as db:
            payload = {
                "date": "2026-06-30",
                "amount": 45,
                "special": {"우선주": [55, 3]},
                "method": "현금배당",
                "id": "A",
            }
            db.execute(
                "INSERT INTO filings(receipt,day,kind,issuer,code,payload,version,created) VALUES(?,?,?,?,?,?,?,?)",
                (
                    "01",
                    "2026-06-30",
                    "decision",
                    "테스트",
                    "123450",
                    store.encode(payload),
                    "A",
                    time.time_ns(),
                ),
            )
        delta = client.get("/api/market?since=" + patch.headers["X-Market-Revision"])
        self.assertTrue(delta.json["partial"])
        self.assertNotIn("indices", delta.json)
        self.assertEqual([s["events"][0]["amount"] for s in delta.json["stocks"]], [45, 55])
        missed = client.get("/api/market?since=" + rev).json
        self.assertEqual(missed["indices"], patch.json["indices"])
        self.assertEqual(missed["stocks"], delta.json["stocks"])
        self.assertEqual(client.get("/api/stocks/123455").json["events"][0]["amount"], 55)
        store.put("prices", {**prices, "date": "2026-09-02"})
        fresh = client.get("/api/market?since=" + rev).json
        self.assertNotIn("partial", fresh)
        self.assertEqual(fresh["date"], "2026-09-02")
        for bad in ("a", "1.987.2", "9999999999999999999.0.0.0", rev + "x"):
            self.assertEqual(client.get("/api/market?since=" + bad).json, fresh)
        app.cache = {}

    def test_gate_backoff_and_heartbeat(self):
        with store.database() as db:
            db.execute(
                "INSERT INTO filings(receipt,day,kind,issuer) VALUES('123','2026-04-01','notice','test')"
            )
        store.put("backoff:kind", int(time.time()) + 3600)
        store.heartbeat_file().touch()
        job = catalog.job_status()
        self.assertEqual(job["jobs"]["filings"]["phase"], "backoff")
        self.assertGreater(job["jobs"]["filings"]["retryAt"], job["time"])
        self.assertIsNotNone(job["heartbeat"])
        self.assertIsNone(store.read("heartbeat"))

    def test_rolling_update_has_only_one_collector(self):
        from server import worker

        path = Path(self.tmp.name) / "collector.lock"
        with path.open("a") as first, path.open("a") as second:
            self.assertTrue(worker.acquire(first))
            with patch.object(worker, "stop") as event:
                event.is_set.side_effect = [False, True]
                self.assertFalse(worker.acquire(second))
                event.wait.assert_called_once()
            first.close()
            self.assertTrue(worker.acquire(second))
