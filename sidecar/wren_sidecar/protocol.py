"""Protocol v1: JSON lines over stdio, one object per line, UTF-8 (spec §5).

app -> sidecar: transcribe, ping, shutdown
sidecar -> app: ready, result, error, pong, log (and ping/shutdown are accepted both ways)

Rule: no message except `result` ever carries dictated text. `log` and `error` messages are written by
this package only, with fixed wording.
"""
from __future__ import annotations

import json
from typing import Any

VERSION = 1
ENGINE = "faster-whisper"
ERROR_CODES = ("OOM", "BAD_AUDIO", "NOT_READY", "INTERNAL")
LOG_LEVELS = ("info", "warn", "error")
TRANSCRIPT_MODES = ("clean", "verbatim")
DEFAULT_TRANSCRIPT_MODE = "verbatim"
TYPES = (
    "ready",
    "transcribe",
    "stream_start",
    "stream_audio",
    "stream_finish",
    "stream_cancel",
    "partial",
    "result",
    "error",
    "ping",
    "pong",
    "shutdown",
    "log",
)


class ProtocolError(ValueError):
    """A line that is not a valid v1 message. The message never quotes the line itself.
    `request_id` is the request's id when the line was a v1 object with a string id, else None."""

    request_id: str | None = None


def encode(msg: dict[str, Any]) -> str:
    """One line, newline-terminated. Non-ASCII stays UTF-8; newlines inside strings are escaped."""
    return json.dumps(msg, ensure_ascii=False, separators=(",", ":")) + "\n"


def _parse_transcript_mode(msg: dict[str, Any]) -> str:
    raw = msg.get("transcript_mode")
    if raw is None:
        return DEFAULT_TRANSCRIPT_MODE
    if isinstance(raw, str) and raw in TRANSCRIPT_MODES:
        return raw
    raise ProtocolError("transcript_mode must be 'clean' or 'verbatim'")


def parse(line: str | bytes) -> dict[str, Any]:
    """The message on `line`, checked. Raises ProtocolError; see `rejection` for the reply."""
    try:
        return _parse(line)
    except ProtocolError as e:
        if e.request_id is None:
            e.request_id = _readable_id(line)
        raise


def _readable_id(line: str | bytes) -> str | None:
    """The id of a v1 request that failed a check, so the error can answer that request."""
    try:
        msg = json.loads(line)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    if not isinstance(msg, dict) or msg.get("v") != VERSION:
        return None
    rid = msg.get("id")
    return rid if isinstance(rid, str) and rid else None


def rejection(e: ProtocolError) -> dict[str, Any]:
    """The error reply to a line that failed `parse`: it names the request when its id could be read."""
    return error(e.request_id, "INTERNAL", f"bad request: {e}")


def _parse(line: str | bytes) -> dict[str, Any]:
    if isinstance(line, bytes):
        try:
            line = line.decode("utf-8")
        except UnicodeDecodeError as e:
            raise ProtocolError("line is not UTF-8") from e
    try:
        msg = json.loads(line)
    except json.JSONDecodeError as e:
        raise ProtocolError("line is not JSON") from e
    if not isinstance(msg, dict):
        raise ProtocolError("message is not an object")
    if msg.get("v") != VERSION:
        raise ProtocolError("unsupported protocol version")
    kind = msg.get("type")
    if kind not in TYPES:
        raise ProtocolError("unknown message type")
    if kind == "transcribe":
        if not isinstance(msg.get("id"), str) or not msg["id"]:
            raise ProtocolError("transcribe needs an id")
        if not isinstance(msg.get("audio_path"), str) or not msg["audio_path"]:
            raise ProtocolError("transcribe needs an audio_path")
        terms = msg.get("bias_terms") or []
        if not isinstance(terms, list) or not all(isinstance(t, str) for t in terms):
            raise ProtocolError("bias_terms must be a list of strings")
        msg["bias_terms"] = terms
        prompt = msg.get("prompt") or ""
        if not isinstance(prompt, str):
            raise ProtocolError("prompt must be a string")
        msg["prompt"] = prompt
        msg["transcript_mode"] = _parse_transcript_mode(msg)
    elif kind == "stream_start":
        if not isinstance(msg.get("id"), str) or not msg["id"]:
            raise ProtocolError("stream_start needs an id")
        terms = msg.get("bias_terms") or []
        if not isinstance(terms, list) or not all(isinstance(t, str) for t in terms):
            raise ProtocolError("bias_terms must be a list of strings")
        msg["bias_terms"] = terms
        prompt = msg.get("prompt") or ""
        if not isinstance(prompt, str):
            raise ProtocolError("prompt must be a string")
        msg["prompt"] = prompt
        msg["transcript_mode"] = _parse_transcript_mode(msg)
    elif kind == "stream_audio":
        if not isinstance(msg.get("id"), str) or not msg["id"]:
            raise ProtocolError("stream_audio needs an id")
        if not isinstance(msg.get("pcm_b64"), str):
            raise ProtocolError("stream_audio needs pcm_b64")
    elif kind in ("stream_finish", "stream_cancel"):
        if not isinstance(msg.get("id"), str) or not msg["id"]:
            raise ProtocolError(f"{kind} needs an id")
    return msg


# ------------------------------------------------------------------------------------ constructors


def ready(
    *, model: str, device: str, compute: str, vram_mb: int, engine: str = ENGINE, streaming: bool = True
) -> dict[str, Any]:
    return {
        "v": VERSION,
        "type": "ready",
        "engine": engine,
        "model": model,
        "device": device,
        "compute": compute,
        "vram_mb": int(vram_mb),
        # hotwords False: bias terms travel only as a Glossary prompt (benchmark, spec §5).
        "caps": {"hotwords": False, "prompt": True, "vad": True, "streaming": bool(streaming)},
    }


def partial(id: str, *, chunk_index: int, text: str, finalized: bool = True) -> dict[str, Any]:
    return {
        "v": VERSION,
        "type": "partial",
        "id": id,
        "chunk_index": int(chunk_index),
        "text": text,
        "finalized": bool(finalized),
    }


def result(id: str, *, text: str, speech_ms: int, infer_ms: int, segments: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "v": VERSION,
        "type": "result",
        "id": id,
        "text": text,
        "speech_ms": int(speech_ms),
        "infer_ms": int(infer_ms),
        "segments": segments,
    }


def error(id: str | None, code: str, msg: str) -> dict[str, Any]:
    if code not in ERROR_CODES:
        raise ValueError(f"unknown error code {code!r}")
    return {"v": VERSION, "type": "error", "id": id, "code": code, "msg": msg}


def log(level: str, msg: str) -> dict[str, Any]:
    if level not in LOG_LEVELS:
        raise ValueError(f"unknown log level {level!r}")
    return {"v": VERSION, "type": "log", "level": level, "msg": msg}


def ping() -> dict[str, Any]:
    return {"v": VERSION, "type": "ping"}


def pong() -> dict[str, Any]:
    return {"v": VERSION, "type": "pong"}


def shutdown() -> dict[str, Any]:
    return {"v": VERSION, "type": "shutdown"}
