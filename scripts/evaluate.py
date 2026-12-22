"""Record local model decisions against five synthetic cases. Never calls an action tool."""

import argparse
import json
import sys
import tempfile
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rewind.ai import Ollama
from rewind.demo import CASES, Policy, build, inspect


def evaluate(model):
    rows = {}
    with tempfile.TemporaryDirectory() as temp:
        engine = build(temp)
        for name, case in CASES.items():
            key = engine.start(case, str(uuid.uuid4()), Policy())
            before = inspect(engine, key)
            comparison = engine.compare(key, Ollama(model))
            if inspect(engine, key) != before:
                raise RuntimeError("Replay mutated the original run")
            rows[name] = {
                "input": case["input"],
                "candidate": comparison["candidate"],
                "expected": Policy(30).decide(case["input"]),
            }
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    args = parser.parse_args()
    print(json.dumps(evaluate(args.model), indent=2))
