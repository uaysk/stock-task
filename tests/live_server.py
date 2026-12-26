"""Serve a private copy and restore a real filing on a local stdin command."""

import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
from pathlib import Path

from werkzeug.serving import make_server


def serve(source, folder):
    with (
        sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as original,
        sqlite3.connect(folder / "market.sqlite3") as test_db,
    ):
        original.backup(test_db)
    os.environ["STOCK_DATA"] = str(folder)
    os.environ["STOCK_HEARTBEAT"] = str(folder / "test.alive")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from server import app, catalog, store

    catalog.migrate_accounts()
    store.heartbeat_file().touch()
    with store.database() as db:
        # Choose a listed preferred share class with two verified records. A
        # calendar on the parent must not populate the preferred amount.
        primary_codes = {s["code"] for s in store.read("prices")["stocks"]}
        candidates = db.execute("""SELECT code, version, payload FROM filings
                WHERE kind='decision' AND payload IS NOT NULL
                AND json_extract(payload,'$.date') IS NOT NULL
                ORDER BY json_extract(payload,'$.date') DESC""")
        versions = {}
        for code, version, text in candidates:
            if not code:
                continue
            preferred_code = code[:-1] + "5"
            if preferred_code not in primary_codes:
                continue
            data = json.loads(text)
            if not data.get("special"):
                continue
            versions.setdefault(preferred_code, {})[data["date"]] = version
        all_stocks = catalog.catalog()[0]["stocks"]
        selected = next(
            s
            for s in all_stocks
            if len(versions.get(s["code"], {})) > 1
            and len(s["events"]) > 1
            and s["events"][0]["date"] in versions[s["code"]]
            and s["events"][0]["amount"]
            and not s["events"][0].get("source")
        )
        day = selected["events"][0]["date"]
        version = versions[selected["code"]][day]
        entries = db.execute("SELECT receipt,payload FROM filings WHERE version=?", (version,)).fetchall()
        db.execute("UPDATE filings SET payload=NULL,created=NULL WHERE version=?", (version,))
    server = make_server("127.0.0.1", 0, app.app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        print(
            json.dumps(
                {
                    "url": "http://127.0.0.1:" + str(server.server_port) + "/",
                    "code": selected["code"],
                    "day": day,
                    "amount": selected["events"][0]["amount"],
                }
            ),
            flush=True,
        )
        if sys.stdin.readline().strip() == "restore":
            with store.database() as db:
                for receipt, payload in entries:
                    db.execute(
                        "UPDATE filings SET payload=?,created=? WHERE receipt=?",
                        (payload, time.time_ns(), receipt),
                    )
            print("restored", flush=True)
        sys.stdin.readline()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        serve(Path(os.environ.get("TEST_DB", "data/market.sqlite3")).resolve(), Path(tmp))
