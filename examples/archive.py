"""Run with python -m examples.archive from the repository root."""

import tempfile
import uuid
from pathlib import Path

from rewind import Engine


class ArchivePolicy:
    name = "Reviewed exports only"

    def decide(self, snapshot):
        return "proceed" if snapshot["reviewed"] else "review"


class Archive:
    def __init__(self, folder):
        self.folder = folder

    def execute(self, operation, arguments, previous):
        # A stable object name makes the same export reusable after a retry.
        output = self.folder / (operation.replace(":", "-") + ".txt")
        data = arguments["text"]
        if output.exists():
            if output.read_text() != data:
                raise ValueError("Conflicting export")
        else:
            staging = output.with_suffix(".tmp")
            staging.write_text(data)
            staging.replace(output)
        return {"object": output.name}


def main():
    with tempfile.TemporaryDirectory() as temp:
        engine = Engine(temp, {"archive": Archive(Path(temp))})
        spec = {
            "name": "Export",
            "input": {"reviewed": True},
            "steps": [{"tool": "archive", "args": {"text": "Synthetic report"}}],
        }
        key = engine.start(spec, str(uuid.uuid4()), ArchivePolicy())
        run = engine.advance(key)
        assert run["outputs"] == engine.advance(key)["outputs"]
        print(run["phase"], run["outputs"])


if __name__ == "__main__":
    main()
