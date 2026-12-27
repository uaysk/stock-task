"""OpenDART exchange feed. Only the collector receives the credential."""

import io
import json
import os
import re
import threading
import time
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import requests
from lxml.etree import LxmlError

from . import credentials, kind
from .sources import Gate, read_body
from .store import database, encode, log, now, put, read, reader

gate = Gate(0.20)
primary = threading.Event()
sessions = threading.local()
INTERVAL = 1800
MAX_SIZE = 8 * 1024 * 1024


class FeedError(Exception):
    pass


def download(key, endpoint, **params):
    gate.wait()
    # Resolve after throttling so even queued downloads see the latest committed key.
    if callable(key):
        key = key()
    # Never propagate requests exceptions, URLs, or upstream error bodies containing credentials.
    try:
        if not hasattr(sessions, "client"):
            sessions.client = requests.Session()
        with sessions.client.get(
            "https://opendart.fss.or.kr/api/" + endpoint,
            params={"crtfc_key": key, **params},
            timeout=(4, 12),
            allow_redirects=False,
            stream=True,
        ) as response:
            if response.status_code != 200:
                raise FeedError("OpenDART에 연결하지 못했어요.")
            try:
                return read_body(response, MAX_SIZE)
            except ValueError:
                raise FeedError("공시 응답 크기를 확인해 주세요.") from None
    except requests.RequestException:
        raise FeedError("OpenDART 응답이 지연되고 있어요.") from None


def listing(key, start, end, page):
    try:
        data = json.loads(
            download(
                key,
                "list.json",
                bgn_de=start,
                end_de=end,
                pblntf_ty="I",
                last_reprt_at="Y",
                page_count=100,
                page_no=page,
            )
        )
    except ValueError:
        raise FeedError("OpenDART 응답을 확인할 수 없어요.") from None
    if not isinstance(data, dict):
        raise FeedError("OpenDART 응답을 확인할 수 없어요.")
    status = data.get("status")
    if status == "013":
        return [], 0
    if status != "000":
        raise FeedError(
            {
                "010": "등록되지 않은 인증키예요.",
                "011": "사용이 중지된 인증키예요.",
                "012": "OpenDART에서 서버 IP를 허용해 주세요.",
                "020": "OpenDART 요청 한도에 도달했어요.",
                "901": "인증키 유효기간이 만료됐어요.",
            }.get(status, "OpenDART 인증 또는 조회에 실패했어요.")
        )
    return data["list"], int(data["total_page"])


def public_status():
    return read("dart_status", {"message": "OpenDART 공시 확인 대기 중"})


def parse_document(raw, category):
    if not raw.startswith(b"PK"):
        if re.search(rb"<status>\s*020\s*</status>", raw):
            raise FeedError("OpenDART 요청 한도에 도달했어요.")
        raise ValueError("no document")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        files = [f for f in archive.infolist() if f.filename.lower().endswith(".xml")]
        if not files or len(archive.filelist) > 128 or sum(f.file_size for f in files) > MAX_SIZE:
            raise ValueError("unexpected archive")
        for f in sorted(files, key=lambda f: -f.file_size):
            # DART's table cells include typed TE and TU elements.
            xml = re.sub(rb"<(/?)(?:TE|TU)(?=[\s>])", rb"<\1TD", archive.read(f), flags=re.IGNORECASE)
            try:
                return kind.parse_report(xml, category)
            except (LxmlError, ValueError):
                continue
    raise ValueError("unrecognized document")


TITLES = {re.sub(r"[^가-힣]", "", title): category for category, title in kind.REPORTS.items()}
PENDING = """SELECT receipt,day FROM filings
 WHERE payload IS NULL AND receipt NOT IN (SELECT receipt FROM kind_fallback)"""


def normalize(name):
    return re.sub(r"\s+", "", name or "")


def candidate(receipt):
    # The ninth digit distinguishes exchange markets in DART. This only
    # locates a candidate. Never issue an HTTP request with a derived ID.
    if re.fullmatch(r"[0-9]{8}[689][0-9]{5}", receipt):
        return receipt[:8] + "0" + receipt[9:]
    return None


def matches(row, receipt, event, names):
    return bool(
        row
        and row["receipt"] == candidate(receipt)
        and row["day"].replace("-", "") == receipt[:8]
        and row["kind"] == event["kind"]
        and (
            (row["code"] == event["code"])
            if row["code"]
            else normalize(row["issuer"]) in names.get(event["code"], set())
        )
    )


