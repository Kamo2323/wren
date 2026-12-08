"""Cohere Transcribe 2 Nano ONNX CUDA backend for Windows.

Drop-in equivalent of `engine.Transcriber` / `parakeet_onnx_backend.ParakeetOnnxTranscriber`:

- Pure-NumPy 128-bin log-mel extractor matching Hugging Face `CohereAsrFeatureExtractor`.
- FP16 encoder (`encoder_model_fp16.onnx`, hoisted cross-attention K/V) on ONNX Runtime CUDA with
  `ORT_ENABLE_BASIC`, bucket-padded and length-masked, one captured CUDA graph per bucket.
- Greedy decoder, best available first:
  1. `decoder_static_{fp16,fp32}.onnx`: single-token decoder over fixed 512-slot K/V buffers (see
     `bench/out/cohere_win_bench/make_static_decoder.py`). Static shapes let ONNX Runtime capture each
     step as a CUDA graph, so a step costs one graph launch instead of ~540 kernel launches. K/V stay on
     the GPU in two ping-pong buffer sets.
  2. `decoder_model_merged.onnx` (Masterx FP32): CUDA IO binding, K/V resident on the GPU.
  3. `decoder_model_merged_int8.onnx` (Masterx INT8): CPU.
- Prompt `[13764, 7, 4, 5, 221|222, 62]` (`verbatim` | `clean`), EOS 3, duration-scaled token budget and
  a repetition guard for runaway loops.
- Shared `GlossaryTrie` depth-scaled logit biasing plus `ConservativeGlossaryPostCorrector`.
- Silero VAD silence gate (as Parakeet) and the upstream 35 s lowest-energy splitter.

Zero extra Python dependencies beyond `numpy`, `onnxruntime-gpu`, `tokenizers` and `faster-whisper`
(for the bundled Silero VAD ONNX). Privacy: transcript text only leaves this module in return values.
"""
from __future__ import annotations

import json
import math
import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

import time
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .glossary_bias import ConservativeGlossaryPostCorrector, GlossaryTrie
from .parakeet_onnx_backend import _default_read_wav, _ensure_nvidia_dll_paths

SAMPLE_RATE = 16000
N_FFT = 512
WIN_LENGTH = 400
HOP_LENGTH = 160
N_MELS = 128
PREEMPHASIS = 0.97
LOG_ZERO_GUARD = float(2.0**-24)
NORM_EPS = 1e-5
MIN_SPEECH_SAMPLES = SAMPLE_RATE // 10  # 100 ms minimum speech gate (matches Parakeet's Silero gate)

EOS_TOKEN_ID = 3
PROMPT_PREFIX_IDS = (13764, 7, 4, 5)  # ▁, <|startofcontext|>, <|startoftranscript|>, <|pnc|>
MODE_TOKEN_IDS: dict[str, int] = {
    "verbatim": 221,  # <|verbatim|>
    "clean": 222,  # <|clean|>
}
ENGLISH_TOKEN_ID = 62  # <|en|>
MAX_SEQUENCE_LENGTH = 512  # generation_config max_length: prompt + generated tokens
MAX_NEW_TOKENS = MAX_SEQUENCE_LENGTH - 6
# Token budget per chunk. Wren's 349 corpus references run at 3.4 tokens per second of audio (median),
# 5.6 (p99) and 6.8 (max); 12 tok/s + 24 leaves 1.75x headroom over the fastest clip and stops a runaway
# loop on a short clip after a few dozen tokens instead of 506.
TOKENS_PER_SECOND_CAP = 12.0
TOKEN_CAP_SLACK = 24
# Encoder buckets in mel frames (10 ms each). The largest must hold a full 35 s chunk (3500 frames).
# Every bucket keeps its own captured CUDA graph memory: on the RTX 3060 Ti, 7 buckets (512-step) cost
# 3,071 MiB, these 3 cost 2,109 MiB at the same 10 s latency (95 ms vs 97 ms).
DEFAULT_PAD_BUCKETS = (1024, 2048, 3584)
MASK_NEG = -1.0e4  # finite in fp16; exp(-1e4) == 0 in every precision


def build_prompt_ids(transcript_mode: str = "verbatim", *, lang_token_id: int = ENGLISH_TOKEN_ID) -> list[int]:
    """Assemble exact Cohere Transcribe 2 decoder prompt IDs `[13764, 7, 4, 5, 221|222, 62]`."""
    mode_id = MODE_TOKEN_IDS.get(transcript_mode)
    if mode_id is None:
        raise ValueError("transcript_mode must be 'clean' or 'verbatim'")
    return [*PROMPT_PREFIX_IDS, mode_id, int(lang_token_id)]


def max_tokens_for_duration(duration_s: float) -> int:
    """Greedy token budget for a chunk of `duration_s` seconds (never above 506)."""
    return int(min(MAX_NEW_TOKENS, math.ceil(max(0.0, duration_s) * TOKENS_PER_SECOND_CAP) + TOKEN_CAP_SLACK))


# --------------------------------------------------------------------------- log-mel features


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


def _build_slaney_mel_fb(
    sr: int = SAMPLE_RATE,
    n_fft: int = N_FFT,
    n_mels: int = N_MELS,
    fmin: float = 0.0,
    fmax: float = SAMPLE_RATE / 2.0,
) -> np.ndarray:
    """Slaney-scale, Slaney-normalised triangular filters, as `transformers.audio_utils.mel_filter_bank`."""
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


def _build_symmetric_hann(win_length: int = WIN_LENGTH, n_fft: int = N_FFT) -> np.ndarray:
    """`torch.hann_window(win_length, periodic=False)` centred in `n_fft`, as `torch.stft` pads it."""
    w = 0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(win_length, dtype=np.float64) / (win_length - 1))
    pad_left = (n_fft - win_length) // 2
    out = np.zeros(n_fft, dtype=np.float32)
    out[pad_left : pad_left + win_length] = w.astype(np.float32)
    return out


