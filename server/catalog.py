"""Join exchange identifiers and build a consistent view of a verified snapshot."""

import json
import re
import time
from collections import defaultdict
from datetime import date, timedelta
from itertools import pairwise

from .dart import serial
from .store import database, encode, last_heartbeat, now, read, reader

SOURCES = ("prices", "indices", "listings", "financials", "disclosures", "months", "upcoming")


def elapsed_eta(times, remaining, stamp, retry_at=0):
    if not remaining:
        return 0
    if len(times) < 3:
        return None
    # Exclude outages and requested cooldowns from the measured processing
    # speed. Count the current wait only once, as a separate duration.
    gaps = [a - b for a, b in pairwise(times) if 0 <= a - b < 120]
    if len(gaps) < 2 or (not retry_at and stamp - times[0] > 180):
        return None
    pace = max(sum(gaps) / len(gaps), 3.45)
    return max(1, round(pace * remaining + max(0, retry_at - stamp)))


def combined_eta(times, pending, fallback, stamp, retry_at):
    """Two queues drain concurrently. Ignore bursts from the one-time cache migration."""
    if not pending:
        return 0
    if len(times) < 3 or stamp - times[0] > 180:
        return None
    elapsed = 0
    count = 0
    for a, b in pairwise(times):
        if a - b >= 120:
            break
        elapsed += a - b
        count += 1
    if elapsed < 5:
        return None
    rate = max(0.2, elapsed / count)
    kind_time = (fallback * 3.45 + max(0, retry_at - stamp)) if fallback else 0
    return round(max(1, rate * pending, kind_time))


def job_status():
    stamp = int(time.time())
    with reader() as db:
        total, pending, errors, retry = db.execute("""SELECT
            (SELECT count(*) FROM filings),
            (SELECT count(*) FROM filings WHERE payload IS NULL),
            (SELECT count(*) FROM filings WHERE error IS NOT NULL),
            (SELECT min(next_try) FROM filings WHERE payload IS NULL)""").fetchone()
        done = total - pending
        dart_done = db.execute(
            "SELECT count(*) FROM filings WHERE version GLOB 'dart-*' AND payload IS NOT NULL"
        ).fetchone()[0]
        fallback = db.execute("""SELECT count(*) FROM kind_fallback k JOIN filings f USING(receipt)
            WHERE f.payload IS NULL""").fetchone()[0]
        times = [
            x[0] / 1e9
            for x in db.execute(
                "SELECT created FROM filings WHERE created IS NOT NULL ORDER BY created DESC LIMIT 120"
            )
        ]
        progress = {
            k: json.loads(v)
            for k, v in db.execute(
                "SELECT name,content FROM snapshots WHERE name GLOB 'job:*' OR name IN ('backoff:kind','dart_status')"
            )
        }
        checks = {r["name"]: dict(r) for r in db.execute("SELECT * FROM updates")}
        token = _revision(db)
    retry = max(retry or 0, progress.get("backoff:kind", 0))
    scanning = progress.get("dart_status", {}).get("running") and pending > fallback
    waiting = bool(retry and retry > stamp and done < total)
    if scanning:
        eta = combined_eta(times, pending, fallback, stamp, retry)
        waiting = False
    else:
        eta = elapsed_eta(times, pending, stamp, retry if waiting else 0)
    phase = (
        "ready"
        if done == total and total
        else "backoff"
        if waiting
        else "delayed"
        if times and stamp - times[0] > 180
        else "running"
        if total
        else "discover"
    )
    jobs = {}
    for name in SOURCES:
        record = checks.get(name, {})
        saved = record.get("success")
        task = progress.get("job:" + name, {})
        jobs[name] = {
            "updated": saved,
            "checked": record.get("checked"),
            "phase": task.get("phase")
            or ("failed" if record.get("problem") else "ready" if saved else "pending"),
            "done": task.get("done", 0),
            "total": task.get("total", 0),
            "eta": task.get("eta"),
        }
        if jobs[name]["phase"] == "backoff" and task.get("eta"):
            end = task.get("at", stamp) + task["eta"]
            jobs[name]["retryAt"] = end
            jobs[name]["eta"] = max(0, end - stamp)
        if jobs[name]["phase"] == "running" and stamp - task.get("at", 0) > 240:
            jobs[name]["phase"] = "delayed"
    jobs["filings"] = {
        "phase": phase,
        "total": total,
        "done": done,
        "failed": errors,
        "opendart": dart_done,
        "kind": done - dart_done,
        "fallback": fallback,
        "eta": eta,
        "updated": int(times[0]) if times else None,
        "retryAt": retry if waiting else None,
    }
    heartbeat = last_heartbeat()
    return {"jobs": jobs, "time": stamp, "heartbeat": heartbeat, "revision": version_text(token)}


