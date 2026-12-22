# Agent Rewind

[**Open the order desk**](https://dgexplores.github.io/agent-rewind/orders.html) · [Watch the store close its books](https://dgexplores.github.io/agent-rewind/orders.mp4) · [Get the CSV template](examples/orders.csv)

A shop exports orders twice a day. If the first import stops and the evening file includes some of the same orders, the operations lead needs to know which sales are already recorded. Agent Rewind saves the orders before preparing the report, then resumes only the unfinished work.

[![Maple Store order desk with three saved orders and an unfinished report](docs/orders.png)](https://dgexplores.github.io/agent-rewind/orders.html)

## Close a shift in under a minute

| What you see | What to do | What changes |
| --- | --- | --- |
| The morning report is missing | Refresh the page, then choose **Finish report** | The report appears. Sales stay at ₹2,638 for three orders. |
| Two evening orders arrive | Select **Review evening file** | WEB-1802 is already in the register. Only WEB-1804 will count. |
| The totals look right | Choose **Approve import** | Sales rise by ₹250 to ₹2,888. Five rows become four orders. |
| Finance needs evidence | Download the closing report and the evening report | The register lists every sale once. The evening file identifies the skipped order. |

**Maple Store** is an isolated exercise. The browser actually imports the morning file and stops its worker before finishing the report. Restart training to repeat it.

## Put it into a shop’s workflow

1. Choose **My order files** for a separate register. Use one store per browser profile and one consistent source of order IDs. Export UTF-8 CSV files with exactly two columns, `order_id,amount_paise`. Enter ₹250 as 25000. Each file accepts up to 10,000 rows or 2 MB.
2. Choose a file, inspect the projected additions, then approve it. An unchanged order is skipped. A changed amount for an existing ID stops the entire file. Correct it at the source before retrying.
3. Download the full register for finance and use each file’s report to reconcile exceptions. Store exports in a private backup location. Clearing browser data erases local state.
4. For a scheduled job, use the [Python importer](#use-it-for-daily-order-imports) with a persistent SQLite store. For supervised automation use the MCP connector below. Browser and Python registers are separate. Choose one as the source of truth.

An approval in the browser lasts for that session. After the write, IndexedDB preserves recovery information. The order desk reconciles records. It does not move money or update an external shop. A shared deployment would need identity, permissions, backups and integration with the store’s order system.

### Connect a local MCP client

From this repository root in a dedicated Python 3.12 environment, install the optional connector and run its end-to-end check.

```sh
python -m pip install -r integrations/requirements.txt
python -m integrations.check
```

Configure a stdio MCP client to launch `python -m integrations.approval serve` here. Use the same absolute REWIND_QUEUE directory for the server and reviewer. Ask the client to call `propose_import` with the contents of examples/orders.csv as csv_text. Only that tool is exposed. Copy the returned UUID into the operator terminal.

```sh
python -m integrations.approval show UUID
python -m integrations.approval approve UUID
# Alternatively, reject the pending proposal
python -m integrations.approval reject UUID
```

Review the saved rows before approving. SQLite persists the LangGraph interrupt and the original CSV. Approval resumes the existing order ledger and report writer. Use one trusted operator at a time. Keep the queue private, and restrict agent shell access separately. The public page has no connection to your local MCP process.

To rebuild the browser gate, run `npm ci` in integrations, then `npx esbuild gate.mjs --bundle --minify --format=iife --global-name=RewindGate --outfile=../rewind/web/gate.js`.

## Where AI fits

An agent can call the same recovery engine from Python. The engine saves the plan, tracks each tool result and resumes after an interruption. Order IDs and database transactions enforce duplicate checks. Model decisions are evaluated separately, so an experiment cannot change the order register.

[Open the AI recovery lab](https://dgexplores.github.io/agent-rewind/lab.html) · [Watch the refund demo](https://dgexplores.github.io/agent-rewind/demo.mp4) · [Download the Python app](https://github.com/dgexplores/agent-rewind/releases/latest/download/agent-rewind.pyz) · [CI results](https://github.com/dgexplores/agent-rewind/actions/workflows/verify.yml)

## Use it for daily order imports

A shop exports orders more than once a day. Two exports can overlap, or a laptop can stop between a database commit and report generation. The **orders command** writes real SQLite rows and a per-order reconciliation CSV on your own machine. It runs offline. Store files outside the repository in a dedicated, private directory.

```bash
python3 -m rewind orders examples/orders.csv --store .order-store
```

Run the same command again. The original batch receipt returns with the same totals and the ledger still contains three orders. With the downloadable app, use `python3 agent-rewind.pyz orders your-orders.csv --store .order-store`. [Sample CSV](examples/orders.csv) · [Integration and recovery guide](docs/orders.md)

## Try it locally

Use Python 3.11–3.14. The dashboard runs with the standard library and works offline.

```bash
git clone https://github.com/dgexplores/agent-rewind.git
cd agent-rewind
python3 -m rewind
```

Open [the local order desk](http://127.0.0.1:8765/orders.html) or [the workflow lab](http://127.0.0.1:8765/). If you downloaded the single-file release, run `python3 agent-rewind.pyz` instead. Use `--port 8766` for a busy port or `--data ./fresh-demo` for a separate sandbox.

### One-minute AI recovery demo

1. Choose **Customer refund** and **Run & crash worker**. The first tool recorded an $84 refund. The agent saved zero checkpoints.
2. Read the receipt ID, then choose **Resume workflow**. The ID stays the same. The provider saw two attempts and recorded one refund. Closing the support case creates a separate receipt.
3. Choose **Compare with live LLM** to run [SmolLM2-135M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) in the browser. The first run loads approximately 182 MB of weights from Hugging Face plus Transformers.js and WebAssembly from jsDelivr. No account or API key is required. The worker generates a decision on the saved input and compares it with the original decision and the stricter rule. Small models can give incorrect or repetitive answers. Only the policy controls execution.
4. In the browser, choose **Compare decisions**. Two classifiers evaluate the saved risk score on demand. At risk 42, logistic regression favors review while the three nearest neighbors favor proceeding.
5. Choose **New run**, move the score to 18 and run normally. Compare again. Try a score above 60 to test the review gate. Reload after a crash and select the run under **Recent runs** to verify persistence.

The public lab fits a logistic model and computes a nearest-neighbor vote on 15 synthetic examples. Scores are illustrative. The Python app and video show the separate Qwen comparison described below.

For a restart demonstration, quit the Python server after the crash and start it again in the same directory. Choose the interrupted case under **Recent runs**.

## How the recovery works

The application commits its input, ordered steps and decision before starting a worker. Each tool receives a stable operation key derived from the run ID and step index. The simulated provider stores a receipt and enforces uniqueness in a second SQLite database.

```mermaid
sequenceDiagram
    participant A as Worker
    participant DB as Checkpoints
    participant T as Tool ledger
    A->>DB: Save plan
    A->>T: Execute operation K
    T->>T: Commit receipt R
    Note over A: Process exits before checkpoint
    participant B as New worker
    B->>DB: Read first unfinished step
    B->>T: Retry operation K
    T-->>B: Return existing receipt R
    B->>DB: Save R and continue
```

The engine provides **at-least-once attempts**. A tool must honor the key across retries or support reconciliation by a stable business reference. A provider that forgets keys or performs an unkeyed side effect can duplicate work. Each new run represents a new business operation.

| Scenario | Tool sequence | Expected result |
| --- | --- | --- |
| Customer refund | Refund → close case | One refund receipt after retry |
| Inventory hold | Reserve → pick list → notify | Three checkpoints, one reservation |
| Support escalation | Create ticket → assign responder | One ticket |
| Customer notice | Queue notice → update log | One queued notification |
| Access request | Evaluate privileged access | Human review, zero tool calls |

## Evaluate a model before changing an agent

The main workflow follows a deterministic policy. The comparison panel shows a saved Qwen 2.5 0.5B response by default. In the [five-case run](rewind/web/evaluation.json) the model selected review for every case. Three decisions matched the stricter policy. The inventory and delivery cases went to unnecessary review. Five examples illustrate a failure mode and cannot establish general model accuracy.

To run inference locally with Ollama running on port 11434, use a model you have installed.

```bash
ollama pull qwen2.5:0.5b
python3 scripts/evaluate.py qwen2.5:0.5b
REWIND_MODEL=qwen2.5:0.5b python3 -m rewind
```

Live comparisons send only the saved synthetic input to the local model. The model receives no tool credentials. An invalid decision fails validation. The recorded fixtures remain reproducible even if a model changes.

## Integrate a workflow

Install with `python3 -m pip install .` in a virtual environment, or run the example from the checkout with `python3 -m examples.archive`. Register trusted Python adapters, supply an ordered specification and persist the request UUID before the first attempt. The [archive example](examples/archive.py) demonstrates an independent workflow. See [integration and failure semantics](docs/architecture.md) for the adapter contract.

## Verify and ship

```bash
python3 -m unittest discover -s tests -v
python3 scripts/build.py
python3 dist/agent-rewind.pyz --help
```

The suite exercises actual process death, retries after later steps, concurrent resumes, changed requests, invalid model output and HTTP boundaries. The build generates new traces, checks receipt identity and creates a portable Python app. [CI](.github/workflows/verify.yml) runs on four Python versions. Successful main builds publish GitHub Pages. Version tags publish a checksummed executable archive.

[Design and trade-offs](docs/architecture.md) · [Operations, tests and release guide](docs/operations.md) · [Interview guide](docs/presentation.md) · [Security boundaries](SECURITY.md)
