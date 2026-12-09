"""Model loading, transcription and the request handler.

Defaults are the benchmark's pick on Maximilian's own voice (docs/research/stt-benchmark.md):
large-v3-turbo, int8_float16, beam 1, language "en", VAD filter on (without it every model invented
text on silent clips), condition_on_previous_text off, timestamps on, dictionary terms as a
"Glossary: ..." initial_prompt (not hotwords).

Privacy: dictated text only ever leaves this module inside a `result`. Errors and log lines use fixed
wording plus exception *type names*, never exception text (which could quote the audio's words).
"""
from __future__ import annotations

import base64
import inspect
import json
import logging
import time
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import numpy as np

from . import (
    cohere_mlx_backend,
    cohere_onnx_backend,
    cuda,
    mlx_backend,
    parakeet_mlx_backend,
    parakeet_onnx_backend,
    protocol,
    vad_stream,
)

SAMPLE_RATE = 16000
# Clips shorter than this (10 ms) hold no speech; skip the model entirely.
MIN_SAMPLES = SAMPLE_RATE // 100

# faster-whisper keeps the last 223 prompt tokens (max_length // 2 - 1); spec §5 says keep under ~200.
PROMPT_TOKEN_BUDGET = 200

Log = Callable[[str, str], None]

# faster-whisper's INFO lines are harmless (durations only), but nothing below WARNING is needed.
logging.getLogger("faster_whisper").setLevel(logging.WARNING)


class BadAudio(Exception):
    """The audio file is missing or unreadable. The message is fixed wording, safe to log."""


@dataclass
class EngineConfig:
    models_dir: Path
    model: str = "large-v3-turbo"
    compute: str = "int8_float16"
    beam: int = 1
    language: str = "en"
    vad: bool = True
    condition_on_previous_text: bool = False
    cpu_fallback: str = "small.en"
    # "auto" tries CUDA then the CPU fallback; "cpu" goes straight to the fallback.
    device: str = "auto"


def model_path(models_dir: Path, name: str) -> Path:
    """A model is a folder under models_dir (or an absolute folder). Never a hub name: no downloads."""
    p = Path(name)
    if p.is_absolute():
        return p
    return Path(models_dir) / name


def is_cohere_model_dir(path: str | Path) -> bool:
    """True when `path` contains a Cohere Transcribe 2 `config.json` (`model_type == 'cohere_asr_v2'`)."""
    cfg_path = Path(path) / "config.json"
    if not cfg_path.is_file():
        return False
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    return isinstance(cfg, dict) and cfg.get("model_type") == "cohere_asr_v2"


def cohere_cuda_model_dir(models_dir: Path, name: str) -> Path | None:
    """The Cohere folder for `name` on Windows/Linux CUDA: the folder itself, or, for a macOS model name
    (`-8bit`, `-q8`, `-q4`, e.g. settings synced from a Mac), its unsuffixed sibling. None otherwise."""
    direct = model_path(models_dir, name)
    if is_cohere_model_dir(direct):
        return direct
    if not Path(name).is_absolute():
        for suffix in ("-8bit", "-q8", "-q4"):
            if name.endswith(suffix):
                sibling = Path(models_dir) / name[: -len(suffix)]
                if is_cohere_model_dir(sibling):
                    return sibling
    return None


def read_wav(path: str | Path) -> np.ndarray:
    """16 kHz mono float32. 16-bit PCM 16 kHz mono (what Wren writes) is read directly; anything else
    goes through faster-whisper's decoder, which resamples."""
    p = Path(path)
    if not p.is_file():
        raise BadAudio("audio file not found")
    try:
        with wave.open(str(p), "rb") as w:
            if w.getnchannels() == 1 and w.getsampwidth() == 2 and w.getframerate() == SAMPLE_RATE:
                raw = w.readframes(w.getnframes())
                return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    except (wave.Error, EOFError):
        pass  # not plain PCM; try the general decoder
    except OSError as e:
        raise BadAudio(f"audio file unreadable ({type(e).__name__})") from e
    try:
        from faster_whisper import decode_audio

        return decode_audio(str(p), sampling_rate=SAMPLE_RATE)
    except Exception as e:  # noqa: BLE001 - PyAV raises many types
        raise BadAudio(f"audio file could not be decoded ({type(e).__name__})") from e


