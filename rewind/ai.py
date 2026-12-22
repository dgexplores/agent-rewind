"""Optional local inference for read-only comparisons."""

import json
from http.client import HTTPConnection


class Ollama:
    def __init__(self, model):
        self.name = model

    def decide(self, snapshot):
        prompt = (
            "Classify this synthetic case. Proceed for risk <= 30, otherwise review. "
            "Return JSON with one key, choice, set to proceed or review. " + json.dumps(snapshot)
        )
        client = HTTPConnection("127.0.0.1", 11434, timeout=30)
        try:
            client.request(
                "POST",
                "/api/generate",
                json.dumps(
                    {
                        "model": self.name,
                        "prompt": prompt,
                        "stream": False,
                        "format": {
                            "type": "object",
                            "properties": {"choice": {"type": "string", "enum": ["proceed", "review"]}},
                            "required": ["choice"],
                            "additionalProperties": False,
                        },
                        "options": {"temperature": 0},
                    }
                ),
                {"Content-Type": "application/json"},
            )
            response = client.getresponse()
            if response.status != 200:
                raise ValueError("Local model unavailable")
            return json.loads(json.loads(response.read(65536))["response"])["choice"]
        finally:
            client.close()
