import json
import tempfile
import threading
import unittest
import uuid
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer

from rewind.__main__ import handler


class Dashboard(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(directory.name))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.conn = HTTPConnection("127.0.0.1", server.server_port, timeout=20)
        self.addCleanup(self.conn.close)

    def post(self, path, body, status=200, **headers):
        self.conn.request(
            "POST", path, json.dumps(body), {"Content-Type": "application/json", **headers}
        )
        response = self.conn.getresponse()
        self.assertEqual(response.status, status)
        return json.loads(response.read())

    def test_journey(self):
        key = str(uuid.uuid4())
        body = {"id": key, "scenario": "refund", "crash": True}
        result = self.post("/api/start", body)
        self.assertEqual(result["phase"], "ready")
        receipt = result["effects"][0]["receipt"]
        second = self.post("/api/resume", {"id": key})
        self.assertEqual(second["outputs"][0]["receipt"], receipt)
        self.assertEqual(second["phase"], "complete")
        self.assertTrue(self.post("/api/compare", {"id": key})["changed"])
        self.assertEqual(second, self.post("/api/resume", {"id": key}))
        self.post("/api/start", dict(body, scenario="stock"), 400)

    def test_boundary(self):
        self.post("/api/start", {}, 403, Origin="https://outside.invalid")
        self.post("/api/start", {}, 403, Host="other.invalid")
        self.post("/api/start", {"id": "bad"}, 400)
        self.post("/api/start", {"id": str(uuid.uuid4()), "scenario": "unknown"}, 400)