def estimate_tokens(text: str) -> int:
    """Used only when no tokenizer is at hand: deliberately pessimistic (~3 characters a token)."""
    return (len(text) + 2) // 3


def build_prompt(
    bias_terms: list[str], prompt: str, count_tokens: Callable[[str], int] = estimate_tokens
) -> str | None:
    """The initial_prompt: the optional sentence, then "Glossary: t1, t2, ...".

    Benchmark result (docs/research/stt-benchmark.md, spec §5): dictionary terms go ONLY into this
    Glossary prompt (name recall 80% -> 93%, no harm elsewhere), never into `hotwords`, which made
    the model append dictionary words to trailing silence.

    Budget: faster-whisper keeps only the LAST ~223 prompt tokens, so an over-long prompt silently
    loses its front (the "Glossary:" label and the best-ranked terms). The prompt is therefore built to
    at most PROMPT_TOKEN_BUDGET tokens as counted by `count_tokens` (the model's own tokenizer once
    loaded), adding terms in rank order and stopping at the first that does not fit, so it is always
    the lowest-ranked terms that are left out.
    """
    sentence = (prompt or "").strip()
    terms = [t.strip() for t in bias_terms if t and t.strip()]
    if sentence and count_tokens(sentence) > PROMPT_TOKEN_BUDGET:
        sentence = ""  # an over-long sentence would crowd out the glossary, which matters more
    kept: list[str] = []
    for t in terms:
        if count_tokens(_compose(sentence, kept + [t])) > PROMPT_TOKEN_BUDGET:
            break
        kept.append(t)
    return _compose(sentence, kept) or None


def _compose(sentence: str, terms: list[str]) -> str:
    parts = [sentence] if sentence else []
    if terms:
        parts.append("Glossary: " + ", ".join(terms) + ".")
    return " ".join(parts)


OOM_MARKERS = (
    "out of memory",  # also "CUDA error: out of memory" / "CUDA failed with error out of memory"
    "cuda_error_out_of_memory",
    "cublas_status_alloc_failed",
    "cudnn_status_alloc_failed",
    "insufficient memory",
    "metal memory",
)


def is_oom(e: BaseException) -> bool:
    s = str(e).lower()
    return any(m in s for m in OOM_MARKERS)


class Transcriber:
    def __init__(self, model: Any, cfg: EngineConfig, *, name: str, device: str, compute: str):
        self.model = model
        self.cfg = cfg
        self.name = name
        self.device = device
        self.compute = compute
        self.engine_name = protocol.ENGINE
        self.vram_mb = 0
        # CUDA faster-whisper decodes short chunks in ~180 ms; pre-transcribe phrases >= 5 s on pause
        # (CPU fallback stays at 14 s to avoid extra 30 s windows on short clips).
        self.stream_min_speech_ms = 5000 if device == "cuda" else 14000
        self.stream_pause_ms = 700
        tok = getattr(model, "hf_tokenizer", None)
        if tok is not None:
            # Counted exactly as faster-whisper encodes the prompt (" " + text, no special tokens).
            self.count_tokens: Callable[[str], int] = lambda text: len(
                tok.encode(" " + text.strip(), add_special_tokens=False).ids
            )
        else:
            self.count_tokens = estimate_tokens

    def transcribe_array(
        self,
        audio: np.ndarray,
        bias_terms: list[str],
        prompt: str,
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = protocol.DEFAULT_TRANSCRIPT_MODE,
    ) -> dict[str, Any]:
        del transcript_mode  # Whisper ignores transcript_mode
        t0 = time.perf_counter()
        if audio.shape[0] < MIN_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}
        use_vad = self.cfg.vad if vad_filter is None else bool(vad_filter)
        kwargs: dict[str, Any] = dict(
            language=self.cfg.language or None,
            beam_size=max(1, int(self.cfg.beam)),
            vad_filter=use_vad,
            condition_on_previous_text=self.cfg.condition_on_previous_text,
        )
        initial_prompt = build_prompt(bias_terms, prompt, self.count_tokens)
        if initial_prompt:
            kwargs["initial_prompt"] = initial_prompt  # never `hotwords`: see build_prompt
        segments_iter, info = self.model.transcribe(audio, **kwargs)
        segments = []
        # The generator does the decoding; consume it inside the timing.
        for s in segments_iter:
            segments.append(
                {
                    "start": round(float(s.start), 3),
                    "end": round(float(s.end), 3),
                    "text": s.text.strip(),
                    "no_speech_prob": round(float(s.no_speech_prob), 4),
                }
            )
        infer_ms = int((time.perf_counter() - t0) * 1000)
        speech_s = float(getattr(info, "duration_after_vad", None) or 0.0) if use_vad else float(info.duration)
        text = " ".join(s["text"] for s in segments if s["text"]).strip()
        return {"text": text, "speech_ms": int(round(speech_s * 1000)), "infer_ms": infer_ms, "segments": segments}

    def transcribe_file(
        self,
        path: str | Path,
        bias_terms: list[str],
        prompt: str,
        *,
        transcript_mode: str = protocol.DEFAULT_TRANSCRIPT_MODE,
    ) -> dict[str, Any]:
        return self.transcribe_array(read_wav(path), bias_terms, prompt, transcript_mode=transcript_mode)


