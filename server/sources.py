import logging
import re
import threading
import time
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime

import requests

# The public OpenDART download handler chooses a filename encoding by client.
AGENT = "Mozilla/5.0 (compatible; StockHJ/1.0; +https://task-hj.uaysk.com) AppleWebKit/537.36 Chrome/160.0"
KIND = "https://kind.krx.co.kr"
NAVER = "https://m.stock.naver.com/api"


def number(raw):
    text = str(raw).replace(",", "").strip()
    if not re.fullmatch(r"[+-]?[0-9]{1,22}(?:\.[0-9]{1,12})?", text):
        return None
    return float(text) if "." in text else int(text)


def retry_seconds(header):
    if header and header.isdigit():
        return max(1, int(header))
    if header:
        try:
            return max(1, int((parsedate_to_datetime(header) - datetime.now(UTC)).total_seconds()) + 1)
        except (ValueError, TypeError):
            pass
    return 300


class Backoff(Exception):
    def __init__(self, until):
        self.until = until
        super().__init__(f"Upstream requested retry after {until}")


class Gate:
    """One aggregate request budget per origin even when several jobs run in parallel."""

    def __init__(self, gap, name=None):
        self.name = name
        self.gap = gap
        self.mutex = threading.Lock()
        self.next_request = 0
        self.until = 0

    def wait(self):
        with self.mutex:
            if self.until > time.time():
                raise Backoff(self.until)
            time.sleep(max(0, self.next_request - time.monotonic()))
            if self.until > time.time():
                raise Backoff(self.until)
            self.next_request = time.monotonic() + self.gap

    def cooldown(self, delay):
        self.until = max(self.until, int(time.time()) + delay)
        if self.name:
            from .store import put

            put("backoff:" + self.name, self.until)
        logging.getLogger(__name__).warning("Pausing %s for %d seconds", self.name or "feed", delay)


class Client:
    def __init__(self, gap=0.4, gate=None):
        self.s = requests.Session()
        self.s.headers["User-Agent"] = AGENT
        self.gate = gate or Gate(gap)

    def get(self, url, *, timeout=25, **kwargs):
        for attempt in range(3):
            self.gate.wait()
            try:
                r = self.s.request(
                    "POST" if "data" in kwargs else "GET", url, timeout=(7, timeout), **kwargs
                )
                if r.status_code == 429 or (r.status_code == 503 and r.headers.get("Retry-After")):
                    self.gate.cooldown(retry_seconds(r.headers.get("Retry-After")))
                    raise Backoff(self.gate.until)
                r.raise_for_status()
                if not r.content:
                    raise ValueError("Empty response")
                return r.content
            except requests.RequestException as e:
                code = e.response.status_code if e.response is not None else None
                if (code is not None and code < 500) or attempt == 2:
                    raise
                time.sleep(2 ** (attempt + 1))