def usable(event):
    return bool(
        event
        and event.get("date")
        and (event["kind"] == "notice" or event.get("amount") or event.get("special"))
    )


def commit_batch(items):
    """Assign each verified DART document to exactly one pending exchange receipt."""
    if not items:
        return
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        last = db.execute("SELECT coalesce(max(created),0) FROM filings").fetchone()[0]
        stamp = max(last + 1, time.time_ns())
        for uid, event in items:
            payload = {k: v for k, v in event.items() if k not in ("code", "kind")}
            db.execute(
                """UPDATE filings SET payload=?,code=?,version=?,created=?,error=NULL,
                next_try=0 WHERE receipt=? AND payload IS NULL""",
                (encode(payload), event["code"], event["id"], stamp, uid),
            )
            stamp += 1


def fetch_one(key, item):
    receipt, category, code = item
    try:
        info = parse_document(download(key, "document.xml", rcept_no=receipt), category)
    except (ValueError, zipfile.BadZipFile, RuntimeError, LxmlError):
        return None
    return {**info, "id": "dart-" + receipt, "source": "OpenDART", "code": code, "kind": category}


def identify(item):
    receipt = item.get("rcept_no", "")
    code = (item.get("stock_code") or "").strip()
    title = re.sub(r"^\[(?:기재)?정정\]", "", item.get("report_nm", "").strip())
    category = TITLES.get(re.sub(r"[^가-힣]", "", title))
    if (
        not category
        or not re.fullmatch("[A-Z0-9]{6}", code)
        or not re.fullmatch("[0-9]{14}", receipt)
        or "철" in (item.get("rm") or "")
        or "정" in (item.get("rm") or "")
        or item.get("rcept_dt", receipt[:8]) != receipt[:8]
    ):
        return None
    return receipt, category, code


class Queue:
    def __init__(self):
        with reader() as db:
            self.rows = {
                r["receipt"]: r
                for r in db.execute(
                    "SELECT receipt,day,kind,issuer,code,payload IS NOT NULL AS done FROM filings"
                )
            }
            self.pending = defaultdict(set)
            for uid, day in db.execute(PENDING):
                self.pending[day.replace("-", "")].add(uid)
        self.names = defaultdict(set)
        for s in read("prices", {}).get("stocks", []):
            self.names[s["code"]].add(normalize(s["name"]))
        for code, firm in read("listings", {}).items():
            self.names[code].add(normalize(firm.get("corp")))
        self.extra = read("opendart", {})
        self.seen = set()
        self.reuse()

    def reuse(self):
        # Reconcile the previous release's documents before starting any network work.
        batch = []
        for receipt, event in list(self.extra.items()):
            uid = candidate(receipt)
            row = self.rows.get(uid)
            if matches(row, receipt, event, self.names) and usable(event):
                if not row["done"]:
                    batch.append((uid, event))
                self.pending[receipt[:8]].discard(uid)
                del self.extra[receipt]
                self.seen.add(receipt)
        commit_batch(batch)
        put("opendart", self.extra)

    def send_to_kind(self, days):
        # Mark only after the last page. Cancellation, quota errors and
        # failed list calls leave the unexamined part resumable.
        ids = [(uid, int(time.time())) for day in days for uid in self.pending.pop(day, set())]
        if ids:
            with database() as db:
                db.executemany("INSERT OR IGNORE INTO kind_fallback VALUES(?,?)", ids)

    def page(self, key, rows, pool, stop, recent):
        tasks = {}
        for item in rows:
            identified = identify(item)
            if not identified:
                continue
            receipt, category, code = identified
            if receipt in self.seen or receipt in self.extra:
                continue
            uid = candidate(receipt)
            row = self.rows.get(uid)
            if row:
                if row["done"] or not matches(row, receipt, {"kind": category, "code": code}, self.names):
                    continue
                if uid not in self.pending.get(receipt[:8], set()):
                    continue
            elif not recent:
                continue
            self.seen.add(receipt)
            tasks[receipt] = (uid if row else None, identified)
        jobs = list(tasks.values())
        for i in range(0, len(jobs), 8):
            if stop.is_set():
                return
            group = jobs[i : i + 8]
            batch = []
            changed = False
            results = pool.map(lambda job: fetch_one(key, job[1]), group)
            for (uid, (receipt, _, _)), event in zip(group, results):
                if not usable(event):
                    continue
                if uid:
                    batch.append((uid, event))
                    self.pending[receipt[:8]].discard(uid)
                else:
                    # An exchange listing may arrive after DART. Publish it
                    # immediately; the next pass will reconcile the receipt.
                    self.extra[receipt] = event
                    changed = True
            commit_batch(batch)
            if changed:
                put("opendart", self.extra)


