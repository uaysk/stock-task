"""Durable source snapshots. One writer per dataset, short transactions, concurrent API readers."""

import json
import logging
import os
import sqlite3
import threading
import time
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
DATA = Path(os.getenv("STOCK_DATA", "data"))
DB = DATA / "market.sqlite3"
log = logging.getLogger("stock")


def now():
    return datetime.now(KST)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


@contextmanager
def database():
    with closing(sqlite3.connect(DB, timeout=20)) as conn:
        conn.row_factory = sqlite3.Row
        with conn:
            yield conn


_readers = threading.local()


@contextmanager
def reader():
    """Keep a small per-thread read cache. The WAL remains open between requests."""
    key = (os.getpid(), DB)
    if getattr(_readers, "key", None) != key:
        if hasattr(_readers, "conn"):
            _readers.conn.close()
        conn = sqlite3.connect(DB, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA cache_size=-1024")
        _readers.conn = conn
        _readers.key = key
    with _readers.conn as conn:
        yield conn


def heartbeat_file():
    # This path is on the shared tmpfs in the Pod. A periodic liveness check
    # should not force a transaction on the replicated persistent disk.
    return Path(os.getenv("STOCK_HEARTBEAT", DATA / "collector.alive"))


def last_heartbeat():
    try:
        return int(heartbeat_file().stat().st_mtime)
    except FileNotFoundError:
        return None


def init():
    DATA.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS snapshots (
          name TEXT PRIMARY KEY, content TEXT NOT NULL, saved INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS snapshot_clock ON snapshots(name,saved);
        CREATE TABLE IF NOT EXISTS updates (
          name TEXT PRIMARY KEY, checked INTEGER, success INTEGER, problem TEXT
        );
        CREATE TABLE IF NOT EXISTS filings (
          receipt TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, issuer TEXT NOT NULL,
          version TEXT, latest TEXT, code TEXT, payload TEXT, tries INTEGER DEFAULT 0,
          next_try INTEGER DEFAULT 0, error TEXT, created INTEGER
        );
        CREATE INDEX IF NOT EXISTS backlog ON filings(next_try, day) WHERE payload IS NULL;
        CREATE INDEX IF NOT EXISTS arrival ON filings(created DESC,code);
        CREATE INDEX IF NOT EXISTS by_issuer ON filings(code,receipt DESC) WHERE payload IS NOT NULL;
        CREATE INDEX IF NOT EXISTS failures ON filings(error) WHERE error IS NOT NULL;
        CREATE TABLE IF NOT EXISTS kind_fallback (
          receipt TEXT PRIMARY KEY, reviewed INTEGER NOT NULL
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS dart_credential (
          id INTEGER PRIMARY KEY CHECK(id=1), sealed BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS dart_matches ON filings(version) WHERE version GLOB 'dart-*';
        CREATE TABLE IF NOT EXISTS account_ranges (
          code TEXT PRIMARY KEY, offset INTEGER NOT NULL, size INTEGER NOT NULL
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS statements (
          period TEXT PRIMARY KEY, source TEXT NOT NULL, data TEXT NOT NULL
        );
        """)


def read(name, default=None):
    with reader() as db:
        row = db.execute("SELECT content FROM snapshots WHERE name=?", (name,)).fetchone()
    return json.loads(row[0]) if row else default


def put(name, data):
    payload = encode(data)
    with database() as db:
        # Allocate the revision inside the writer lock so concurrent commits
        # cannot be published in the opposite order from their timestamps.
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """INSERT INTO snapshots VALUES (?,?,?)
           ON CONFLICT(name) DO UPDATE SET content=excluded.content,saved=excluded.saved
           WHERE excluded.content <> snapshots.content""",
            (name, payload, time.time_ns()),
        )


def checked(name, error=None):
    stamp = int(time.time())
    with database() as db:
        db.execute(
            """INSERT INTO updates VALUES(?,?,?,?)
          ON CONFLICT(name) DO UPDATE SET checked=excluded.checked,
          success=coalesce(excluded.success,updates.success), problem=excluded.problem""",
            (name, stamp, stamp if error is None else None, type(error).__name__ if error else None),
        )


def status():
    with reader() as db:
        return {r["name"]: dict(r) for r in db.execute("SELECT * FROM updates")}


def progress(name, done, total, *, phase="running", start=None, eta=None):
    put(
        "job:" + name,
        {
            "phase": phase,
            "done": done,
            "total": total,
            "at": int(time.time()),
            "started": start,
            "eta": eta,
        },
    )
