PYTHON ?= python3
.PHONY: run test build verify
run:
	$(PYTHON) -m rewind

test:
	$(PYTHON) -m unittest discover -s tests -v

build:
	$(PYTHON) scripts/build.py

verify: test build
	$(PYTHON) dist/agent-rewind.pyz --help
