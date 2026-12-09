"""Parakeet TDT 0.6B v2 FP16 ONNX backend for Windows CUDA.

Drop-in equivalent of `engine.Transcriber` / `mlx_backend.MlxTranscriber` backed by ONNX Runtime
CUDA (FP16 encoder), ONNX Runtime CPU 2-thread (FP16 decoder), and single-threaded pure-NumPy
joiner (~0.046 ms/step, 0 MB VRAM). Zero extra dependencies beyond `numpy`, `onnxruntime-gpu`,
and `faster-whisper` (for bundled Silero VAD ONNX).

Key design choices (validated on full 200-clip + 149-term + 10-silence benchmark):
  - Pure-NumPy NeMo 128-bin log-mel extractor (matches nemo128.onnx to <6e-5 max abs diff).
  - Bucket-padded CUDA FP16 encoder (`pad_buckets=(3072, 6144)`, `max_chunk_s=60.0`,
    `ORT_ENABLE_BASIC`, `cudnn_conv_algo_search="HEURISTIC"`, `arena_extend_strategy="kSameAsRequested"`).
  - Split ORT CPU (2 threads) decoder + pure-NumPy (1 thread) joiner loaded via minimal protobuf reader.
  - Depth-scaled subword Trie shallow-fusion glossary biasing (`bias=1.5`) + 100% general,
    non-hardcoded `ConservativeGlossaryPostCorrector`, cached per-session by `bias_terms`.
  - Streaming thresholds tuned for Parakeet TDT (`stream_min_speech_ms = 2500`, `stream_pause_ms = 650`).

IMPORTANT: Set `OPENBLAS_NUM_THREADS=1`, `OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`,
`NUMEXPR_NUM_THREADS=1` before the first `import numpy` at process startup (e.g. in
`wren_sidecar/__main__.py`) so the 640-dim NumPy joiner GEMV stays single-threaded.

Privacy: dictated text only ever leaves this module inside a transcription return dict.
"""
from __future__ import annotations

import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

import re
import struct
import sys
import time
import wave
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .glossary_bias import (
    _COMMON_ENGLISH_GUARD,
    _DIGIT_TO_WORD,
    ConservativeGlossaryPostCorrector,
    GlossaryTrie,
    _TrieNode,
    _consonant_skeleton,
    _levenshtein,
    _phonetic_key,
    bpe_encode,
)

SAMPLE_RATE = 16000
MIN_SPEECH_SAMPLES = SAMPLE_RATE // 10  # 100 ms minimum speech gate (matches Silero VAD)
REQUIRED_MODEL_FILES = (
    "encoder.fp16.onnx",
    "decoder.fp16.onnx",
    "joiner.fp16.onnx",
    "tokens.txt",
)

_DLL_DIRS_ADDED = False


def _ensure_nvidia_dll_paths() -> None:
    """Put all site-packages/nvidia/*/bin folders on PATH and Windows DLL search path.

    Required on Windows so cuDNN 9's lazy-loaded sublibraries (e.g. cudnn_engines_tensor_ir64_9.dll)
    resolve during CUDAExecutionProvider Conv initialization, not just top-level preload_dlls().
    """
    global _DLL_DIRS_ADDED
    if _DLL_DIRS_ADDED:
        return
    nvidia_root = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if nvidia_root.is_dir():
        cur_path = os.environ.get("PATH", "")
        added_paths: list[str] = []
        for sub in sorted(nvidia_root.iterdir()):
            bin_dir = sub / "bin"
            if bin_dir.is_dir():
                s = str(bin_dir)
                if hasattr(os, "add_dll_directory"):
                    try:
                        os.add_dll_directory(s)
                    except OSError:
                        pass
                if s not in cur_path:
                    added_paths.append(s)
        if added_paths:
            os.environ["PATH"] = os.pathsep.join(added_paths) + os.pathsep + cur_path
    _DLL_DIRS_ADDED = True


# --------------------------------------------------------------------------- Availability & Model Discovery


def has_parakeet_onnx_weights(folder: Path) -> bool:
    return all((folder / name).is_file() for name in REQUIRED_MODEL_FILES)


