"""Public DART-derived calendars to fill gaps while individual KIND documents arrive."""

import logging
import re
import time
from datetime import date

from lxml import html

from .sources import Client, number
from .store import checked, init, log, now, progress, put, read

MONEYDOG = "https://stock.moneydog.co.kr/calendar/"
ROADMAP = "https://worldmoneyroadmap.com/ko/korea-dividends/"


def month_rows(raw, month):
    root = html.fromstring(raw.decode())
    if "배당" not in root.findtext(".//title", ""):
        raise ValueError("Unexpected dividend calendar format")
    for sec in root.xpath('//section[starts-with(@id,"record-")]'):
        day = sec.get("id")[7:]
        if date.fromisoformat(day).isoformat()[:7] != month:
            raise ValueError("Calendar month mismatch")
        for stock in sec.xpath('.//a[starts-with(@href,"/stocks/")]'):
            code = stock.get("href").rsplit("/", 1)[-1]
            sibling = stock.getnext()
            if not re.fullmatch("[0-9A-Z]{6}", code) or sibling is None:
                continue
            amount = number(sibling.text_content().strip().removesuffix("원"))
            if amount and amount > 0:
                yield {
                    "code": code,
                    "amount": amount,
                    "date": day,
                    "id": "month-" + month,
                    "category": "배당 공시",
                    "method": "현금배당",
                    "source": "배당수첩",
                }


def upcoming(raw):
    root = html.fromstring(raw.decode())
    table = root.xpath('//table[.//th[contains(.,"기준일")] and .//th[contains(.,"1주당")]]')
    if not table:
        raise ValueError("Upcoming dividend table not found")
    for row in table[0].xpath(".//tr[td]"):
        cols = {cell.get("data-l"): cell for cell in row.xpath("./td")}
        uid = row.xpath('.//a[starts-with(@href,"https://dart.fss.or.kr/dsaf001/main.do?rcpNo=")]/@href')
        ticker = row.xpath(".//small/text()")
        if not uid or not ticker or "기준일" not in cols:
            continue
        receipt = uid[0].rsplit("=", 1)[-1]
        code = ticker[0].split()[0]
        if not re.fullmatch(r"\d{14}", receipt) or not re.fullmatch("[0-9A-Z]{6}", code):
            continue
        day = date.fromisoformat(cols["기준일"].text_content().strip()).isoformat()
        amount = number(cols["1주당 배당금(원)"].text_content().strip().split("종류주")[0])
        payment = cols["지급 예정일"].text_content().strip()
        yield {
            "code": code,
            "date": day,
            "amount": amount,
            "category": cols["구분"].text_content().strip().split()[0] if amount else "기준일 공시",
            "id": "dart-" + receipt,
            "source": "World Money Roadmap",
            "method": "현금배당" if amount else None,
            "payment": payment if re.fullmatch(r"20\d\d-\d\d-\d\d", payment) else None,
            "rate": number(cols["시가배당률(%)"].text_content()),
        }


def refresh_upcoming():
    rows = list(upcoming(Client().get(ROADMAP)))
    put("upcoming", rows)
    checked("upcoming")
    log.info("%d upcoming record dates from DART calendar", len(rows))


def monthly():
    day = now().date()
    start = time.time()
    client = Client(1.25)
    months = read("months", {})
    for i in range(25):
        y, m = divmod(day.year * 12 + day.month - 1 - i, 12)
        name = f"{y}-{m + 1:02d}"
        if name in months and i > 5:
            continue
        try:
            result = list(month_rows(client.get(MONEYDOG + name), name))
        except Exception:
            if i != 0:
                raise
            continue
        if not result and months.get(name):
            raise ValueError("Calendar lost all previously published rows")
        months[name] = result
        put("months", months)
        progress(
            "months", i + 1, 25, start=int(start), eta=round((time.time() - start) / (i + 1) * (24 - i))
        )
    log.info("%d dates from monthly calendar", sum(map(len, months.values())))
    checked("months")


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor

    logging.basicConfig(level=logging.INFO)
    init()
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(fn) for fn in (monthly, refresh_upcoming)]
        for job in jobs:
            job.result()
    progress("months", 1, 1, phase="ready", eta=0)