def _load(cfg: EngineConfig, name: str, device: str, compute: str) -> Transcriber:
    if device == "cuda":
        cuda.add_dll_directories()
    folder = model_path(cfg.models_dir, name)
    if not (folder / "model.bin").is_file():
        raise FileNotFoundError(f"model {name} is not installed")
    from faster_whisper import WhisperModel

    # local_files_only: a missing model fails loudly here instead of being fetched from the internet.
    model = WhisperModel(str(folder), device=device, compute_type=compute, local_files_only=True)
    return Transcriber(model, cfg, name=name, device=device, compute=compute)


def load_transcriber(cfg: EngineConfig, log: Log, warmup_wav: Path | None = None) -> Any:
    """Accelerator first (Apple Silicon MLX on macOS arm64, CUDA on Windows/Linux, unless
    cfg.device == "cpu"), then the CPU fallback model (faster-whisper int8). Warm-up runs on
    whichever loaded, so a GPU failure that only shows at the first decode also falls back."""
    reason = "CPU requested"
    if cfg.device != "cpu":
        if mlx_backend.is_apple_silicon():
            t0 = time.perf_counter()
            try:
                folder = mlx_backend.resolve_mlx_model_dir(cfg.models_dir, cfg.model)
                if cohere_mlx_backend.is_cohere_mlx_dir(folder):
                    reason = cohere_mlx_backend.cohere_mlx_problem() or ""
                    if not reason:
                        t = cohere_mlx_backend.CohereMlxTranscriber(
                            folder,
                            cfg,
                            name=folder.name,
                            compute=cfg.compute,
                            read_wav_fn=read_wav,
                        )
                elif parakeet_mlx_backend.is_parakeet_mlx_dir(folder):
                    reason = parakeet_mlx_backend.parakeet_mlx_problem() or ""
                    if not reason:
                        t = parakeet_mlx_backend.ParakeetMlxTranscriber(
                            folder,
                            cfg,
                            name=folder.name,
                            compute=cfg.compute,
                            read_wav_fn=read_wav,
                        )
                else:
                    reason = mlx_backend.mlx_problem() or ""
                    if not reason:
                        t = mlx_backend.MlxTranscriber(
                            folder,
                            cfg,
                            name=folder.name,
                            compute=cfg.compute,
                            build_prompt_fn=build_prompt,
                            read_wav_fn=read_wav,
                            estimate_tokens_fn=estimate_tokens,
                        )
                if not reason:
                    load_ms = int((time.perf_counter() - t0) * 1000)
                    warm_ms = warmup(t, warmup_wav)
                    # Re-read active Metal memory after warm-up so vram_mb reflects steady state.
                    try:
                        active = int(t._mx.get_active_memory())
                        if active > 0:
                            t.vram_mb = max(1, int(round(active / (1024 * 1024))))
                    except Exception:  # noqa: BLE001
                        pass
                    log("info", f"loaded {t.name} on mlx ({cfg.compute}) in {load_ms} ms, warm-up {warm_ms} ms")
                    return t
            except FileNotFoundError:
                reason = f"model {cfg.model} is not installed"
            except Exception as e:  # noqa: BLE001
                reason = "out of GPU memory" if is_oom(e) else f"MLX load failed ({type(e).__name__})"
        else:
            reason = cuda.cuda_problem() or ""
            if not reason:
                # Settled: a sidecar that just exited may still be freeing its memory (finding 16).
                before = cuda.settled_gpu_used_mb()
                t0 = time.perf_counter()
                try:
                    cohere_folder = cohere_cuda_model_dir(cfg.models_dir, cfg.model)
                    if cohere_folder is not None:
                        if not cohere_onnx_backend.has_cohere_onnx_weights(cohere_folder):
                            raise FileNotFoundError(f"model {cfg.model} is not installed")
                        ort_err = cohere_onnx_backend.cohere_onnx_problem()
                        if ort_err:
                            reason = ort_err
                        else:
                            t = cohere_onnx_backend.CohereOnnxTranscriber(
                                cohere_folder,
                                cfg,
                                name=cohere_folder.name,
                                compute=cfg.compute,
                                read_wav_fn=read_wav,
                                warmup=True,
                            )
                            load_ms = int((time.perf_counter() - t0) * 1000)
                            warm_ms = warmup(t, warmup_wav)
                            after = cuda.gpu_used_mb()
                            t.vram_mb = max(0, after - before) if before is not None and after is not None else 0
                            log(
                                "info",
                                f"loaded {t.name} on cuda ({cfg.compute}, decoder {getattr(t, 'decoder_kind', 'onnx')}) "
                                f"in {load_ms} ms, warm-up {warm_ms} ms",
                            )
                            return t
                    else:
                        onnx_folder: Path | None = None
                        try:
                            onnx_folder = parakeet_onnx_backend.resolve_parakeet_model_dir(cfg.models_dir, cfg.model)
                        except FileNotFoundError:
                            onnx_folder = None
                        if onnx_folder is not None:
                            ort_err = parakeet_onnx_backend.parakeet_onnx_problem()
                            if ort_err:
                                reason = ort_err
                            else:
                                t = parakeet_onnx_backend.ParakeetOnnxTranscriber(
                                    onnx_folder,
                                    cfg,
                                    name=onnx_folder.name,
                                    compute=cfg.compute,
                                    read_wav_fn=read_wav,
                                    warmup=True,
                                )
                                load_ms = int((time.perf_counter() - t0) * 1000)
                                warm_ms = warmup(t, warmup_wav)
                                after = cuda.gpu_used_mb()
                                t.vram_mb = max(0, after - before) if before is not None and after is not None else 0
                                log(
                                    "info",
                                    f"loaded {t.name} on cuda ({cfg.compute}) in {load_ms} ms, warm-up {warm_ms} ms",
                                )
                                return t
                        else:
                            t = _load(cfg, cfg.model, "cuda", cfg.compute)
                            load_ms = int((time.perf_counter() - t0) * 1000)
                            warm_ms = warmup(t, warmup_wav)
                            after = cuda.gpu_used_mb()
                            t.vram_mb = max(0, after - before) if before is not None and after is not None else 0
                            log("info", f"loaded {cfg.model} on cuda ({cfg.compute}) in {load_ms} ms, warm-up {warm_ms} ms")
                            return t
                except FileNotFoundError:
                    reason = f"model {cfg.model} is not installed"
                except Exception as e:  # noqa: BLE001
                    reason = "out of GPU memory" if is_oom(e) else f"CUDA load failed ({type(e).__name__})"
    log("warn", f"using {cfg.cpu_fallback} on CPU: {reason}")
    t0 = time.perf_counter()
    t = _load(cfg, cfg.cpu_fallback, "cpu", "int8")
    load_ms = int((time.perf_counter() - t0) * 1000)
    warm_ms = warmup(t, warmup_wav)
    log("info", f"loaded {cfg.cpu_fallback} on cpu (int8) in {load_ms} ms, warm-up {warm_ms} ms")
    return t