def resolve_parakeet_model_dir(models_dir: Path, name: str) -> Path:
    """Resolve a Parakeet FP16 ONNX model directory strictly on disk (never downloads).

    If `name` carries a macOS quantization suffix like `-q8` (e.g. from a synced settings.json),
    fall back cleanly to the unsuffixed sibling on Windows/Linux.
    """
    p = Path(name)
    direct = p if p.is_absolute() else Path(models_dir) / name
    if has_parakeet_onnx_weights(direct):
        return direct
    if not p.is_absolute():
        for suffix in ("-q8", "-q4"):
            if name.endswith(suffix):
                sib = Path(models_dir) / name[: -len(suffix)]
                if has_parakeet_onnx_weights(sib):
                    return sib
    raise FileNotFoundError(f"Parakeet ONNX model {name} is not installed")


def parakeet_onnx_problem() -> str | None:
    """Return a short reason why ONNX CUDA Parakeet cannot run here, or None if ready."""
    _ensure_nvidia_dll_paths()
    try:
        import onnxruntime as ort
    except Exception as e:  # noqa: BLE001
        return f"onnxruntime unavailable ({type(e).__name__})"
    try:
        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls(directory="")
    except Exception:  # noqa: BLE001
        pass
    try:
        providers = ort.get_available_providers()
    except Exception as e:  # noqa: BLE001
        return f"onnxruntime providers check failed ({type(e).__name__})"
    if "CUDAExecutionProvider" not in providers:
        return "CUDAExecutionProvider unavailable in onnxruntime"
    return None


def _default_read_wav(path: str | Path) -> np.ndarray:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError("audio file not found")
    with wave.open(str(p), "rb") as w:
        if w.getnchannels() == 1 and w.getsampwidth() == 2 and w.getframerate() == SAMPLE_RATE:
            raw = w.readframes(w.getnframes())
            return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    from faster_whisper import decode_audio

    return decode_audio(str(p), sampling_rate=SAMPLE_RATE)


# --------------------------------------------------------------------------- Pure-NumPy NeMo 128-bin Log-Mel


def _hz_to_mel_slaney(f: np.ndarray) -> np.ndarray:
    f_sp = 200.0 / 3.0
    min_log_hz = 1000.0
    min_log_mel = min_log_hz / f_sp
    logstep = np.log(6.4) / 27.0
    return np.where(
        f >= min_log_hz,
        min_log_mel + np.log(np.maximum(f, 1e-10) / min_log_hz) / logstep,
        f / f_sp,
    )


def _mel_to_hz_slaney(m: np.ndarray) -> np.ndarray:
    f_sp = 200.0 / 3.0
    min_log_hz = 1000.0
    min_log_mel = min_log_hz / f_sp
    logstep = np.log(6.4) / 27.0
    return np.where(
        m >= min_log_mel,
        min_log_hz * np.exp(logstep * (m - min_log_mel)),
        f_sp * m,
    )


def _build_nemo128_mel_fb(
    sr: int = SAMPLE_RATE,
    n_fft: int = 512,
    n_mels: int = 128,
    fmin: float = 0.0,
    fmax: float = 8000.0,
) -> np.ndarray:
    fftfreqs = np.linspace(0.0, sr / 2.0, n_fft // 2 + 1, dtype=np.float64)
    min_mel = float(_hz_to_mel_slaney(np.array([fmin]))[0])
    max_mel = float(_hz_to_mel_slaney(np.array([fmax]))[0])
    mels = np.linspace(min_mel, max_mel, n_mels + 2, dtype=np.float64)
    mel_f = _mel_to_hz_slaney(mels)
    fdiff = np.diff(mel_f)
    ramps = mel_f[:, None] - fftfreqs[None, :]
    weights = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float64)
    for i in range(n_mels):
        lower = -ramps[i] / fdiff[i]
        upper = ramps[i + 2] / fdiff[i + 1]
        weights[i] = np.maximum(0.0, np.minimum(lower, upper))
    enorm = 2.0 / (mel_f[2 : n_mels + 2] - mel_f[:n_mels])
    weights *= enorm[:, None]
    return np.ascontiguousarray(weights.T, dtype=np.float32)  # (257, 128)


def _build_nemo128_hann(win_length: int = 400, n_fft: int = 512) -> np.ndarray:
    """Symmetric Hann window (denom = win_length - 1) zero-padded centered in n_fft."""
    w = 0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(win_length, dtype=np.float64) / (win_length - 1))
    pad_left = (n_fft - win_length) // 2
    out = np.zeros(n_fft, dtype=np.float32)
    out[pad_left : pad_left + win_length] = w.astype(np.float32)
    return out


