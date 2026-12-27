import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from cryptography.fernet import Fernet, InvalidToken

from server import app, credentials, opendart, store

OLD = "A" * 40
NEW = "B" * 40
MAIN = "https://task-hj.uaysk.com"
CLASSIC = "https://task-hj2.uaysk.com"


class Rotation(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        base = Path(tmp)
        self.enterContext(patch.multiple(store, DATA=base, DB=base / "market.sqlite3"))
        self.enterContext(patch.dict(os.environ, {"STOCK_HEARTBEAT": str(base / "alive")}))
        store.init()
        self.master = Fernet.generate_key()
        self.check = Mock(return_value=True)
        self.vault = credentials.Vault(OLD, self.master, self.check)
        self.client = app.app.test_client()

    def post(self, host, new, origin=None):
        return self.client.post(
            "/api/opendart/rotate",
            base_url=host,
            headers={"Origin": origin or host},
            json={"new": new},
        )

    def test_first_registration_requires_successful_lookup(self):
        vault = credentials.Vault("", self.master, opendart.validate_key)
        with patch.object(opendart, "download", return_value=b'{"status":"010"}') as lookup:
            self.assertEqual(vault.rotate(NEW), 422)
            self.assertEqual(lookup.call_args.args, (NEW, "list.json"))
            self.assertFalse(vault.changed.is_set())
            self.assertEqual(vault.current(), "")
            self.assertEqual(vault.rotate(NEW), 429)
            vault.retry = 0
            lookup.return_value = b'{"status":"000","list":[],"total_page":1}'
            self.assertEqual(vault.rotate(NEW), 200)
        self.assertEqual(credentials.Vault("", self.master, self.check).current(), NEW)

    def test_bad_key_or_failed_write_preserves_previous(self):
        self.assertEqual(self.vault.rotate(OLD), 409)
        self.check.return_value = False
        self.assertEqual(self.vault.rotate(NEW), 422)
        self.assertEqual(self.vault.current(), OLD)
        self.check.assert_called_once_with(NEW)
        self.vault.retry = 0
        self.check.return_value = True
        with patch.object(credentials, "database", side_effect=OSError), self.assertRaises(OSError):
            self.vault.rotate(NEW)
        self.assertEqual(self.vault.current(), OLD)
        self.assertFalse(self.vault.changed.is_set())

    def test_no_cross_origin_or_malformed_request(self):
        self.assertEqual(self.post(MAIN, NEW, origin=CLASSIC).status_code, 403)
        self.assertEqual(self.post("https://invalid.example", NEW).status_code, 403)
        self.assertEqual(self.post(CLASSIC, {}).status_code, 400)
        self.assertEqual(self.post(MAIN, "bad").status_code, 400)
        self.assertEqual(self.client.get("/api/opendart/rotate").status_code, 404)
        self.check.assert_not_called()

    def test_local_rotation_requires_opt_in_and_loopback(self):
        url = "http://127.0.0.1:8381"
        with patch.dict(os.environ, {"STOCK_LOCAL": "0"}):
            self.assertEqual(self.post(url, "").status_code, 403)
        with patch.dict(os.environ, {"STOCK_LOCAL": "1"}):
            self.assertEqual(self.post(url, "").status_code, 400)
            self.assertEqual(self.post("http://other.example:8381", "").status_code, 403)

    def test_socket_and_restart(self):
        stop = threading.Event()
        ready = threading.Event()
        server = threading.Thread(target=credentials.serve, args=(self.vault, stop, ready))
        server.start()
        self.addCleanup(server.join, 3)
        self.addCleanup(stop.set)
        self.assertTrue(ready.wait(3), "Credential socket did not start")
        for host, current, new in [(MAIN, OLD, NEW), (CLASSIC, NEW, "C" * 40)]:
            self.vault.retry = 0
            result = self.post(host, new)
            self.assertEqual(result.status_code, 200)
            self.assertTrue(result.cache_control.no_store)
            self.assertNotIn(current, result.text)
            self.assertNotIn(new, result.text)
            self.assertNotIn(new, self.client.get("/api/status").text)
            self.assertTrue(self.vault.changed.is_set())
            self.assertEqual(self.vault.current(), new)
            self.assertEqual(credentials.Vault(OLD, self.master, self.check).current(), new)
            with store.reader() as db:
                sealed = db.execute("SELECT sealed FROM dart_credential").fetchone()[0]
                self.assertNotIn(new.encode(), sealed)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM dart_credential").fetchone()[0], 1)
        with self.assertRaises(InvalidToken):
            credentials.Vault(OLD, Fernet.generate_key(), self.check)

    def test_inflight_queue_uses_new_key(self):
        fake = Mock()
        response = Mock(status_code=200)
        response.iter_content.return_value = [b'{"status":"013"}']
        fake.get.return_value.__enter__ = Mock(return_value=response)
        fake.get.return_value.__exit__ = Mock(return_value=False)
        with (
            patch.object(opendart.sessions, "client", fake, create=True),
            patch.object(opendart.gate, "wait") as gate,
        ):
            gate.side_effect = lambda: self.vault.rotate(NEW)
            opendart.listing(self.vault.current, "20260201", "20260202", 1)
            self.assertEqual(fake.get.call_args.kwargs["params"]["crtfc_key"], NEW)
            self.assertFalse(fake.get.call_args.kwargs["allow_redirects"])

    def test_failed_lookup_keeps_saved_key(self):
        vault = credentials.Vault(OLD, self.master, opendart.validate_key)
        with patch.object(opendart, "download", return_value=b'{"status":"013"}') as lookup:
            self.assertEqual(vault.rotate(NEW), 200)
            vault.changed.clear()
            for reply in (b'{"status":"000"}', b'{"status":"012"}', b'{"status":"020"}', b'bad'):
                vault.retry = 0
                lookup.return_value = reply
                self.assertEqual(vault.rotate("C" * 40), 422)
                self.assertEqual(vault.current(), NEW)
                self.assertFalse(vault.changed.is_set())
                self.assertEqual(credentials.Vault(OLD, self.master, self.check).current(), NEW)

    def test_invalid_upstream(self):
        with patch.object(opendart, "download", return_value=b'{"status":"010"}'):
            self.assertFalse(opendart.validate_key(NEW))
        with patch.object(opendart, "download", return_value=b'{"status":"013"}'):
            self.assertTrue(opendart.validate_key(NEW))
