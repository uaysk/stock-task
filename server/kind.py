"""Retrieve public KRX KIND notices and follow the viewer's final document links."""

import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from lxml import html
from lxml.etree import LxmlError
from requests import RequestException

from .sources import KIND, Backoff, Client, Gate, number
from .store import checked, database, encode, init, log, now, read, reader, status

DETAILS = KIND + "/disclosure/details.do"
MAIN = DETAILS + "?method=searchDetailsMain"
VIEWER = KIND + "/common/disclsviewer.do"
REPORTS = {
    "decision": "현금ㆍ현물배당결정",
    "notice": "현금ㆍ현물배당을위한주주명부폐쇄(기준일)결정",
}
DAY = re.compile(r"(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})")
RECEIPT = re.compile(r"openDisclsViewer\('([0-9]{14})'")
DOC_PATH = re.compile(
    r"https://kind\.krx\.co\.kr/external/(\d{4})/(\d\d)/(\d\d)/(\d{6})/(\d{14})/[\w.-]+\.htm"
)


def parse_date(raw):
    match = DAY.search(raw)
    if match:
        try:
            return date(*map(int, match.groups())).isoformat()
        except ValueError:
            pass
    return None


def text(el):
    return " ".join(el.text_content().split())


def parse_list(page):
    root = html.fromstring(page.decode())
    totals = root.xpath('//section[contains(@class,"paging-group")]//em/text()')
    if not totals:
        raise ValueError("Missing KIND result count")
    total = int(totals[0].replace(",", ""))
    results = []
    rows = root.xpath('//table//tbody/tr[td/a[@href="#viewer"]]')
    for row in rows:
        link = row.xpath('./td/a[@href="#viewer"]')[0]
        title = text(link)
        # Subsidiary decisions are filed under the holding company and must not
        # be assigned to that company's shareholders.
        if "자회사" in title or "종속회사" in title or "타법인" in title:
            continue
        issuer = row.xpath('./td/a[@id="companysum"]')
        if not issuer:
            continue
        receipt = RECEIPT.search(link.get("onclick", ""))[1]
        day = parse_date(text(row.xpath("./td")[1]))
        if not day:
            raise ValueError("Missing receipt date")
        results.append((receipt, day, text(issuer[0])))
    if total and not rows:
        raise ValueError("Missing KIND rows")
    return total, len(rows), results


def discover(client, full=False):
    today = now().date()
    last = status().get("disclosures", {}).get("success")
    form = html.fromstring(client.get(MAIN).decode()).xpath('//form[@id="searchForm"]')[0]
    params = dict(form.form_values())
    params.update(
        method="searchDetailsSub",
        currentPageSize=100,
        forward="details_sub",
        marketType="",
        orderMode="1",
        orderStat="D",
        toDate=today.isoformat(),
    )
    for kind, title in REPORTS.items():
        if not last or full:
            # At least two years of decisions for trailing cash yields. Pending
            # dates have a shorter window so old unconfirmed dates don't linger.
            start = today - timedelta(days=750 if kind == "decision" else 150)
        else:
            days = min(750, max(8, int((time.time() - last) / 86400) + 3))
            start = today - timedelta(days=days)
        params.update(fromDate=start.isoformat(), reportNm=title, reportNmTemp=title)
        count = 0
        for index in range(1, 151):
            params["pageIndex"] = index
            page = client.get(
                DETAILS, data=params, headers={"Referer": MAIN, "X-Requested-With": "XMLHttpRequest"}
            )
            total, nrows, rows = parse_list(page)
            if (not last or full) and kind == "decision" and total < 1000:
                raise ValueError("Unexpectedly few KIND decisions")
            with database() as db:
                db.executemany(
                    "INSERT OR IGNORE INTO filings(receipt,day,kind,issuer) VALUES(?,?,?,?)",
                    [(uid, day, kind, name) for uid, day, name in rows],
                )
                count += db.total_changes
            if index * 100 >= total:
                break
            if nrows != 100:
                raise ValueError("Incomplete KIND page")
        else:
            raise ValueError("Too many KIND pages")
        log.info("%s %s: %d search hits, %d new primary reports", kind, start, total, count)
    checked("disclosures")


def parse_viewer(raw):
    root = html.fromstring(raw.decode())
    heading = text(root.xpath("//header/h1")[0])
    code = re.search(r"\(([A-Z0-9]{6})\)\s*$", heading)
    versions = root.xpath('//select[@id="mainDoc"]/option[contains(@value,"|")]')
    current = [x for x in versions if x.get("value").endswith("|Y")]
    if not code or not versions or len(current) != 1:
        raise ValueError("Invalid KIND viewer header or versions")
    latest = current[0].get("value").split("|")[0]
    first = versions[0].get("value").split("|")[0]
    if not all(re.fullmatch(r"\d{14}", doc) for doc in (latest, first)):
        raise ValueError("Unexpected KIND document number")
    return code[1], first, latest, text(current[0])


