"""Local review queue. Only the operator CLI can resume a proposal."""
import argparse
import json
import os
import tempfile
import uuid
from pathlib import Path
from typing import TypedDict

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from mcp.server.fastmcp import FastMCP

from rewind.orders import ingest, read_orders

ROOT = Path(os.getenv("REWIND_QUEUE", ".rewind-review")).resolve()
server = FastMCP("Rewind order intake")


class Proposal(TypedDict, total=False):
    csv: str
    summary: dict
    result: dict


def parse(text, commit=False):
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "batch.csv"
        source.write_text(text, encoding="utf-8")
        if commit:
            return ingest(source, ROOT / "ledger")
        rows = read_orders(source)
        return {"count": len(rows), "total_paise": sum(rows.values())}


def review(state):
    accepted = interrupt(state["summary"])
    return {"result": parse(state["csv"], True) if accepted is True else {"rejected": True}}


def graph(store):
    return (StateGraph(Proposal).add_node("review", review)
            .add_edge(START, "review").add_edge("review", END).compile(checkpointer=store))


def config(key):
    return {"configurable": {"thread_id": str(uuid.UUID(key))}}


def database():
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    return SqliteSaver.from_conn_string(str(ROOT / "reviews.sqlite"))


@server.tool()
def propose_import(csv_text: str) -> dict:
    """Validate a CSV and request human approval. This tool cannot approve imports."""
    if len(csv_text) > 1_000_000:
        raise ValueError("CSV too large")
    summary = parse(csv_text)
    key = str(uuid.uuid4())
    with database() as store:
        graph(store).invoke({"csv": csv_text, "summary": summary}, config(key))
    return {"proposal": key, "status": "pending", **summary}


def operator(key, action):
    cfg = config(key)
    with database() as store:
        app = graph(store)
        snapshot = app.get_state(cfg)
        if not snapshot.next:
            raise ValueError("Unknown or already decided proposal")
        if action == "show":
            return snapshot.values
        if action not in ("approve", "reject"):
            raise ValueError("Invalid action")
        return app.invoke(Command(resume=action == "approve"), cfg)["result"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["serve", "show", "approve", "reject"])
    parser.add_argument("key", nargs="?")
    args = parser.parse_args()
    if args.action == "serve":
        server.run(transport="stdio")
    elif args.key:
        print(json.dumps(operator(args.key, args.action), indent=2))
    else:
        parser.error("Provide the proposal UUID")
