# Daily order intake

**Who can use this today?** A small shop or an internal automation that receives overlapping INR order exports, needs one local order register and produces a reconciliation report for every distinct batch. The command runs on one trusted machine. It does not move money or modify the upstream shop.

## Input and output

Use a dedicated directory per merchant and source system. Supply UTF-8 CSV with exactly two columns, as in [the sample](../examples/orders.csv). Each file may contain 1 to 10,000 distinct orders. IDs are case-sensitive ASCII letters or digits followed by letters, digits, underscores, periods or hyphens, up to 64 characters total. Amounts are positive integer paise up to 12 digits, with no leading zeros. For ₹840 use 84000.

```bash
python3 -m rewind orders examples/orders.csv --store .order-store
```

The command returns JSON containing the batch ID, absolute report path and original batch counts. The sample adds ₹2,638 across three rows in a fresh store. The CSV labels each order inserted or already_present. Import IDs as text in spreadsheet tools to preserve leading zeros.

- Identical inputs, including reordered rows, return the original batch receipt. Count each batch ID once when aggregating totals.
- A later batch containing an existing ID and the same amount skips that row. A different amount rejects the entire incoming transaction. Resolve discrepancies against the source before submitting a corrected export.
- A failed report write can leave the ledger committed. Restore disk access and retry the same file with the same store. The engine resumes from its checkpoint or retrieves the committed batch receipt. Never retry a timed-out operation by switching stores.
- A nonzero exit requires investigation. A validation error occurs before order writes. Back up the complete directory with writers stopped. Keep runs.sqlite and orders.sqlite together. Protect the directory with OS permissions and disk encryption. Both databases contain plaintext order data.

## Connect an agent or scheduler

Call the Python interface from a trusted backend after validating the file location. Keep the store fixed by the operator. Use the returned counts for downstream summaries and the batch key for deduplication.

```python
from pathlib import Path
from rewind.orders import ingest

receipt = ingest(Path("examples/orders.csv"), Path(".order-store"))
print(receipt["batch"], receipt["report"])
```

The model has no authority over amounts or duplicate handling. This deterministic tool can run independently of the browser demo. A multi-user deployment would require authentication, tenant boundaries, backups, monitoring and operational acceptance tests.

## Interview demonstration

Import the sample twice and inspect the ledger with the following query. The expected result is three orders and 263800 paise. Add a fourth order to a copy of the file and repeat to show three skipped rows. Run the recovery test to see a child process exit after commit and the next process finish the report.

```sql
SELECT count(*), sum(amount_paise) FROM orders;
```

```bash
python3 -m unittest discover -s tests -p test_orders.py -v
```
