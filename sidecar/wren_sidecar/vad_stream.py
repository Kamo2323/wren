"""Incremental frame-by-frame Silero VAD for real-time streaming dictation.

Produces bit-for-bit identical Silero frame probabilities to `faster_whisper.vad.SileroVADModel`
while audio streams in during recording, reducing post-release `vad_ms` to ~0 ms and enabling
natural-pause phrase finalization while the user is still speaking.
"""
from __future__ import annotations

from typing import Any

import numpy as np

SAMPLE_RATE = 16000
WINDOW_SAMPLES = 512
CONTEXT_SAMPLES = 64


def timestamps_from_probs(
    speech_probs: list[float] | np.ndarray,
    audio_length_samples: int,
    *,
    threshold: float = 0.5,
    neg_threshold: float | None = None,
    min_speech_duration_ms: int = 0,
    max_speech_duration_s: float = float("inf"),
    min_silence_duration_ms: int = 2000,
    speech_pad_ms: int = 400,
    sampling_rate: int = SAMPLE_RATE,
) -> list[dict[str, int]]:
    """Exact state machine from `faster_whisper.vad.get_speech_timestamps` over precomputed probs."""
    if neg_threshold is None:
        neg_threshold = max(threshold - 0.15, 0.01)

    min_speech_samples = sampling_rate * min_speech_duration_ms / 1000.0
    speech_pad_samples = sampling_rate * speech_pad_ms / 1000.0
    if max_speech_duration_s == float("inf"):
        max_speech_samples = float("inf")
    else:
        max_speech_samples = sampling_rate * max_speech_duration_s - WINDOW_SAMPLES - 2 * speech_pad_samples
    min_silence_samples = sampling_rate * min_silence_duration_ms / 1000.0
    min_silence_samples_at_max_speech = sampling_rate * 98 / 1000.0

    triggered = False
    speeches: list[dict[str, int]] = []
    current_speech: dict[str, int] = {}
    temp_end = 0
    prev_end = 0
    next_start = 0

    for i, speech_prob in enumerate(speech_probs):
        cur_sample = WINDOW_SAMPLES * i
        if (speech_prob >= threshold) and temp_end:
            temp_end = 0
            if next_start < prev_end:
                next_start = cur_sample

        if (speech_prob >= threshold) and not triggered:
            triggered = True
            current_speech["start"] = cur_sample
            continue

        if triggered and (cur_sample - current_speech["start"]) > max_speech_samples:
            if prev_end:
                current_speech["end"] = prev_end
                speeches.append(current_speech)
                current_speech = {}
                if next_start < prev_end:
                    triggered = False
                else:
                    current_speech["start"] = next_start
                prev_end = next_start = temp_end = 0
            else:
                current_speech["end"] = cur_sample
                speeches.append(current_speech)
                current_speech = {}
                prev_end = next_start = temp_end = 0
                triggered = False
                continue

        if (speech_prob < neg_threshold) and triggered:
            if not temp_end:
                temp_end = cur_sample
            if (cur_sample - temp_end) > min_silence_samples_at_max_speech:
                prev_end = temp_end
            if (cur_sample - temp_end) < min_silence_samples:
                continue
            current_speech["end"] = temp_end
            if (current_speech["end"] - current_speech["start"]) > min_speech_samples:
                speeches.append(current_speech)
            current_speech = {}
            prev_end = next_start = temp_end = 0
            triggered = False
            continue

    if current_speech and (audio_length_samples - current_speech["start"]) > min_speech_samples:
        current_speech["end"] = audio_length_samples
        speeches.append(current_speech)

    for i, speech in enumerate(speeches):
        if i == 0:
            speech["start"] = int(max(0, speech["start"] - speech_pad_samples))
        if i != len(speeches) - 1:
            silence_duration = speeches[i + 1]["start"] - speech["end"]
            if silence_duration < 2 * speech_pad_samples:
                speech["end"] += int(silence_duration // 2)
                speeches[i + 1]["start"] = int(max(0, speeches[i + 1]["start"] - silence_duration // 2))
            else:
                speech["end"] = int(min(audio_length_samples, speech["end"] + speech_pad_samples))
                speeches[i + 1]["start"] = int(max(0, speeches[i + 1]["start"] - speech_pad_samples))
        else:
            speech["end"] = int(min(audio_length_samples, speech["end"] + speech_pad_samples))

    return speeches


class IncrementalVad:
    """Streaming Silero VAD maintaining ONNX LSTM state across incoming audio chunks."""

    def __init__(self, vad_model: Any | None = None) -> None:
        if vad_model is None:
            from faster_whisper.vad import get_vad_model

            vad_model = get_vad_model()
        self._session = vad_model.session
        self._h = np.zeros((1, 1, 128), dtype=np.float32)
        self._c = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros((CONTEXT_SAMPLES,), dtype=np.float32)
        self._pending = np.zeros((0,), dtype=np.float32)
        self._chunks: list[np.ndarray] = []
        self._total_samples = 0
        self._probs: list[float] = []
        self._flushed = False
        # Streaming phrase cursor (in frames / samples already finalized and emitted).
        self._cursor_frame = 0
        self._cursor_sample = 0
        # Last absolute speech-end frame speculatively decoded (non-destructive; never moves cursor).
        self._last_spec_frame = -1

    @property
    def total_samples(self) -> int:
        return self._total_samples

    @property
    def probs(self) -> list[float]:
        return self._probs

    def _run_frames(self, frames: np.ndarray) -> None:
        # frames: (N, 512) float32
        n = frames.shape[0]
        if n == 0:
            return
        ctx = np.empty((n, CONTEXT_SAMPLES), dtype=np.float32)
        ctx[0] = self._context
        if n > 1:
            ctx[1:] = frames[:-1, -CONTEXT_SAMPLES:]
        self._context = frames[-1, -CONTEXT_SAMPLES:].copy()
        inp = np.concatenate([ctx, frames], axis=1)
        out, self._h, self._c = self._session.run(None, {"input": inp, "h": self._h, "c": self._c})
        self._probs.extend(float(x) for x in out.reshape(-1))

    def feed(self, audio: np.ndarray) -> None:
        """Append 16 kHz mono float32 samples and advance Silero VAD over all complete 512-sample frames."""
        if audio.size == 0:
            return
        arr = np.asarray(audio, dtype=np.float32).reshape(-1)
        self._chunks.append(arr)
        self._total_samples += int(arr.shape[0])
        if self._pending.size > 0:
            buf = np.concatenate([self._pending, arr])
        else:
            buf = arr
        n_frames = buf.shape[0] // WINDOW_SAMPLES
        if n_frames > 0:
            used = n_frames * WINDOW_SAMPLES
            self._run_frames(buf[:used].reshape(n_frames, WINDOW_SAMPLES))
            self._pending = buf[used:].copy()
        else:
            self._pending = buf.copy()

    def flush(self) -> None:
        """Pad any remaining <512 tail samples (matching `get_speech_timestamps`) and run the final frame."""
        if self._flushed:
            return
        self._flushed = True
        pad_len = WINDOW_SAMPLES - (self._total_samples % WINDOW_SAMPLES)
        tail = np.concatenate([self._pending, np.zeros((pad_len,), dtype=np.float32)])
        n_frames = tail.shape[0] // WINDOW_SAMPLES
        if n_frames > 0:
            self._run_frames(tail[: n_frames * WINDOW_SAMPLES].reshape(n_frames, WINDOW_SAMPLES))
        self._pending = np.zeros((0,), dtype=np.float32)

    def _full_audio(self) -> np.ndarray:
        if not self._chunks:
            return np.zeros((0,), dtype=np.float32)
        if len(self._chunks) == 1:
            return self._chunks[0]
        full = np.concatenate(self._chunks)
        self._chunks = [full]
        return full

    def pop_ready_phrase(
        self,
        *,
        min_speech_ms: int = 2500,
        pause_ms: int = 700,
        speech_pad_ms: int = 300,
        threshold: float = 0.5,
        neg_threshold: float = 0.35,
    ) -> tuple[np.ndarray, int] | None:
        """If at least `min_speech_ms` of speech since the last finalized phrase is followed by
        `pause_ms` of consecutive silence, extract that phrase (with padding) and advance the cursor.
        """
        probs = self._probs
        start_f = self._cursor_frame
        n = len(probs)
        if n <= start_f:
            return None

        pause_frames = max(1, int(round(pause_ms / 32.0)))
        min_speech_samples = int(SAMPLE_RATE * min_speech_ms / 1000)

        # Find speech segments inside [start_f, n) using pause_ms as the split gap.
        sub_probs = probs[start_f:n]
        sub_len = (n - start_f) * WINDOW_SAMPLES
        # Check trailing silence run first (O(pause_frames) fast-path: almost always returns None in 1 µs!)
        if len(sub_probs) < pause_frames:
            return None
        for p in sub_probs[-pause_frames:]:
            if p >= neg_threshold:
                return None

        # We have >= pause_ms of silence at the current head! Find the exact end of active speech
        # before the trailing pause, then run timestamps_from_probs with min_silence=2000 so
        # internal short pauses stay natural (matching batch VAD).
        last_active = len(sub_probs) - pause_frames
        while last_active > 0 and sub_probs[last_active - 1] < neg_threshold:
            last_active -= 1
        if last_active == 0:
            return None

        segs = timestamps_from_probs(
            sub_probs[:last_active],
            last_active * WINDOW_SAMPLES,
            threshold=threshold,
            neg_threshold=neg_threshold,
            min_speech_duration_ms=0,
            min_silence_duration_ms=2000,
            speech_pad_ms=speech_pad_ms,
        )
        if not segs:
            return None
        speech_samples = sum(s["end"] - s["start"] for s in segs)
        if speech_samples < min_speech_samples:
            return None

        # Extend ONLY the final segment into the trailing silence by speech_pad_ms (capped at sub_len)
        # so the end of the phrase isn't clipped, without overlapping any earlier internal segments.
        pad_samples = int(SAMPLE_RATE * speech_pad_ms / 1000)
        segs[-1]["end"] = min(sub_len, segs[-1]["end"] + pad_samples)

        audio = self._full_audio()
        base = self._cursor_sample
        parts = []
        actual_samples = 0
        for s in segs:
            a = min(self._total_samples, base + s["start"])
            b = min(self._total_samples, base + s["end"])
            if b > a:
                parts.append(audio[a:b])
                actual_samples += b - a
        if not parts:
            return None

        # Leave up to ~300 ms (10 frames) of the trailing silence before frame n as leading context
        # for the NEXT phrase, while staying strictly past last_active so no speech repeats.
        lead_frames = min(pause_frames // 2, 10)
        next_frame = max(start_f + last_active, n - lead_frames)
        self._cursor_frame = next_frame
        self._cursor_sample = min(self._total_samples, next_frame * WINDOW_SAMPLES)
        self._last_spec_frame = -1
        speech_ms = int(round(actual_samples * 1000.0 / SAMPLE_RATE))
        return np.concatenate(parts), speech_ms

    def peek_speculative_tail(
        self,
        *,
        min_speech_ms: int = 500,
        pause_ms: int = 256,
        speech_pad_ms: int = 300,
        threshold: float = 0.5,
        neg_threshold: float = 0.35,
    ) -> tuple[int, np.ndarray, int] | None:
        """Non-destructively extract the unfinalized speech tail once `pause_ms` of silence follows it.

        Unlike `pop_ready_phrase`, this NEVER advances `_cursor_frame`: if the speaker resumes after
        a brief breath, `finalize_remaining()` still decodes the full continuous audio with zero cut.
        Returns `(last_active_abs_frame, audio, speech_ms)` at most once per unique speech endpoint.
        """
        probs = self._probs
        start_f = self._cursor_frame
        n = len(probs)
        if n <= start_f:
            return None
        pause_frames = max(1, int(round(pause_ms / 32.0)))
        sub_probs = probs[start_f:n]
        if len(sub_probs) < pause_frames:
            return None
        for p in sub_probs[-pause_frames:]:
            if p >= neg_threshold:
                return None

        last_active = len(sub_probs) - pause_frames
        while last_active > 0 and sub_probs[last_active - 1] < neg_threshold:
            last_active -= 1
        if last_active == 0:
            return None

        last_active_abs = start_f + last_active
        if last_active_abs <= getattr(self, "_last_spec_frame", -1):
            return None

        segs = timestamps_from_probs(
            sub_probs[:last_active],
            last_active * WINDOW_SAMPLES,
            threshold=threshold,
            neg_threshold=neg_threshold,
            min_speech_duration_ms=0,
            min_silence_duration_ms=2000,
            speech_pad_ms=speech_pad_ms,
        )
        if not segs:
            return None
        min_speech_samples = int(SAMPLE_RATE * min_speech_ms / 1000)
        speech_samples = sum(s["end"] - s["start"] for s in segs)
        if speech_samples < min_speech_samples:
            return None

        sub_len = (n - start_f) * WINDOW_SAMPLES
        pad_samples = int(SAMPLE_RATE * speech_pad_ms / 1000)
        segs[-1]["end"] = min(sub_len, segs[-1]["end"] + pad_samples)

        audio = self._full_audio()
        base = self._cursor_sample
        parts = []
        actual_samples = 0
        for s in segs:
            a = min(self._total_samples, base + s["start"])
            b = min(self._total_samples, base + s["end"])
            if b > a:
                parts.append(audio[a:b])
                actual_samples += b - a
        if not parts:
            return None

        self._last_spec_frame = last_active_abs
        speech_ms = int(round(actual_samples * 1000.0 / SAMPLE_RATE))
        return last_active_abs, np.concatenate(parts), speech_ms

    def last_active_frame_since_cursor(self, *, neg_threshold: float = 0.35) -> int:
        """Flush final partial frame and return the exclusive end frame of active speech since cursor."""
        self.flush()
        probs = self._probs
        start_f = self._cursor_frame
        idx = len(probs)
        while idx > start_f and probs[idx - 1] < neg_threshold:
            idx -= 1
        return idx

    def finalize_remaining(
        self,
        *,
        min_silence_duration_ms: int = 2000,
        speech_pad_ms: int = 400,
        threshold: float = 0.5,
    ) -> tuple[np.ndarray, int]:
        """Flush final partial frame and extract all remaining speech from the cursor to EOF."""
        self.flush()
        if self._total_samples <= self._cursor_sample:
            return np.zeros((0,), dtype=np.float32), 0
        sub_probs = self._probs[self._cursor_frame :]
        rem_samples = self._total_samples - self._cursor_sample
        segs = timestamps_from_probs(
            sub_probs,
            rem_samples,
            threshold=threshold,
            min_silence_duration_ms=min_silence_duration_ms,
            speech_pad_ms=speech_pad_ms,
        )
        if not segs:
            return np.zeros((0,), dtype=np.float32), 0
        audio = self._full_audio()
        base = self._cursor_sample
        parts = []
        actual_samples = 0
        for s in segs:
            a = min(self._total_samples, base + s["start"])
            b = min(self._total_samples, base + s["end"])
            if b > a:
                parts.append(audio[a:b])
                actual_samples += b - a
        if not parts:
            return np.zeros((0,), dtype=np.float32), 0
        speech_ms = int(round(actual_samples * 1000.0 / SAMPLE_RATE))
        return np.concatenate(parts), speech_ms
