"""Read API and application shell. Cache public responses, never personal notes."""

import gzip
import os
import re
import threading
import time
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_from_directory
from requests import RequestException
from werkzeug.sansio.utils import host_is_trusted

from . import credentials, opendart
from .catalog import account, job_status, revision
from .market import history
from .publication import Publication
from .sources import Backoff, Client, Gate
from .store import encode, init, put, read, reader

DIST = Path(__file__).resolve().parents[1] / "dist"
CLASSIC = Path(__file__).with_name("classic")
PUBLIC_HOST = os.environ.get("STOCK_PUBLIC_HOST", "task-hj.uaysk.com").lower()
CLASSIC_HOST = os.environ.get("STOCK_CLASSIC_HOST", "task-hj2.uaysk.com").lower()
app = Flask(__name__, static_folder=None)
app.json.ensure_ascii = False
# Key rotation is the only operation accepting a request body.
app.config["MAX_CONTENT_LENGTH"] = 512
APP_HOSTS = (PUBLIC_HOST, CLASSIC_HOST, "localhost", "127.0.0.1")
init()
lock = threading.Lock()
cache = {}
chart_gate = Gate(0.3, "charts")
chart_gate.until = read("backoff:charts", 0)
chart_slots = threading.BoundedSemaphore(4)
chart_locks = [threading.Lock() for _ in range(64)]


def snapshot(*, check=False):
    global cache
    if not check and time.monotonic() < cache.get("expires", 0):
        return cache["view"]
    with lock:
        token = revision()
        previous = cache.get("view")
        if not previous or previous.token != token:
            view = Publication(token, previous)
            cache = {"view": view, "expires": time.monotonic() + (8 if view.lookup else 1)}
        else:
            cache["expires"] = time.monotonic() + 8
        return cache["view"]


@app.before_request
def check_host():
    # Kubelet addresses the health probe directly to the Pod IP.
    if request.endpoint != "live" and not host_is_trusted(request.host, APP_HOSTS):
        abort(403)


@app.after_request
def common_headers(r):
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    r.headers["X-Frame-Options"] = "DENY"
    r.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    r.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    if request.host.partition(":")[0].lower() in (PUBLIC_HOST, CLASSIC_HOST):
        r.headers["Strict-Transport-Security"] = "max-age=31536000"
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: https://ssl.pstatic.net; connect-src 'self'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; "
        "frame-src 'none'; worker-src 'none'; script-src-attr 'none'"
    )
    r.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.endpoint == "index" and classic_host():
        r.headers["Content-Security-Policy"] = r.headers["Content-Security-Policy"].replace(
            "connect-src 'self'", "connect-src 'self' https://api.anthropic.com"
        )
    if r.status_code >= 400:
        r.headers["Cache-Control"] = "no-store"
    return r


@app.get("/healthz")
def live():
    with reader() as db:
        db.execute("SELECT 1 FROM snapshots LIMIT 1").fetchone()
    return {"ok": True}


@app.get("/api/status")
def status():
    r = jsonify({**job_status(), "opendart": opendart.public_status()})
    r.cache_control.no_store = True
    return r


@app.post("/api/opendart/rotate")
def rotate_key():
    if os.getenv("STOCK_LOCAL") == "1":
        origins = {"http://127.0.0.1:8381", "http://localhost:8381"}
    else:
        origins = {f"https://{host}" for host in (PUBLIC_HOST, CLASSIC_HOST)}
    origin = request.headers.get("Origin", "")
    if (
        origin not in origins
        or origin.partition("://")[2] != request.host
        or request.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin"
    ):
        abort(403)
    if (
        request.query_string
        or request.mimetype != "application/json"
        or not 0 < (request.content_length or 0) <= request.max_content_length
    ):
        abort(400)
    values = request.get_json(silent=True)
    if not isinstance(values, dict) or values.keys() != {"current", "new"}:
        abort(400)
    status = credentials.request_rotation(values.get("current"), values.get("new"))
    return jsonify(message=credentials.MESSAGES[status]), status, {"Cache-Control": "no-store"}


@app.get("/api/market")
def market():
    view = snapshot(check=True)
    patch = view.delta(request.args.get("since"))
    accepts_gzip = bool(request.accept_encodings["gzip"])
    if patch is not None:
        body = encode(patch).encode()
        compress = accepts_gzip and len(body) > 800
        r = Response(gzip.compress(body, 3) if compress else body, mimetype="application/json")
        r.cache_control.no_store = True
    else:
        compress = accepts_gzip
        etag = view.version + ("-gzip" if compress else "-raw")
        if request.if_none_match.contains_weak(etag):
            r = Response(status=304)
        else:
            r = Response(view.full(compress), mimetype="application/json")
        r.set_etag(etag)
        r.cache_control.no_cache = True
    r.headers["X-Market-Revision"] = view.version
    r.vary.add("Accept-Encoding")
    if compress:
        r.headers["Content-Encoding"] = "gzip"
    return r


