"""OpenDART key rotation over the Pod-local socket. Only the collector opens the vault."""

import re
import secrets
import socket
import threading
import time

from cryptography.fernet import Fernet, InvalidToken

from .store import database, heartbeat_file, reader

KEY = re.compile(r"[a-zA-Z0-9]{40}")
MESSAGES = {
    200: "두 사이트에 새 키를 적용했어요. 다음 공시 요청부터 사용합니다.",
    400: "현재 키와 새 키를 각각 40자로 입력해 주세요.",
    403: "현재 사용 중인 인증키를 확인해 주세요.",
    409: "새 인증키가 현재 키와 같아요.",
    422: "OpenDART에서 새 키를 확인하지 못했어요. 키와 허용 IP를 확인해 주세요.",
    429: "잠시 후 다시 시도해 주세요.",
    503: "수집기에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.",
    504: "응답이 지연되고 있어요. 잠시 뒤 적용 여부를 확인해 주세요.",
}


def endpoint():
    return heartbeat_file().with_name("opendart.sock")


def valid(value):
    return isinstance(value, str) and bool(KEY.fullmatch(value))


class Vault:
    def __init__(self, initial, wrapping_key, validate):
        self.validate = validate
        self.cipher = Fernet(wrapping_key)
        self.changed = threading.Event()
        self.lock = threading.Lock()
        self.retry = 0
        with reader() as db:
            row = db.execute("SELECT sealed FROM dart_credential WHERE id=1").fetchone()
        self._value = self.cipher.decrypt(row[0]).decode("ascii") if row else initial
        if not valid(self._value):
            raise InvalidToken

    def current(self):
        return self._value

    def rotate(self, current, new):
        if not valid(current) or not valid(new):
            return 400
        with self.lock:
            if self.retry > time.monotonic():
                return 429
            if not secrets.compare_digest(current, self.current()):
                self.retry = time.monotonic() + 2
                return 403
            if secrets.compare_digest(current, new):
                return 409
            self.retry = time.monotonic() + 2
            if not self.validate(new):
                return 422
            sealed = self.cipher.encrypt(new.encode("ascii"))
            with database() as db:
                db.execute("INSERT OR REPLACE INTO dart_credential(id,sealed) VALUES(1,?)", (sealed,))
            self._value = new
            self.changed.set()
            return 200


def receive(conn, size):
    buf = bytearray()
    while len(buf) < size:
        data = conn.recv(size - len(buf))
        if not data:
            raise ConnectionError
        buf.extend(data)
    return buf.decode("ascii")


def serve(vault, stop, ready=None):
    # Serial requests and an owner-only socket on the shared tmpfs. No TCP listener.
    path = endpoint()
    path.unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(str(path))
        path.chmod(0o600)
        server.listen(1)
        server.settimeout(1)
        if ready is not None:
            ready.set()
        while not stop.is_set():
            try:
                conn, _ = server.accept()
            except TimeoutError:
                continue
            with conn:
                conn.settimeout(2)
                try:
                    values = receive(conn, 80)
                    status = vault.rotate(values[:40], values[40:])
                except Exception:  # noqa: BLE001 - never log a credential request or upstream URL
                    status = 503
                try:
                    conn.sendall(str(status).encode("ascii"))
                except OSError:
                    continue
    path.unlink(missing_ok=True)


slot = threading.Lock()


def request_rotation(current, new):
    """The web process can submit a replacement but cannot read back a key."""
    if not valid(current) or not valid(new):
        return 400
    if not slot.acquire(blocking=False):
        return 429
    try:
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(1)
            conn.connect(str(endpoint()))
            conn.sendall((current + new).encode("ascii"))
            conn.settimeout(24)
            status = int(receive(conn, 3))
            return status if status in MESSAGES else 503
    except TimeoutError:
        return 504
    except (OSError, ValueError):
        return 503
    finally:
        slot.release()
