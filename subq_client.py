"""Minimal SubQ API client (stdlib only).

Live mode: set SUBQ_API_KEY in the environment. The key is read from the
environment only and is never stored in this repo.

"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

BASE = "https://api.subq.ai/v1"
SAVANT_MODEL = "subq-savant-1.4"
SNAP_MODEL = "subq-snap-1.3"


class SubQError(RuntimeError):
    pass


def live_available() -> bool:
    return bool(os.environ.get("SUBQ_API_KEY"))


def _post(path: str, payload: dict, timeout: int) -> dict:
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    key = os.environ.get("SUBQ_API_KEY")
    if key:
        req.add_header("Authorization", f"Bearer {key}")
    else:
        raise SubQError("SUBQ_API_KEY is not set")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")[:500]
        raise SubQError(f"HTTP {e.code} on {path}: {body}") from e
    except urllib.error.URLError as e:
        raise SubQError(f"network error on {path}: {e}") from e


def savant_chat(prompt: str, timeout: int = 1800) -> tuple[str, dict]:
    """One long-context Savant request. Returns (content, usage).

    Streamed: for a whole-corpus pass, a non-streamed
    request gets its connection closed by the gateway before the answer
    arrives (observed 2026-12-12 on a ~750K-token prompt). Streaming
    keeps bytes flowing and the connection alive.
    """
    payload = {
        "model": SAVANT_MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    req = urllib.request.Request(
        BASE + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    key = os.environ.get("SUBQ_API_KEY")
    if key:
        req.add_header("Authorization", f"Bearer {key}")
    else:
        raise SubQError("SUBQ_API_KEY is not set")
    parts: list[str] = []
    usage: dict = {}
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except ValueError:
                    continue
                if chunk.get("usage"):
                    usage = chunk["usage"]
                for choice in chunk.get("choices", []):
                    delta = choice.get("delta", {}).get("content")
                    if delta:
                        parts.append(delta)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")[:500]
        raise SubQError(f"HTTP {e.code} on /chat/completions: {body}") from e
    except (urllib.error.URLError, ConnectionError, TimeoutError) as e:
        raise SubQError(f"network error on /chat/completions: {e}") from e
    if not parts:
        raise SubQError("Savant stream returned no content")
    return "".join(parts), usage


def snap_decide(state: str, questions: dict, timeout: int = 120) -> dict:
    """One Snap decision request. questions: name -> {type, instructions, criteria}.

    Types: "noul" (yes/no probability), "choice" (probability per option),
    "score" (weighted rating over ordered levels). Returns answers dict.
    """
    out = _post("/systemone", {
        "model": SNAP_MODEL,
        "state": state,
        "questions": questions,
    }, timeout=timeout)
    return out.get("answers", {})
