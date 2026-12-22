# Operator guide

## Before presenting

Use Python 3.11–3.14. Start a fresh directory with `python3 -m rewind --data ./demo-state --port 8765`. Run a normal case once. Start another case with the crash button, restart the server using the same directory, and find it in Recent runs. Confirm the original receipt survives. Each new run creates a new ID. Preserve both SQLite files together while the service is stopped.

## Verification

Run `make verify` for unit and HTTP tests, process-loss checks, trace generation and a zipapp smoke test. Run `python3 -m examples.archive` for an independent adapter. For optional visual checks install Playwright in a separate virtual environment and use Chrome with `python3 scripts/browser_check.py http://127.0.0.1:8765/`. The same script accepts the Pages URL. It checks all five cases at desktop and phone widths.

The optional model evaluation prints JSON. Inspect the fixture inputs and decisions before replacing the saved evaluation. The build checks that the recorded inputs and expected outcomes still match the current scenarios.

## Delivery

- Pull requests and pushes to main run lint, JavaScript syntax checks, tests and builds in the Python matrix. Pages uses the artifact from Python 3.12 once the matrix succeeds.
- A version tag such as `v0.1.0` runs the matrix and publishes the Python archive and SHA-256 file through GitHub Releases. Verify with `shasum -a 256 -c SHA256SUMS` from the download directory.
- Roll back the site by reverting the affected commit through review and waiting for the next successful Pages deployment. Keep an earlier archive available for local use. Back up state before changing versions. No automatic schema migration is provided.

## Failure triage

If the port is occupied, supply another port. If a tool timed out, inspect its operation key and saved outputs before retrying. A new case creates a new key. A local model error usually means Ollama is stopped or its model is unavailable. Start without REWIND_MODEL to use the recorded comparison. For a locked database, let the active worker finish and reopen the same run. For missing provider records, reconcile before taking any new action.
