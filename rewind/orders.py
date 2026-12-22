"""Local order intake. No network access or payment processing."""

import argparse
import csv
import hashlib
import json
import os
import re
import sqlite3
import tempfile
import uuid
from pathlib import Path

from rewind.core import Engine, database, encode


def read_orders(source):
    rows = {}
    with source.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader, None) != ["order_id", "amount_paise"]:
            raise ValueError("Expected CSV header order_id,amount_paise")
        for line, row in enumerate(reader, 2):
            if (
                len(row) != 2
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", row[0])
                or not re.fullmatch(r"[1-9][0-9]{0,11}", row[1])
            ):
                raise ValueError(f"Invalid order or positive integer paise at record {line}")
            order, amount = row
            if order in rows:
                raise ValueError(f"Repeated ID within CSV at record {line}")
            rows[order] = int(amount)
            if len(rows) > 10000:
                raise ValueError("Split the export into batches of up to 10000 orders")
    if not rows:
        raise ValueError("Empty order file")
    return rows


class Intake:
    name = "Validated INR orders v1"

    def decide(self, snapshot):
        return "proceed" if snapshot["count"] else "review"


class Ledger:
    def __init__(self, root):
        self.path = root / "orders.sqlite"
        with database(self.path) as db:
            db.executescript("""
              CREATE TABLE IF NOT EXISTS orders(
                order_id TEXT PRIMARY KEY, amount_paise INTEGER NOT NULL, first_operation TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS imports(
                operation TEXT PRIMARY KEY, digest TEXT NOT NULL, receipt TEXT NOT NULL);
            """)

    def execute(self, operation, arguments, previous):
        rows = arguments["rows"]
        digest = hashlib.sha256(encode(rows).encode()).hexdigest()
        with database(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            saved = db.execute("SELECT * FROM imports WHERE operation=?", (operation,)).fetchone()
            if saved:
                if saved["digest"] != digest:
                    raise ValueError("Batch payload mismatch")
                return json.loads(saved["receipt"])
            added = []
            for order, amount in rows.items():
                existing = db.execute(
                    "SELECT amount_paise FROM orders WHERE order_id=?", (order,)
                ).fetchone()
                if existing:
                    if existing[0] != amount:
                        raise ValueError(f"Amount conflict for {order}. Entire batch rolled back.")
                    continue
                db.execute("INSERT INTO orders VALUES(?,?,?)", (order, amount, operation))
                added.append(order)
            receipt = {
                "inserted": len(added),
                "skipped": len(rows) - len(added),
                "added_paise": sum(rows[k] for k in added),
                "new_ids": added,
            }
            db.execute("INSERT INTO imports VALUES(?,?,?)", (operation, digest, encode(receipt)))
            return receipt


class Report:
    def __init__(self, root):
        self.root = root

    def execute(self, operation, arguments, previous):
        path = self.root / (operation.split(":")[0] + ".csv")
        added = set(previous[0]["new_ids"])
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="", dir=self.root, delete=False
        ) as stream:
            temp = Path(stream.name)
            writer = csv.writer(stream)
            writer.writerow(["order_id", "amount_paise", "result"])
            for order, amount in arguments["rows"].items():
                writer.writerow([order, amount, "inserted" if order in added else "already_present"])
            stream.flush()
            os.fsync(stream.fileno())
        try:
            if path.exists() and path.read_bytes() != temp.read_bytes():
                raise ValueError("Existing report differs. Preserve it before retrying.")
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
        return {"report": path.name}


def ingest(source, root, after_commit=None):
    rows = read_orders(source)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    if (root / "runs.sqlite").exists() and not (root / "orders.sqlite").exists():
        raise ValueError("Missing ledger. Restore the order store or select a dedicated directory.")
    engine = Engine(root, {"import": Ledger(root), "report": Report(root)})
    spec = {
        "name": "INR order intake v1",
        "input": {"count": len(rows)},
        "steps": [{"tool": name, "args": {"rows": rows}} for name in ("import", "report")],
    }
    key = str(uuid.uuid5(uuid.NAMESPACE_URL, "agent-rewind/orders/v1/" + encode(rows)))
    engine.start(spec, key, Intake())
    run = engine.advance(key, after_commit)
    receipt, report = run["outputs"]
    path = root / report["report"]
    if not path.exists():
        Report(root).execute(key + ":1", {"rows": dict(sorted(rows.items()))}, [receipt])
    return {
        "batch": key,
        "report": str(path.resolve()),
        **{k: v for k, v in receipt.items() if k != "new_ids"},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--store", required=True, type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(ingest(args.csv, args.store), indent=2))
    except (ValueError, OSError, csv.Error, sqlite3.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