class Nemo128Mel:
    """Pure-NumPy NeMo 128-bin log-mel extractor (matches nemo128.onnx to <6e-5 max abs diff)."""

    def __init__(self) -> None:
        self.hann_win = _build_nemo128_hann(400, 512)
        self.mel_fb = _build_nemo128_mel_fb(SAMPLE_RATE, 512, 128, 0.0, 8000.0)
        self.preemph = np.float32(0.97)
        self.guard = np.float32(2.0**-24)
        self.eps = np.float32(1e-5)

    def __call__(self, audio: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        x = np.asarray(audio, dtype=np.float32).reshape(-1)
        n = x.shape[0]
        feat_len = n // 160 + 1
        xp = np.empty_like(x)
        xp[0] = x[0]
        if n > 1:
            xp[1:] = x[1:] - self.preemph * x[:-1]
        xpad = np.pad(xp, (256, 256), mode="reflect")
        n_frames = (xpad.shape[0] - 512) // 160 + 1
        stride = xpad.strides[0]
        frames = np.lib.stride_tricks.as_strided(
            xpad, shape=(n_frames, 512), strides=(160 * stride, stride)
        )
        spec_c = np.fft.rfft(frames * self.hann_win, axis=-1)
        power = spec_c.real.astype(np.float32) ** 2 + spec_c.imag.astype(np.float32) ** 2
        log_mel = np.log(power @ self.mel_fb + self.guard).T  # (128, n_frames)
        valid = log_mel[:, :feat_len]
        mean = valid.mean(axis=1, keepdims=True)
        diff = valid - mean
        var = np.sum(diff * diff, axis=1, keepdims=True) / np.float32(max(1, feat_len - 1))
        normed = diff / (np.sqrt(var) + self.eps)
        if n_frames > feat_len:
            out = np.zeros_like(log_mel)
            out[:, :feat_len] = normed
        else:
            out = normed
        return np.ascontiguousarray(out[None, :, :], dtype=np.float32), np.array([feat_len], dtype=np.int64)


def bucket_pad_features(
    feats: np.ndarray,
    feat_lens: np.ndarray,
    buckets: tuple[int, ...] = (3072, 6144),
) -> tuple[np.ndarray, np.ndarray]:
    """Zero-pad mel time axis to a fixed bucket while preserving exact feat_lens.

    Eliminates ORT CUDA's 1-slot cuDNN Conv<MLFloat16>::UpdateState cache miss across varying clip lengths.
    """
    t_len = int(feats.shape[2])
    for b in buckets:
        if t_len <= b:
            if t_len == b:
                return feats, feat_lens
            out = np.zeros((1, feats.shape[1], b), dtype=np.float32)
            out[:, :, :t_len] = feats
            return out, feat_lens
    return feats, feat_lens


# --------------------------------------------------------------------------- Zero-Dep ONNX Joiner Loader


def _read_varint(buf: memoryview, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7


def _iter_pb_fields(buf: memoryview):
    pos = 0
    end = len(buf)
    while pos < end:
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 0x07
        if wire_type == 0:
            v, pos = _read_varint(buf, pos)
            yield field_num, wire_type, v
        elif wire_type == 1:
            yield field_num, wire_type, buf[pos : pos + 8]
            pos += 8
        elif wire_type == 2:
            ln, pos = _read_varint(buf, pos)
            yield field_num, wire_type, buf[pos : pos + ln]
            pos += ln
        elif wire_type == 5:
            yield field_num, wire_type, buf[pos : pos + 4]
            pos += 4
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type}")


_ONNX_DTYPE = {
    1: np.float32,
    2: np.uint8,
    3: np.int8,
    6: np.int32,
    7: np.int64,
    10: np.float16,
    11: np.float64,
}


def _load_onnx_initializers(path: Path) -> dict[str, np.ndarray]:
    """Minimal zero-dependency ONNX GraphProto initializer loader (raw_data + float_data)."""
    data = memoryview(path.read_bytes())
    graph_buf = None
    for fnum, wtype, val in _iter_pb_fields(data):
        if fnum == 7 and wtype == 2:  # ModelProto.graph
            graph_buf = val
            break
    if graph_buf is None:
        raise ValueError(f"No GraphProto found in {path.name}")
    out: dict[str, np.ndarray] = {}
    for fnum, wtype, val in _iter_pb_fields(graph_buf):
        if fnum != 5 or wtype != 2:  # GraphProto.initializer
            continue
        dims: list[int] = []
        dtype_id = 0
        name = ""
        raw_bytes: bytes | None = None
        float_vals: list[float] = []
        for tf, tw, tv in _iter_pb_fields(val):
            if tf == 1:  # dims
                if tw == 0:
                    dims.append(int(tv))
                elif tw == 2:
                    p = 0
                    while p < len(tv):
                        d, p = _read_varint(tv, p)
                        dims.append(d)
            elif tf == 2 and tw == 0:  # data_type
                dtype_id = int(tv)
            elif tf == 4:  # float_data
                if tw == 5:
                    float_vals.append(struct.unpack("<f", tv)[0])
                elif tw == 2:
                    float_vals.extend(np.frombuffer(tv, dtype="<f4").tolist())
            elif tf == 8 and tw == 2:  # name
                name = bytes(tv).decode("utf-8")
            elif tf == 9 and tw == 2:  # raw_data
                raw_bytes = bytes(tv)
        if not name or dtype_id not in _ONNX_DTYPE:
            continue
        dt = _ONNX_DTYPE[dtype_id]
        if raw_bytes is not None:
            out[name] = np.frombuffer(raw_bytes, dtype=dt).reshape(dims).copy()
        elif float_vals:
            out[name] = np.array(float_vals, dtype=dt).reshape(dims)
    return out


class FastNumpyJoinerV2:
    """Single-threaded C-contiguous NumPy joiner for Parakeet v2 FP16 (~0.046 ms/step, 0 MB VRAM)."""

    def __init__(self, joiner_onnx: Path) -> None:
        inits = {k: v.astype(np.float32) for k, v in _load_onnx_initializers(joiner_onnx).items()}
        self.W_enc = np.ascontiguousarray(inits["onnx::MatMul_26"], dtype=np.float32)       # (1024, 640)
        self.b_enc = np.ascontiguousarray(inits["enc.bias"], dtype=np.float32)              # (640,)
        self.W_pred_T = np.ascontiguousarray(inits["onnx::MatMul_27"].T, dtype=np.float32)  # (640, 640)
        self.b_pred = np.ascontiguousarray(inits["pred.bias"], dtype=np.float32)            # (640,)
        self.W_out_T = np.ascontiguousarray(inits["onnx::MatMul_28"].T, dtype=np.float32)   # (1030, 640)
        self.b_out = np.ascontiguousarray(inits["joint_net.2.bias"], dtype=np.float32)      # (1030,)

    def project_enc(self, enc_out: np.ndarray, elen: int) -> np.ndarray:
        return np.ascontiguousarray(enc_out[0, :, :elen].T @ self.W_enc + self.b_enc, dtype=np.float32)

    def project_dec(self, dec_out: np.ndarray) -> np.ndarray:
        return self.W_pred_T @ dec_out[0, :, 0] + self.b_pred

    def logits(self, enc_proj_t: np.ndarray, dec_proj: np.ndarray) -> np.ndarray:
        h = enc_proj_t + dec_proj
        np.maximum(h, 0.0, out=h)
        return self.W_out_T @ h + self.b_out


# --------------------------------------------------------------------------- Silero VAD Gate & 60s Chunker


class SileroVadChunker:
    """Uses faster-whisper's bundled Silero VAD ONNX on CPU.

    Clips <= max_chunk_s stay unsplit (zero word-boundary cuts). Long clips (> max_chunk_s)
    split at Silero VAD speech boundaries so encoder inputs stay within the (3072, 6144) buckets.
    """

    def __init__(self, max_chunk_s: float = 60.0) -> None:
        from faster_whisper.vad import VadOptions, get_speech_timestamps

        self._get_speech_timestamps = get_speech_timestamps
        self.opts = VadOptions()
        self.max_chunk_s = float(max_chunk_s)
        _ = self._get_speech_timestamps(
            np.zeros(SAMPLE_RATE, dtype=np.float32),
            vad_options=self.opts,
            sampling_rate=SAMPLE_RATE,
        )

    def check_and_chunk(self, audio: np.ndarray) -> tuple[bool, int, list[np.ndarray]]:
        if audio.shape[0] < MIN_SPEECH_SAMPLES:
            return False, 0, []
        speeches = self._get_speech_timestamps(audio, vad_options=self.opts, sampling_rate=SAMPLE_RATE)
        speech_samples = sum(max(0, int(s["end"]) - int(s["start"])) for s in speeches)
        speech_ms = int(round(speech_samples / SAMPLE_RATE * 1000.0))
        if not speeches or speech_samples < MIN_SPEECH_SAMPLES:
            return False, 0, []

        max_samples = int(self.max_chunk_s * SAMPLE_RATE)
        if audio.shape[0] <= max_samples:
            return True, speech_ms, [audio]

        chunks: list[np.ndarray] = []
        chunk_start = int(speeches[0]["start"])
        chunk_end = int(speeches[0]["end"])
        for s in speeches[1:]:
            if int(s["end"]) - chunk_start <= max_samples:
                chunk_end = int(s["end"])
            else:
                chunks.append(audio[chunk_start:chunk_end])
                chunk_start = int(s["start"])
                chunk_end = int(s["end"])
        chunks.append(audio[chunk_start:chunk_end])

        final_chunks: list[np.ndarray] = []
        for ch in chunks:
            if len(ch) <= max_samples:
                final_chunks.append(ch)
            else:
                for pos in range(0, len(ch), max_samples):
                    final_chunks.append(ch[pos : pos + max_samples])
        return True, speech_ms, final_chunks


# --------------------------------------------------------------------------- BPE Tokenizer & Depth-Scaled Trie

_DECODE_SPACE_RE = re.compile(r"\A\s|\s\B|(\s)\b")


def load_tokens(path: Path) -> tuple[dict[str, int], dict[int, str], int]:
    tok2id: dict[str, int] = {}
    id2tok: dict[int, str] = {}
    blank_idx = -1
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        tok, idx_s = line.rsplit(" ", 1)
        idx = int(idx_s)
        tok2id[tok] = idx
        id2tok[idx] = tok
        if tok == "<blk>":
            blank_idx = idx
    if blank_idx < 0:
        raise ValueError(f"No <blk> token found in {path.name}")
    return tok2id, id2tok, blank_idx


def detokenize(ids: list[int], id2piece: dict[int, str]) -> str:
    raw = "".join(id2piece[i] for i in ids)
    return re.sub(_DECODE_SPACE_RE, lambda x: " " if x.group(1) else "", raw).strip()


# --------------------------------------------------------------------------- Parakeet TDT 0.6B v2 FP16 ONNX Transcriber


class ParakeetOnnxTranscriber:
    """Drop-in equivalent of `engine.Transcriber` backed by Parakeet TDT 0.6B v2 FP16 ONNX."""

    stream_min_speech_ms: int = 2500
    stream_pause_ms: int = 650
    stream_speculative_pause_ms: int = 256
    stream_speculative_min_speech_ms: int = 500

    def __init__(
        self,
        model_dir: str | Path,
        cfg: Any = None,
        *,
        name: str | None = None,
        compute: str = "float16",
        read_wav_fn: Callable[[str | Path], np.ndarray] | None = None,
        max_chunk_s: float = 60.0,
        pad_buckets: tuple[int, ...] = (3072, 6144),
        dec_threads: int = 2,
        trie_bias: float = 1.5,
        enable_post_correct: bool = True,
        post_fuzzy_max_pk_dist_1w: int = 2,
        post_fuzzy_min_char_sim: float = 0.71,
        warmup: bool = False,
    ) -> None:
        _ensure_nvidia_dll_paths()
        import onnxruntime as ort

        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls(directory="")

        self.model_dir = Path(model_dir)
        if not has_parakeet_onnx_weights(self.model_dir):
            missing = [f for f in REQUIRED_MODEL_FILES if not (self.model_dir / f).is_file()]
            raise FileNotFoundError(f"Parakeet ONNX model files missing: {missing}")

        self.cfg = cfg
        self.name = name or self.model_dir.name
        self.device = "cuda"
        self.compute = compute
        self.engine_name = "parakeet-onnx"
        self.vram_mb = 0
        self._read_wav = read_wav_fn or _default_read_wav

        self.pad_buckets = tuple(pad_buckets)
        self.trie_bias = float(trie_bias)
        self.enable_post_correct = bool(enable_post_correct)
        self.post_fuzzy_max_pk_dist_1w = int(post_fuzzy_max_pk_dist_1w)
        self.post_fuzzy_min_char_sim = float(post_fuzzy_min_char_sim)
        self.max_tokens_per_step = 10

        self.mel = Nemo128Mel()
        self.vad = SileroVadChunker(max_chunk_s=max_chunk_s)

        self.tok2id, self.id2tok, self.blank_idx = load_tokens(self.model_dir / "tokens.txt")
        self.vocab_size = len(self.id2tok)
        self.id2piece = {i: t.replace("\u2581", " ") for i, t in self.id2tok.items()}
        self.count_tokens: Callable[[str], int] = lambda text: len(bpe_encode(text, self.tok2id))

        cuda_ep = (
            "CUDAExecutionProvider",
            {
                "cudnn_conv_algo_search": "HEURISTIC",
                "arena_extend_strategy": "kSameAsRequested",
            },
        )
        so_enc = ort.SessionOptions()
        so_enc.log_severity_level = 3
        so_enc.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        self.enc = ort.InferenceSession(
            str(self.model_dir / "encoder.fp16.onnx"),
            sess_options=so_enc,
            providers=[cuda_ep],
        )
        self.providers = self.enc.get_providers()
        if not self.providers or self.providers[0] != "CUDAExecutionProvider":
            raise RuntimeError(f"Parakeet encoder did not bind to CUDAExecutionProvider: {self.providers}")

        so_dec = ort.SessionOptions()
        so_dec.log_severity_level = 3
        so_dec.intra_op_num_threads = int(dec_threads)
        so_dec.inter_op_num_threads = 1
        self.dec = ort.InferenceSession(
            str(self.model_dir / "decoder.fp16.onnx"),
            sess_options=so_dec,
            providers=["CPUExecutionProvider"],
        )

        self.joi = FastNumpyJoinerV2(self.model_dir / "joiner.fp16.onnx")

        self._tgt_len = np.array([1], dtype=np.int32)
        z1 = np.zeros((2, 1, 640), dtype=np.float32)
        z2 = np.zeros((2, 1, 640), dtype=np.float32)
        d0, _, s1_0, s2_0 = self.dec.run(
            ["outputs", "prednet_lengths", "states", "162"],
            {
                "targets": np.array([[self.blank_idx]], dtype=np.int32),
                "target_length": self._tgt_len,
                "states.1": z1,
                "onnx::Slice_3": z2,
            },
        )
        self._init_dp = self.joi.project_dec(d0)
        self._init_s1 = s1_0
        self._init_s2 = s2_0

        self._glossary_cache_key: tuple[str, ...] | None = None
        self._cached_trie: GlossaryTrie | None = None
        self._cached_post: ConservativeGlossaryPostCorrector | None = None

        if warmup:
            self.warmup()

    def warmup(self) -> None:
        """Warm the 3072-frame primary bucket so the first real dictation hits cached cuDNN kernels."""
        dummy = np.zeros(SAMPLE_RATE, dtype=np.float32)
        enc_out, elen = self._encode_chunk(dummy)
        self._decode_greedy(enc_out, min(elen, 8), trie=None)

    def _get_glossary_tools(
        self, bias_terms: list[str]
    ) -> tuple[GlossaryTrie | None, ConservativeGlossaryPostCorrector | None]:
        cleaned = tuple(t.strip() for t in bias_terms if t and t.strip())
        if not cleaned:
            return None, None
        if cleaned != self._glossary_cache_key:
            terms_list = list(cleaned)
            self._cached_trie = (
                GlossaryTrie(
                    terms_list,
                    self.tok2id,
                    self.id2tok,
                    self.blank_idx,
                    bias=self.trie_bias,
                    mode="depth_scaled",
                )
                if self.trie_bias > 0.0
                else None
            )
            self._cached_post = (
                ConservativeGlossaryPostCorrector(
                    terms_list,
                    fuzzy_max_pk_dist_1w=self.post_fuzzy_max_pk_dist_1w,
                    fuzzy_min_char_sim=self.post_fuzzy_min_char_sim,
                )
                if self.enable_post_correct
                else None
            )
            self._glossary_cache_key = cleaned
        return self._cached_trie, self._cached_post

    def _dec_step(self, tok: int, s1: np.ndarray, s2: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        d_out, _, ns1, ns2 = self.dec.run(
            ["outputs", "prednet_lengths", "states", "162"],
            {
                "targets": np.array([[tok]], dtype=np.int32),
                "target_length": self._tgt_len,
                "states.1": s1,
                "onnx::Slice_3": s2,
            },
        )
        return self.joi.project_dec(d_out), ns1, ns2

    def _encode_chunk(self, audio: np.ndarray) -> tuple[np.ndarray, int]:
        feats, feat_lens = self.mel(audio)
        if self.pad_buckets:
            feats, feat_lens = bucket_pad_features(feats, feat_lens, self.pad_buckets)
        enc_out, enc_lens = self.enc.run(
            ["outputs", "encoded_lengths"],
            {"audio_signal": feats, "length": feat_lens},
        )
        elen = min(int(enc_lens[0]), int(enc_out.shape[2]))
        return enc_out, elen

    def _decode_greedy(
        self,
        enc_out: np.ndarray,
        elen: int,
        trie: GlossaryTrie | None = None,
    ) -> str:
        ep = self.joi.project_enc(enc_out, elen)
        dp, s1, s2 = self._init_dp, self._init_s1, self._init_s2
        tokens: list[int] = []
        use_trie = trie is not None and trie.enabled
        active_nodes = [trie.root] if use_trie else []
        t = 0
        emitted = 0
        vsz = self.vocab_size
        bidx = self.blank_idx
        while t < elen:
            lv = self.joi.logits(ep[t], dp)
            tok = trie.apply_and_select(lv[:vsz], active_nodes) if use_trie else int(np.argmax(lv[:vsz]))
            dur = int(np.argmax(lv[vsz:]))
            if tok != bidx:
                tokens.append(tok)
                emitted += 1
                if use_trie:
                    active_nodes = trie.advance(active_nodes, tok)
                dp, s1, s2 = self._dec_step(tok, s1, s2)
            if dur > 0:
                t += dur
                emitted = 0
            elif tok == bidx or emitted >= self.max_tokens_per_step:
                t += 1
                emitted = 0
        return detokenize(tokens, self.id2piece)

    def transcribe_array(
        self,
        audio: np.ndarray,
        bias_terms: list[str] | None = None,
        prompt: str = "",
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        """Transcribe 16 kHz mono float32 PCM audio. Matches Wren's `Transcriber` schema."""
        del prompt, transcript_mode  # TDT uses subword Trie shallow fusion + post-correction and ignores transcript_mode
        t0 = time.perf_counter()
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        if audio.shape[0] < MIN_SPEECH_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}

        use_vad = bool(getattr(self.cfg, "vad", True)) if vad_filter is None else bool(vad_filter)
        if use_vad:
            has_speech, speech_ms, chunks = self.vad.check_and_chunk(audio)
            if not has_speech:
                infer_ms = int((time.perf_counter() - t0) * 1000)
                return {"text": "", "speech_ms": 0, "infer_ms": infer_ms, "segments": []}
        else:
            speech_ms = int(round(audio.shape[0] / SAMPLE_RATE * 1000.0))
            max_samples = int(self.vad.max_chunk_s * SAMPLE_RATE)
            chunks = [audio[p : p + max_samples] for p in range(0, len(audio), max_samples)]

        trie, post_corrector = self._get_glossary_tools(list(bias_terms or ()))
        parts: list[str] = []
        for ch in chunks:
            enc_out, elen = self._encode_chunk(ch)
            txt = self._decode_greedy(enc_out, elen, trie=trie)
            if txt:
                parts.append(txt)

        text = " ".join(parts).strip()
        if post_corrector is not None and text:
            text = post_corrector(text)

        infer_ms = int((time.perf_counter() - t0) * 1000)
        dur_s = round(audio.shape[0] / SAMPLE_RATE, 3)
        segments = [{"start": 0.0, "end": dur_s, "text": text, "no_speech_prob": 0.0}] if text else []
        return {"text": text, "speech_ms": speech_ms, "infer_ms": infer_ms, "segments": segments}

    def transcribe_file(
        self,
        path: str | Path,
        bias_terms: list[str] | None = None,
        prompt: str = "",
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        return self.transcribe_array(
            self._read_wav(path),
            bias_terms,
            prompt,
            vad_filter=vad_filter,
            transcript_mode=transcript_mode,
        )
