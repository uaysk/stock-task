"""Benchmark a local database *copy* without downloading or writing production data."""

import argparse
import gzip
import json
import os
import resource
import sqlite3
import statistics
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch


def measure(fn, repeats):
    wall, cpu = [], []
    for _ in range(repeats):
        start, t = time.perf_counter(), time.process_time()
        fn()
        cpu.append(round((time.process_time() - t) * 1000, 3))
        wall.append(round((time.perf_counter() - start) * 1000, 3))
    return {"median_ms": round(statistics.median(wall), 3), "cpu_ms": round(sum(cpu), 3), "wall_ms": wall}


def rss():
    with open("/proc/self/status") as status:
        return int(next(s for s in status if s.startswith("VmRSS:")).split()[1]) // 1024


def run(args):
    from server import store

    store.init()
    out = {}
    if args.collector:
        from server import dart, kind, sources

        with store.database() as db:
            db.execute("UPDATE filings SET next_try=? WHERE payload IS NULL", (int(time.time()) + 3600,))
        with patch.object(sources.Client, "get", side_effect=AssertionError("Offline run")):
            out["queueIdle"] = measure(lambda: kind.drain(sources.Gate(0)), 20)
        files = store.read("releases", {})

        def cached_release(_self, url, **kw):
            if url.endswith("list.do"):
                return (" ".join(files.values())).encode()
            if url == dart.MAIN:
                return b"<html/>"
            raise AssertionError(url)

        with patch.object(sources.Client, "get", cached_release):
            out["archiveIdle"] = measure(dart.financials, 3)
        # Force just the archive-to-API publication step. Reuse the exact
        # stored periods, suppress external calls and compare all issuers.
        with store.database() as db:
            db.execute(
                "CREATE TABLE original_financials AS SELECT content FROM snapshots WHERE name='financials'"
            )
        store.put("releases", {})
        with patch.object(sources.Client, "get", cached_release):
            out["publishFinance"] = measure(dart.financials, 1)
        out["peak_publish_mib"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)
        with store.database() as db:
            raw = db.execute("SELECT content FROM original_financials").fetchone()[0]
            count = db.execute("SELECT count(*) FROM statements").fetchone()[0]
        assert json.loads(raw) == store.read("financials")
        out.update(identical=True, archives=count)
    else:
        from server import app

        client = app.app.test_client()

        def request(path, headers=None):
            res = client.get(path, headers={"Accept-Encoding": "gzip", **(headers or {})})
            assert res.status_code in (200, 304), (path, res.status_code)
            return res

        with store.database() as db:
            changes = list(
                db.execute(
                    "SELECT receipt,payload,created FROM filings WHERE payload IS NOT NULL ORDER BY created DESC LIMIT 6"
                )
            )
            if len(changes) != 6:
                raise ValueError("Need at least six completed filings")
            db.executemany(
                "UPDATE filings SET payload=NULL,created=NULL WHERE receipt=?", [(r[0],) for r in changes]
            )
        out["initial_rss_mib"] = rss()
        out["first_market"] = measure(lambda: request("/api/market"), 1)
        out["loaded_rss_mib"] = rss()
        initial = request("/api/market")
        rebuilt = json.loads(gzip.decompress(initial.data))
        index = {s["code"]: i for i, s in enumerate(rebuilt["stocks"])}
        etag = initial.headers["ETag"]
        out["status"] = measure(lambda: request("/api/status"), 30)
        out["market304"] = measure(lambda: request("/api/market", {"If-None-Match": etag}), 30)
        out["detail"] = measure(lambda: request("/api/stocks/005930"), 30)
        sizes = []

        def publish():
            nonlocal rebuilt
            status = request("/api/status").json
            rid, value, created = changes.pop()
            with store.database() as db:
                db.execute("UPDATE filings SET payload=?,created=? WHERE receipt=?", (value, created, rid))
            query = "?since=" + status["revision"] if status.get("revision") else ""
            res = request("/api/market" + query)
            sizes.append(len(res.data))
            if res.headers.get("X-Market-Revision"):
                patch_body = json.loads(
                    gzip.decompress(res.data) if res.headers.get("Content-Encoding") == "gzip" else res.data
                )
                if patch_body.get("partial"):
                    for s in patch_body["stocks"]:
                        rebuilt["stocks"][index[s["code"]]] = s
                    if "indices" in patch_body:
                        rebuilt["indices"] = patch_body["indices"]
                else:
                    rebuilt = patch_body

        out["publish"] = measure(publish, 6)
        out["publish_bytes"] = sizes
        raw = request("/api/market")
        out["market_bytes"] = len(raw.data)
        full = gzip.decompress(raw.data) if raw.headers.get("Content-Encoding") == "gzip" else raw.data

        def company(code):
            r = request("/api/stocks/" + code)
            return json.loads(
                gzip.decompress(r.data) if r.headers.get("Content-Encoding") == "gzip" else r.data
            )

        checks = {
            "market": json.loads(full),
            "examples": [company(s) for s in ["005930", "005935", "000660", "097955"]],
        }
        if raw.headers.get("X-Market-Revision"):
            assert rebuilt == checks["market"], "Patch sequence lost a change"
        out["count"] = len(checks["market"]["stocks"])
        if args.save:
            args.save.write_text(json.dumps(checks, ensure_ascii=False))
        if args.compare:
            assert checks == json.loads(args.compare.read_text()), "Published values differ"
            out["identical"] = True
        out["final_rss_mib"] = rss()
    out["peak_mib"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, default=Path("data/market.sqlite3"))
    parser.add_argument("--save", type=Path)
    parser.add_argument("--compare", type=Path)
    parser.add_argument("--collector", action="store_true")
    args = parser.parse_args()
    sys.path.insert(0, str(Path.cwd()))
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["STOCK_DATA"] = tmp
        with (
            sqlite3.connect(args.db.resolve().as_uri() + "?mode=ro", uri=True) as db,
            sqlite3.connect(tmp + "/market.sqlite3") as clone,
        ):
            db.backup(clone)
        run(args)