def warmup(t: Transcriber, wav: Path | None) -> int:
    """Run one real transcription so the first dictation does not pay for kernel set-up."""
    t0 = time.perf_counter()
    if wav is not None and Path(wav).is_file():
        audio = read_wav(wav)
    else:
        # No bundled clip: one second of low noise still exercises the decoder.
        audio = (np.random.default_rng(0).standard_normal(SAMPLE_RATE) * 0.01).astype(np.float32)
    t.transcribe_array(audio, [], "")
    return int((time.perf_counter() - t0) * 1000)


@dataclass
class _StreamState:
    id: str
    bias_terms: list[str]
    prompt: str
    transcript_mode: str = protocol.DEFAULT_TRANSCRIPT_MODE
    vad: vad_stream.IncrementalVad | None = None
    raw_chunks: list[np.ndarray] = field(default_factory=list)
    parts: list[str] = field(default_factory=list)
    segments: list[dict[str, Any]] = field(default_factory=list)
    speech_ms: int = 0
    chunk_index: int = 0
    # Non-destructive speculative tail cache (reused verbatim on stream_finish if no new speech arrived).
    spec_frame: int | None = None
    spec_text: str = ""
    spec_speech_ms: int = 0
    spec_segments: list[dict[str, Any]] = field(default_factory=list)


