"""Workflow-independent checkpointing for serial, idempotent tools."""

import json
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Protocol


class Planner(Protocol):
    name: str

    def decide(self, snapshot: dict) -> str: ...


class Tool(Protocol):
    def execute(self, operation: str, arguments: dict, previous: list) -> dict: ...


def encode(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def plan(planner, snapshot):
    choice = planner.decide(json.loads(encode(snapshot)))
    if choice not in ("proceed", "review"):
        raise ValueError("Planner must choose proceed or review")
    return {"agent": planner.name, "choice": choice}


@contextmanager
def database(path):
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def event(db, key, name, detail):
    db.execute("INSERT INTO events(run,name,detail) VALUES (?,?,?)", (key, name, detail))


class Engine:
    def __init__(self, root, tools):
        root = Path(root)
        root.mkdir(parents=True, exist_ok=True)
        self.path = root / "runs.sqlite"
        self.tools = dict(tools)
        with database(self.path) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS runs (
                  id TEXT PRIMARY KEY, spec TEXT, decision TEXT, phase TEXT,
                  outputs TEXT DEFAULT '[]', created TEXT DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE IF NOT EXISTS events (
                  id INTEGER PRIMARY KEY, run TEXT, name TEXT, detail TEXT,
                  at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
                CREATE INDEX IF NOT EXISTS run_events ON events(run,id);
            """)

    def start(self, spec, request_id, planner):
        key = str(uuid.UUID(request_id))
        serialized = encode(spec)
        if not spec["steps"] or any(
            step["tool"] not in self.tools or not isinstance(step["args"], dict)
            for step in spec["steps"]
        ):
            raise ValueError("Provide registered tools and argument dictionaries")
        with database(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT spec FROM runs WHERE id=?", (key,)).fetchone()
            if row:
                if row["spec"] != serialized:
                    raise ValueError("Request ID already bound to a different workflow")
                return key
            decision = plan(planner, spec["input"])
            phase = "ready" if decision["choice"] == "proceed" else "review"
            db.execute(
                "INSERT INTO runs(id,spec,decision,phase) VALUES (?,?,?,?)",
                (key, serialized, encode(decision), phase),
            )
            event(db, key, "Plan saved", decision["agent"] + " → " + decision["choice"])
        return key

    def read(self, key):
        with database(self.path) as db:
            db.execute("BEGIN")
            row = db.execute("SELECT * FROM runs WHERE id=?", (key,)).fetchone()
            if not row:
                raise KeyError(key)
            run = dict(row)
            for field in ("spec", "decision", "outputs"):
                run[field] = json.loads(run[field])
            run["events"] = [
                dict(e)
                for e in db.execute("SELECT name,detail,at FROM events WHERE run=? ORDER BY id", (key,))
            ]
            return run

    def history(self):
        with database(self.path) as db:
            return [
                {"id": r["id"], "name": json.loads(r["spec"])["name"], "phase": r["phase"]}
                for r in db.execute("SELECT * FROM runs ORDER BY rowid DESC LIMIT 30")
            ]

    def advance(self, key, after_commit=None):
        while True:
            # One lock per step, released on process death. The tool can commit
            # independently, so every retry must carry the identical operation ID.
            with database(self.path) as db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT * FROM runs WHERE id=?", (key,)).fetchone()
                if not row:
                    raise KeyError(key)
                if row["phase"] != "ready":
                    break
                steps = json.loads(row["spec"])["steps"]
                outputs = json.loads(row["outputs"])
                index = len(outputs)
                step = steps[index]
                tool = self.tools[step["tool"]]
                output = tool.execute(f"{key}:{index}", step["args"], json.loads(row["outputs"]))
                if after_commit:
                    after_commit(index)
                outputs.append(output)
                phase = "complete" if len(outputs) == len(steps) else "ready"
                db.execute(
                    "UPDATE runs SET outputs=?, phase=? WHERE id=?", (encode(outputs), phase, key)
                )
                event(db, key, step["tool"], f"Checkpoint {index + 1} of {len(steps)} saved")
        return self.read(key)

    def compare(self, key, planner):
        run = self.read(key)
        candidate = plan(planner, run["spec"]["input"])
        return {
            "original": run["decision"],
            "candidate": candidate,
            "changed": candidate["choice"] != run["decision"]["choice"],
        }
