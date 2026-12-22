"""Synthetic workflows and an independently committed provider ledger."""

import os
import uuid
from pathlib import Path

from rewind.core import Engine, database, encode


def workflow(name, subject, effect, risk, steps):
    return {
        "name": name,
        "input": {"subject": subject, "effect": effect, "risk": risk},
        "steps": [{"tool": tool, "args": {"subject": subject, "effect": effect}} for tool in steps],
    }


CASES = {
    "refund": workflow(
        "Customer refund",
        "Order 1482 · Duplicate charge",
        "$84.00 refund",
        42,
        ["Issue refund", "Close support case"],
    ),
    "stock": workflow(
        "Inventory hold",
        "Warehouse 3 · SKU AT-77",
        "12 units reserved",
        18,
        ["Reserve stock", "Create pick list", "Notify warehouse"],
    ),
    "support": workflow(
        "Support escalation",
        "Incident 305 · Login outage",
        "Priority ticket opened",
        56,
        ["Create ticket", "Assign responder"],
    ),
    "notice": workflow(
        "Customer notice",
        "Route 12 · Delayed delivery",
        "Delay notice queued",
        22,
        ["Queue notification", "Update dispatch log"],
    ),
    "review": workflow(
        "Access request", "Contractor · Privileged role", "Permission change", 90, ["Grant access"]
    ),
}


class Policy:
    def __init__(self, limit=60):
        self.limit = limit
        self.name = f"Risk limit {limit}"

    def decide(self, snapshot):
        return "proceed" if snapshot["risk"] <= self.limit else "review"


class SandboxTool:
    def __init__(self, path, name):
        self.path = path
        self.name = name

    def execute(self, operation, arguments, previous):
        payload = encode([self.name, arguments, previous])
        with database(self.path) as db:
            db.execute(
                """INSERT INTO effects VALUES (?,?,?,?,1)
                ON CONFLICT(operation) DO UPDATE SET attempts=attempts+1""",
                (operation, self.name, payload, "RX-" + uuid.uuid4().hex[:10].upper()),
            )
            row = db.execute("SELECT * FROM effects WHERE operation=?", (operation,)).fetchone()
            if row["payload"] != payload:
                raise ValueError("Idempotency conflict")
            return {"receipt": row["receipt"]}


def build(root):
    path = Path(root) / "provider.sqlite"
    Path(root).mkdir(parents=True, exist_ok=True)
    with database(path) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS effects(
          operation TEXT PRIMARY KEY, tool TEXT, payload TEXT, receipt TEXT UNIQUE, attempts INTEGER)""")
    names = {step["tool"] for case in CASES.values() for step in case["steps"]}
    return Engine(root, {name: SandboxTool(path, name) for name in names})


def inspect(engine, key):
    run = engine.read(key)
    with database(engine.path.parent / "provider.sqlite") as db:
        run["effects"] = [
            dict(r)
            for r in db.execute(
                "SELECT operation,tool,receipt,attempts FROM effects WHERE operation GLOB ? ORDER BY operation",
                (run["id"] + ":*",),
            )
        ]
    return run


def interrupt(index):
    if index == 0:
        os._exit(73)


def worker(root, key, crash):
    build(root).advance(key, interrupt if crash else None)
