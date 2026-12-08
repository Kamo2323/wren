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
        {"v": 1, "type": "stream_start", "id": "s1", "bias_terms": ["Wren"], "prompt": "", "transcript_mode": "verbatim"},
        {"v": 1, "type": "stream_start", "id": "s2", "bias_terms": ["Wren"], "prompt": "", "transcript_mode": "clean"},
        {"v": 1, "type": "stream_audio", "id": "s1", "pcm_b64": "AAAA"},
        {"v": 1, "type": "stream_finish", "id": "s1"},
        {"v": 1, "type": "stream_cancel", "id": "s1"},
        protocol.partial("s1", chunk_index=0, text="hello", finalized=True),
    ]:
        line = protocol.encode(msg)
        assert line.endswith("\n") and line.count("\n") == 1
        assert protocol.parse(line) == msg
    # Omitted transcript_mode on stream_start defaults to verbatim.
    omitted = protocol.parse('{"v":1,"type":"stream_start","id":"s3"}')
    assert omitted["transcript_mode"] == "verbatim"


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


def test_handler_stream_routes_transcript_mode_across_all_paths(monkeypatch):
    class ModeAwareStreamTranscriber:
        def __init__(self, *, vad: bool):
            self.cfg = SimpleNamespace(vad=vad)
            self.stream_min_speech_ms = 2500
            self.stream_pause_ms = 700
            self.stream_speculative_pause_ms = 256
            self.stream_speculative_min_speech_ms = 500
            self.calls: list[tuple[bool | None, str]] = []

        def transcribe_array(
            self,
            audio: np.ndarray,
            bias_terms: list[str],
            prompt: str,
            *,
            vad_filter: bool | None = None,
            transcript_mode: str = "verbatim",
        ):
            self.calls.append((vad_filter, transcript_mode))
            idx = len(self.calls)
            return {
                "text": f"p{idx}",
                "speech_ms": int(round(audio.shape[0] * 1000 / 16000)),
                "infer_ms": 4,
                "segments": [],
            }

    # 1. Non-VAD stream path carries `clean` through stream_start -> stream_finish.
    t_novad = ModeAwareStreamTranscriber(vad=False)
    h_novad = engine.Handler(t_novad)
    h_novad.handle(protocol.parse('{"v":1,"type":"stream_start","id":"nv1","transcript_mode":"clean"}'))
    h_novad.handle({"v": 1, "type": "stream_audio", "id": "nv1", "pcm_b64": _pcm_b64(np.ones(1600, dtype=np.float32) * 0.1)})
    res = h_novad.handle({"v": 1, "type": "stream_finish", "id": "nv1"})
    assert res[0]["type"] == "result" and res[0]["text"] == "p1"
    assert t_novad.calls == [(None, "clean")]

    # 2. VAD stream path carries `clean` into finalized phrase, speculative tail, and final tail.
    class FakeIncrementalVad:
        def __init__(self):
            self.step = 0

        def feed(self, samples: np.ndarray) -> None:
            self.step += 1

        def pop_ready_phrase(self, **_kw):
            if self.step == 1:
                return np.ones(1600, dtype=np.float32) * 0.1, 100
            return None

        def peek_speculative_tail(self, **_kw):
            if self.step == 2:
                return 10, np.ones(1600, dtype=np.float32) * 0.1, 100
            return None

        def last_active_frame_since_cursor(self, **_kw) -> int:
            return 20  # speech resumed after speculative snapshot -> forces tail decode on finish

        def finalize_remaining(self, **_kw):
            return np.ones(1600, dtype=np.float32) * 0.1, 100

    monkeypatch.setattr(engine.vad_stream, "IncrementalVad", FakeIncrementalVad)
    t_vad = ModeAwareStreamTranscriber(vad=True)
    h_vad = engine.Handler(t_vad)
    h_vad.handle(protocol.parse('{"v":1,"type":"stream_start","id":"v1","transcript_mode":"clean"}'))
    chunk = _pcm_b64(np.ones(1600, dtype=np.float32) * 0.1)
    p_fin = h_vad.handle({"v": 1, "type": "stream_audio", "id": "v1", "pcm_b64": chunk})
    assert len(p_fin) == 1 and p_fin[0]["type"] == "partial" and p_fin[0]["finalized"] is True
    p_spec = h_vad.handle({"v": 1, "type": "stream_audio", "id": "v1", "pcm_b64": chunk})
    assert len(p_spec) == 1 and p_spec[0]["type"] == "partial" and p_spec[0]["finalized"] is False
    r_vad = h_vad.handle({"v": 1, "type": "stream_finish", "id": "v1"})
    assert r_vad[0]["type"] == "result" and r_vad[0]["text"] == "p1 p3"
    assert t_vad.calls == [(False, "clean"), (False, "clean"), (False, "clean")]

    # 3. Legacy FakeTranscriber (without `transcript_mode` param) ignores `clean` safely.
    t_legacy = FakeTranscriber(vad=False)
    h_legacy = engine.Handler(t_legacy)
    h_legacy.handle(protocol.parse('{"v":1,"type":"stream_start","id":"lg1","transcript_mode":"clean"}'))
    h_legacy.handle({"v": 1, "type": "stream_audio", "id": "lg1", "pcm_b64": chunk})
    r_legacy = h_legacy.handle({"v": 1, "type": "stream_finish", "id": "lg1"})
    assert r_legacy[0]["type"] == "result" and r_legacy[0]["text"] == "chunk1"
