"""KOSPI/KOSDAQ listings and price snapshots, including share classes."""

import json
import logging
import math
import re
import time
from datetime import datetime

from lxml import html

from .sources import KIND, NAVER, Client, number
from .store import checked, init, log, progress, put, read

MARKETS = ("KOSPI", "KOSDAQ")
CODE = re.compile("[A-Z0-9]{6}")


def listings(client=None):
    raw = (client or Client()).get(KIND + "/corpgeneral/corpList.do?method=download&searchType=13")
    root = html.fromstring(raw.decode("cp949"))
    columns = ["".join(c.text_content().split()) for c in root.xpath("//tr/th")]
    companies = {}
    for row in root.xpath("//tr[td]"):
        fields = [" ".join(c.text_content().split()) for c in row.xpath("./td")]
        record = dict(zip(columns, fields))
        code = record.get("종목코드", "")
        if not CODE.fullmatch(code) or record["시장구분"] == "코넥스":
            continue
        companies[code] = {
            k: record[v] if record[v] != "-" else ""
            for k, v in (
                ("corp", "회사명"),
                ("industry", "업종"),
                ("products", "주요제품"),
                ("listed", "상장일"),
                ("region", "지역"),
                ("endMonth", "결산월"),
                ("ceo", "대표자명"),
            )
        }
    if len(companies) < 2000:
        raise ValueError("Incomplete corporate directory")
    put("listings", companies)
    checked("listings")
    log.info("%d KIND listed companies", len(companies))


def quote(entry, market):
    if entry["stockEndType"] != "stock" or not CODE.fullmatch(entry["itemCode"]):
        return None
    price = number(entry.get("closePriceRaw") or entry.get("closePrice"))
    cap = number(entry.get("marketValueRaw"))
    change = number(entry.get("fluctuationsRatio"))
    return {
        "code": entry["itemCode"],
        "name": entry["stockName"],
        "market": market,
        "price": price if price and price > 0 else None,
        "cap": cap,
        "change": change,
        "diff": number(entry.get("compareToPreviousClosePriceRaw")),
        "volume": number(entry.get("accumulatedTradingVolumeRaw")),
        "shares": cap // price if cap and price and cap % price == 0 else None,
        "asOf": entry["localTradedAt"][:10],
        "halted": entry.get("tradableStatus") == "halt"
        or (entry.get("tradeStopType") or {}).get("name") in ("HALT", "STOP", "SUSPENDED"),
    }


def prices():
    client = Client(0.36)
    quotes = {}
    start = time.time()
    pages = 0
    for market in MARKETS:
        url = f"{NAVER}/stocks/marketValue/{market}"
        for page in range(1, 81):
            obj = json.loads(client.get(url, params={"page": page, "pageSize": 100}))
            if obj.get("page") != page or obj.get("stockListCategoryType") != market:
                raise ValueError("Incorrect quote page")
            for entry in obj["stocks"]:
                q = quote(entry, market)
                if q:
                    quotes[q["code"]] = q
            pages += 1
            total = pages + math.ceil(obj["totalCount"] / 100) - page + (19 if market == "KOSPI" else 0)
            progress(
                "prices",
                pages,
                total,
                start=int(start),
                eta=round((time.time() - start) / pages * (total - pages)),
            )
            if page * 100 >= obj["totalCount"]:
                break
            if len(obj["stocks"]) != 100:
                raise ValueError("Truncated market data")
        else:
            raise ValueError("Unexpected page count")

    # Small ranking changes between pages during trading can omit a name.
    # Retain the previous observation briefly, clearly dated, until seen again.
    previous = read("prices", {}).get("stocks", [])
    if len(quotes) < max(2200, 0.96 * len(previous)):
        raise ValueError("Incomplete quote coverage")
    dates = [q["asOf"] for q in quotes.values() if q["price"]]
    if len(dates) < 0.95 * len(quotes):
        raise ValueError("Incomplete price fields")
    as_of = max(dates)
    datetime.fromisoformat(as_of)
    for q in previous:
        if q["code"] not in quotes and q.get("misses", 0) < 2:
            quotes[q["code"]] = {**q, "misses": q.get("misses", 0) + 1}
    stocks = sorted(quotes.values(), key=lambda q: -(q["cap"] or 0))
    put("prices", {"date": as_of, "stocks": stocks})
    checked("prices")
    log.info("%d securities, as of %s", len(stocks), as_of)


def history(client, category, code, days=30):
    if category not in ("index", "stock") or not CODE.fullmatch(code) and code not in MARKETS:
        raise ValueError("Unknown series")
    path = f"{NAVER}/{category}/{code}/price"
    entries = []
    for page in range(1, math.ceil(days / 30) + 1):
        rows = json.loads(client.get(path, params={"page": page, "pageSize": 30}))
        if not isinstance(rows, list):
            raise TypeError("Unexpected price history")
        for row in rows:
            close = number(row["closePrice"])
            if close is not None:
                entries.append([row["localTradedAt"][:10], close])
        if len(rows) < 30:
            break
    return sorted(dict(entries[:days]).items())


def indices():
    client = Client(0.4)
    cards = []
    for code in MARKETS:
        basic = json.loads(client.get(f"{NAVER}/index/{code}/basic"))
        points = dict(history(client, "index", code))
        day = basic["localTradedAt"][:10]
        price = number(basic["closePrice"])
        if not price or len(points) < 10:
            raise ValueError("Incomplete index")
        points[day] = price
        cards.append(
            {
                "code": code,
                "date": day,
                "price": price,
                "status": basic["marketStatus"],
                "diff": number(basic["compareToPreviousClosePrice"]),
                "change": number(basic["fluctuationsRatio"]),
                "history": sorted(points.items())[-30:],
            }
        )
    put("indices", cards)
    checked("indices")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    init()
    prices()
    listings()
    indices()
