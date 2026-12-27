"""OpenDART bulk IFRS statements. Only issuer filings in KRW, never forecasts."""

import io
import logging
import re
import time
import zipfile
from collections import defaultdict
from datetime import date
from functools import lru_cache

from .sources import Client, number
from .store import checked, database, encode, init, log, progress, put, read, reader

DART = "https://opendart.fss.or.kr"
MAIN = DART + "/disclosureinfo/fnltt/dwld/main.do"
KEYS = {
    "ifrs-full_Revenue": "sales",
    "dart_OperatingIncomeLoss": "op",
    "ifrs-full_ProfitLossFromOperatingActivities": "op",
    "ifrs-full_ProfitLoss": "net",
    "ifrs-full_Equity": "equity",
}
COLUMNS = ("sales", "op", "net")
FILE = re.compile(r"((20\d\d)_([1-4])Q_(PL|BS))_(\d{14})\.zip")
MAX_ARCHIVE_BYTES = 160_000_000
MAX_ROW_BYTES = 256 * 1024


def statement_lines(stream):
    while line := stream.readline(MAX_ROW_BYTES + 1):
        if len(line) > MAX_ROW_BYTES:
            raise ValueError("DART row exceeds size limit")
        yield line


def statement(raw):
    """Read a single release. Do not mix separate and consolidated accounts."""
    groups = defaultdict(dict)
    with zipfile.ZipFile(io.BytesIO(raw), metadata_encoding="cp949") as archive:
        if len(archive.filelist) > 128 or sum(i.file_size for i in archive.filelist) > MAX_ARCHIVE_BYTES:
            raise ValueError("Unexpectedly large DART archive")
        for item in archive.infolist():
            if not item.filename.lower().endswith(".txt"):
                continue
            scope = "연결" if "연결" in item.filename else "별도"
            with archive.open(item) as stream:
                lines = statement_lines(stream)
                header = next(lines, b"").decode("cp949").strip("\r\n").split("\t")
                idx = [i for i, name in enumerate(header) if name.strip().startswith("당기")]
                if not idx or idx[0] < 12:
                    raise ValueError(f"Missing current-period column in {item.filename}")
                # Only the non-financial PL files have two current-period
                # columns. Banks and insurers report a single cumulative.
                quarter = next((i for i in idx if "3개월" in header[i]), None)
                cumulative = idx[-1]
                for line in lines:
                    if b"[null]" in line:
                        continue
                    parts = line.rstrip(b"\r\n").split(b"\t")
                    if len(parts) <= cumulative or parts[9] != b"KRW":
                        continue
                    key = KEYS.get(parts[10].decode("ascii", "ignore"))
                    if not key:
                        continue
                    code = parts[1].strip(b"[]").decode("ascii", "ignore")
                    if not re.fullmatch(r"[0-9A-Z]{6}", code):
                        continue
                    end = parts[7].decode("ascii", "ignore")
                    if not re.fullmatch(r"20\d\d-\d\d-\d\d", end):
                        continue
                    entry = groups[code].setdefault(scope, {"date": end, "scope": scope})
                    if end != entry["date"]:
                        continue
                    for field, col in ((key, cumulative), ("q" + key, quarter)):
                        if col is None or field in entry:
                            continue
                        value = number(parts[col].decode("ascii", "ignore"))
                        if value is not None:
                            entry[field] = value
    result = {}
    for code, records in groups.items():
        for scope in ("연결", "별도"):
            values = records.get(scope, {})
            if "net" in values or "op" in values or "equity" in values:
                result[code] = values
                break
    return result


@lru_cache(maxsize=256)
def serial(end):
    d = date.fromisoformat(end)
    return d.year * 12 + d.month


def merge(periods):
    return merge_periods((k, periods[k]) for k in sorted(periods))


