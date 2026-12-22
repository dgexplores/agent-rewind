import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from rewind.__main__ import run_worker
from rewind.ai import Ollama
from rewind.core import Engine
from rewind.demo import CASES, Policy, build, inspect


class Recovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.engine = build(self.root)
        self.key = str(uuid.uuid4())

    def start(self, scenario="refund"):
        return self.engine.start(CASES[scenario], self.key, Policy())

    def test_process_loss_and_restart(self):
        for name in CASES:
            with self.subTest(name=name):
                self.key = str(uuid.uuid4())
                key = self.start(name)
                run_worker(self.root, key, True)
                paused = inspect(self.engine, key)
                self.assertEqual(paused["outputs"], [])
                restarted = build(self.root)
                run_worker(self.root, key, False)
                run = inspect(restarted, key)
                if name == "review":
                    self.assertEqual(run["phase"], "review")
                    self.assertEqual(run["effects"], [])
                    continue
                first = paused["effects"][0]
                self.assertEqual(first["attempts"], 1)
                self.assertEqual(run["outputs"][0]["receipt"], first["receipt"])
                self.assertEqual(run["effects"][0]["attempts"], 2)
                self.assertEqual(len(run["effects"]), len(CASES[name]["steps"]))
                self.assertEqual(run["phase"], "complete")

    def test_concurrent_resume(self):
        key = self.start("stock")
        with ThreadPoolExecutor(6) as pool:
            results = list(pool.map(self.engine.advance, [key] * 10))
        self.assertTrue(all(result["phase"] == "complete" for result in results))
        self.assertEqual([e["attempts"] for e in inspect(self.engine, key)["effects"]], [1, 1, 1])

    def test_later_step_failure(self):
        key = self.start("stock")

        def stop(index):
            if index == 1:
                raise TimeoutError

        with self.assertRaises(TimeoutError):
            self.engine.advance(key, stop)
        self.assertEqual(len(self.engine.read(key)["outputs"]), 1)
        self.engine.advance(key)
        self.assertEqual([e["attempts"] for e in inspect(self.engine, key)["effects"]], [1, 2, 1])

    def test_replay_never_calls_tools(self):
        key = self.start()
        self.engine.advance(key)
        before = inspect(self.engine, key)
        self.assertTrue(self.engine.compare(key, Policy(30))["changed"])
        self.assertFalse(self.engine.compare(key, Policy())["changed"])
        self.assertEqual(inspect(self.engine, key), before)

    def test_request_binding(self):
        key = self.start()
        self.engine.start(CASES["refund"], key, Policy(1))
        self.assertEqual(self.engine.read(key)["decision"]["choice"], "proceed")
        with self.assertRaises(ValueError):
            self.start("stock")
        with self.assertRaises(KeyError):
            self.engine.advance("missing")

    def test_unregistered_tool(self):
        with self.assertRaises(ValueError):
            self.engine.start({"steps": [{"tool": "unknown", "args": {}}]}, self.key, Policy())

    def test_new_adapter(self):
        class Archive:
            def execute(self, operation, arguments, previous):
                return {"id": operation, "size": len(previous)}

        engine = Engine(self.root, {"archive": Archive()})
        step = {"tool": "archive", "args": {}}
        key = engine.start(
            {"name": "Export", "input": {"risk": 2}, "steps": [step, step]}, self.key, Policy()
        )
        result = engine.advance(key)
        self.assertEqual(result["outputs"][1], {"id": key + ":1", "size": 1})

    @patch("rewind.ai.HTTPConnection")
    def test_model_contract(self, connection):
        import json

        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps({"response": json.dumps({"choice": "review"})}).encode()
        key = self.start()
        self.assertTrue(self.engine.compare(key, Ollama("fixture"))["changed"])
        response.read.return_value = b'{"response":"{}"}'
        with self.assertRaises(KeyError):
            self.engine.compare(key, Ollama("fixture"))
        self.assertEqual(inspect(self.engine, key)["effects"], [])