class CohereMelExtractor:
    """Pure-NumPy 128-bin log-mel extractor matching Hugging Face `CohereAsrFeatureExtractor`.

    Same maths as `transformers.models.cohere_asr.feature_extraction_cohere_asr` (5.27): preemphasis 0.97,
    centred STFT (`n_fft=512`, symmetric Hann of 400, hop 160, zero padding), power spectrum, Slaney mel,
    `log(x + 2**-24)`, per-feature mean / unbiased-std normalisation over the valid frames, padded frames
    zeroed. Inference uses zero dither. Returns `(input_features (1, T, 128) float32, input_lengths (1,) int64)`.
    """

    def __init__(
        self,
        *,
        sample_rate: int = SAMPLE_RATE,
        n_fft: int = N_FFT,
        win_length: int = WIN_LENGTH,
        hop_length: int = HOP_LENGTH,
        n_mels: int = N_MELS,
        preemphasis: float = PREEMPHASIS,
    ) -> None:
        self.sample_rate = int(sample_rate)
        self.n_fft = int(n_fft)
        self.win_length = int(win_length)
        self.hop_length = int(hop_length)
        self.n_mels = int(n_mels)
        self.hann_win = _build_symmetric_hann(self.win_length, self.n_fft)
        self.mel_fb = _build_slaney_mel_fb(self.sample_rate, self.n_fft, self.n_mels, 0.0, self.sample_rate / 2.0)
        self.preemph = np.float32(preemphasis)
        self.guard = np.float32(LOG_ZERO_GUARD)
        self.eps = np.float32(NORM_EPS)

    def __call__(self, audio: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        x = np.asarray(audio, dtype=np.float32).reshape(-1)
        n = x.shape[0]
        if n == 0:
            return np.zeros((1, 0, self.n_mels), dtype=np.float32), np.array([0], dtype=np.int64)

        xp = np.empty_like(x)
        xp[0] = x[0]
        if n > 1:
            xp[1:] = x[1:] - self.preemph * x[:-1]

        pad_amt = self.n_fft // 2
        xpad = np.pad(xp, (pad_amt, pad_amt), mode="constant", constant_values=0.0)
        n_frames = (xpad.shape[0] - self.n_fft) // self.hop_length + 1
        # features_lengths = (len + n_fft // 2 * 2 - n_fft) // hop_length
        feat_len = max(1, min(n_frames, (n + 2 * pad_amt - self.n_fft) // self.hop_length))

        stride = xpad.strides[0]
        frames = np.lib.stride_tricks.as_strided(
            xpad, shape=(n_frames, self.n_fft), strides=(self.hop_length * stride, stride)
        )
        spec_c = np.fft.rfft(frames * self.hann_win, axis=-1)
        power = spec_c.real.astype(np.float32) ** 2 + spec_c.imag.astype(np.float32) ** 2
        log_mel = np.log(power @ self.mel_fb + self.guard)  # (n_frames, n_mels)

        valid = log_mel[:feat_len, :]
        mean = valid.mean(axis=0, keepdims=True)
        diff = valid - mean
        var = np.sum(diff * diff, axis=0, keepdims=True) / np.float32(max(1, feat_len - 1))
        normed = diff / (np.sqrt(var) + self.eps)

        out = np.zeros_like(log_mel)
        out[:feat_len, :] = normed
        return np.ascontiguousarray(out[None, :, :], dtype=np.float32), np.array([feat_len], dtype=np.int64)


def pick_bucket(n_frames: int, buckets: tuple[int, ...]) -> int | None:
    """Smallest bucket holding `n_frames` mel frames, or None if none does."""
    for b in buckets:
        if n_frames <= b:
            return int(b)
    return None


def bucket_pad_features(
    feats: np.ndarray,
    feat_lens: np.ndarray,
    buckets: tuple[int, ...] = DEFAULT_PAD_BUCKETS,
) -> tuple[np.ndarray, np.ndarray]:
    """Zero-pad time-first mel `(1, T, 128)` to the smallest bucket holding its valid frames.

    Frames past `feat_lens` are masked by the encoder, so they are dropped before padding. Inputs longer
    than every bucket pass through unpadded."""
    valid = int(feat_lens[0])
    b = pick_bucket(valid, tuple(buckets))
    if b is None:
        return feats, feat_lens
    out = np.zeros((feats.shape[0], b, feats.shape[2]), dtype=np.float32)
    n = min(valid, feats.shape[1])
    out[:, :n, :] = feats[:, :n, :]
    return out, feat_lens


# --------------------------------------------------------------------------- 35 s energy splitter

MAX_AUDIO_CLIP_S = 35.0
SPLIT_SEARCH_WINDOW_S = 5.0
ENERGY_WINDOW_SAMPLES = SAMPLE_RATE // 10  # 100 ms = 1600 samples


def _find_split_point_energy(
    waveform: np.ndarray,
    start_idx: int,
    end_idx: int,
    window_samples: int = ENERGY_WINDOW_SAMPLES,
) -> int:
    """Start of the quietest `window_samples` window in `[start_idx, end_idx)`, as upstream.

    Upstream scans window starts `range(0, len - window, window)`, so the last full window of the search
    range is never a candidate; ties go to the earliest window."""
    segment = waveform[start_idx:end_idx]
    if segment.shape[0] <= window_samples:
        return (start_idx + end_idx) // 2
    n_win = -(-(segment.shape[0] - window_samples) // window_samples)
    usable = segment[: n_win * window_samples].reshape(n_win, window_samples).astype(np.float64)
    energies = np.sqrt(np.mean(usable * usable, axis=1))
    return start_idx + int(np.argmin(energies)) * window_samples


def split_audio_energy_spans(
    audio: np.ndarray,
    *,
    sample_rate: int = SAMPLE_RATE,
    max_clip_s: float = MAX_AUDIO_CLIP_S,
    search_window_s: float = SPLIT_SEARCH_WINDOW_S,
    energy_window_samples: int = ENERGY_WINDOW_SAMPLES,
) -> list[tuple[int, int]]:
    """`(start, end)` sample spans: audio over 35 s splits at the lowest-energy 100 ms window in `[30 s, 35 s]`
    of each chunk (`CohereAsrFeatureExtractor._split_audio_chunks_energy`)."""
    x = np.asarray(audio, dtype=np.float32).reshape(-1)
    total = x.shape[0]
    if total == 0:
        return []
    chunk_size = max(1, int(round(max_clip_s * sample_rate)))
    if total <= chunk_size:
        return [(0, total)]
    search_size = max(1, int(round(search_window_s * sample_rate)))
    spans: list[tuple[int, int]] = []
    idx = 0
    while idx < total:
        if idx + chunk_size >= total:
            spans.append((idx, total))
            break
        search_start = max(idx, idx + chunk_size - search_size)
        search_end = min(idx + chunk_size, total)
        if search_end <= search_start:
            split_point = idx + chunk_size
        else:
            split_point = _find_split_point_energy(x, search_start, search_end, energy_window_samples)
        split_point = max(idx + 1, min(split_point, total))
        spans.append((idx, split_point))
        idx = split_point
    return [(s, e) for s, e in spans if e > s]


def split_audio_energy(
    audio: np.ndarray,
    *,
    sample_rate: int = SAMPLE_RATE,
    max_clip_s: float = MAX_AUDIO_CLIP_S,
    search_window_s: float = SPLIT_SEARCH_WINDOW_S,
    energy_window_samples: int = ENERGY_WINDOW_SAMPLES,
) -> list[np.ndarray]:
    """Split audio longer than 35 s at the lowest-energy 100 ms window inside `[30 s, 35 s]`."""
    x = np.asarray(audio, dtype=np.float32).reshape(-1)
    return [
        x[s:e]
        for s, e in split_audio_energy_spans(
            x,
            sample_rate=sample_rate,
            max_clip_s=max_clip_s,
            search_window_s=search_window_s,
            energy_window_samples=energy_window_samples,
        )
    ]


# --------------------------------------------------------------------------- offline model discovery


REQUIRED_BASE_FILES = (
    "config.json",
    "tokenizer.json",
    "encoder_model_fp16.onnx",
    "encoder_model_fp16.onnx_data",
)
# Wren's static-K/V decoders first (CUDA graphs), then Masterx's growing-K/V decoders. Masterx's
# `decoder_model_merged_fp16.onnx` is a copy of its INT8 CPU decoder (quantize.py), so it is never listed.
STATIC_DECODER_FILES = ("decoder_static_fp16.onnx", "decoder_static_fp32.onnx")
DYNAMIC_DECODER_FILES = ("decoder_model_merged.onnx", "decoder_model_merged_int8.onnx")
DECODER_CANDIDATE_FILES = STATIC_DECODER_FILES + DYNAMIC_DECODER_FILES


def _is_cohere_config(folder: Path) -> bool:
    cfg_path = folder / "config.json"
    if not cfg_path.is_file():
        return False
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    return isinstance(cfg, dict) and cfg.get("model_type") == "cohere_asr_v2"


def find_decoder_onnx(folder: Path, preferred: str | None = None) -> Path | None:
    """First complete decoder ONNX graph (graph + external `_data` file) in `folder`."""
    candidates = (preferred,) if preferred else DECODER_CANDIDATE_FILES
    for fname in candidates:
        onnx_path = folder / fname
        data_path = folder / f"{fname}_data"
        if onnx_path.is_file() and data_path.is_file():
            return onnx_path
    return None


def has_cohere_onnx_weights(folder: Path, *, decoder_filename: str | None = None) -> bool:
    if not _is_cohere_config(folder):
        return False
    if not all((folder / name).is_file() for name in REQUIRED_BASE_FILES):
        return False
    return find_decoder_onnx(folder, preferred=decoder_filename) is not None


def resolve_cohere_model_dir(models_dir: Path, name: str) -> Path:
    """Resolve a Cohere Transcribe 2 Nano ONNX directory strictly on disk (never downloads).

    A macOS quantisation suffix (`-8bit`, `-q8`, `-q4`) falls back to the unsuffixed sibling folder."""
    p = Path(name)
    direct = p if p.is_absolute() else Path(models_dir) / name
    if has_cohere_onnx_weights(direct):
        return direct
    if not p.is_absolute():
        for suffix in ("-8bit", "-q8", "-q4"):
            if name.endswith(suffix):
                sib = Path(models_dir) / name[: -len(suffix)]
                if has_cohere_onnx_weights(sib):
                    return sib
    raise FileNotFoundError(f"Cohere ONNX model {name} is not installed")


def cohere_onnx_problem() -> str | None:
    """Short reason why ONNX CUDA Cohere cannot run here, or None if ready."""
    _ensure_nvidia_dll_paths()
    try:
        import tokenizers  # noqa: F401
    except Exception as e:  # noqa: BLE001
        return f"tokenizers unavailable ({type(e).__name__})"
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


def _np_dtype(onnx_type: str) -> type:
    return np.float16 if "float16" in str(onnx_type) else np.float32


def _subsampled_length(mel_frames: int, layers: int = 3) -> int:
    valid = int(mel_frames)
    for _ in range(layers):
        valid = (valid - 1) // 2 + 1
    return valid


def _cross_bias(s_enc: int, valid_enc: int, dtype: type = np.float32) -> np.ndarray:
    bias = np.zeros((1, 1, 1, s_enc), dtype=dtype)
    if valid_enc < s_enc:
        bias[..., valid_enc:] = dtype(MASK_NEG)
    return bias


# --------------------------------------------------------------------------- CUDA encoder (fixed buffers)


class _CudaBucketEncoder:
    """FP16 encoder on CUDA with one fixed input/output buffer set per bucket.

    Fixed shapes and addresses let ONNX Runtime capture each bucket as a CUDA graph (`gpu_graph_id`
    per bucket); the cross-attention K/V outputs stay on the GPU for the decoder to bind directly."""

    def __init__(self, ort: Any, sess: Any, buckets: tuple[int, ...], use_cuda_graph: bool, subsampling_layers: int):
        self.ort = ort
        self.sess = sess
        self.buckets = tuple(int(b) for b in buckets)
        self.cross_names = [o.name for o in sess.get_outputs() if o.name.startswith("cross_attn.")]
        out_types = {o.name: o.type for o in sess.get_outputs()}
        if any(_np_dtype(out_types[n]) is not np.float32 for n in self.cross_names):
            raise RuntimeError("Cohere encoder cross-attention outputs must be float32")
        self.s_enc = [_subsampled_length(b, subsampling_layers) for b in self.buckets]
        self._pad = [np.zeros((1, b, N_MELS), dtype=np.float32) for b in self.buckets]
        self.feats = [ort.OrtValue.ortvalue_from_numpy(p, "cuda", 0) for p in self._pad]
        self.lens = [ort.OrtValue.ortvalue_from_numpy(np.zeros((1,), np.int64), "cuda", 0) for _ in self.buckets]
        self.outs = [
            [ort.OrtValue.ortvalue_from_shape_and_type([1, 8, s, 128], np.float32, "cuda", 0) for _ in self.cross_names]
            for s in self.s_enc
        ]
        self.io = []
        self.ro = []
        for i in range(len(self.buckets)):
            io = sess.io_binding()
            io.bind_ortvalue_input("input_features", self.feats[i])
            io.bind_ortvalue_input("input_lengths", self.lens[i])
            for name, v in zip(self.cross_names, self.outs[i]):
                io.bind_ortvalue_output(name, v)
            ro = ort.RunOptions()
            if use_cuda_graph:
                ro.add_run_config_entry("gpu_graph_id", str(1 + i))
            self.io.append(io)
            self.ro.append(ro)

    def run(self, feats: np.ndarray, feat_lens: np.ndarray) -> int:
        """Encode one chunk; returns the bucket index whose output buffers now hold its K/V."""
        valid = int(feat_lens[0])
        b = pick_bucket(valid, self.buckets)
        if b is None:
            raise RuntimeError(f"chunk of {valid} mel frames exceeds the largest encoder bucket")
        i = self.buckets.index(b)
        pad = self._pad[i]
        n = min(valid, feats.shape[1])
        pad[0, :n, :] = feats[0, :n, :]
        pad[0, n:, :] = 0.0
        self.feats[i].update_inplace(pad)
        self.lens[i].update_inplace(np.asarray(feat_lens, dtype=np.int64).reshape(1))
        self.sess.run_with_iobinding(self.io[i], self.ro[i])
        return i


# --------------------------------------------------------------------------- decoders


class _StaticCudaDecoder:
    """Single-token decoder over fixed K/V buffers, bound once per (bucket, parity).

    Step `p` reads K/V set `p % 2` and writes the other set; the graph writes slot `position_ids` and masks
    every later slot, so stale K/V from earlier chunks never receive attention."""

    def __init__(self, ort: Any, sess: Any, encoder: _CudaBucketEncoder, use_cuda_graph: bool):
        self.ort = ort
        self.sess = sess
        ins = {i.name: i for i in sess.get_inputs()}
        self.max_pos = int(ins[next(n for n in ins if n.startswith("past_key_values."))].shape[2])
        past_names = [n for n in ins if n.startswith("past_key_values.")]
        present_names = [o.name for o in sess.get_outputs() if o.name.startswith("present.")]
        cross_names = [n for n in ins if n.startswith("cross_attn.")]
        if cross_names != encoder.cross_names:
            raise RuntimeError("Cohere decoder and encoder cross-attention names differ")
        for n in [*past_names, *cross_names, "cross_bias"]:
            if _np_dtype(ins[n].type) is not np.float32:
                raise RuntimeError("Cohere static decoder must take float32 inputs")
        vocab = int(sess.get_outputs()[0].shape[-1])
        self._ids_np = np.zeros((1, 1), np.int64)
        self._pos_np = np.zeros((1, 1), np.int64)
        self.ids = ort.OrtValue.ortvalue_from_numpy(self._ids_np, "cuda", 0)
        self.pos = ort.OrtValue.ortvalue_from_numpy(self._pos_np, "cuda", 0)
        self.logits = ort.OrtValue.ortvalue_from_shape_and_type([1, 1, vocab], np.float32, "cuda", 0)
        kv_shape = np.zeros((1, 4, self.max_pos, 128), np.float32)
        self.kv = [[ort.OrtValue.ortvalue_from_numpy(kv_shape, "cuda", 0) for _ in past_names] for _ in range(2)]
        self.bias = [ort.OrtValue.ortvalue_from_shape_and_type([1, 1, 1, s], np.float32, "cuda", 0) for s in encoder.s_enc]
        self.s_enc = encoder.s_enc
        self.io: list[list[Any]] = []
        self.ro: list[list[Any]] = []
        for b in range(len(encoder.buckets)):
            ios, ros = [], []
            for parity in range(2):
                io = sess.io_binding()
                io.bind_ortvalue_input("input_ids", self.ids)
                io.bind_ortvalue_input("position_ids", self.pos)
                io.bind_ortvalue_input("cross_bias", self.bias[b])
                for name, v in zip(cross_names, encoder.outs[b]):
                    io.bind_ortvalue_input(name, v)
                for name, v in zip(past_names, self.kv[parity]):
                    io.bind_ortvalue_input(name, v)
                io.bind_ortvalue_output("logits", self.logits)
                for name, v in zip(present_names, self.kv[1 - parity]):
                    io.bind_ortvalue_output(name, v)
                ro = ort.RunOptions()
                if use_cuda_graph:
                    ro.add_run_config_entry("gpu_graph_id", str(1000 + 2 * b + parity))
                ios.append(io)
                ros.append(ro)
            self.io.append(ios)
            self.ro.append(ros)
        self._bucket = 0
        self._p = 0

    def begin(self, bucket: int, valid_enc: int, prompt_ids: list[int]) -> np.ndarray:
        self._bucket = bucket
        self.bias[bucket].update_inplace(_cross_bias(self.s_enc[bucket], valid_enc))
        self._p = 0
        lv = None
        for tok in prompt_ids:
            lv = self.step(tok)
        assert lv is not None
        return lv

    def step(self, token: int) -> np.ndarray:
        self._ids_np[0, 0] = token
        self._pos_np[0, 0] = self._p
        self.ids.update_inplace(self._ids_np)
        self.pos.update_inplace(self._pos_np)
        parity = self._p & 1
        self.sess.run_with_iobinding(self.io[self._bucket][parity], self.ro[self._bucket][parity])
        self._p += 1
        return self.logits.numpy()[0, -1]


class _StaticNumpyDecoder:
    """Static-K/V decoder driven with NumPy feeds (CPU sessions and unit-test fakes)."""

    def __init__(self, sess: Any):
        self.sess = sess
        ins = {i.name: i for i in sess.get_inputs()}
        self.past_names = [n for n in ins if n.startswith("past_key_values.")]
        self.max_pos = int(ins[self.past_names[0]].shape[2])
        self.out_names = [o.name for o in sess.get_outputs()]
        self.kv_dtype = _np_dtype(ins[self.past_names[0]].type)
        self.cross_names = [n for n in ins if n.startswith("cross_attn.")]
        self.cross_dtype = _np_dtype(ins[self.cross_names[0]].type) if self.cross_names else np.float32
        self.bias_dtype = _np_dtype(ins["cross_bias"].type) if "cross_bias" in ins else np.float32
        self._feed: dict[str, np.ndarray] = {}
        self._p = 0

    def begin(self, cross: list[np.ndarray], valid_enc: int, prompt_ids: list[int]) -> np.ndarray:
        s_enc = int(cross[0].shape[2])
        self._feed = {
            "cross_bias": _cross_bias(s_enc, valid_enc, self.bias_dtype),
            **{n: np.asarray(v, dtype=self.cross_dtype) for n, v in zip(self.cross_names, cross)},
            **{n: np.zeros((1, 4, self.max_pos, 128), dtype=self.kv_dtype) for n in self.past_names},
        }
        self._p = 0
        lv = None
        for tok in prompt_ids:
            lv = self.step(tok)
        assert lv is not None
        return lv

    def step(self, token: int) -> np.ndarray:
        self._feed["input_ids"] = np.array([[token]], dtype=np.int64)
        self._feed["position_ids"] = np.array([[self._p]], dtype=np.int64)
        outs = self.sess.run(self.out_names, self._feed)
        for n, v in zip(self.past_names, outs[1:]):
            self._feed[n] = v
        self._p += 1
        return outs[0][0, -1]


class _DynamicNumpyDecoder:
    """Masterx growing-K/V decoder with NumPy feeds (INT8 on CPU, unit-test fakes)."""

    def __init__(self, sess: Any, kv_heads: int, head_dim: int):
        self.sess = sess
        ins = {i.name: i for i in sess.get_inputs()}
        self.past_names = [n for n in ins if n.startswith("past_key_values.")]
        self.out_names = [o.name for o in sess.get_outputs()]
        self.kv_dtype = _np_dtype(ins[self.past_names[0]].type) if self.past_names else np.float32
        self.cross_names = [n for n in ins if n.startswith("cross_attn.")]
        self.cross_dtype = _np_dtype(ins[self.cross_names[0]].type) if self.cross_names else np.float32
        self.bias_dtype = _np_dtype(ins["cross_bias"].type) if "cross_bias" in ins else np.float32
        self.empty = np.zeros((1, kv_heads, 0, head_dim), dtype=self.kv_dtype)
        self.max_pos = MAX_SEQUENCE_LENGTH
        self._feed: dict[str, np.ndarray] = {}
        self._p = 0

    def begin(self, cross: list[np.ndarray], valid_enc: int, prompt_ids: list[int]) -> np.ndarray:
        s_enc = int(cross[0].shape[2])
        self._feed = {
            "cross_bias": _cross_bias(s_enc, valid_enc, self.bias_dtype),
            **{n: np.asarray(v, dtype=self.cross_dtype) for n, v in zip(self.cross_names, cross)},
            **{n: self.empty for n in self.past_names},
        }
        return self._run(list(prompt_ids))

    def step(self, token: int) -> np.ndarray:
        return self._run([token])

    def _run(self, ids: list[int]) -> np.ndarray:
        self._feed["input_ids"] = np.array([ids], dtype=np.int64)
        self._feed["position_ids"] = np.arange(self._p, self._p + len(ids), dtype=np.int64).reshape(1, -1)
        outs = self.sess.run(self.out_names, self._feed)
        for n, v in zip(self.past_names, outs[1:]):
            self._feed[n] = v
        self._p += len(ids)
        return outs[0][0, -1]


class _DynamicCudaDecoder:
    """Masterx growing-K/V decoder on CUDA with IO binding: cross and self K/V never leave the GPU."""

    def __init__(self, ort: Any, sess: Any, encoder: _CudaBucketEncoder, kv_heads: int, head_dim: int):
        self.ort = ort
        self.sess = sess
        self.encoder = encoder
        ins = {i.name: i for i in sess.get_inputs()}
        self.past_names = [n for n in ins if n.startswith("past_key_values.")]
        self.present_names = [o.name for o in sess.get_outputs() if o.name.startswith("present.")]
        for n in [*self.past_names, *encoder.cross_names, "cross_bias"]:
            if _np_dtype(ins[n].type) is not np.float32:
                raise RuntimeError("Cohere CUDA decoder must take float32 inputs")
        self.empty = [
            ort.OrtValue.ortvalue_from_numpy(np.zeros((1, kv_heads, 0, head_dim), np.float32), "cuda", 0)
            for _ in self.past_names
        ]
        self.max_pos = MAX_SEQUENCE_LENGTH
        self._io: Any = None
        self._past: list[Any] = []
        self._p = 0
        self._keep: list[Any] = []

    def begin(self, bucket: int, valid_enc: int, prompt_ids: list[int]) -> np.ndarray:
        io = self.sess.io_binding()
        bias = self.ort.OrtValue.ortvalue_from_numpy(_cross_bias(self.encoder.s_enc[bucket], valid_enc), "cuda", 0)
        io.bind_ortvalue_input("cross_bias", bias)
        for name, v in zip(self.encoder.cross_names, self.encoder.outs[bucket]):
            io.bind_ortvalue_input(name, v)
        self._keep = [bias]
        self._io = io
        self._past = self.empty
        self._p = 0
        return self._run(list(prompt_ids))

    def step(self, token: int) -> np.ndarray:
        return self._run([token])

    def _run(self, ids: list[int]) -> np.ndarray:
        io = self._io
        io.bind_cpu_input("input_ids", np.array([ids], dtype=np.int64))
        io.bind_cpu_input("position_ids", np.arange(self._p, self._p + len(ids), dtype=np.int64).reshape(1, -1))
        for name, v in zip(self.past_names, self._past):
            io.bind_ortvalue_input(name, v)
        io.bind_output("logits", "cpu")
        for name in self.present_names:
            io.bind_output(name, "cuda", 0)
        self.sess.run_with_iobinding(io)
        outs = io.get_outputs()
        self._past = outs[1:]
        self._p += len(ids)
        return outs[0].numpy()[0, -1]


# --------------------------------------------------------------------------- transcriber


def _is_static_decoder(sess: Any) -> bool:
    for i in sess.get_inputs():
        if i.name.startswith("past_key_values."):
            return isinstance(i.shape[2], int) and i.shape[2] > 0
    return False


class CohereOnnxTranscriber:
    """Drop-in equivalent of `engine.Transcriber` backed by Cohere Transcribe 2 Nano ONNX."""

    stream_speculative_pause_ms: int = 256
    stream_speculative_min_speech_ms: int = 500
    stream_min_speech_ms: int = 24000
    stream_pause_ms: int = 750

    def __init__(
        self,
        model_dir: str | Path,
        cfg: Any = None,
        *,
        name: str | None = None,
        compute: str = "fp16",
        read_wav_fn: Callable[[str | Path], np.ndarray] | None = None,
        pad_buckets: tuple[int, ...] = DEFAULT_PAD_BUCKETS,
        decoder_filename: str | None = None,
        decoder_device: str = "cuda",
        decoder_threads: int = 4,
        decoder_opt_level: str = "extended",
        use_cuda_graph: bool = True,
        # Swept 0-3.0 on Wren's 149-term corpus (clean mode, with post-corrector): 2.0 scored 254/268
        # term hits at +0.04 pp non-term WER, 2.5 scored 255/268, both 0/10 silence hallucinations.
        # 2.0 matches the Mac backend, where a 185-term glossary at 2.5 added 5 non-term errors.
        trie_bias: float = 2.0,
        enable_post_correct: bool = True,
        post_fuzzy_max_pk_dist_1w: int = 2,
        post_fuzzy_min_char_sim: float = 0.71,
        max_new_tokens: int = MAX_NEW_TOKENS,
        warmup: bool = False,
        enc_session: Any | None = None,
        dec_session: Any | None = None,
        tokenizer: Any | None = None,
        vad_fn: Callable[[np.ndarray], list[dict[str, int]]] | None = None,
    ) -> None:
        self.model_dir = Path(model_dir)
        if not has_cohere_onnx_weights(self.model_dir, decoder_filename=decoder_filename):
            missing = [f for f in REQUIRED_BASE_FILES if not (self.model_dir / f).is_file()]
            if find_decoder_onnx(self.model_dir, preferred=decoder_filename) is None:
                missing.append(decoder_filename or "decoder ONNX (+_data)")
            raise FileNotFoundError(f"Cohere ONNX model files missing: {missing}")

        self.cfg = cfg
        self.name = name or self.model_dir.name
        self.device = "cuda"
        self.compute = compute
        self.engine_name = "cohere-onnx"
        self.vram_mb = 0
        self._read_wav = read_wav_fn or _default_read_wav

        self.pad_buckets = tuple(sorted(int(b) for b in pad_buckets))
        self.decoder_device = decoder_device
        self.decoder_threads = int(decoder_threads)
        self.decoder_opt_level = decoder_opt_level
        self.trie_bias = float(trie_bias)
        self.enable_post_correct = bool(enable_post_correct)
        self.post_fuzzy_max_pk_dist_1w = int(post_fuzzy_max_pk_dist_1w)
        self.post_fuzzy_min_char_sim = float(post_fuzzy_min_char_sim)
        self.max_new_tokens = int(max_new_tokens)

        model_cfg = json.loads((self.model_dir / "config.json").read_text(encoding="utf-8"))
        enc_cfg = model_cfg.get("encoder_config") or {}
        dec_cfg = model_cfg.get("decoder_config") or {}
        subsampling_factor = int(enc_cfg.get("subsampling_factor", 8))
        self._subsampling_layers = max(1, int(round(np.log2(subsampling_factor))))
        self._eos_token_id = int(model_cfg.get("eos_token_id", EOS_TOKEN_ID))
        self._n_kv_heads = int(dec_cfg.get("num_key_value_heads", 4))
        self._head_dim = int(dec_cfg.get("head_dim", 128))
        self._excluded_bias_ids = frozenset({0, 1, 2, self._eos_token_id, 4, 5, 7, 62, 221, 222})

        self.mel = CohereMelExtractor()
        self._vad_fn = vad_fn if vad_fn is not None else self._build_default_vad()

        if tokenizer is not None:
            self.tokenizer = tokenizer
        else:
            from tokenizers import Tokenizer

            self.tokenizer = Tokenizer.from_file(str(self.model_dir / "tokenizer.json"))
        self.count_tokens: Callable[[str], int] = lambda text: len(
            self.tokenizer.encode(text, add_special_tokens=False).ids
        )

        self.decoder_path = find_decoder_onnx(self.model_dir, preferred=decoder_filename)
        assert self.decoder_path is not None
        self._ort: Any | None = None
        self._encoder: _CudaBucketEncoder | None = None
        if enc_session is not None or dec_session is not None:
            if enc_session is None or dec_session is None:
                raise ValueError("enc_session and dec_session must be given together")
            self.enc, self.dec = enc_session, dec_session
            self.use_cuda_graph = False
            self._build_numpy_pipeline()
        else:
            self.use_cuda_graph = bool(use_cuda_graph)
            self._build_cuda_pipeline()

        self._glossary_cache_key: tuple[str, ...] | None = None
        self._cached_trie: GlossaryTrie | None = None
        self._cached_post: ConservativeGlossaryPostCorrector | None = None

        if warmup:
            try:
                self.warmup()
            except Exception:  # noqa: BLE001
                if self._ort is None or not self.use_cuda_graph:
                    raise
                # CUDA graph capture can fail on some drivers: rebuild without graphs and warm again.
                self.use_cuda_graph = False
                self._build_cuda_pipeline()
                self.warmup()

    # ----------------------------------------------------------------- session setup

    def _build_numpy_pipeline(self) -> None:
        self.providers = self.enc.get_providers()
        self._cross_names = [o.name for o in self.enc.get_outputs() if o.name.startswith("cross_attn.")]
        if _is_static_decoder(self.dec):
            self._decoder: Any = _StaticNumpyDecoder(self.dec)
            self.decoder_kind = "static"
        else:
            self._decoder = _DynamicNumpyDecoder(self.dec, self._n_kv_heads, self._head_dim)
            self.decoder_kind = "dynamic"

    def _build_cuda_pipeline(self) -> None:
        _ensure_nvidia_dll_paths()
        import onnxruntime as ort

        self._ort = ort
        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls(directory="")
        if self.pad_buckets[-1] < int(MAX_AUDIO_CLIP_S * SAMPLE_RATE) // HOP_LENGTH:
            raise ValueError("the largest encoder bucket must hold a 35 s chunk (3500 mel frames)")

        def cuda_ep(graph: bool) -> tuple[str, dict[str, str]]:
            opts = {"cudnn_conv_algo_search": "HEURISTIC", "arena_extend_strategy": "kSameAsRequested"}
            if graph:
                opts["enable_cuda_graph"] = "1"
            return ("CUDAExecutionProvider", opts)

        levels = {
            "basic": ort.GraphOptimizationLevel.ORT_ENABLE_BASIC,
            "extended": ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED,
        }
        so_enc = ort.SessionOptions()
        so_enc.log_severity_level = 3
        # BASIC only: EXTENDED/ALL fusions change the FP16 encoder's numerics (max |diff| ~19 on K/V).
        so_enc.graph_optimization_level = levels["basic"]
        self.enc = ort.InferenceSession(
            str(self.model_dir / "encoder_model_fp16.onnx"), sess_options=so_enc, providers=[cuda_ep(self.use_cuda_graph)]
        )
        if self.enc.get_providers()[0] != "CUDAExecutionProvider":
            raise RuntimeError(f"Cohere encoder did not bind to CUDAExecutionProvider: {self.enc.get_providers()}")
        self.providers = self.enc.get_providers()
        self._cross_names = [o.name for o in self.enc.get_outputs() if o.name.startswith("cross_attn.")]
        self._encoder = _CudaBucketEncoder(ort, self.enc, self.pad_buckets, self.use_cuda_graph, self._subsampling_layers)

        assert self.decoder_path is not None
        static = self.decoder_path.name in STATIC_DECODER_FILES
        so_dec = ort.SessionOptions()
        so_dec.log_severity_level = 3
        so_dec.graph_optimization_level = levels.get(self.decoder_opt_level, levels["basic"])
        if self.decoder_device == "cuda":
            self.dec = ort.InferenceSession(
                str(self.decoder_path), sess_options=so_dec, providers=[cuda_ep(self.use_cuda_graph and static)]
            )
            if self.dec.get_providers()[0] != "CUDAExecutionProvider":
                raise RuntimeError(f"Cohere decoder did not bind to CUDAExecutionProvider: {self.dec.get_providers()}")
            if _is_static_decoder(self.dec):
                self._decoder = _StaticCudaDecoder(ort, self.dec, self._encoder, self.use_cuda_graph)
                self.decoder_kind = "static-cuda-graph" if self.use_cuda_graph else "static-cuda"
            else:
                self._decoder = _DynamicCudaDecoder(ort, self.dec, self._encoder, self._n_kv_heads, self._head_dim)
                self.decoder_kind = "dynamic-cuda"
        else:
            so_dec.intra_op_num_threads = self.decoder_threads
            so_dec.inter_op_num_threads = 1
            self.dec = ort.InferenceSession(str(self.decoder_path), sess_options=so_dec, providers=["CPUExecutionProvider"])
            if _is_static_decoder(self.dec):
                self._decoder = _StaticNumpyDecoder(self.dec)
                self.decoder_kind = "static-cpu"
            else:
                self._decoder = _DynamicNumpyDecoder(self.dec, self._n_kv_heads, self._head_dim)
                self.decoder_kind = "dynamic-cpu"

    @staticmethod
    def _build_default_vad() -> Callable[[np.ndarray], list[dict[str, int]]]:
        from faster_whisper.vad import VadOptions, get_speech_timestamps

        opts = VadOptions()
        _ = get_speech_timestamps(np.zeros(SAMPLE_RATE, dtype=np.float32), vad_options=opts, sampling_rate=SAMPLE_RATE)
        return lambda audio: get_speech_timestamps(audio, vad_options=opts, sampling_rate=SAMPLE_RATE)

    def warmup(self) -> None:
        """Run every encoder bucket (and its decoder graphs) twice: ONNX Runtime captures a CUDA graph on
        the second run of each shape, so no dictation pays for capture."""
        prompt = build_prompt_ids("clean")
        for b in self.pad_buckets:
            dummy = np.zeros(b * HOP_LENGTH, dtype=np.float32)
            for _ in range(2 if self.use_cuda_graph else 1):
                self._transcribe_chunk(dummy, prompt_ids=prompt, trie=None, max_tokens=4)

    # ----------------------------------------------------------------- decoding

    def _get_glossary_tools(
        self, bias_terms: list[str]
    ) -> tuple[GlossaryTrie | None, ConservativeGlossaryPostCorrector | None]:
        cleaned = tuple(t.strip() for t in bias_terms if t and t.strip())
        if not cleaned:
            return None, None
        if cleaned != self._glossary_cache_key:
            terms_list = list(cleaned)
            self._cached_trie = (
                GlossaryTrie.from_tokenizer(
                    terms_list,
                    self.tokenizer,
                    bias=self.trie_bias,
                    mode="depth_scaled",
                    excluded_ids=self._excluded_bias_ids,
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

    @staticmethod
    def _detect_repetition_trim(tokens: list[int], max_ngram: int = 10) -> int | None:
        """Trimmed length when the tail is a runaway loop, else None.

        A loop is one token repeated 16 times, or a 2..10-token pattern repeated 8 times back to back.
        Real speech repeats ("ha ha ha ha", "no, no, no, no") stay well under both; the trim keeps one copy."""
        n_tok = len(tokens)
        run = 16
        if n_tok >= run and len(set(tokens[-run:])) == 1:
            return n_tok - run + 1
        reps = 8
        for ng in range(2, max_ngram + 1):
            need = ng * reps
            if n_tok < need:
                break
            pat = tokens[n_tok - ng :]
            if all(tokens[n_tok - (k + 1) * ng : n_tok - k * ng] == pat for k in range(1, reps)):
                return n_tok - (reps - 1) * ng
        return None

    def _greedy(self, first_logits: np.ndarray, trie: GlossaryTrie | None, max_tokens: int) -> list[int]:
        use_trie = trie is not None and trie.enabled
        active = [trie.root] if use_trie else []
        eos = self._eos_token_id
        generated: list[int] = []
        lv = first_logits
        while True:
            if lv.dtype != np.float32:
                lv = lv.astype(np.float32)
            nxt = trie.apply_and_select(lv, active) if use_trie else int(np.argmax(lv))
            if nxt == eos:
                break
            generated.append(nxt)
            trim_to = self._detect_repetition_trim(generated)
            if trim_to is not None:
                del generated[trim_to:]
                break
            if len(generated) >= max_tokens:
                break
            if use_trie:
                active = trie.advance(active, nxt)
            lv = self._decoder.step(nxt)
        return generated

    def _transcribe_chunk(
        self,
        chunk: np.ndarray,
        *,
        prompt_ids: list[int],
        trie: GlossaryTrie | None,
        max_tokens: int | None = None,
    ) -> str:
        feats, feat_lens = self.mel(chunk)
        valid_frames = int(feat_lens[0])
        if feats.shape[1] == 0 or valid_frames <= 0:
            return ""
        budget = max_tokens_for_duration(chunk.shape[0] / SAMPLE_RATE)
        budget = min(budget, self.max_new_tokens, self._decoder.max_pos - len(prompt_ids))
        if max_tokens is not None:
            budget = min(budget, int(max_tokens))
        valid_enc = _subsampled_length(valid_frames, self._subsampling_layers)

        if self._encoder is not None:
            bucket = self._encoder.run(feats, feat_lens)
            if isinstance(self._decoder, (_StaticCudaDecoder, _DynamicCudaDecoder)):
                first = self._decoder.begin(bucket, valid_enc, prompt_ids)
            else:
                cross = [v.numpy() for v in self._encoder.outs[bucket]]
                first = self._decoder.begin(cross, valid_enc, prompt_ids)
        else:
            if self.pad_buckets:
                feats, feat_lens = bucket_pad_features(feats, feat_lens, self.pad_buckets)
            cross = self.enc.run(self._cross_names, {"input_features": feats, "input_lengths": feat_lens})
            first = self._decoder.begin(list(cross), valid_enc, prompt_ids)

        token_ids = self._greedy(first, trie, budget) if budget > 0 else []
        if not token_ids:
            return ""
        return self.tokenizer.decode(token_ids, skip_special_tokens=True).strip()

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
        del prompt  # Cohere uses GlossaryTrie logit biasing + ConservativeGlossaryPostCorrector
        prompt_ids = build_prompt_ids(transcript_mode)
        t0 = time.perf_counter()
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        if audio.shape[0] < MIN_SPEECH_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}

        spans = split_audio_energy_spans(audio)
        use_vad = bool(getattr(self.cfg, "vad", True)) if vad_filter is None else bool(vad_filter)
        if use_vad:
            speeches = self._vad_fn(audio)
            speech_samples = sum(max(0, int(s["end"]) - int(s["start"])) for s in speeches)
            if not speeches or speech_samples < MIN_SPEECH_SAMPLES:
                infer_ms = int((time.perf_counter() - t0) * 1000)
                return {"text": "", "speech_ms": 0, "infer_ms": infer_ms, "segments": []}
            speech_ms = int(round(speech_samples / SAMPLE_RATE * 1000.0))
            # Chunks without any detected speech are skipped (a silent 35 s stretch of a meeting).
            spans = [(s, e) for s, e in spans if any(int(sp["end"]) > s and int(sp["start"]) < e for sp in speeches)]
        else:
            speech_ms = int(round(audio.shape[0] / SAMPLE_RATE * 1000.0))

        trie, post_corrector = self._get_glossary_tools(list(bias_terms or ()))
        parts: list[str] = []
        for s, e in spans:
            if e - s < MIN_SPEECH_SAMPLES:
                continue
            txt = self._transcribe_chunk(audio[s:e], prompt_ids=prompt_ids, trie=trie)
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