def fundamentals(finance):
    out = {
        "_ttm": None,
        "_equity": None,
        "roe": None,
        "op": None,
        "net": None,
        "yoy": None,
        "annualRatio": None,
        "report": None,
    }
    qs = finance.get("quarters", [])
    if not qs:
        return out
    last = qs[-1]
    out.update(report=last["date"], net=last.get("net"), op=last.get("op"))
    equity = last.get("equity")
    if equity and equity > 0:
        out["_equity"] = equity
    comparable = {serial(q["date"]): q for q in qs if q["scope"] == last["scope"]}
    end = serial(last["date"])
    prev = comparable.get(end - 12, {})
    if prev.get("net") and out["net"] is not None:
        out["yoy"] = round((out["net"] - prev["net"]) / abs(prev["net"]) * 100, 2)
    # Compare current fiscal-year net income to the previous full year,
    # only when every quarter can be reconciled to the same accounting scope.
    pos = last["quarter"]
    prior_year = next(
        (
            y
            for y in reversed(finance.get("years", []))
            if y["scope"] == last["scope"] and serial(y["date"]) == end - 3 * pos
        ),
        {},
    )
    ytd = [comparable.get(end - n * 3, {}) for n in range(pos)]
    if prior_year.get("net") and all(
        q.get("quarter") == pos - i and q.get("net") is not None for i, q in enumerate(ytd)
    ):
        out["annualRatio"] = round(sum(q["net"] for q in ytd) / prior_year["net"] * 100, 2)
    trailing = [comparable.get(end - n * 3, {}).get("net") for n in range(4)]
    if None not in trailing:
        profit = sum(trailing)
        if profit > 0:
            out["_ttm"] = profit
        if equity and equity > 0 and (prev.get("equity") or 0) > 0:
            out["roe"] = round(profit * 200 / (equity + prev["equity"]), 2)
    return out


def valuation(summary, cap):
    result = summary.copy()
    ttm = result.pop("_ttm")
    equity = result.pop("_equity")
    return {
        **result,
        "per": round(cap / ttm, 3) if cap and ttm else None,
        "pbr": round(cap / equity, 3) if cap and equity else None,
    }


def metrics(finance, cap):
    return valuation(fundamentals(finance), cap)


def publish_accounts(firms):
    """Publish summaries and a byte index into the existing JSON snapshot.

    Keeping one UTF-8 document allows a previous release to read the same
    volume. The web worker uses blobopen to read just one issuer on demand.
    """
    history = bytearray(b"{")
    offsets = []
    summaries = {}
    for code, firm in firms.items():
        if offsets:
            history.extend(b",")
        history.extend(encode(code).encode())
        history.extend(b":")
        record = encode(firm).encode()
        offsets.append((code, len(history), len(record)))
        history.extend(record)
        summaries[code] = fundamentals(firm)
    history.extend(b"}")
    summary = encode(summaries)
    with database() as db:
        db.execute("DELETE FROM account_ranges")
        db.executemany("INSERT INTO account_ranges VALUES(?,?,?)", offsets)
        stamp = time.time_ns()
        db.execute("INSERT OR REPLACE INTO snapshots VALUES('financials',?,?)", (history, stamp))
        db.execute("INSERT OR REPLACE INTO snapshots VALUES('fundamentals',?,?)", (summary, stamp))


