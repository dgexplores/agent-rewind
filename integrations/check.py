import asyncio
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def run():
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["REWIND_QUEUE"] = tmp
        from integrations.approval import operator

        params = StdioServerParameters(command=sys.executable,
            args=["-m", "integrations.approval", "serve"], env={"REWIND_QUEUE": tmp})
        async with stdio_client(params) as streams, ClientSession(*streams) as session:
            await session.initialize()
            assert [t.name for t in (await session.list_tools()).tools] == ["propose_import"]
            bad = await session.call_tool("propose_import", {"csv_text": "bad"})
            assert bad.isError
            keys = []
            for _ in range(3):
                result = await session.call_tool("propose_import", {
                    "csv_text": Path("examples/orders.csv").read_text()})
                assert not result.isError
                keys.append(json.loads(result.content[0].text)["proposal"])
        assert operator(keys[0], "show")["summary"]["count"] == 3
        assert operator(keys[0], "reject")["rejected"]
        ledger = Path(tmp) / "ledger" / "orders.sqlite"
        assert not ledger.exists()
        for key in keys[1:]:
            operator(key, "approve")
        with sqlite3.connect(ledger) as db:
            assert db.execute("SELECT count(*) FROM orders").fetchone()[0] == 3
        try:
            operator(keys[0], "approve")
        except ValueError:
            print("MCP validation, persisted review, rejection, approval and deduplication passed")
        else:
            raise AssertionError("Rejected proposal reopened")


asyncio.run(run())
