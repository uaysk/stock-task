"""Start the web and collector together on a Linux host. Run with the project venv."""

import os
import shlex
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KEYS = ("OPENDART_API", "STOCK_KEYRING")


def settings(path):
    values = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            key, _, raw = line.strip().removeprefix("export ").partition("=")
            key = key.strip()
            if key in KEYS:
                parts = shlex.split(raw, comments=True)
                if len(parts) > 1:
                    raise SystemExit(f"Check the {key} entry in .env")
                values[key] = parts[0] if parts else ""
    return {key: os.environ.get(key, values.get(key, "")) for key in KEYS}


def main():
    os.chdir(ROOT)
    os.umask(0o077)
    if not Path("dist/index.html").is_file():
        raise SystemExit("Build the frontend first with npm ci && npm run build")
    shared = {k: v for k, v in os.environ.items() if k not in KEYS}
    config = settings(ROOT / ".env")
    # Initialize SQLite once before either process attempts the WAL migration.
    subprocess.run([sys.executable, "-c", "from server.store import init; init()"], env=shared, check=True)
    stopping = False

    def stop(_sig, _frame):
        nonlocal stopping
        stopping = True

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, stop)
    children = []
    try:
        for command, env in (
            (
                [
                    "gunicorn",
                    "--bind",
                    "127.0.0.1:8381",
                    "--threads",
                    "10",
                    "--workers",
                    "1",
                    "server.app:app",
                ],
                {**shared, "STOCK_LOCAL": "1"},
            ),
            (["server.worker"], {**shared, **config}),
        ):
            children.append(
                subprocess.Popen([sys.executable, "-m", *command], env=env, start_new_session=True)
            )
        print("http://127.0.0.1:8381/   http://127.0.0.1:8381/classic", flush=True)
        while not stopping:
            if any(child.poll() is not None for child in children):
                raise SystemExit("A service exited unexpectedly. Check the logs above.")
            time.sleep(0.5)
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=45)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    main()
