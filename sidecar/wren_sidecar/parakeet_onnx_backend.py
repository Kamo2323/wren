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
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import numpy as np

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


def bpe_encode(text: str, tok2id: dict[str, int]) -> list[int]:
    """SentencePiece BPE merge simulation using vocabulary ID as merge priority rank."""
    pieces = list("\u2581" + text.replace(" ", "\u2581"))
    while len(pieces) > 1:
        best_rank: int | None = None
        best_i: int | None = None
        for i in range(len(pieces) - 1):
            r = tok2id.get(pieces[i] + pieces[i + 1])
            if r is not None and (best_rank is None or r < best_rank):
                best_rank = r
                best_i = i
        if best_i is None:
            break
        pieces[best_i : best_i + 2] = [pieces[best_i] + pieces[best_i + 1]]
    ids = [tok2id[p] for p in pieces if p in tok2id]
    return ids if len(ids) == len(pieces) else []


def detokenize(ids: list[int], id2piece: dict[int, str]) -> str:
    raw = "".join(id2piece[i] for i in ids)
    return re.sub(_DECODE_SPACE_RE, lambda x: " " if x.group(1) else "", raw).strip()


@dataclass
class _TrieNode:
    node_id: int
    depth: int
    children: dict[int, "_TrieNode"] = field(default_factory=dict)
    is_terminal: bool = False


class GlossaryTrie:
    """Depth-scaled subword Trie for TDT shallow-fusion glossary biasing.

    Root edges (depth == 0) receive gentler weight (0.45 * bias for 1-char pieces like `▁C`,
    0.75 * bias for multi-char pieces like `▁cl`), while continuation edges (depth >= 1) get
    full 1.0 * bias.
    """

    def __init__(
        self,
        terms: list[str],
        tok2id: dict[str, int],
        id2tok: dict[int, str],
        blank_idx: int,
        bias: float = 1.5,
        mode: str = "depth_scaled",
        root_scale_1char: float = 0.45,
        root_scale_multi: float = 0.75,
        include_lowercase: bool = True,
    ) -> None:
        self.bias = float(bias)
        self.mode = mode
        self.blank_idx = blank_idx
        self.root = _TrieNode(node_id=0, depth=0)
        self._nodes: list[_TrieNode] = [self.root]

        variants: set[str] = set()
        for t in terms:
            t = t.strip()
            if not t:
                continue
            variants.add(t)
            if include_lowercase:
                variants.add(t.lower())

        for v in sorted(variants):
            ids = bpe_encode(v, tok2id)
            if not ids or any(i == blank_idx or i == 0 for i in ids):
                continue
            cur = self.root
            for tok_id in ids:
                nxt = cur.children.get(tok_id)
                if nxt is None:
                    nxt = _TrieNode(node_id=len(self._nodes), depth=cur.depth + 1)
                    self._nodes.append(nxt)
                    cur.children[tok_id] = nxt
                cur = nxt
            cur.is_terminal = True

        self._node_edges: list[tuple[np.ndarray, np.ndarray]] = []
        for node in self._nodes:
            if not node.children or self.bias <= 0.0:
                self._node_edges.append((np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)))
                continue
            tids: list[int] = []
            deltas: list[float] = []
            for tid in node.children:
                if tid == blank_idx:
                    continue
                if mode == "uniform" or node.depth >= 1:
                    w = self.bias
                else:
                    piece = id2tok[tid]
                    char_len = len(piece) - (1 if piece.startswith("\u2581") else 0)
                    w = self.bias * (root_scale_1char if char_len <= 1 else root_scale_multi)
                tids.append(tid)
                deltas.append(w)
            self._node_edges.append((np.array(tids, dtype=np.int32), np.array(deltas, dtype=np.float32)))

    @property
    def enabled(self) -> bool:
        return self.bias > 0.0 and len(self.root.children) > 0

    def apply_and_select(self, logits_vocab: np.ndarray, active_nodes: list[_TrieNode]) -> int:
        if not self.enabled:
            return int(np.argmax(logits_vocab))
        if len(active_nodes) == 1:
            tids, deltas = self._node_edges[active_nodes[0].node_id]
            if tids.size == 0:
                return int(np.argmax(logits_vocab))
            base_idx = int(np.argmax(logits_vocab))
            base_val = float(logits_vocab[base_idx])
            cand_vals = logits_vocab[tids] + deltas
            best_c = int(np.argmax(cand_vals))
            return int(tids[best_c]) if float(cand_vals[best_c]) > base_val else base_idx

        best_delta: dict[int, float] = {}
        for node in active_nodes:
            tids, deltas = self._node_edges[node.node_id]
            for i in range(tids.size):
                tid = int(tids[i])
                d = float(deltas[i])
                prev = best_delta.get(tid)
                if prev is None or d > prev:
                    best_delta[tid] = d
        base_idx = int(np.argmax(logits_vocab))
        best_tok = base_idx
        best_val = float(logits_vocab[base_idx])
        for tid, d in best_delta.items():
            v = float(logits_vocab[tid]) + d
            if v > best_val:
                best_val = v
                best_tok = tid
        return best_tok

    def advance(self, active_nodes: list[_TrieNode], emitted_tok: int) -> list[_TrieNode]:
        nxt: list[_TrieNode] = [self.root]
        seen = {0}
        for node in active_nodes:
            child = node.children.get(emitted_tok)
            if child is not None and child.node_id not in seen and child.children:
                seen.add(child.node_id)
                nxt.append(child)
        return nxt


