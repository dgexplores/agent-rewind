"""Build an executable zipapp and a static, trace-backed walkthrough."""

import json
import shutil
import sys
import tempfile
import uuid
import zipapp
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rewind.__main__ import run_worker
from rewind.demo import CASES, Policy, build, inspect


def generate():
    dist = Path("dist")
    site = dist / "site"
    shutil.copytree("rewind/web", site, dirs_exist_ok=True)
    (site / "cases.json").write_text(json.dumps({"cases": CASES}))
    (site / "traces.json").unlink(missing_ok=True)
    shutil.copyfile("docs/demo.mp4", site / "demo.mp4")
    shutil.copyfile("examples/orders.csv", site / "orders.csv")
    index = site / "index.html"
    index.write_text(
        index.read_text().replace(
            '<nav aria-label="Workflow cases"',
            '<a class="csv-link" href="orders.html">Try the shop workflow · Import orders →</a><nav aria-label="Workflow cases"',
        )
    )
    index.replace(site / "lab.html")
    desk = site / "orders.html"
    desk.write_text(desk.read_text().replace('href="./"', 'href="lab.html"'))
    shutil.copyfile(desk, index)
    shutil.copyfile("docs/orders.mp4", site / "orders.mp4")
    samples = json.loads((site / "evaluation.json").read_text())
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        shutil.copytree("rewind", base / "app" / "rewind", ignore=shutil.ignore_patterns("__pycache__"))
        zipapp.create_archive(base / "app", dist / "agent-rewind.pyz", main="rewind.__main__:main")
        engine = build(base)
        traces = {}
        for name, spec in CASES.items():
            assert samples[name]["input"] == spec["input"]
            assert samples[name]["expected"] == Policy(30).decide(spec["input"])
            key = engine.start(spec, str(uuid.uuid4()), Policy())
            run_worker(base, key, True)
            paused = inspect(engine, key)
            run_worker(base, key, False)
            recovered = inspect(engine, key)
            other = engine.start(spec, str(uuid.uuid4()), Policy())
            normal = engine.advance(other)
            if normal["phase"] == "complete":
                assert paused["effects"][0]["receipt"] == recovered["outputs"][0]["receipt"]
                assert recovered["effects"][0]["attempts"] == 2
                assert len(recovered["effects"]) == len(spec["steps"])
            else:
                assert not recovered["effects"]
            traces[name] = {
                "paused": paused,
                "recovered": recovered,
                "normal": inspect(engine, other),
                "comparison": engine.compare(key, Policy(30)),
            }
        (dist / "traces.json").write_text(json.dumps({"cases": CASES, "traces": traces}))


if __name__ == "__main__":
    generate()