def _decode_pcm16_b64(pcm_b64: str) -> np.ndarray:
    if not pcm_b64:
        return np.zeros((0,), dtype=np.float32)
    raw = base64.b64decode(pcm_b64)
    if len(raw) < 2:
        return np.zeros((0,), dtype=np.float32)
    # Truncate an odd trailing byte defensively rather than crashing.
    if len(raw) % 2:
        raw = raw[:-1]
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def _supports_kwarg(fn: Callable[..., Any], name: str) -> bool:
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return False
    param = params.get(name)
    if param is not None:
        return param.kind in (
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.KEYWORD_ONLY,
        )
    return any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())


def _call_transcribe_array(
    transcriber: Any,
    audio: np.ndarray,
    bias_terms: list[str],
    prompt: str,
    *,
    vad_filter: bool | None = None,
    transcript_mode: str = protocol.DEFAULT_TRANSCRIPT_MODE,
) -> dict[str, Any]:
    """Call `transcribe_array`, forwarding `vad_filter` / `transcript_mode` only when supported."""
    fn = transcriber.transcribe_array
    kwargs: dict[str, Any] = {}
    if vad_filter is not None and _supports_kwarg(fn, "vad_filter"):
        kwargs["vad_filter"] = vad_filter
    if _supports_kwarg(fn, "transcript_mode"):
        kwargs["transcript_mode"] = transcript_mode
    return fn(audio, bias_terms, prompt, **kwargs)


def _call_transcribe_file(
    transcriber: Any,
    audio_path: str | Path,
    bias_terms: list[str],
    prompt: str,
    *,
    transcript_mode: str = protocol.DEFAULT_TRANSCRIPT_MODE,
) -> dict[str, Any]:
    """Call `transcribe_file`, forwarding `transcript_mode` only when supported."""
    fn = transcriber.transcribe_file
    kwargs: dict[str, Any] = {}
    if _supports_kwarg(fn, "transcript_mode"):
        kwargs["transcript_mode"] = transcript_mode
    return fn(audio_path, bias_terms, prompt, **kwargs)


def _resolve_transcript_mode(msg: dict[str, Any]) -> str | None:
    raw = msg.get("transcript_mode")
    if raw is None:
        return protocol.DEFAULT_TRANSCRIPT_MODE
    if isinstance(raw, str) and raw in protocol.TRANSCRIPT_MODES:
        return raw
    return None