def find(code):
    data = snapshot()
    stock = data.lookup.get(code)
    if not stock:
        abort(404)
    return data, stock


@app.get("/api/stocks/<code>")
def company(code):
    data, stock = find(code)
    compressed = bool(request.accept_encodings["gzip"])
    tag = data.version + "-" + code + ("-gzip" if compressed else "-raw")
    if request.if_none_match.contains_weak(tag):
        r = Response(status=304)
    else:
        r = Response(data.detail(stock, compressed), mimetype="application/json")
        if compressed:
            r.headers["Content-Encoding"] = "gzip"
    r.vary.add("Accept-Encoding")
    r.cache_control.no_cache = True
    r.set_etag(tag)
    return r


@app.get("/api/stocks/<code>/chart")
def chart(code):
    _, s = find(code)
    key = "chart:" + code
    cached = read(key, {})

    def response(series):
        r = jsonify(series)
        r.cache_control.max_age = 600
        return r

    def fresh(value):
        return value.get("date") == s["asOf"] and time.time() - value.get("at", 0) < 3600

    if fresh(cached):
        return response(cached["points"])
    if not chart_slots.acquire(timeout=2):
        return (jsonify(cached.get("points", [])), 200 if cached else 503)
    try:
        with chart_locks[hash(code) % len(chart_locks)]:
            cached = read(key, {})
            if fresh(cached):
                return response(cached["points"])
            try:
                points = history(Client(gate=chart_gate), "stock", code)
                if not points:
                    raise ValueError("empty price series")
                put(key, {"date": s["asOf"], "at": int(time.time()), "points": points})
                return response(points)
            except (Backoff, RequestException, ValueError, TypeError, LookupError):
                app.logger.warning("Chart currently unavailable for %s", code)
                return (jsonify(cached.get("points", [])), 200 if cached else 503)
    finally:
        chart_slots.release()


@app.get("/api/classic/accounts")
def accounts():
    codes = request.args.get("codes", "").split(",")
    if len(codes) > 100 or any(not re.fullmatch("[A-Z0-9]{6}", code) for code in codes):
        abort(400)
    data = snapshot()
    result = {}
    for code in dict.fromkeys(codes):
        if stock := data.lookup.get(code):
            issuer = stock["primary"]
            records = data.legacy.get(issuer) or account(issuer)
            result[code] = {
                period: [
                    {k: row.get(k) for k in ("date", "quarter", "net", "op", "equity")}
                    for row in records.get(period, [])
                ]
                for period in ("quarters", "years")
            }
    raw = encode(result).encode()
    compressed = len(raw) > 800 and request.accept_encodings["gzip"]
    r = Response(gzip.compress(raw, 3) if compressed else raw, mimetype="application/json")
    if compressed:
        r.headers["Content-Encoding"] = "gzip"
    r.vary.add("Accept-Encoding")
    r.cache_control.no_cache = True
    return r


def classic_host():
    return request.path == "/classic" or request.host.partition(":")[0].lower() == CLASSIC_HOST


@app.get("/classic/<name>")
def classic_script(name):
    if name not in {"ui.js", "backend.js"}:
        abort(404)
    return send_from_directory(CLASSIC, name, max_age=0)


@app.get("/")
@app.get("/classic")
def index():
    return send_from_directory(CLASSIC if classic_host() else DIST, "index.html", max_age=0)


@app.get("/<path:path>")
def frontend(path):
    if re.fullmatch(r"assets/[A-Za-z0-9_.-]+\.(?:js|css)", path):
        coding = request.accept_encodings.best_match(["br", "gzip", "identity"])
        suffix = {"br": ".br", "gzip": ".gz"}.get(coding)
        if suffix and (DIST / (path + suffix)).is_file():
            mime = "text/css" if path.endswith(".css") else "text/javascript"
            r = send_from_directory(DIST, path + suffix, mimetype=mime, max_age=31536000)
            r.headers["Content-Encoding"] = coding
        else:
            r = send_from_directory(DIST, path, max_age=31536000)
        r.vary.add("Accept-Encoding")
        return r
    if re.fullmatch(r"assets/[A-Za-z0-9_.-]+\.woff2", path):
        return send_from_directory(DIST, path, max_age=31536000)
    if path in {"index.html", "dividend.webp", "logo.svg"}:
        return send_from_directory(DIST, path, max_age=0 if path == "index.html" else 3600)
    abort(404)
