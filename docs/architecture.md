# Design and integration

## What this solves

A support agent can lose confirmation after a successful tool call. Retrying from the beginning could repeat the action. Re-running a model can also change the plan. Agent Rewind saves the decision and the exact tool sequence before dispatch. Recovery reuses both. A separate comparison path lets engineers evaluate a candidate decision in isolation.

The intended users are engineers testing tool adapters and teams investigating interrupted runs. Success means the external record and saved output agree, completed steps stay completed, and a comparison leaves both stores untouched.

## Data and transitions

| Store | Contents | Invariant |
| --- | --- | --- |
| runs.sqlite / runs | UUID, canonical specification, decision, phase, ordered outputs | Output count is the next step index |
| runs.sqlite / events | Plan and checkpoint events | Checkpoint and event commit together |
| provider.sqlite / effects | Operation key, tool, request payload, receipt, attempts | One payload and receipt per key |

A new request enters `ready` or `review`. Review is terminal in this version. Each successful tool result appends one output. The last checkpoint enters `complete`. An interrupted run remains ready with a prefix of saved outputs. The inspector reads two databases separately, so a refresh can observe an in-flight transition. The recovery procedure reads the durable state again.

## Python adapter contract

- Register tool names on the server. The built-in UI accepts scenario names from a fixed catalog.
- Supply a specification with a name, JSON input and a nonempty steps array. Each step has a tool name and JSON arguments. Save the UUID with the business request and reuse it after a timeout.
- A planner exposes `name` and `decide(snapshot)`. It returns `proceed` or `review`. The planner receives a copy of the input. Keep it side-effect free. The engine does not sandbox custom Python.
- A tool exposes `execute(operation, arguments, previous)`. The operation key is stable, arguments come from the saved specification, and previous contains checkpointed outputs in order. Return a JSON object. Bind the operation key to the payload at the provider. On a duplicate, return the original receipt. Treat changed payloads as conflicts.
- Call `start` once, then `advance` to run or resume. The caller decides when to retry. `compare` invokes only the candidate planner. Run the [example](../examples/archive.py) to inspect the call sequence.

## Failure model

| Failure | Behavior |
| --- | --- |
| Process exits before tool commit | Next worker repeats the unfinished step |
| Provider commits before checkpoint | Next worker presents the same key and receives the existing receipt |
| Checkpoint commits before next step | Next worker skips saved outputs |
| Two workers resume together | SQLite serializes writers at each step |
| Lost provider database or expired deduplication key | Stop automated recovery and reconcile against the business system |
| Different workflow with the same request ID | Rejected before dispatch |

## Decisions and limits

The two SQLite files make the acknowledgement gap reproducible on one laptop. A writer holds a database lock while a step runs. This bounds concurrency and can block other runs during slow calls. Real integrations need deadlines, provider-specific retry budgets, durable key retention, access controls and per-run coordination. Workflows are sequential. Compensation, approval routing, automatic scheduling and distributed leases are outside this implementation.

The lab draws on established [Temporal idempotency guidance](https://docs.temporal.io/develop/python/best-practices/error-handling) and [LangGraph persistence concepts](https://docs.langchain.com/oss/python/langgraph/persistence). Its focus is an inspectable failure experiment with independent provider evidence and a decision comparison.
