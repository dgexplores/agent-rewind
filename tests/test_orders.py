import csv
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from rewind.core import database
from rewind.orders import ingest


class OrderRecovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "in.csv"
        self.source.write_text("order_id,amount_paise\nA,100\nB,500\n")

    def test_lost_confirmation(self):
        program = """from rewind.orders import ingest
from pathlib import Path
import os,sys
root=Path(sys.argv[1])
ingest(root/'in.csv', root, lambda i:os._exit(73))
"""
        child = subprocess.run([sys.executable, "-c", program, str(self.root)])
        self.assertEqual(child.returncode, 73)
        with database(self.root / "orders.sqlite") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM orders").fetchone()[0], 2)
        result = ingest(self.source, self.root)
        self.assertEqual(result["added_paise"], 600)
        self.assertEqual(ingest(self.source, self.root), result)
        self.source.write_text("order_id,amount_paise\nB,500\nC,250\n")
        next_batch = ingest(self.source, self.root)
        self.assertEqual((next_batch["inserted"], next_batch["skipped"]), (1, 1))
        with open(next_batch["report"]) as stream:
            self.assertEqual(
                [row["result"] for row in csv.DictReader(stream)], ["already_present", "inserted"]
            )

    def test_conflict_rollback(self):
        ingest(self.source, self.root)
        self.source.write_text("order_id,amount_paise\nAA,400\nB,200\n")
        with self.assertRaisesRegex(ValueError, "conflict"):
            ingest(self.source, self.root)
        with database(self.root / "orders.sqlite") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM orders").fetchone()[0], 2)

    def test_invalid(self):
        for bad in ["", "A,-1", "=cmd,12", "A,123\nA,123", "B,1.2"]:
            self.source.write_text("order_id,amount_paise\n" + bad)
            with self.assertRaises(ValueError):
                ingest(self.source, self.root)
        self.assertFalse((self.root / "orders.sqlite").exists())