# --------------------------------------------------------------------------- General Conservative Glossary Post-Corrector

_DIGIT_TO_WORD: dict[str, str] = {
    "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four",
    "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine",
    "10": "ten", "11": "eleven", "12": "twelve", "13": "thirteen",
    "14": "fourteen", "15": "fifteen", "16": "sixteen", "17": "seventeen",
    "18": "eighteen", "19": "nineteen", "20": "twenty",
}

# Standard high-frequency English words that must never be overwritten by a standalone 1-word phonetic match.
_COMMON_ENGLISH_GUARD: frozenset[str] = frozenset({
    "a", "about", "above", "across", "after", "again", "against", "all", "almost", "alone", "along",
    "already", "also", "always", "am", "among", "an", "and", "another", "any", "anyone", "anything",
    "are", "area", "around", "as", "ask", "asked", "at", "away",
    "back", "bad", "be", "became", "because", "become", "been", "before", "began", "begin", "behind",
    "being", "believe", "below", "best", "better", "between", "big", "bit", "black", "block", "board",
    "body", "book", "both", "box", "boy", "boys", "bring", "broad", "build", "built", "business", "but", "by",
    "call", "called", "came", "can", "cannot", "car", "card", "care", "case", "cause", "center",
    "certain", "change", "check", "child", "choice", "city", "class", "clear", "close", "closed",
    "cloud", "clouds", "club", "code", "coded", "codes", "coding", "cold", "color", "come", "comes",
    "coming", "common", "company", "complete", "consider", "context", "control", "copy", "cost",
    "could", "country", "course", "cover", "create", "crowd", "cut",
    "data", "day", "days", "deal", "decent", "decide", "deep", "design", "detail", "did", "different",
    "do", "does", "doing", "done", "door", "down", "draw", "drive", "drop", "during",
    "each", "early", "earth", "east", "easy", "eat", "edge", "effect", "either", "electric", "eleven",
    "else", "end", "energy", "enough", "enter", "entire", "equal", "even", "ever", "every", "everyone",
    "everything", "example", "expect", "experience", "eye", "eyes",
    "face", "fact", "fair", "fall", "family", "far", "fast", "father", "feel", "feet", "fellow", "felt",
    "few", "field", "figure", "file", "files", "fill", "final", "finally", "find", "fine", "fire",
    "first", "five", "fix", "floor", "flow", "focus", "follow", "food", "foot", "for", "force", "form",
    "forward", "found", "four", "free", "friend", "from", "front", "full", "fun", "future",
    "game", "gave", "general", "get", "gets", "getting", "girl", "give", "given", "glass", "go", "goes",
    "going", "gold", "gone", "good", "got", "grade", "great", "green", "ground", "group", "grow", "guess",
    "had", "half", "hand", "happen", "happy", "hard", "has", "have", "having", "he", "head", "health",
    "hear", "heard", "heart", "heat", "heavy", "held", "hello", "help", "her", "here", "herself",
    "high", "hill", "him", "himself", "his", "history", "hit", "hold", "home", "hope", "hot", "hour",
    "house", "how", "however", "huge", "human", "hundred",
    "i", "idea", "if", "image", "imagine", "important", "in", "include", "increase", "indeed", "index",
    "inside", "instead", "interest", "into", "is", "issue", "it", "item", "its", "itself",
    "job", "join", "just",
    "keep", "kept", "key", "kid", "kill", "kind", "knew", "know", "known", "knows",
    "land", "language", "large", "last", "late", "later", "laugh", "launch", "law", "lay", "lead",
    "learn", "least", "leave", "left", "leg", "less", "let", "letter", "level", "life", "light", "like",
    "likely", "line", "list", "listen", "little", "live", "load", "local", "lock", "long", "look",
    "lord", "lose", "loss", "lost", "lot", "loud", "love", "low",
    "machine", "made", "main", "major", "make", "makes", "making", "man", "manage", "many", "map",
    "mark", "market", "match", "matter", "may", "maybe", "me", "mean", "means", "meant", "measure",
    "media", "meet", "member", "memory", "men", "mention", "message", "met", "method", "middle", "might",
    "mile", "million", "mind", "mine", "minute", "miss", "model", "modern", "moment", "money", "month",
    "more", "morning", "most", "mother", "motion", "move", "movie", "much", "music", "must", "my", "myself",
    "name", "nation", "natural", "nature", "near", "nearly", "need", "needs", "neither", "network",
    "never", "new", "news", "next", "nice", "night", "nine", "no", "noise", "none", "nor", "normal",
    "north", "not", "note", "nothing", "notice", "now", "number",
    "object", "occur", "of", "off", "offer", "office", "often", "oh", "oil", "ok", "okay", "old", "on",
    "once", "one", "only", "onto", "open", "opened", "option", "or", "order", "other", "others", "our",
    "out", "outside", "over", "own", "owner",
    "pack", "page", "paid", "pain", "pair", "paper", "parent", "park", "part", "party", "pass", "past",
    "path", "pattern", "pay", "peace", "people", "per", "percent", "perfect", "perform", "perhaps",
    "period", "person", "personal", "phone", "photo", "pick", "picture", "piece", "place", "plan",
    "plane", "planet", "plant", "play", "player", "please", "plus", "pocket", "point", "police",
    "policy", "poor", "popular", "position", "positive", "possible", "post", "power", "practice",
    "prepare", "present", "press", "pretty", "prevent", "price", "print", "private", "probably",
    "problem", "process", "produce", "product", "program", "project", "promise", "proper", "protect",
    "proud", "prove", "provide", "public", "pull", "purpose", "push", "put",
    "quality", "quarter", "question", "quick", "quickly", "quiet", "quite",
    "race", "radio", "rain", "raise", "ran", "range", "rate", "rather", "rating", "reach", "read",
    "ready", "real", "reality", "realize", "really", "reason", "receive", "recent", "record", "red",
    "reduce", "reflect", "region", "relate", "release", "remain", "remember", "remove", "rent",
    "repeat", "replace", "reply", "report", "require", "research", "resource", "respond", "response",
    "rest", "result", "return", "reveal", "review", "rich", "ride", "right", "ring", "rise", "risk",
    "river", "road", "rock", "role", "roll", "room", "root", "round", "route", "row", "rule", "run",
    "running",
    "safe", "said", "sale", "same", "sample", "save", "saw", "say", "saying", "says", "scale", "scene",
    "school", "science", "score", "screen", "sea", "search", "season", "seat", "second", "secret",
    "section", "security", "see", "seek", "seem", "seems", "seen", "select", "self", "sell", "send",
    "sending", "senior", "sense", "sent", "separate", "series", "serious", "serve", "server", "service",
    "session", "set", "setting", "seven", "several", "shade", "shake", "shall", "shape", "share", "sharp",
    "she", "sheet", "shell", "shift", "shine", "ship", "shirt", "shock", "shoe", "shoot", "shop", "short",
    "shot", "should", "shoulder", "show", "shown", "shut", "sick", "side", "sign", "signal", "silence",
    "silent", "silver", "similar", "simple", "simply", "since", "sing", "single", "sister", "sit", "site",
    "situation", "six", "size", "skill", "skin", "sky", "sleep", "slide", "slight", "slip", "slow",
    "small", "smart", "smell", "smile", "smoke", "smooth", "snap", "snow", "so", "social", "society",
    "soft", "software", "soil", "sold", "soldier", "solid", "solution", "solve", "some", "somebody",
    "somehow", "someone", "something", "sometimes", "somewhat", "somewhere", "son", "song", "soon",
    "sorry", "sort", "soul", "sound", "source", "south", "space", "speak", "special", "specific",
    "speech", "speed", "spend", "spent", "spin", "spirit", "split", "spoke", "sport", "spot", "spread",
    "spring", "square", "stable", "staff", "stage", "stand", "standard", "star", "stare", "start",
    "state", "statement", "station", "status", "stay", "steady", "steal", "steam", "steel", "step",
    "stick", "still", "stock", "stomach", "stone", "stood", "stop", "storage", "store", "storm", "story",
    "straight", "strange", "strategy", "stream", "street", "strength", "stress", "stretch", "strike",
    "string", "strip", "strong", "structure", "struggle", "student", "studio", "study", "stuff", "style",
    "subject", "submit", "such", "sudden", "suddenly", "suffer", "sugar", "suggest", "suit", "summer",
    "sun", "super", "supply", "support", "suppose", "sure", "surface", "surprise", "surround", "survey",
    "survive", "suspect", "swap", "sweet", "swim", "swing", "switch", "symbol", "system",
    "table", "tackle", "tail", "take", "taken", "takes", "taking", "tale", "talent", "talk", "talking",
    "tall", "tank", "tap", "tape", "target", "task", "taste", "tax", "tea", "teach", "teacher", "team",
    "tear", "tech", "technical", "technology", "teen", "telephone", "tell", "ten", "tend", "tennis",
    "tension", "tent", "term", "terms", "terrible", "test", "testing", "text", "than", "thank", "thanks",
    "that", "the", "theater", "their", "them", "theme", "themselves", "then", "theory", "there",
    "therefore", "these", "they", "thick", "thin", "thing", "things", "think", "thinking", "third",
    "thirty", "this", "those", "though", "thought", "thousand", "threat", "three", "throat", "through",
    "throughout", "throw", "thus", "ticket", "tie", "tight", "till", "time", "times", "tiny", "tip",
    "tire", "tired", "title", "to", "today", "toe", "together", "told", "tomorrow", "tone", "tongue",
    "tonight", "too", "took", "tool", "tooth", "top", "topic", "total", "touch", "tough", "tour",
    "toward", "towards", "tower", "town", "toy", "track", "trade", "tradition", "traffic", "trail",
    "train", "training", "transfer", "transform", "transition", "translate", "transport", "trap",
    "travel", "treat", "treatment", "tree", "trend", "trial", "tribe", "trick", "tried", "tries",
    "trigger", "trip", "trio", "troop", "trouble", "truck", "true", "truly", "trust", "truth", "try",
    "trying", "tube", "turn", "twelve", "twenty", "twice", "twin", "twins", "twist", "two", "type",
    "typical",
    "ugly", "ultimate", "unable", "uncle", "under", "understand", "unit", "united", "units", "unity",
    "universal", "universe", "university", "unknown", "unless", "unlike", "unlikely", "until",
    "unusual", "up", "update", "upon", "upper", "upset", "urban", "urge", "us", "use", "used", "useful",
    "user", "users", "using", "usual", "usually", "utility",
    "vacation", "valid", "valley", "valuable", "value", "van", "variety", "various", "vary", "vast",
    "vegetable", "vehicle", "venture", "version", "versus", "very", "vessel", "veteran", "via", "victim",
    "victory", "video", "view", "viewer", "village", "violate", "violence", "violent", "virtual",
    "virtue", "virus", "visible", "vision", "visit", "visitor", "visual", "vital", "voice", "voices",
    "volume", "volunteer", "vote", "voter",
    "wage", "wait", "waiting", "wake", "walk", "wall", "wander", "want", "wanted", "wants", "war",
    "warm", "warn", "warning", "was", "wash", "waste", "watch", "water", "wave", "way", "ways", "we",
    "weak", "wealth", "weapon", "wear", "weather", "web", "website", "wedding", "week", "weekend",
    "weekly", "weeks", "weigh", "weight", "weird", "welcome", "welfare", "well", "went", "were", "west",
    "western", "wet", "what", "whatever", "wheel", "when", "whenever", "where", "whereas", "wherever",
    "whether", "which", "while", "whisper", "white", "who", "whoever", "whole", "whom", "whose", "why",
    "wide", "widely", "wife", "wild", "will", "willing", "win", "wind", "window", "wine", "wing",
    "winner", "winter", "wipe", "wire", "wise", "wish", "with", "withdraw", "within", "without",
    "witness", "woman", "women", "wonder", "wonderful", "wood", "wooden", "word", "words", "work",
    "worked", "worker", "working", "works", "workshop", "world", "worry", "worse", "worst", "worth",
    "would", "wound", "wrap", "wrapped", "write", "writer", "writing", "written", "wrong", "wrote",
    "yard", "yeah", "year", "years", "yell", "yellow", "yes", "yesterday", "yet", "yield", "you",
    "young", "your", "yours", "yourself", "youth", "zero", "zone",
})


