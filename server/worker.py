"""Background collector process. API responses never wait for an upstream refresh."""

import fcntl
import logging
import os
import signal
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from . import calendar_feed, catalog, dart, kind, market, opendart
from .sources import Backoff, Client, Gate
from .store import DATA, checked, heartbeat_file, init, log, now, progress, read, status

stop = threading.Event()


def interval(name):
    local = now()
    busy = local.weekday() < 5 and 8 <= local.hour < 17
    return {
        "prices": 600 if busy else 10800,
        "indices": 120 if busy else 10800,
        "months": 86400,
        "upcoming": 21600,
        "listings": 86400,
        "financials": 21600,
        "disclosures": 1800 if busy else 7200,
    }[name]


def refresh(name, fn):
    startup = True
    while not stop.is_set():
        last = status().get(name, {}).get("success", 0) or 0
        remaining = last + interval(name) - time.time()
        refresh_on_start = startup and name in {"prices", "indices"} and time.time() - last >= 600
        startup = False
        if remaining > 0 and not refresh_on_start:
            stop.wait(min(60, remaining))
            continue
        started = int(time.time())
        progress(name, 0, 1, start=started)
        try:
            fn()
            progress(name, 1, 1, phase="ready", start=started, eta=0)
        except Backoff as exc:
            checked(name, exc)
            progress(name, 0, 1, phase="backoff", eta=max(0, exc.until - int(time.time())))
            stop.wait(max(1, exc.until - time.time()))
        except Exception as exc:  # noqa: BLE001 - isolate a failing source from the other feeds.
            checked(name, exc)
            progress(name, 0, 1, phase="failed")
            log.exception("Keeping verified %s snapshot", name)
            stop.wait(min(600, interval(name)))


def reports(gate):
    while not stop.is_set():
        try:
            count = kind.drain(
                gate, workers=3, limit=24, cancel=stop, fallback_only=opendart.primary.is_set()
            )
            if count:
                log.info("Dividend queue: %d processed", count)
            else:
                stop.wait(4)
        except Backoff as exc:
            stop.wait(max(1, exc.until - time.time()))
        except Exception:  # noqa: BLE001 - the queue must survive errors in individual batches.
            log.exception("Disclosure batch suspended")
            stop.wait(300)


def collect():
    catalog.migrate_accounts()
    if os.getenv("OPENDART_API"):
        opendart.primary.set()
    gate = Gate(float(os.environ.get("KIND_GAP", "1.15")), "kind")
    gate.until = read("backoff:kind", 0)
    sources = {
        "months": calendar_feed.monthly,
        "upcoming": calendar_feed.refresh_upcoming,
        "prices": market.prices,
        "indices": market.indices,
        "listings": lambda: market.listings(Client(gate=gate)),
        "financials": dart.financials,
        "disclosures": lambda: kind.discover(Client(gate=gate)),
    }
    with ThreadPoolExecutor(max_workers=len(sources) + 2, thread_name_prefix="feed") as pool:
        jobs = [pool.submit(refresh, name, fn) for name, fn in sources.items()]
        jobs.append(pool.submit(reports, gate))
        jobs.append(pool.submit(opendart.run, stop))
        while not stop.wait(15):
            if any(job.done() for job in jobs):
                stop.set()
                raise RuntimeError("Collector task exited")
            heartbeat_file().touch()


def acquire(lock):
    """The old and new Pod may serve reads together, but only one may collect."""
    while not stop.is_set():
        heartbeat_file().touch()
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            stop.wait(3)
    return False


def run():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    init()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    with (DATA / "collector.lock").open("a") as lock:
        if acquire(lock):
            log.info("Collector active")
            collect()


if __name__ == "__main__":
    run()