class Handler:
    """Turns one parsed request into the messages to send back. No I/O of its own."""

    def __init__(self, transcriber: Any | None):
        self.transcriber = transcriber
        self._streams: dict[str, _StreamState] = {}
        self._cancelled: set[str] = set()

    def mark_cancelled(self, rid: str) -> None:
        self._cancelled.add(rid)

    def handle(self, msg: dict[str, Any]) -> list[dict[str, Any]]:
        kind = msg["type"]
        if kind == "ping":
            return [protocol.pong()]
        if kind in ("pong", "log", "ready", "result", "error", "partial"):
            return []  # nothing to answer
        if kind == "transcribe":
            return [self._transcribe(msg)]
        if kind == "stream_start":
            return self._stream_start(msg)
        if kind == "stream_audio":
            return self._stream_audio(msg)
        if kind == "stream_finish":
            return [self._stream_finish(msg)]
        if kind == "stream_cancel":
            rid = msg["id"]
            self._streams.pop(rid, None)
            self._cancelled.discard(rid)
            return []
        return []  # shutdown is handled by the caller

    def _stream_start(self, msg: dict[str, Any]) -> list[dict[str, Any]]:
        rid = msg["id"]
        self._cancelled.discard(rid)
        if self.transcriber is None:
            return []  # stream_finish will report NOT_READY
        mode = _resolve_transcript_mode(msg)
        if mode is None:
            return [protocol.error(rid, "INTERNAL", "transcript_mode must be 'clean' or 'verbatim'")]
        use_vad = bool(getattr(getattr(self.transcriber, "cfg", None), "vad", True))
        iv: vad_stream.IncrementalVad | None = None
        if use_vad:
            try:
                iv = vad_stream.IncrementalVad()
            except Exception:  # noqa: BLE001 - fall back to raw buffer if ONNX VAD unavailable in unit tests
                iv = None
        self._streams[rid] = _StreamState(
            id=rid,
            bias_terms=list(msg.get("bias_terms") or []),
            prompt=str(msg.get("prompt") or ""),
            transcript_mode=mode,
            vad=iv,
        )
        return []

    def _stream_audio(self, msg: dict[str, Any]) -> list[dict[str, Any]]:
        rid = msg["id"]
        if rid in self._cancelled:
            self._streams.pop(rid, None)
            return []
        st = self._streams.get(rid)
        if st is None or self.transcriber is None:
            return []
        try:
            samples = _decode_pcm16_b64(msg.get("pcm_b64") or "")
        except Exception:  # noqa: BLE001
            return []
        if samples.size == 0:
            return []
        if st.vad is None:
            st.raw_chunks.append(samples)
            return []
        st.vad.feed(samples)
        min_speech_ms = int(getattr(self.transcriber, "stream_min_speech_ms", 5000))
        pause_ms = int(getattr(self.transcriber, "stream_pause_ms", 700))
        ready = st.vad.pop_ready_phrase(min_speech_ms=min_speech_ms, pause_ms=pause_ms, speech_pad_ms=300)
        if ready is not None and rid not in self._cancelled:
            phrase_audio, phrase_speech_ms = ready
            # A permanent phrase pop supersedes any prior speculative tail snapshot.
            st.spec_frame = None
            st.spec_text = ""
            st.spec_speech_ms = 0
            st.spec_segments = []
            if phrase_audio.shape[0] < MIN_SAMPLES:
                return []
            try:
                r = _call_transcribe_array(
                    self.transcriber,
                    phrase_audio,
                    st.bias_terms,
                    st.prompt,
                    vad_filter=False,
                    transcript_mode=st.transcript_mode,
                )
            except Exception:  # noqa: BLE001 - never break an active stream on a speculative phrase error
                return []
            txt = (r.get("text") or "").strip()
            st.speech_ms += phrase_speech_ms
            if txt:
                st.parts.append(txt)
                st.segments.extend(r.get("segments") or [])
                idx = st.chunk_index
                st.chunk_index += 1
                return [protocol.partial(rid, chunk_index=idx, text=txt, finalized=True)]
            return []

        spec_pause_ms = int(getattr(self.transcriber, "stream_speculative_pause_ms", 0))
        if spec_pause_ms > 0 and rid not in self._cancelled:
            spec_min_ms = int(getattr(self.transcriber, "stream_speculative_min_speech_ms", 500))
            spec = st.vad.peek_speculative_tail(
                min_speech_ms=spec_min_ms, pause_ms=spec_pause_ms, speech_pad_ms=300
            )
            if spec is not None and rid not in self._cancelled:
                spec_frame, spec_audio, spec_speech_ms = spec
                if spec_audio.shape[0] >= MIN_SAMPLES:
                    try:
                        r = _call_transcribe_array(
                            self.transcriber,
                            spec_audio,
                            st.bias_terms,
                            st.prompt,
                            vad_filter=False,
                            transcript_mode=st.transcript_mode,
                        )
                    except Exception:  # noqa: BLE001
                        return []
                    txt = (r.get("text") or "").strip()
                    st.spec_frame = spec_frame
                    st.spec_text = txt
                    st.spec_speech_ms = spec_speech_ms
                    st.spec_segments = list(r.get("segments") or [])
                    if txt:
                        return [protocol.partial(rid, chunk_index=st.chunk_index, text=txt, finalized=False)]
        return []

    def _stream_finish(self, msg: dict[str, Any]) -> dict[str, Any]:
        rid = msg["id"]
        st = self._streams.pop(rid, None)
        self._cancelled.discard(rid)
        if self.transcriber is None:
            return protocol.error(rid, "NOT_READY", "model is still loading")
        if st is None:
            return protocol.error(rid, "BAD_AUDIO", "stream session not found")
        t0 = time.perf_counter()
        try:
            if st.vad is not None:
                if (
                    st.spec_frame is not None
                    and st.vad.last_active_frame_since_cursor() == st.spec_frame
                ):
                    # No new speech arrived after the non-destructive speculative snapshot: reuse verbatim (0 ms GPU)!
                    st.speech_ms += st.spec_speech_ms
                    if st.spec_text:
                        st.parts.append(st.spec_text)
                        st.segments.extend(st.spec_segments)
                else:
                    tail_audio, tail_speech_ms = st.vad.finalize_remaining()
                    if tail_audio.shape[0] >= MIN_SAMPLES:
                        r = _call_transcribe_array(
                            self.transcriber,
                            tail_audio,
                            st.bias_terms,
                            st.prompt,
                            vad_filter=False,
                            transcript_mode=st.transcript_mode,
                        )
                        st.speech_ms += tail_speech_ms
                        txt = (r.get("text") or "").strip()
                        if txt:
                            st.parts.append(txt)
                            st.segments.extend(r.get("segments") or [])
            else:
                full = np.concatenate(st.raw_chunks) if st.raw_chunks else np.zeros((0,), dtype=np.float32)
                if full.shape[0] >= MIN_SAMPLES:
                    r = _call_transcribe_array(
                        self.transcriber,
                        full,
                        st.bias_terms,
                        st.prompt,
                        transcript_mode=st.transcript_mode,
                    )
                    st.speech_ms += int(r.get("speech_ms") or 0)
                    txt = (r.get("text") or "").strip()
                    if txt:
                        st.parts.append(txt)
                        st.segments.extend(r.get("segments") or [])
        except Exception as e:  # noqa: BLE001
            if is_oom(e):
                return protocol.error(rid, "OOM", "out of GPU memory")
            return protocol.error(rid, "INTERNAL", f"transcription failed ({type(e).__name__})")
        infer_ms = int((time.perf_counter() - t0) * 1000)
        text = " ".join(p for p in st.parts if p).strip()
        return protocol.result(rid, text=text, speech_ms=st.speech_ms, infer_ms=infer_ms, segments=st.segments)

    def _transcribe(self, msg: dict[str, Any]) -> dict[str, Any]:
        rid = msg["id"]
        if self.transcriber is None:
            return protocol.error(rid, "NOT_READY", "model is still loading")
        mode = _resolve_transcript_mode(msg)
        if mode is None:
            return protocol.error(rid, "INTERNAL", "transcript_mode must be 'clean' or 'verbatim'")
        try:
            r = _call_transcribe_file(
                self.transcriber,
                msg["audio_path"],
                msg.get("bias_terms") or [],
                msg.get("prompt") or "",
                transcript_mode=mode,
            )
        except BadAudio as e:
            return protocol.error(rid, "BAD_AUDIO", str(e))
        except Exception as e:  # noqa: BLE001
            if is_oom(e):
                return protocol.error(rid, "OOM", "out of GPU memory")
            return protocol.error(rid, "INTERNAL", f"transcription failed ({type(e).__name__})")
        return protocol.result(rid, **r)