def migrate_accounts():
    # Upgrade a populated volume once, including after a rollback during which
    # the older collector published newer financials.
    with reader() as db:
        stale = db.execute("""SELECT 1 FROM snapshots WHERE name='financials' AND
            (saved > coalesce((SELECT saved FROM snapshots WHERE name='fundamentals'), 0)
            OR NOT EXISTS (SELECT 1 FROM account_ranges))""").fetchone()
    if stale:
        publish_accounts(read("financials"))


def account(code):
    with reader() as db:
        # Pin the index and the data to a single read transaction.
        db.execute("BEGIN")
        row = db.execute(
            """SELECT s.rowid,a.offset,a.size FROM account_ranges a
           JOIN snapshots s ON s.name='financials' WHERE a.code=?""",
            (code,),
        ).fetchone()
        if not row:
            return {"quarters": [], "years": []}
        with db.blobopen("snapshots", "content", row[0], readonly=True) as blob:
            blob.seek(row[1])
            return json.loads(blob.read(row[2]))


def primary(code, name, listings):
    if code in listings:
        return code
    common = code[:-1] + "0"
    if "우" in name and common in listings:
        return common
    return None


def share_class(label):
    cleaned = re.sub(r"[\s().-]", "", label)
    match = re.search(r"(?:제)?([1-9]?)(?:종)?우(?:선)?(?:주)?(?:식)?(?:[ABC])?(?:전환)?$", cleaned)
    return int(match[1] or 1) if match else None


def preferred_detail(name, special):
    norm = re.sub(r"\s+", "", name)
    if norm in special:
        return special[norm]
    # Some filers provide only '우선주', '2우선주', etc. Never fall back
    # to the amount paid on common shares or unlisted convertible stock.
    kind = share_class(name)
    candidates = [
        v
        for k, v in special.items()
        if kind and share_class(k) == kind and not any(x in k for x in ("상환", "비상장", "전환우선주"))
    ]
    return candidates[0] if len(candidates) == 1 else None


def dividends(universe, supplement=None):
    by_parent = defaultdict(list)
    for stock in universe:
        by_parent[stock["primary"]].append(stock)
    combined = defaultdict(dict)
    with reader() as db:
        sql = "SELECT code,kind,payload,version FROM filings WHERE payload IS NOT NULL"
        params = tuple(by_parent) if len(by_parent) <= 300 else ()
        if params:
            sql += " AND code IN (" + ",".join("?" * len(params)) + ")"
        rows = db.execute(sql + " ORDER BY receipt DESC", params).fetchall()
    versions = set()
    for row in rows:
        if row["version"] in versions:
            continue
        versions.add(row["version"])
        raw = json.loads(row["payload"])
        day = raw.get("date")
        notice = row["kind"] == "notice"
        if not day and not raw.get("amount") and not raw.get("special"):
            continue
        for stock in by_parent.get(row["code"], []):
            entry = {k: v for k, v in raw.items() if k != "special"}
            if not notice and stock["code"] != row["code"]:
                preferred = preferred_detail(stock["name"], raw.get("special", {}))
                if not preferred:
                    continue
                entry["amount"], entry["rate"] = preferred
            if not notice and not entry.get("amount"):
                continue
            events = combined[stock["code"]]
            key = day or "unknown-" + raw["id"]
            # A cash declaration supersedes a date-only announcement. A
            # revised declaration supersedes the original document.
            if key not in events or (events[key]["amount"] is None and not notice):
                events[key] = entry
    # DART exchange originals supplement missing KIND fields before calendars.
    if supplement is None:
        supplement = calendar_by_issuer()
    for parent, family in by_parent.items():
        for event in supplement.get("dart:" + parent, ()):
            for stock in family:
                entry = {k: v for k, v in event.items() if k not in ("special", "kind", "code")}
                if event["kind"] == "decision" and stock["code"] != parent:
                    preferred = preferred_detail(stock["name"], event.get("special", {}))
                    if not preferred:
                        continue
                    entry["amount"], entry["rate"] = preferred
                events = combined[stock["code"]]
                current = events.get(entry["date"])
                if not current or (entry.get("amount") and not current.get("amount")):
                    events[entry["date"]] = entry
    for code in by_parent:
        for e in supplement.get(code, ()):
            events = combined[code]
            existing = events.get(e["date"])
            if not existing or (e["amount"] and not existing["amount"]):
                events[e["date"]] = e
    return {
        code: sorted(data.values(), key=lambda e: e.get("date") or "", reverse=True)
        for code, data in combined.items()
    }


