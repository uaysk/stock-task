"""Test incremental updates with concurrent HTTP clients on a temporary DB only."""

import argparse
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import median
from threading import Barrier

import requests


def run(source, size, rounds):
    with tempfile.TemporaryDirectory() as work:
        path = Path(work) / "market.sqlite3"
        with (
            sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as original,
            sqlite3.connect(path) as db,
        ):
            original.backup(db)
            records = db.execute(
                "SELECT receipt,payload,created FROM filings WHERE payload IS NOT NULL ORDER BY created DESC LIMIT 12"
            ).fetchall()
            if len(records) < 12:
                raise ValueError("At least 12 verified filings are needed")
            db.executemany(
                "UPDATE filings SET payload=NULL,created=NULL WHERE receipt=?",
                [(row[0],) for row in records],
            )
        os.environ["STOCK_DATA"] = work
        os.environ["STOCK_HEARTBEAT"] = str(Path(work) / "test.alive")
        sys.path.insert(0, str(Path.cwd()))
        from server import catalog, store

        store.init()
        catalog.migrate_accounts()
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            host = "127.0.0.1:" + str(probe.getsockname()[1])
        base = "http://" + host
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "gunicorn",
                "--bind",
                host,
                "--workers",
                "1",
                "--threads",
                "10",
                "--timeout",
                "60",
                "--worker-tmp-dir",
                work,
                "server.app:app",
            ]
        )
        ready = Barrier(size + 1, timeout=25)
        finished = Barrier(size + 1, timeout=25)

        def reader(number):
            times = []
            count = 0
            with requests.Session() as session:
                session.trust_env = False

                def get(path):
                    nonlocal count
                    start = time.perf_counter()
                    r = session.get(base + path, timeout=8)
                    r.raise_for_status()
                    times.append((time.perf_counter() - start) * 1000)
                    count += 1
                    return r

                first = get("/api/market")
                expected = first.json()
                positions = {s["code"]: i for i, s in enumerate(expected["stocks"])}
                version = first.headers["X-Market-Revision"]
                code = expected["stocks"][number]["code"]

                def update():
                    nonlocal version, expected
                    status = get("/api/status").json()
                    if status["revision"] != version:
                        res = get("/api/market?since=" + version)
                        version = res.headers["X-Market-Revision"]
                        change = res.json()
                        if change.get("partial"):
                            for stock in change["stocks"]:
                                expected["stocks"][positions[stock["code"]]] = stock
                            if "indices" in change:
                                expected["indices"] = change["indices"]
                        else:
                            expected = change
                    assert get("/api/stocks/" + code).json()["code"] == code

                ready.wait()
                for _ in range(rounds):
                    update()
                finished.wait()
                update()
                assert expected == get("/api/market").json()
            return count, times

        try:
            for _ in range(80):
                try:
                    if requests.get(base + "/healthz", timeout=1).ok:
                        break
                except requests.ConnectionError:
                    if process.poll() is not None:
                        raise
                    time.sleep(0.05)
            with ThreadPoolExecutor(max_workers=size) as pool:
                readers = [pool.submit(reader, i) for i in range(size)]
                ready.wait()
                for receipt, payload, created in reversed(records):
                    with store.database() as db:
                        db.execute(
                            "UPDATE filings SET payload=?,created=? WHERE receipt=?",
                            (payload, created, receipt),
                        )
                    time.sleep(0.035)
                finished.wait()
                results = [item.result() for item in readers]
            times = sorted(t for _, samples in results for t in samples)
            print(
                json.dumps(
                    {
                        "clients": size,
                        "requests": sum(n for n, _ in results),
                        "changes": len(records),
                        "consistent": True,
                        "median_ms": round(median(times), 2),
                        "p95_ms": round(times[int(len(times) * 0.95)], 2),
                    }
                )
            )
        finally:
            process.terminate()
            process.wait(timeout=20)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, default=Path("data/market.sqlite3"))
    parser.add_argument("--clients", type=int, default=6)
    parser.add_argument("--rounds", type=int, default=30)
    args = parser.parse_args()
    run(args.db.resolve(), args.clients, args.rounds)
