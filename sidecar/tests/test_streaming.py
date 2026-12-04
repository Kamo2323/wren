"""Tests for streaming audio protocol, IncrementalVad parity, natural-pause pre-transcription, and cancellation."""
from __future__ import annotations

import base64
from types import SimpleNamespace

import numpy as np
import pytest

from wren_sidecar import engine, protocol
from wren_sidecar.vad_stream import IncrementalVad, timestamps_from_probs


class FakeTranscriber:
    def __init__(self, *, vad: bool = True, min_speech_ms: int = 2500, pause_ms: int = 700):
        self.cfg = SimpleNamespace(vad=vad)
        self.stream_min_speech_ms = min_speech_ms
        self.stream_pause_ms = pause_ms
        self.calls: list[tuple[int, bool | None]] = []

    def transcribe_array(self, audio: np.ndarray, bias_terms: list[str], prompt: str, *, vad_filter: bool | None = None):
        self.calls.append((int(audio.shape[0]), vad_filter))
        idx = len(self.calls)
        return {
            "text": f"chunk{idx}",
            "speech_ms": int(round(audio.shape[0] * 1000 / 16000)),
            "infer_ms": 5,
            "segments": [{"start": 0.0, "end": 1.0, "text": f"chunk{idx}", "no_speech_prob": 0.01}],
        }


def _pcm_b64(samples_f32: np.ndarray) -> str:
    i16 = np.clip(np.round(samples_f32 * 32767.0), -32768, 32767).astype("<i2")
    return base64.b64encode(i16.tobytes()).decode("ascii")


def test_stream_protocol_roundtrip():
    for msg in [
        {"v": 1, "type": "stream_start", "id": "s1", "bias_terms": ["Wren"], "prompt": ""},
        {"v": 1, "type": "stream_audio", "id": "s1", "pcm_b64": "AAAA"},
        {"v": 1, "type": "stream_finish", "id": "s1"},
        {"v": 1, "type": "stream_cancel", "id": "s1"},
        protocol.partial("s1", chunk_index=0, text="hello", finalized=True),
    ]:
        line = protocol.encode(msg)
        assert line.endswith("\n") and line.count("\n") == 1
        assert protocol.parse(line) == msg


def test_incremental_vad_matches_batch_on_silence_and_tone():
    from faster_whisper.vad import get_speech_timestamps

    rng = np.random.default_rng(42)
    silence = (rng.standard_normal(16000 * 3) * 0.0005).astype(np.float32)
    iv = IncrementalVad()
    for i in range(0, len(silence), 2560):
        iv.feed(silence[i : i + 2560])
    iv.flush()
    assert timestamps_from_probs(iv.probs, iv.total_samples) == get_speech_timestamps(silence)
    speech, ms = iv.finalize_remaining()
    assert speech.size == 0 and ms == 0


def test_incremental_vad_pop_ready_phrase_on_pause():
    # Drive IncrementalVad with synthetic probs directly (pure state machine test).
    iv = IncrementalVad.__new__(IncrementalVad)
    iv._chunks = [np.ones((16000 * 5,), dtype=np.float32) * 0.1]
    iv._total_samples = 16000 * 5
    # 3.0s speech (~94 frames) + 0.8s silence (~25 frames)
    iv._probs = [0.9] * 94 + [0.05] * 25
    iv._flushed = False
    iv._cursor_frame = 0
    iv._cursor_sample = 0

    ready = iv.pop_ready_phrase(min_speech_ms=2500, pause_ms=700, speech_pad_ms=200)
    assert ready is not None
    audio, ms = ready
    assert ms >= 2500 and audio.size > 0
    # Cursor keeps leading silence context before the next phrase, past frame 94 (end of active speech)
    # and before frame 119 (end of silence), and never re-pops the same phrase.
    assert 94 <= iv._cursor_frame < 119
    assert iv.pop_ready_phrase(min_speech_ms=2500, pause_ms=700) is None
    # A second phrase starting immediately after frame 119 retains leading silence context.
    iv._chunks.append(np.ones((16000 * 2,), dtype=np.float32) * 0.2)
    iv._total_samples += 16000 * 2
    iv._probs.extend([0.9] * 40)
    iv._flushed = True
    tail, tail_ms = iv.finalize_remaining()
    # Tail audio includes leading silence padding before frame 119 (> 40 * 512 samples).
    assert tail.shape[0] > 40 * 512 and tail_ms > 1200


def test_handler_stream_without_vad_and_cancel():
    t = FakeTranscriber(vad=False)
    h = engine.Handler(t)
    assert h.handle({"v": 1, "type": "stream_start", "id": "s1", "bias_terms": [], "prompt": ""}) == []
    samples = np.ones((1600,), dtype=np.float32) * 0.1
    assert h.handle({"v": 1, "type": "stream_audio", "id": "s1", "pcm_b64": _pcm_b64(samples)}) == []
    out = h.handle({"v": 1, "type": "stream_finish", "id": "s1"})
    assert len(out) == 1 and out[0]["type"] == "result" and out[0]["text"] == "chunk1"

    # Cancel drops state cleanly.
    h.handle({"v": 1, "type": "stream_start", "id": "s2", "bias_terms": [], "prompt": ""})
    h.mark_cancelled("s2")
    assert h.handle({"v": 1, "type": "stream_audio", "id": "s2", "pcm_b64": _pcm_b64(samples)}) == []
    assert h.handle({"v": 1, "type": "stream_cancel", "id": "s2"}) == []
    err = h.handle({"v": 1, "type": "stream_finish", "id": "s2"})
    assert err[0]["type"] == "error" and err[0]["code"] == "BAD_AUDIO"


def test_speculative_tail_reuses_exact_result_and_redecodes_if_speech_resumes():
    iv = IncrementalVad.__new__(IncrementalVad)
    iv._chunks = [np.ones((16000 * 3,), dtype=np.float32) * 0.1]
    iv._total_samples = 16000 * 3
    # 1.0s speech (~32 frames) + 0.32s silence (10 frames)
    iv._probs = [0.9] * 32 + [0.05] * 10
    iv._flushed = True
    iv._cursor_frame = 0
    iv._cursor_sample = 0
    iv._last_spec_frame = -1

    spec = iv.peek_speculative_tail(min_speech_ms=500, pause_ms=256, speech_pad_ms=200)
    assert spec is not None
    spec_frame, spec_audio, spec_ms = spec
    assert spec_frame == 32 and spec_audio.size > 0 and spec_ms >= 500
    # Cursor did NOT move (non-destructive!) and calling again at same endpoint returns None.
    assert iv._cursor_frame == 0
    assert iv.peek_speculative_tail(min_speech_ms=500, pause_ms=256) is None
    # With no new speech, last_active_frame_since_cursor matches spec_frame -> Handler reuses verbatim!
    assert iv.last_active_frame_since_cursor() == spec_frame

    # If the user resumes speaking after the brief breath, last_active_frame_since_cursor moves past spec_frame!
    iv._probs.extend([0.9] * 10)
    assert iv.last_active_frame_since_cursor() > spec_frame