def calendar_by_issuer():
    entries = defaultdict(list)
    for _, event in sorted(read("opendart", {}).items(), reverse=True):
        entries["dart:" + event["code"]].append(event)
    for event in read("upcoming", []):
        entries[event["code"]].append({**event, "source": "World Money Roadmap"})
    for month in read("months", {}).values():
        for event in month:
            entries[event["code"]].append(event)
    return entries


def amounts(events, price, today):
    after = (date.fromisoformat(today) - timedelta(days=365)).isoformat()
    cash = [
        d["amount"]
        for d in events
        if (d.get("amount") or 0) > 0
        and d.get("method") in ("현금배당", "금전배당")
        and after < (d.get("date") or "") <= today
    ]
    trailing = round(sum(cash), 4) if cash else None
    return {"annual": trailing, "yield": round(trailing / price * 100, 4) if price and trailing else None}


def _revision(db):
    # Stable data and Korean business day invalidate the whole list.
    # Indices and newly completed filings can be delivered independently.
    base, index, filing = db.execute("""SELECT
       coalesce((SELECT max(saved) FROM snapshots INDEXED BY snapshot_clock
         WHERE name IN ('prices','financials','fundamentals','listings','months','upcoming','opendart')),0),
       coalesce((SELECT saved FROM snapshots INDEXED BY snapshot_clock WHERE name='indices'),0),
       coalesce((SELECT max(created) FROM filings),0)""").fetchone()
    return now().date().toordinal(), base, index, filing


def revision():
    with reader() as db:
        return _revision(db)


def version_text(token):
    return ".".join(map(str, token))


def changed_issuers(since, through):
    with reader() as db:
        return {
            r[0]
            for r in db.execute("SELECT code FROM filings WHERE created>? AND created<=?", (since, through))
        }


def catalog():
    today = now().date().isoformat()
    directory = read("listings", {})
    prices = read("prices", {"stocks": [], "date": None})
    summaries = read("fundamentals")
    legacy = {} if summaries is not None else read("financials", {})
    if summaries is None:
        summaries = {code: fundamentals(f) for code, f in legacy.items()}
    empty = fundamentals({})
    universe = []
    caps = defaultdict(int)
    for quote in prices["stocks"]:
        code = primary(quote["code"], quote["name"], directory)
        if code:
            universe.append({**quote, "primary": code})
            caps[code] += quote.get("cap") or 0
    supplement = calendar_by_issuer()
    by_code = dividends(universe, supplement)
    stocks = []
    for stock in universe:
        issuer = stock["primary"]
        firm = directory[issuer]
        events = by_code.get(stock["code"], [])
        stocks.append(
            {
                **stock,
                "corp": firm["corp"],
                "industry": firm["industry"],
                "products": firm["products"],
                **valuation(summaries.get(issuer, empty), caps[issuer]),
                **amounts(events, stock["price"], today),
                "events": events,
            }
        )
    return (
        {"date": prices["date"], "today": today, "indices": read("indices", []), "stocks": stocks},
        legacy,
        directory,
        supplement,
    )