def scan(queue, key, start, end, pool, stop, recent=False):
    page = 1
    while not stop.is_set():
        rows, pages = listing(key, start, end, page)
        if recent:
            put(
                "dart_status",
                {"message": f"OpenDART 최근 공시 {page} / {max(1, pages)}쪽 확인 중", "running": True},
            )
        queue.page(key, rows, pool, stop, recent)
        if stop.is_set():
            return
        if page >= pages or (not recent and not queue.pending.get(start)):
            queue.send_to_kind([day for day in queue.pending if start <= day <= end])
            return
        if page >= 300:
            raise FeedError("OpenDART 목록 범위를 확인하고 있어요.")
        page += 1


def collect(key, stop, *, recent=True):
    today = now().date()
    end = today.strftime("%Y%m%d")
    start = (today - timedelta(days=2 if read("dart_scan") == end else 29)).strftime("%Y%m%d")
    queue = Queue()
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="dart") as pool:
        if recent:
            scan(queue, key, start, end, pool, stop, True)
            if stop.is_set():
                return
            put("dart_scan", end)
        # Query only dates where KIND's index still lists unfilled documents.
        # Dense filing days reduce the number of list requests per dividend.
        days = sorted(
            (d for d, ids in queue.pending.items() if ids),
            key=lambda d: (len(queue.pending[d]), d),
            reverse=True,
        )
        for day in days:
            if stop.is_set():
                return
            put(
                "dart_status",
                {
                    "message": f"OpenDART 과거 공시 · {day[:4]}.{day[4:6]}.{day[6:]} 접수분 확인 중",
                    "running": True,
                },
            )
            scan(queue, key, day, day, pool, stop)
    if not stop.is_set():
        put(
            "dart_status",
            {"message": f"OpenDART {now():%m.%d %H:%M} 확인 · 미확인 원문은 KIND에서 보완합니다."},
        )


def validate_key(key):
    today = now().date()
    try:
        rows, _ = listing(key, (today - timedelta(days=6)).strftime("%Y%m%d"), today.strftime("%Y%m%d"), 1)
        return isinstance(rows, list)
    except (FeedError, KeyError, TypeError, ValueError):
        return False


def wait_for_refresh(stop, changed, seconds):
    deadline = time.monotonic() + seconds
    while not stop.is_set() and not changed.is_set():
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        stop.wait(min(1, remaining))


def run(stop):
    key = os.environ.get("OPENDART_API", "").strip()
    wrapping_key = os.environ.get("STOCK_KEYRING")
    changed = threading.Event()
    if wrapping_key:
        try:
            vault = credentials.Vault(key, wrapping_key, validate_key)
        except (credentials.InvalidToken, ValueError):
            primary.clear()
            put("dart_status", {"message": "OpenDART 저장 키 확인 필요 · KIND에서 확인합니다."})
            stop.wait()
            return
        key = vault.current
        changed = vault.changed
        threading.Thread(target=credentials.serve, args=(vault, stop), name="rotation", daemon=True).start()
        if not credentials.valid(vault.current()):
            primary.clear()
            put("dart_status", {"message": "OpenDART 미연결 · KIND에서 확인합니다."})
            while not stop.is_set() and not changed.is_set():
                changed.wait(1)
    elif not credentials.valid(key):
        primary.clear()
        put("dart_status", {"message": "OpenDART 미연결 · KIND에서 확인합니다."})
        stop.wait()
        return
    next_scan = 0
    while not stop.is_set():
        try:
            if changed.is_set():
                changed.clear()
                next_scan = 0
            primary.set()
            if time.monotonic() >= next_scan:
                next_scan = time.monotonic() + INTERVAL
                collect(key, stop)
            else:
                with reader() as db:
                    needs_scan = db.execute(PENDING + " LIMIT 1").fetchone()
                if needs_scan:
                    collect(key, stop, recent=False)
            wait_for_refresh(stop, changed, 10)
            continue
        except FeedError as exc:
            message = str(exc)
        except Exception as exc:  # noqa: BLE001 - keep keys and query strings out of logs
            message = "OpenDART 응답 지연"
            log.warning("OpenDART deferred (%s)", type(exc).__name__)
        primary.clear()
        put("dart_status", {"message": message + " · KIND에서 계속 확인합니다."})
        next_scan = 0
        wait_for_refresh(stop, changed, INTERVAL)