def parse_report(raw, kind):
    try:
        doc = raw.decode()
    except UnicodeDecodeError:
        doc = raw.decode("cp949", "replace")
    root = html.fromstring(doc)
    rows = [[text(cell) for cell in row.xpath("./td | ./th")] for row in root.xpath("//tr")]
    cells = [[re.sub(r"\s+", "", c) for c in row] for row in rows if len(row) >= 2]

    def value(label):
        for row in reversed(cells):
            if re.fullmatch(r"(?:\d+\.)?" + label, row[0]):
                return row[-1]
        return ""

    if kind == "notice":
        day = parse_date(value("기준일")) or parse_date(value(r"주주명부폐쇄\(기준일\)"))
        if not day and not any("주주명부폐쇄" in r[0] for r in cells):
            raise ValueError("Unknown record date document")
        return {"date": day, "amount": None, "category": "기준일 공시"} if day else {}

    category = value("배당구분")
    method = value("배당종류")
    if not category or not method:
        raise ValueError("Unknown dividend document")
    day = parse_date(value("배당기준일"))
    pay = parse_date(value("배당금지급예정일자?"))
    # Only parse the numbered section. Do not use pre-correction amounts
    # that appear in the introductory amendment table or in free text.
    amount = rate = None
    special = {}
    for i, row in enumerate(cells):
        if re.fullmatch(r"3\.1주당배당금\(원\)", row[0]) and "보통" in row[1]:
            amount = number(row[-1])
        if re.fullmatch(r"4\.시가배당[율률]\(%\)", row[0]) and "보통" in row[1]:
            rate = number(row[-1])
        if row[0] == "종류주식명" and len(row) >= 4:
            for item in cells[i + 1 :]:
                if len(item) < 4:
                    break
                if number(item[2]) and item[0] not in ("-", ""):
                    special[item[0]] = [number(item[2]), number(item[3])]
    return {
        "date": day,
        "amount": amount,
        "rate": rate,
        "category": category,
        "method": method,
        "payment": pay,
        "special": special,
    }


def fetch(client, receipt, kind):
    ref = VIEWER + "?method=search&acptno=" + receipt
    code, version, latest, title = parse_viewer(client.get(ref))
    with database() as db:
        previous = db.execute(
            "SELECT payload FROM filings WHERE latest=? AND payload IS NOT NULL LIMIT 1", (latest,)
        ).fetchone()
    if previous:
        return code, version, latest, json.loads(previous[0])
    pointer = client.get(
        VIEWER, params={"method": "searchContents", "docNo": latest}, headers={"Referer": ref}
    )
    path = DOC_PATH.search(pointer.decode(errors="ignore"))
    if not path or path[5] != latest:
        raise ValueError("Missing KIND report URL")
    actual = "".join(path.groups()[:4])
    payload = (
        {}
        if "철회" in title or "취소" in title
        else parse_report(client.get(path[0], headers={"Referer": ref}), kind)
    )
    payload["id"] = actual
    return code, version, latest, payload


def process_filing(client, row):
    uid = row["receipt"]
    with reader() as db:
        if not db.execute("SELECT 1 FROM filings WHERE receipt=? AND payload IS NULL", (uid,)).fetchone():
            return False
    try:
        code, version, latest, payload = fetch(client, uid, row["kind"])
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            last = db.execute("SELECT coalesce(max(created),0) FROM filings").fetchone()[0]
            db.execute(
                """UPDATE filings SET code=?, version=?, latest=?, payload=?,
              error=NULL, created=? WHERE receipt=? AND payload IS NULL""",
                (code, version, latest, encode(payload), max(time.time_ns(), last + 1), uid),
            )
        return True
    except Backoff:
        raise
    except (RequestException, LxmlError, ValueError, TypeError, LookupError) as exc:
        log.warning("KIND %s: %s %s", uid, type(exc).__name__, str(exc)[:110])
        retry = min(86400, 300 * 2 ** min(row["tries"], 9))
        with database() as db:
            db.execute(
                "UPDATE filings SET tries=tries+1, next_try=?, error=? WHERE receipt=? AND payload IS NULL",
                (int(time.time()) + retry, type(exc).__name__, uid),
            )
        return False


def drain(gate, workers=3, limit=60, cancel=None, fallback_only=False):
    """Use independent sessions and a shared rate limit. Resume at the first unprocessed document."""
    sql = "SELECT * FROM filings WHERE payload IS NULL AND next_try<=?"
    if fallback_only:
        sql += " AND receipt IN (SELECT receipt FROM kind_fallback)"
    with reader() as db:
        pending = list(db.execute(sql + " ORDER BY day DESC, receipt DESC", (time.time(),)))
    if not pending:
        return 0
    quotes = read("prices", {}).get("stocks", [])
    directory = read("listings", {})
    ranked = {directory.get(q["code"], {}).get("corp", q["name"]): i for i, q in enumerate(quotes[:80])}
    pending.sort(
        key=lambda r: (
            r["tries"] > 0,
            r["issuer"] not in ranked,
            r["kind"] != "decision",
            ranked.get(r["issuer"], 99),
        )
    )
    clients = [Client(gate=gate) for _ in range(workers)]
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="kind") as pool:
        failed = 0
        for pos in range(0, min(len(pending), limit), workers):
            if cancel is not None and cancel.is_set():
                return pos
            results = [
                pool.submit(process_filing, c, r)
                for c, r in zip(clients, pending[pos : min(pos + workers, limit)])
            ]
            for task in results:
                failed = 0 if task.result() else failed + 1
            if failed >= 5:
                raise RuntimeError("KIND paused after repeated failures")
    return min(len(pending), limit)


if __name__ == "__main__":
    import sys

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    init()
    gate = Gate(1.15, "kind")
    gate.until = read("backoff:kind", 0)
    if "--resume" not in sys.argv:
        discover(Client(gate=gate), full=True)
    while count := drain(gate):
        log.info("Processed %d filings", count)
