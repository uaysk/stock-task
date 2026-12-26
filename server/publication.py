"""Immutable market publications with bounded, versioned dividend updates."""

import gzip
import re
import threading
from collections import OrderedDict, defaultdict

from .catalog import account, amounts, catalog, changed_issuers, dividends, version_text
from .store import encode, read

VERSION = re.compile(r"[0-9]{1,19}(?:\.[0-9]{1,19}){3}")
MAX_SQL_INT = 2**63 - 1


def parent_changes(families, previous, token):
    if previous[:2] != token[:2] or previous[2] > token[2] or previous[3] > token[3]:
        return None
    if previous[3] == token[3]:
        return ()
    issuers = changed_issuers(previous[3], token[3])
    return tuple(code for parent in sorted(issuers) for code in families.get(parent, ()))


class Publication:
    """Readers keep one consistent view even if a later request observes new data."""

    def __init__(self, token, previous=None):
        self.token = token
        self.version = version_text(token)
        self.lock = threading.Lock()
        self.detail_lock = threading.Lock()
        self.details = OrderedDict()
        self.compressed = None
        self.raw = None
        self.previous_token = previous.token if previous else None
        self.changed = parent_changes(previous.families, previous.token, token) if previous else None
        if self.changed is None:
            main, self.legacy, self.directory, self.supplement = catalog()
            self.lookup = {s["code"]: s for s in main.pop("stocks")}
            self.header = main
            self.families = defaultdict(list)
            for code, s in self.lookup.items():
                self.families[s["primary"]].append(code)
        else:
            self.directory, self.legacy = previous.directory, previous.legacy
            self.families, self.supplement = previous.families, previous.supplement
            self.header = previous.header
            self.lookup = previous.lookup
            if token[2] != previous.token[2]:
                self.header = {**previous.header, "indices": read("indices", [])}
            if self.changed:
                self.lookup = previous.lookup.copy()
                affected = [self.lookup[code] for code in self.changed]
                by_code = dividends(affected, self.supplement)
                for s in affected:
                    code = s["code"]
                    events = by_code.get(code, [])
                    self.lookup[code] = {
                        **s,
                        "events": events,
                        **amounts(events, s["price"], self.header["today"]),
                    }

    def detail(self, stock, compressed):
        key = (stock["code"], compressed)
        with self.detail_lock:
            if key in self.details:
                self.details.move_to_end(key)
                return self.details[key]
        issuer = stock["primary"]
        data = {**stock, **self.directory[issuer], **(self.legacy.get(issuer) or account(issuer))}
        raw = encode(data).encode()
        body = gzip.compress(raw, 3) if compressed else raw
        with self.detail_lock:
            self.details[key] = body
            if len(self.details) > 96:
                self.details.popitem(last=False)
        return body

    def full(self, compressed):
        with self.lock:
            if self.raw is None:
                self.raw = encode({**self.header, "stocks": list(self.lookup.values())}).encode()
            if not compressed:
                return self.raw
            if self.compressed is None:
                self.compressed = gzip.compress(self.raw, 4)
            return self.compressed

    def delta(self, since):
        if not since or not VERSION.fullmatch(since):
            return None
        prev = tuple(int(part) for part in since.split("."))
        if max(prev) > MAX_SQL_INT:
            return None
        codes = (
            self.changed if prev == self.previous_token else parent_changes(self.families, prev, self.token)
        )
        if codes is None or len(codes) > 500:
            return None
        payload = {"partial": True, "stocks": [self.lookup[code] for code in codes]}
        if prev[2] != self.token[2]:
            payload["indices"] = self.header["indices"]
        return payload
