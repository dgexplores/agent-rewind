import argparse
import json
import multiprocessing
import os
import sys
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from pathlib import Path
from urllib.parse import urlparse

from rewind.ai import Ollama
from rewind.demo import CASES, Policy, build, inspect, worker


def run_worker(root, key, crash):
    process = multiprocessing.get_context("spawn").Process(target=worker, args=(root, key, crash))
    process.start()
    process.join(25)
    if process.is_alive():
        process.kill()
        process.join()
        raise TimeoutError
    if process.exitcode != 0 and not (crash and process.exitcode == 73):
        raise RuntimeError("Worker failed")


def handler(root):
    engine = build(root)
    model = os.getenv("REWIND_MODEL")

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, body, mime="application/json"):
            if not isinstance(body, bytes):
                body = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; frame-ancestors 'none'; object-src 'none'",
            )
            self.end_headers()
            self.wfile.write(body)

        def local(self):
            host = self.headers.get("Host", "")
            return host in (
                f"127.0.0.1:{self.server.server_port}",
                f"localhost:{self.server.server_port}",
            ) and (self.headers.get("Origin") in (None, "http://" + host))

        def do_GET(self):
            if not self.local():
                return self.reply(403, {})
            path = urlparse(self.path).path
            if path == "/api":
                return self.reply(200, {"cases": CASES, "history": engine.history(), "model": model})
            if path.startswith("/api/run/"):
                try:
                    return self.reply(200, inspect(engine, path.rsplit("/", 1)[-1]))
                except KeyError:
                    return self.reply(404, {})
            assets = {
                "/": ("index.html", "text/html"),
                "/orders.html": ("orders.html", "text/html"),
                "/orders.js": ("orders.js", "text/javascript"),
                "/gate.js": ("gate.js", "text/javascript"),
                "/desk.css": ("desk.css", "text/css"),
                "/order-worker.js": ("order-worker.js", "text/javascript"),
                "/orders.csv": ("orders.csv", "text/csv"),
                "/overlap.csv": ("overlap.csv", "text/csv"),
                "/app.js": ("app.js", "text/javascript"),
                "/style.css": ("style.css", "text/css"),
                "/evaluation.json": ("evaluation.json", "application/json"),
            }
            if path in assets:
                name, mime = assets[path]
                return self.reply(200, files("rewind").joinpath("web", name).read_bytes(), mime)
            self.reply(404, {})

        def do_POST(self):
            if not self.local() or self.headers.get_content_type() != "application/json":
                return self.reply(403, {})
            try:
                size = int(self.headers.get("Content-Length", 0))
                if not 0 < size <= 4096:
                    raise ValueError
                body = json.loads(self.rfile.read(size))
                key = str(uuid.UUID(str(body["id"])))
                if self.path == "/api/start":
                    if type(body.get("crash")) is not bool:
                        raise ValueError("Crash flag must be a boolean")
                    engine.start(CASES[body["scenario"]], key, Policy())
                    if engine.read(key)["phase"] == "ready" and not engine.read(key)["outputs"]:
                        run_worker(root, key, body["crash"] is True)
                elif self.path == "/api/resume":
                    if engine.read(key)["phase"] == "ready":
                        run_worker(root, key, False)
                elif self.path == "/api/compare":
                    planner = Ollama(model) if model and body.get("model") else Policy(30)
                    return self.reply(200, engine.compare(key, planner))
                else:
                    return self.reply(404, {})
                self.reply(200, inspect(engine, key))
            except (ValueError, KeyError, TypeError, OSError, RuntimeError):
                self.reply(
                    400,
                    {
                        "error": "Check the run ID, scenario or local model. Reopen the run to inspect its checkpoint."
                    },
                )

    return Handler


def main():
    if sys.argv[1:2] == ["orders"]:
        from rewind.orders import main as order_main

        del sys.argv[1]
        return order_main()
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path(".state"))
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler(args.data.resolve())) as server:
        print(f"Agent Rewind on http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