def merge_periods(ordered):
    """Read chronologically, keeping only adjacent period inputs in memory."""
    firms = {}
    prev_slot = None
    previous, balances = {}, {}
    for key, records in ordered:
        year, period, kind = key.split("_")
        if kind == "BS":
            balances = records
            continue
        pos = int(period[0])
        slot = int(year) * 4 + pos
        for code, row in records.items():
            prior = previous.get(code) if prev_slot == slot - 1 else None
            assets = balances.get(code, {})
            equity = (
                assets.get("equity")
                if (assets.get("date") == row["date"] and assets.get("scope") == row["scope"])
                else None
            )
            base = {"date": row["date"], "scope": row["scope"], "quarter": pos, "equity": equity}
            comparable = (
                prior
                and prior["scope"] == row["scope"]
                and serial(row["date"]) - serial(prior["date"]) == 3
            )
            amounts = {}
            for metric in COLUMNS:
                if "q" + metric in row:
                    amounts[metric] = row["q" + metric]
                elif pos == 1 and metric in row:
                    amounts[metric] = row[metric]
                elif comparable and metric in row and metric in prior:
                    amounts[metric] = row[metric] - prior[metric]
            if not amounts and pos != 4:
                continue
            firm = firms.setdefault(code, {"quarters": [], "years": []})
            if amounts:
                firm["quarters"].append({**base, **amounts})
            if pos == 4:
                firm["years"].append({**base, **{k: row[k] for k in COLUMNS if k in row}})
        previous, prev_slot = records, slot
        balances = {}
    for firm in firms.values():
        for k, limit in (("quarters", 20), ("years", 5)):
            firm[k] = sorted(firm[k], key=lambda item: item["date"])[-limit:]
    return firms


def stored_periods(files):
    import json

    for key in sorted(files):
        with reader() as db:
            row = db.execute(
                "SELECT data FROM statements WHERE period=? AND source=?", (key, files[key])
            ).fetchone()
        if not row:
            raise ValueError("Incomplete DART period " + key)
        yield key, json.loads(row[0])


def releases(raw):
    files = {}
    for m in FILE.finditer(raw.decode()):
        files[m[1]] = m[0]
    # Keep five full reporting years plus YTD. Archives are only re-read
    # when DART publishes a new generation of the corresponding zip.
    periods = sorted({k[:7] for k in files if k.endswith("_PL")})
    if len(periods) < 12:
        raise ValueError("Missing DART periods")
    start = str(int(periods[-1][:4]) - 5)
    return {k: v for k, v in files.items() if k[:4] >= start}


def financials():
    client = Client(0.9)
    client.get(MAIN)
    files = releases(client.get(DART + "/disclosureinfo/fnltt/dwld/list.do", headers={"Referer": MAIN}))
    if len(files) < 32:
        raise ValueError("Incomplete DART archive list")
    with database() as db:
        existing = dict(db.execute("SELECT period, source FROM statements"))
    changed = False
    pending = [k for k in sorted(files, reverse=True) if files[k] != existing.get(k)]
    start = time.time()
    for i, key in enumerate(pending):
        name = files[key]
        progress(
            "financials",
            i,
            len(pending),
            start=int(start),
            eta=round((time.time() - start) / i * (len(pending) - i)) if i else None,
        )
        data = client.get(
            DART + "/cmm/downloadFnlttZip.do", params={"fl_nm": name}, headers={"Referer": MAIN},
            timeout=90, limit=32 * 1024 * 1024,
        )
        result = statement(data)
        if len(result) < 1300:
            raise ValueError(f"Incomplete DART filing set: {name} {len(result)}")
        with database() as db:
            db.execute("INSERT OR REPLACE INTO statements VALUES (?,?,?)", (key, name, encode(result)))
        log.info("%s %d entities", name, len(result))
        changed = True
    if changed or read("releases", {}) != files:
        firms = merge_periods(stored_periods(files))
        from .catalog import publish_accounts

        publish_accounts(firms)
        put("releases", files)
        log.info("Published DART statements for %d reporters", len(firms))
    checked("financials")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    init()
    financials()
