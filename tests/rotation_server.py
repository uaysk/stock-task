"""Run both UIs against one disposable vault, without network access to OpenDART."""

import os
import sys
import tempfile
import threading
from pathlib import Path

from cryptography.fernet import Fernet
from werkzeug.serving import make_server

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as folder:
    os.environ["STOCK_DATA"] = folder
    os.environ["STOCK_HEARTBEAT"] = str(Path(folder) / "alive")
    from server import credentials
    from server.app import app

    stop = threading.Event()
    vault = credentials.Vault("A" * 40, Fernet.generate_key(), lambda value: value in ["B" * 40, "C" * 40])
    ready = threading.Event()
    thread = threading.Thread(target=credentials.serve, args=(vault, stop, ready), daemon=True)
    thread.start()
    if not ready.wait(3):
        raise RuntimeError("Credential socket did not start")

    def local(environ, start_response):
        # Map local test origins to the production host routing rules.
        name = environ["HTTP_HOST"].split(":")[0]
        if name in ("task-hj.test", "task-hj2.test"):
            environ["HTTP_HOST"] = name.replace(".test", ".uaysk.com")
            if environ.get("HTTP_ORIGIN", "").startswith("http://" + name + ":"):
                environ["HTTP_ORIGIN"] = "https://" + environ["HTTP_HOST"]
        return app(environ, start_response)

    server = make_server("127.0.0.1", 0, local, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(server.server_port, flush=True)
    sys.stdin.readline()
    stop.set()
    server.shutdown()
    thread.join(3)