def _levenshtein(a: str, b: str) -> int:
    """Zero-dependency pure-Python Levenshtein edit distance."""
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if la == 0:
        return lb
    if lb == 0:
        return la
    if la < lb:
        a, b = b, a
        la, lb = lb, la
    prev = list(range(lb + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * lb
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[lb]


def _phonetic_key(word: str) -> str:
    """General English grapheme-to-phoneme key (zero domain-specific rules)."""
    w = re.sub(r"[^a-z0-9]", "", word.lower())
    if not w:
        return ""
    m = re.match(r"^(\d+)([a-z]*)$", w)
    if m and m.group(1) in _DIGIT_TO_WORD:
        w = _DIGIT_TO_WORD[m.group(1)] + m.group(2)
    w = re.sub(r"(.)\1+", r"\1", w)
    if w.startswith(("kn", "gn", "pn")):
        w = w[1:]
    elif w.startswith("wr"):
        w = w[1:]
    elif w.startswith("wh"):
        w = "w" + w[2:]
    elif w.startswith("x"):
        w = "z" + w[1:]
    w = w.replace("ph", "f")
    w = w.replace("tch", "ch")
    w = w.replace("dge", "j").replace("dg", "j")
    w = w.replace("ck", "k")
    w = w.replace("qu", "kw")
    w = w.replace("sh", "S").replace("ch", "C").replace("th", "T")
    w = w.replace("ght", "t").replace("gh", "")
    w = re.sub(r"c([eiy])", r"s\1", w)
    w = w.replace("c", "k")
    w = w.replace("x", "ks")
    w = re.sub(r"(aw|au|augh|ough|oa|o)", "o", w)
    w = re.sub(r"(ee|ea|ie|ei|ey|y)", "i", w)
    w = re.sub(r"(oo|ou|ew|ue|u)", "u", w)
    w = re.sub(r"(ai|ay|ae|a)", "a", w)
    w = re.sub(r"e+", "e", w)
    if len(w) > 3 and w.endswith("ed") and w[-3] not in "td":
        w = w[:-2] + "d"
    if len(w) > 3 and w.endswith("e"):
        w = w[:-1]
    w = re.sub(r"(.)\1+", r"\1", w)
    return w


def _consonant_skeleton(word: str) -> str:
    pk = _phonetic_key(word)
    return (pk[0] + re.sub(r"[aeiou]", "", pk[1:])) if pk else ""


class ConservativeGlossaryPostCorrector:
    """100% general, non-hardcoded glossary post-corrector driven purely by active `vocab`.

    Three conservative passes:
      1. Multi-word terms: exact match or (m - 1) exact anchor words + phonetic neighbor.
      2. Compound / 2-3 word joins: digit-word expansion (e.g. "11 labs" -> "ElevenLabs"),
         exact compound join, exact phonetic join, and guarded fuzzy phonetic join.
      3. Single-word tokens: canonical casing, digit+word join, unique exact phonetic key
         match (len >= 5), and tight fuzzy phonetic match (len >= 6, same first phonetic char,
         pk_dist <= 2, skel_dist <= 1, char_sim >= 0.71) guarded against common English words.
    """

    def __init__(
        self,
        vocab: list[str],
        *,
        fuzzy_min_term_len: int = 6,
        fuzzy_min_char_sim: float = 0.71,
        fuzzy_max_pk_dist_1w: int = 2,
        fuzzy_max_pk_dist_2w: int = 1,
        exact_pk_min_len: int = 5,
    ) -> None:
        self.fuzzy_min_term_len = fuzzy_min_term_len
        self.fuzzy_min_char_sim = fuzzy_min_char_sim
        self.fuzzy_max_pk_dist_1w = fuzzy_max_pk_dist_1w
        self.fuzzy_max_pk_dist_2w = fuzzy_max_pk_dist_2w
        self.exact_pk_min_len = exact_pk_min_len

        self.single_terms: dict[str, str] = {}
        self.single_pk: dict[str, str] = {}
        self.single_fuzzy_meta: list[tuple[str, str, str, str]] = []
        self.multi_terms: list[tuple[list[str], list[str], str]] = []

        pk_collisions: set[str] = set()
        for raw in vocab:
            t = raw.strip()
            if not t:
                continue
            parts = t.split()
            if len(parts) == 1:
                low = re.sub(r"[^a-z0-9]", "", t.lower())
                if not low:
                    continue
                self.single_terms[low] = t
                pk = _phonetic_key(low)
                if pk and len(low) >= exact_pk_min_len:
                    if pk in self.single_pk and self.single_pk[pk] != t:
                        pk_collisions.add(pk)
                    else:
                        self.single_pk[pk] = t
                if pk and len(low) >= fuzzy_min_term_len:
                    self.single_fuzzy_meta.append((t, low, pk, _consonant_skeleton(low)))
            else:
                lows = [re.sub(r"[^a-z0-9]", "", p.lower()) for p in parts]
                pks = [_phonetic_key(p) for p in lows]
                self.multi_terms.append((lows, pks, t))

        for k in pk_collisions:
            self.single_pk.pop(k, None)

        self.multi_terms.sort(key=lambda x: len(x[0]), reverse=True)
        self._tok_re = re.compile(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?|[^A-Za-z0-9\s]+|\s+")

    def _fuzzy_match_single(self, cand_low: str, cand_pk: str, is_joined_2w: bool) -> str | None:
        max_pk = self.fuzzy_max_pk_dist_2w if is_joined_2w else self.fuzzy_max_pk_dist_1w
        if max_pk <= 0 or len(cand_low) < self.fuzzy_min_term_len - 1 or not cand_pk:
            return None
        cand_skel = _consonant_skeleton(cand_low)
        best_canon: str | None = None
        best_score = -1.0
        min_sim = self.fuzzy_min_char_sim - (0.04 if is_joined_2w else 0.0)
        for canon, t_low, t_pk, t_skel in self.single_fuzzy_meta:
            if cand_low == t_low:
                return canon
            if cand_pk[0] != t_pk[0]:
                continue
            if abs(len(cand_low) - len(t_low)) > 2:
                continue
            pk_dist = _levenshtein(cand_pk, t_pk)
            if pk_dist > max_pk:
                continue
            skel_dist = _levenshtein(cand_skel, t_skel)
            if skel_dist > 1:
                continue
            char_sim = 1.0 - (_levenshtein(cand_low, t_low) / max(len(cand_low), len(t_low)))
            if char_sim < min_sim:
                continue
            score = char_sim - 0.15 * pk_dist - 0.10 * skel_dist
            if score > best_score:
                best_score = score
                best_canon = canon
        return best_canon

    def __call__(self, text: str) -> str:
        if not text or (not self.single_terms and not self.multi_terms):
            return text
        tokens = self._tok_re.findall(text)
        word_pos = [i for i, tok in enumerate(tokens) if tok and tok[0].isalnum()]
        if not word_pos:
            return text

        out_tokens = list(tokens)
        consumed = [False] * len(word_pos)
        n = len(word_pos)

        def _clean_sep(wi_a: int, wi_b: int) -> bool:
            for k in range(word_pos[wi_a] + 1, word_pos[wi_b]):
                if not re.fullmatch(r"[\s-]+", tokens[k]):
                    return False
            return True

        def _replace_span(wi_start: int, wi_end: int, replacement: str) -> None:
            p0, p1 = word_pos[wi_start], word_pos[wi_end]
            out_tokens[p0] = replacement
            for k in range(p0 + 1, p1 + 1):
                out_tokens[k] = ""
            for wi in range(wi_start, wi_end + 1):
                consumed[wi] = True

        # Pass 1: Multi-word glossary terms (exact or 1 phonetic neighbor alongside m - 1 exact anchors)
        for i in range(n):
            if consumed[i]:
                continue
            for lows, pks, canon in self.multi_terms:
                m = len(lows)
                if i + m > n or any(consumed[i + j] for j in range(m)) or not _clean_sep(i, i + m - 1):
                    continue
                span_lows = [re.sub(r"[^a-z0-9]", "", out_tokens[word_pos[i + j]].lower()) for j in range(m)]
                if span_lows == lows:
                    _replace_span(i, i + m - 1, canon)
                    break
                if sum(1 for a, b in zip(span_lows, lows) if a == b) == m - 1:
                    ok = True
                    for a, b, pb in zip(span_lows, lows, pks):
                        if a == b:
                            continue
                        pa = _phonetic_key(a)
                        if pa == pb and len(a) >= 3:
                            continue
                        if pa and pb and pa[0] == pb[0] and _levenshtein(pa, pb) <= 1 and len(a) >= 4:
                            if 1.0 - _levenshtein(a, b) / max(len(a), len(b)) >= 0.50:
                                continue
                        ok = False
                        break
                    if ok:
                        _replace_span(i, i + m - 1, canon)
                        break

        # Pass 2: 3-word and 2-word compound / phonetic joins
        for span_len in (3, 2):
            for i in range(n - span_len + 1):
                if any(consumed[i + j] for j in range(span_len)) or not _clean_sep(i, i + span_len - 1):
                    continue
                raw_parts = [re.sub(r"[^a-z0-9]", "", out_tokens[word_pos[i + j]].lower()) for j in range(span_len)]
                if any(not p for p in raw_parts) or all(p in self.single_terms for p in raw_parts):
                    continue
                joined = "".join(_DIGIT_TO_WORD.get(p, p) for p in raw_parts)
                if len(joined) < 6:
                    continue
                if joined in self.single_terms:
                    _replace_span(i, i + span_len - 1, self.single_terms[joined])
                    continue
                if span_len == 2:
                    if all(len(p) <= 3 and p in _COMMON_ENGLISH_GUARD for p in raw_parts):
                        continue
                    pk = _phonetic_key(joined)
                    canon = self.single_pk.get(pk)
                    if canon is not None:
                        t_low = re.sub(r"[^a-z0-9]", "", canon.lower())
                        sim = 1.0 - _levenshtein(joined, t_low) / max(len(joined), len(t_low))
                        if sim >= 0.65 and joined[0] == t_low[0]:
                            _replace_span(i, i + span_len - 1, canon)
                            continue
                    canon = self._fuzzy_match_single(joined, pk, is_joined_2w=True)
                    if canon is not None:
                        both_common = all(p in _COMMON_ENGLISH_GUARD for p in raw_parts)
                        t_low = re.sub(r"[^a-z0-9]", "", canon.lower())
                        sim = 1.0 - _levenshtein(joined, t_low) / max(len(joined), len(t_low))
                        if not both_common or sim >= 0.80:
                            _replace_span(i, i + span_len - 1, canon)
                            continue

        # Pass 3: Single-word exact canonical, digit+word, exact phonetic, and tight fuzzy phonetic
        for i in range(n):
            if consumed[i]:
                continue
            low = re.sub(r"[^a-z0-9]", "", out_tokens[word_pos[i]].lower())
            if not low:
                continue
            if low in self.single_terms:
                out_tokens[word_pos[i]] = self.single_terms[low]
                continue
            if low in _COMMON_ENGLISH_GUARD:
                continue
            exp_low = re.sub(
                r"^(\d+)([a-z]+)$",
                lambda m: _DIGIT_TO_WORD.get(m.group(1), m.group(1)) + m.group(2),
                low,
            )
            if exp_low in self.single_terms:
                out_tokens[word_pos[i]] = self.single_terms[exp_low]
                continue
            pk = _phonetic_key(exp_low)
            if len(exp_low) >= self.exact_pk_min_len:
                canon = self.single_pk.get(pk)
                if canon is not None:
                    t_low = re.sub(r"[^a-z0-9]", "", canon.lower())
                    if 1.0 - _levenshtein(exp_low, t_low) / max(len(exp_low), len(t_low)) >= 0.50:
                        out_tokens[word_pos[i]] = canon
                        continue
            canon = self._fuzzy_match_single(exp_low, pk, is_joined_2w=False)
            if canon is not None:
                out_tokens[word_pos[i]] = canon

        return "".join(out_tokens)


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
    ) -> dict[str, Any]:
        """Transcribe 16 kHz mono float32 PCM audio. Matches Wren's `Transcriber` schema."""
        del prompt  # TDT uses subword Trie shallow fusion + post-correction instead of Whisper prompt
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
    ) -> dict[str, Any]:
        return self.transcribe_array(self._read_wav(path), bias_terms, prompt, vad_filter=vad_filter)
