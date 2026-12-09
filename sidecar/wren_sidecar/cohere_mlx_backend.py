"""Apple Silicon MLX backend for Cohere Transcribe 2.0 Nano (mlx-community 8-bit weights).

- Offline only. Dependencies: `mlx`, `numpy`, `tokenizers`, plus Wren's `.glossary_bias` and the
  sidecar's existing Silero VAD helper. No `mlx-audio`, no `transformers`.
- The loader skips the alignment heads (`word_timestamp_head.*` at encoder layer 8 and
  `word_boundary_head.*` at layer 18), about 54 MB on 8 GB Macs.
- Log-mel: MLX fp32, 128 Slaney bins, 16 kHz, n_fft 512, win 400, hop 160, preemphasis 0.97,
  zero dither. The op order follows mlx-audio 0.6.10, so features match it bit for bit.
- Encoder: 24-layer FastConformer (8x conv subsampling, RoPE theta 10000 via `mx.fast.rope`, which
  computes angles in fp32, QK RMSNorm with eps 2.44140625e-10, SwiGLU macaron feed-forwards,
  depthwise conv kernel 9, eval BatchNorm, 8-bit quantized Linear). One `mx.compile(shapeless=True)`
  graph with no per-layer `mx.eval`. It runs on exactly `seq_len` mel frames, so no time step is
  padded and no attention mask is needed, and every time-axis reshape uses -1: one trace serves
  every length. Zero-padding the mel to fixed buckets changes the conv2d kernel choice and drifts
  the bf16 encoder, so the default path does not pad. Features, encoder and greedy decode match
  mlx-audio 0.6.10 bit for bit on the 41-clip corpus when given the same input.
- The encoder graph also computes the decoder bridge projection and all four layers'
  cross-attention K/V, once per chunk.
- Decoder: 4-layer GQA (hidden 1024, 8 query heads, 4 KV heads, head_dim 128, tied embeddings,
  vocab 16384). Static self-attention KV buffers of 512 positions updated with `mx.slice_update`,
  one compiled single-token step, `mx.async_eval` double buffering of token reads. Glossary
  biasing runs on the GPU as a sparse gather over the trie's active token ids; the post-corrector
  runs on the decoded text.
- Memory: `mx.set_cache_limit(32 MiB)`, `mx.clear_cache()` after every clip, 35 s chunks split at
  the lowest-energy 100 ms window in [30 s, 35 s]. After loading, `mx.set_memory_limit` is set to the
  resident weights plus 104 MiB. MLX keeps every buffer a command buffer uses alive until that
  command buffer completes, and the CPU queues the whole encoder long before the GPU finishes it, so
  an unthrottled 24-layer pass holds about 350 MB of temporaries at once. Above the limit, MLX's
  eval loop commits and waits for running command buffers before it queues more work. The limit
  never fails an allocation; it only throttles. Output is bit-identical.

Privacy: transcript text leaves this module only in the return dict. Log and error strings never
contain transcript words.
"""
from __future__ import annotations

import json
import math
import platform
import sys
import time
import wave
from pathlib import Path
from typing import Any, Callable

import numpy as np

try:
    from .cohere_guard import max_tokens_for_duration, stop_decoding
    from .glossary_bias import ConservativeGlossaryPostCorrector, GlossaryTrie
except ImportError:  # standalone dev checkout next to the glossary_bias shim
    from cohere_guard import max_tokens_for_duration, stop_decoding  # type: ignore[no-redef]
    from glossary_bias import ConservativeGlossaryPostCorrector, GlossaryTrie  # type: ignore[no-redef]

SAMPLE_RATE = 16000
MIN_SAMPLES = SAMPLE_RATE // 100  # 10 ms
MLX_CACHE_LIMIT_BYTES = 32 * 1024 * 1024
# Transient MLX memory allowed above the resident weights before MLX waits for the GPU. The
# subsampler alone needs about 118 MB on a 35 s chunk, so 104 MiB throttles the encoder without
# stalling every op. Gate V3 follow-up, 41 clips x 2 passes + 6 silence clips under /usr/bin/time -l:
# process peak footprint 0.88-0.99 GB over 6 runs (both modes), vs 1.19-1.25 GB with no limit and a
# 128 MiB cache; batch median latency 210 vs 207 ms; transcripts bit-identical.
MLX_TRANSIENT_HEADROOM_BYTES = 104 * 1024 * 1024

MAX_CHUNK_SAMPLES = 35 * SAMPLE_RATE
SEARCH_WINDOW_SAMPLES = 5 * SAMPLE_RATE
ENERGY_WINDOW_SAMPLES = 1600  # 100 ms

MAX_DECODE_LEN = 512  # generation_config.max_length, prompt included
PROMPT_VERBATIM_EN: tuple[int, ...] = (13764, 7, 4, 5, 221, 62)
PROMPT_CLEAN_EN: tuple[int, ...] = (13764, 7, 4, 5, 222, 62)
SUPPORTED_LANGUAGES = frozenset(
    {"auto", "ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"}
)
# Spec decision 8: English is fixed for this release, whatever `engine.language` says, so short clips
# avoid the +2.29 pp penalty of `auto` on Nano. The Windows backend pins the same token (62).
TRANSCRIBE_LANGUAGE = "en"
WEIGHT_PREFIXES_SKIPPED = ("word_boundary_head.", "word_timestamp_head.", "preprocessor.")

_BIAS_BUCKET = 64  # sparse glossary gather width granularity


# --------------------------------------------------------------------------- availability


def _is_apple_silicon() -> bool:
    return sys.platform == "darwin" and platform.machine().lower() in ("arm64", "aarch64")


def is_cohere_mlx_dir(folder: Path) -> bool:
    """True when `folder` holds a local Cohere Transcribe 2 MLX checkpoint."""
    folder = Path(folder)
    cfg_path = folder / "config.json"
    if not (cfg_path.is_file() and (folder / "model.safetensors").is_file() and (folder / "tokenizer.json").is_file()):
        return False
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    if not isinstance(cfg, dict):
        return False
    if cfg.get("model_type") == "cohere_asr_v2":
        return True
    archs = cfg.get("architectures") or []
    return isinstance(archs, list) and "CohereAsrV2ForConditionalGeneration" in archs


def cohere_mlx_problem() -> str | None:
    """Return a user-safe reason why Cohere MLX cannot run here, or None."""
    if not _is_apple_silicon():
        return "not running on Apple Silicon"
    try:
        import mlx.core as mx
    except Exception as e:  # noqa: BLE001
        return f"MLX is not installed ({type(e).__name__})"
    try:
        if not mx.metal.is_available():
            return "Apple Metal GPU is not available"
    except Exception:  # noqa: BLE001
        pass
    try:
        import tokenizers  # noqa: F401
    except Exception as e:  # noqa: BLE001
        return f"tokenizers is not installed ({type(e).__name__})"
    return None


def _default_read_wav(path: str | Path) -> np.ndarray:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError("audio file not found")
    with wave.open(str(p), "rb") as w:
        if w.getnchannels() == 1 and w.getsampwidth() == 2 and w.getframerate() == SAMPLE_RATE:
            return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    from faster_whisper import decode_audio  # already a sidecar dependency

    return decode_audio(str(p), sampling_rate=SAMPLE_RATE)


def _run_silero_vad(audio: np.ndarray) -> tuple[np.ndarray, int]:
    """Silero VAD gate, shared with the Whisper and Parakeet backends."""
    try:
        from . import mlx_backend
    except ImportError:
        mlx_backend = None
    if mlx_backend is not None:
        return mlx_backend._run_silero_vad(audio)
    from faster_whisper.vad import collect_chunks, get_speech_timestamps

    chunks = get_speech_timestamps(audio, sampling_rate=SAMPLE_RATE)
    if not chunks:
        return np.empty(0, dtype=np.float32), 0
    speech_samples = sum(max(0, int(c["end"]) - int(c["start"])) for c in chunks)
    speech_ms = int(round((speech_samples / SAMPLE_RATE) * 1000))
    if speech_samples < MIN_SAMPLES:
        return np.empty(0, dtype=np.float32), speech_ms
    audio_chunks, _ = collect_chunks(audio, chunks, sampling_rate=SAMPLE_RATE)
    if not audio_chunks or audio_chunks[0].size < MIN_SAMPLES:
        return np.empty(0, dtype=np.float32), speech_ms
    return np.asarray(audio_chunks[0], dtype=np.float32), speech_ms


# --------------------------------------------------------------------------- 35 s splitter


def split_long_audio_energy(
    audio: np.ndarray,
    *,
    max_samples: int = MAX_CHUNK_SAMPLES,
    search_samples: int = SEARCH_WINDOW_SAMPLES,
    window_samples: int = ENERGY_WINDOW_SAMPLES,
) -> list[np.ndarray]:
    """Split audio longer than 35 s at the lowest-energy 100 ms window inside [30 s, 35 s].

    Candidate windows start at `end - 5 s` and step by 100 ms; the first minimum wins. This is
    the reference feature extractor's rule.
    """
    x = np.asarray(audio, dtype=np.float32).reshape(-1)
    n = int(x.shape[0])
    chunks: list[np.ndarray] = []
    pos = 0
    while pos < n:
        end = min(pos + max_samples, n)
        if end < n:
            start = end - search_samples
            n_wins = (end - window_samples - start + window_samples - 1) // window_samples
            if n_wins > 0:
                blocks = x[start : start + n_wins * window_samples].reshape(n_wins, window_samples)
                energies = np.mean(blocks * blocks, axis=1)
                end = start + int(np.argmin(energies)) * window_samples
        chunks.append(x[pos:end])
        pos = end
    return chunks


# --------------------------------------------------------------------------- log-mel (MLX fp32)


def _hz_to_mel_slaney(freq: float) -> float:
    f_sp = 200.0 / 3.0
    min_log_hz = 1000.0
    if freq >= min_log_hz:
        return min_log_hz / f_sp + math.log(freq / min_log_hz) / (math.log(6.4) / 27.0)
    return freq / f_sp


class CohereLogMelExtractor:
    """128-bin log-mel matching `CohereAsrFeatureExtractor` at inference, computed with MLX in fp32.

    Constant zero padding (center=True, n_fft // 2 each side), preemphasis, symmetric Hann window of
    `win_length` taps centred in an `n_fft` frame, Slaney filterbank, log(x + 2**-24), per-feature
    normalisation with unbiased std + 1e-5, padded frames set to 0. The result is lazy and stays on
    the GPU. Dither defaults to 0; `dither > 0` adds mlx-audio's seeded noise (key = sample count)
    and exists only for the parity gate.
    """

    def __init__(
        self,
        *,
        sample_rate: int = SAMPLE_RATE,
        n_fft: int = 512,
        win_length: int = 400,
        hop_length: int = 160,
        n_mels: int = 128,
        preemphasis: float = 0.97,
        dither: float = 0.0,
    ) -> None:
        import mlx.core as mx

        self._mx = mx
        self.dither = float(dither)
        self.sample_rate = int(sample_rate)
        self.n_fft = int(n_fft)
        self.win_length = int(win_length)
        self.hop_length = int(hop_length)
        self.n_mels = int(n_mels)
        self.preemphasis = float(preemphasis)
        self.guard = 2.0**-24
        self.eps = 1e-5
        denom = self.win_length - 1
        hann = mx.array([0.5 * (1 - math.cos(2 * math.pi * i / denom)) for i in range(self.win_length)])
        pad = self.n_fft - self.win_length
        self.window = mx.concatenate(
            [mx.zeros((pad // 2,)), hann.astype(mx.float32), mx.zeros((pad - pad // 2,))]
        ).astype(mx.float32)
        self.mel_fb = self._slaney_filterbank()  # (n_mels, n_fft // 2 + 1)
        mx.eval(self.window, self.mel_fb)

    def _slaney_filterbank(self) -> Any:
        mx = self._mx
        all_freqs = mx.linspace(0, self.sample_rate // 2, self.n_fft // 2 + 1, dtype=mx.float32)
        m_pts = mx.linspace(
            _hz_to_mel_slaney(0.0), _hz_to_mel_slaney(self.sample_rate / 2), self.n_mels + 2, dtype=mx.float32
        )
        f_sp = 200.0 / 3.0
        min_log_mel = 1000.0 / f_sp
        f_pts = mx.where(
            m_pts >= min_log_mel,
            1000.0 * mx.exp((math.log(6.4) / 27.0) * (m_pts - min_log_mel)),
            f_sp * m_pts,
        )
        f_diff = f_pts[1:] - f_pts[:-1]
        slopes = mx.expand_dims(f_pts, 0) - mx.expand_dims(all_freqs, 1)
        down = (-slopes[:, :-2]) / f_diff[:-1]
        up = slopes[:, 2:] / f_diff[1:]
        fb = mx.maximum(mx.zeros_like(down), mx.minimum(down, up))
        fb = fb * mx.expand_dims(2.0 / (f_pts[2 : self.n_mels + 2] - f_pts[: self.n_mels]), 0)
        return fb.moveaxis(0, 1).astype(mx.float32)

    def __call__(self, audio: np.ndarray) -> tuple[Any, int]:
        """Return `(mel, seq_len)`: a lazy `(n_frames, n_mels)` float32 `mx.array` and the valid length."""
        mx = self._mx
        x = mx.array(np.asarray(audio, dtype=np.float32).reshape(-1))
        n = int(x.shape[0])
        if n == 0:
            return mx.zeros((1, self.n_mels), dtype=mx.float32), 0
        if self.dither > 0:
            x = x + self.dither * mx.random.normal(shape=x.shape, key=mx.random.key(n), dtype=mx.float32)
        if self.preemphasis > 0 and n > 1:
            x = mx.concatenate([x[:1], x[1:] - self.preemphasis * x[:-1]], axis=0)
        x = mx.pad(x, [(self.n_fft // 2, self.n_fft // 2)])
        n_frames = 1 + (x.shape[0] - self.n_fft) // self.hop_length
        frames = mx.as_strided(x, shape=(n_frames, self.n_fft), strides=(self.hop_length, 1))
        power = mx.square(mx.abs(mx.fft.rfft(frames * self.window))).astype(mx.float32)
        mel = mx.log(self.mel_fb @ power.T + self.guard)  # (n_mels, n_frames)
        seq_len = min(n // self.hop_length, n_frames)
        if seq_len > 0:
            valid = mel[:, :seq_len]
            mean = mx.mean(valid, axis=1, keepdims=True)
            if seq_len > 1:
                var = mx.sum((valid - mean) ** 2, axis=1, keepdims=True) / (seq_len - 1)
            else:
                var = mx.zeros_like(mean)
            mel = (mel - mean) / (mx.sqrt(var) + self.eps)
        if seq_len < n_frames:
            mel = mx.where(mx.arange(n_frames)[None, :] < seq_len, mel, 0.0)
        return mel.T.astype(mx.float32), int(seq_len)


# --------------------------------------------------------------------------- model definition


def _build_model_class():
    """Define the MLX module tree lazily so importing this file never needs MLX."""
    import mlx.nn as nn

    class FeedForward(nn.Module):
        def __init__(self, hidden: int, inter: int, bias: bool):
            super().__init__()
            self.gate_proj = nn.Linear(hidden, inter, bias=bias)
            self.up_proj = nn.Linear(hidden, inter, bias=bias)
            self.down_proj = nn.Linear(inter, hidden, bias=bias)

        def __call__(self, x):
            return self.down_proj(nn.silu(self.gate_proj(x)) * self.up_proj(x))

    class Attention(nn.Module):
        def __init__(self, c: dict[str, Any], *, kv_heads: int, out_bias: bool):
            super().__init__()
            hidden = int(c["hidden_size"])
            self.heads = int(c["num_attention_heads"])
            self.head_dim = int(c.get("head_dim", hidden // self.heads))
            self.kv_heads = kv_heads
            self.scale = self.head_dim**-0.5
            self.eps = float(c["rms_norm_eps"])
            self.rope_theta = float(c["rope_parameters"]["rope_theta"])
            bias = bool(c.get("attention_bias", False))
            self.q_proj = nn.Linear(hidden, self.heads * self.head_dim, bias=bias)
            self.k_proj = nn.Linear(hidden, kv_heads * self.head_dim, bias=bias)
            self.v_proj = nn.Linear(hidden, kv_heads * self.head_dim, bias=bias)
            self.o_proj = nn.Linear(self.heads * self.head_dim, hidden, bias=out_bias)
            self.q_norm = nn.RMSNorm(self.head_dim, eps=self.eps)
            self.k_norm = nn.RMSNorm(self.head_dim, eps=self.eps)

    class Convolution(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            d = int(c["hidden_size"])
            k = int(c["conv_kernel_size"])
            bias = bool(c.get("convolution_bias", True))
            self.pointwise_conv1 = nn.Conv1d(d, 2 * d, 1, bias=bias)
            self.depthwise_conv = nn.Conv1d(d, d, k, padding=k // 2, groups=d, bias=bias)
            self.norm = nn.BatchNorm(d, eps=1e-5)
            self.pointwise_conv2 = nn.Conv1d(d, d, 1, bias=bias)

    class Subsampler(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            k = int(c["subsampling_conv_kernel_size"])
            s = int(c["subsampling_conv_stride"])
            d = int(c["subsampling_conv_channels"])
            count = int(math.log2(int(c["subsampling_factor"])))
            self.layers = [nn.Conv2d(1, d, k, stride=s, padding=k // 2), nn.SiLU()]
            for _ in range(count - 1):
                self.layers.extend(
                    [nn.Conv2d(d, d, k, stride=s, padding=k // 2, groups=d), nn.Conv2d(d, d, 1), nn.SiLU()]
                )
            self.linear = nn.Linear(d * (int(c["num_mel_bins"]) // s**count), int(c["hidden_size"]))

    class EncoderLayer(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            hidden = int(c["hidden_size"])
            inter = int(c["intermediate_size"])
            eps = float(c["rms_norm_eps"])
            self.ff_scale = float(c.get("feed_forward_residual_scale", 0.5))
            self.feed_forward1 = FeedForward(hidden, inter, bool(c.get("mlp_bias", True)))
            self.feed_forward2 = FeedForward(hidden, inter, bool(c.get("mlp_bias", True)))
            self.self_attn = Attention(
                c, kv_heads=int(c["num_attention_heads"]), out_bias=bool(c.get("attention_output_bias", True))
            )
            self.conv = Convolution(c)
            self.norm_feed_forward1 = nn.RMSNorm(hidden, eps=eps)
            self.norm_feed_forward2 = nn.RMSNorm(hidden, eps=eps)
            self.norm_self_att = nn.RMSNorm(hidden, eps=eps)
            self.norm_conv = nn.RMSNorm(hidden, eps=eps)

    class Encoder(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            self.subsampler = Subsampler(c)
            self.layers = [EncoderLayer(c) for _ in range(int(c["num_hidden_layers"]))]
            self.out_norm = nn.RMSNorm(int(c["hidden_size"]), eps=float(c["rms_norm_eps"]))

    class DecoderLayer(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            hidden = int(c["hidden_size"])
            eps = float(c["rms_norm_eps"])
            heads = int(c["num_attention_heads"])
            bias = bool(c.get("attention_bias", False))
            self.self_attn = Attention(c, kv_heads=int(c.get("num_key_value_heads", heads)), out_bias=bias)
            self.encoder_attn = Attention(c, kv_heads=heads, out_bias=bias)
            self.mlp = FeedForward(hidden, int(c["intermediate_size"]), bool(c.get("mlp_bias", False)))
            self.input_layernorm = nn.RMSNorm(hidden, eps=eps)
            self.post_attention_layernorm = nn.RMSNorm(hidden, eps=eps)
            self.final_layernorm = nn.RMSNorm(hidden, eps=eps)

    class Decoder(nn.Module):
        def __init__(self, c: dict[str, Any]):
            super().__init__()
            hidden = int(c["hidden_size"])
            self.embed_tokens = nn.Embedding(int(c["vocab_size"]), hidden)
            self.layers = [DecoderLayer(c) for _ in range(int(c["num_hidden_layers"]))]
            self.norm = nn.RMSNorm(hidden, eps=float(c["rms_norm_eps"]))
            self.proj = nn.Linear(int(c["encoder_hidden_size"]), hidden, bias=False)

    class Inner(nn.Module):
        def __init__(self, cfg: dict[str, Any]):
            super().__init__()
            self.encoder = Encoder(cfg["encoder_config"])
            self.decoder = Decoder(cfg["decoder_config"])

    class CohereAsrV2(nn.Module):
        def __init__(self, cfg: dict[str, Any]):
            super().__init__()
            self.model = Inner(cfg)
            if not bool(cfg.get("tie_word_embeddings", True)):
                dc = cfg["decoder_config"]
                self.proj_out = nn.Linear(int(dc["hidden_size"]), int(dc["vocab_size"]), bias=False)

    return CohereAsrV2


def load_local_cohere_mlx(folder: Path) -> tuple[Any, dict[str, Any], Any, dict[str, Any]]:
    """Load config, weights (alignment heads skipped), tokenizer and processor config. No network."""
    import mlx.core as mx
    import mlx.nn as nn
    from tokenizers import Tokenizer

    folder = Path(folder)
    cfg = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    proc_path = folder / "processor_config.json"
    proc_cfg = json.loads(proc_path.read_text(encoding="utf-8")) if proc_path.is_file() else {}
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))

    model = _build_model_class()(cfg)
    tie = bool(cfg.get("tie_word_embeddings", True))
    raw = mx.load(str(folder / "model.safetensors"))
    weights = {
        k: v
        for k, v in raw.items()
        if not k.startswith(WEIGHT_PREFIXES_SKIPPED)
        and not k.endswith("num_batches_tracked")
        and not (tie and k == "proj_out.weight")
    }
    del raw
    qcfg = cfg.get("quantization") or cfg.get("quantization_config")
    if isinstance(qcfg, dict):
        nn.quantize(
            model,
            group_size=int(qcfg.get("group_size", 64)),
            bits=int(qcfg.get("bits", 8)),
            mode=str(qcfg.get("mode", "affine")),
            class_predicate=lambda p, m: isinstance(m, (nn.Linear, nn.Embedding)) and f"{p}.scales" in weights,
        )
    model.load_weights(list(weights.items()), strict=True)
    del weights
    model.eval()
    mx.eval(model.parameters())
    return model, cfg, tokenizer, proc_cfg


# --------------------------------------------------------------------------- compiled runner


def _conv_out_len(n: int) -> int:
    return (n - 1) // 2 + 1  # kernel 3, stride 2, padding 1


class _CompiledCohereRunner:
    """Compiled encoder (+ cross K/V), prompt prefill and single-token decode step.

    `shapeless=True` (default) traces each graph once and runs every clip at its exact length.
    `shapeless=False` pads the mel to `bucket_frames` multiples and traces once per bucket; it is
    kept only so the two can be benchmarked against each other.
    """

    def __init__(
        self,
        model: Any,
        cfg: dict[str, Any],
        *,
        shapeless: bool = True,
        bucket_frames: int = 256,
        max_decode_len: int = MAX_DECODE_LEN,
    ) -> None:
        import mlx.core as mx
        import mlx.nn as nn

        self.mx = mx
        self.nn = nn
        self.model = model
        self.shapeless = bool(shapeless)
        self.bucket_frames = int(bucket_frames)
        self.max_decode_len = int(max_decode_len)
        self.eos_token_id = int(cfg.get("eos_token_id", 3))
        self.tie_word_embeddings = bool(cfg.get("tie_word_embeddings", True))
        enc = model.model.encoder
        self.model_dtype = enc.subsampler.layers[0].weight.dtype
        self.n_sub_convs = sum(1 for m in enc.subsampler.layers if isinstance(m, nn.Conv2d) and m.stride[0] != 1)

        # The GLU halves of pointwise_conv1 as two convolutions: slicing a time-major tensor cannot
        # be traced shapeless.
        d = int(cfg["encoder_config"]["hidden_size"])
        self._glu: list[tuple[Any, Any, Any, Any]] = []
        for layer in enc.layers:
            pw = layer.conv.pointwise_conv1
            w, b = pw.weight, pw.bias
            self._glu.append((w[:d], b[:d], w[d:], b[d:]))
        self._cache_idx = mx.arange(self.max_decode_len, dtype=mx.int32)
        self._pos = [mx.array([i], dtype=mx.int32) for i in range(self.max_decode_len)]
        dc = cfg["decoder_config"]
        heads = int(dc["num_attention_heads"])
        head_dim = int(dc.get("head_dim", int(dc["hidden_size"]) // heads))
        kv_shape = (1, int(dc.get("num_key_value_heads", heads)), self.max_decode_len, head_dim)
        # Zero self-attention KV buffers; the prefill writes the prompt into copies of them.
        self._kv_zeros = [mx.zeros(kv_shape, dtype=self.model_dtype) for _ in range(2 * int(dc["num_hidden_layers"]))]
        self._no_mask = mx.array(True)  # placeholder cross mask in shapeless mode
        mx.eval(self._glu, self._cache_idx, self._pos, self._kv_zeros, self._no_mask)

        self.encode_fn = mx.compile(self._encoder_graph(), shapeless=self.shapeless)
        self.prefill_fn = mx.compile(self._prefill_graph(), shapeless=self.shapeless)
        self.step_fn = mx.compile(self._step_graph(biased=False), shapeless=self.shapeless)
        self.step_biased_fn = mx.compile(self._step_graph(biased=True), shapeless=self.shapeless)

    # ---- host-side shapes and masks

    def mel_frames_for(self, n_frames: int) -> int:
        if self.shapeless:
            return n_frames
        b = self.bucket_frames
        return ((n_frames + b - 1) // b) * b

    def encoder_masks(self, total_frames: int, seq_len: int) -> list[Any]:
        """Float masks (1, T_i, 1, 1) for the mel input and after each stride-2 conv stage."""
        mx = self.mx
        sizes, lens = [total_frames], [seq_len]
        for _ in range(self.n_sub_convs):
            sizes.append(_conv_out_len(sizes[-1]))
            lens.append(_conv_out_len(lens[-1]))
        out = []
        for t, n in zip(sizes, lens):
            m = (np.arange(t) < n).astype(np.float32).reshape(1, t, 1, 1)
            out.append(mx.array(m).astype(self.model_dtype))
        return out

    # ---- graphs

    def _encoder_graph(self):
        mx, nn = self.mx, self.nn
        enc = self.model.model.encoder
        dec = self.model.model.decoder
        glu = self._glu
        sub_layers = enc.subsampler.layers
        sub_linear = enc.subsampler.linear

        masked = not self.shapeless

        def forward(mel: Any, *masks: Any):
            # mel: (1, T, n_mels) in model dtype. Shapeless mode gets exactly seq_len frames and no
            # masks: no time step is padded, and fused SDPA cannot take an array mask whose length
            # changes between calls. Bucket mode gets masks[0] for the mel and masks[i] after
            # stride-2 conv i.
            x = mel[:, :, :, None]
            if masked:
                x = x * masks[0]
            stage = 0
            for layer in sub_layers:
                x = layer(x)
                if masked and isinstance(layer, nn.Conv2d):
                    if layer.stride[0] != 1:
                        stage += 1
                    x = x * masks[stage]
            x = sub_linear(x.transpose(0, 1, 3, 2).reshape(1, -1, x.shape[2] * x.shape[3]))
            valid_f = masks[-1].reshape(1, -1, 1) if masked else None
            attn_mask = (masks[-1].reshape(1, 1, 1, -1) > 0) if masked else None

            for li, layer in enumerate(enc.layers):
                x = x + layer.ff_scale * layer.feed_forward1(layer.norm_feed_forward1(x))

                sa = layer.self_attn
                h = layer.norm_self_att(x)
                q = sa.q_norm(sa.q_proj(h).reshape(1, -1, sa.heads, sa.head_dim)).transpose(0, 2, 1, 3)
                k = sa.k_norm(sa.k_proj(h).reshape(1, -1, sa.heads, sa.head_dim)).transpose(0, 2, 1, 3)
                v = sa.v_proj(h).reshape(1, -1, sa.heads, sa.head_dim).transpose(0, 2, 1, 3)
                q = mx.fast.rope(q, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=0)
                k = mx.fast.rope(k, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=0)
                y = mx.fast.scaled_dot_product_attention(q, k, v, scale=sa.scale, mask=attn_mask)
                x = x + sa.o_proj(y.transpose(0, 2, 1, 3).reshape(1, -1, sa.heads * sa.head_dim))

                cv = layer.conv
                h = layer.norm_conv(x)
                wa, ba, wb, bb = glu[li]
                a = mx.conv1d(h, wa) + ba
                b = mx.conv1d(h, wb) + bb
                h = a * mx.sigmoid(b)
                if masked:
                    h = h * valid_f
                h = cv.pointwise_conv2(nn.silu(cv.norm(cv.depthwise_conv(h))))
                x = x + h

                x = x + layer.ff_scale * layer.feed_forward2(layer.norm_feed_forward2(x))

            memory = dec.proj(enc.out_norm(x))
            cross: list[Any] = []
            for dl in dec.layers:
                ca = dl.encoder_attn
                ck = ca.k_norm(ca.k_proj(memory).reshape(1, -1, ca.kv_heads, ca.head_dim)).transpose(0, 2, 1, 3)
                cv_ = ca.v_proj(memory).reshape(1, -1, ca.kv_heads, ca.head_dim).transpose(0, 2, 1, 3)
                cross += [ck, cv_]
            return tuple(cross)

        return forward

    def _lm_head(self, x: Any) -> Any:
        if self.tie_word_embeddings:
            return self.model.model.decoder.embed_tokens.as_linear(x)
        return self.model.proj_out(x)

    def _prefill_graph(self):
        mx = self.mx
        dec = self.model.model.decoder
        lm_head = self._lm_head
        n_layers = len(dec.layers)
        masked = not self.shapeless

        def prefill(prompt_ids: Any, last_idx: Any, cross_mask: Any, *bufs: Any):
            # bufs: 2 * n_layers zero KV buffers, then 2 * n_layers cross K/V.
            n = prompt_ids.shape[1]
            zero = self._pos[0]
            cross = bufs[2 * n_layers :]
            x = dec.embed_tokens(prompt_ids)
            kv: list[Any] = []
            for i, layer in enumerate(dec.layers):
                sa = layer.self_attn
                h = layer.input_layernorm(x)
                q = sa.q_norm(sa.q_proj(h).reshape(1, n, sa.heads, sa.head_dim)).transpose(0, 2, 1, 3)
                k = sa.k_norm(sa.k_proj(h).reshape(1, n, sa.kv_heads, sa.head_dim)).transpose(0, 2, 1, 3)
                v = sa.v_proj(h).reshape(1, n, sa.kv_heads, sa.head_dim).transpose(0, 2, 1, 3)
                q = mx.fast.rope(q, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=0)
                k = mx.fast.rope(k, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=0)
                y = mx.fast.scaled_dot_product_attention(q, k, v, scale=sa.scale, mask="causal")
                x = x + sa.o_proj(y.transpose(0, 2, 1, 3).reshape(1, n, -1))
                kv += [mx.slice_update(bufs[2 * i], k, zero, (2,)), mx.slice_update(bufs[2 * i + 1], v, zero, (2,))]

                ca = layer.encoder_attn
                h = layer.post_attention_layernorm(x)
                qc = ca.q_norm(ca.q_proj(h).reshape(1, n, ca.heads, ca.head_dim)).transpose(0, 2, 1, 3)
                yc = mx.fast.scaled_dot_product_attention(
                    qc, cross[2 * i], cross[2 * i + 1], scale=ca.scale, mask=cross_mask if masked else None
                )
                x = x + ca.o_proj(yc.transpose(0, 2, 1, 3).reshape(1, n, -1))
                x = x + layer.mlp(layer.final_layernorm(x))
            x_last = dec.norm(mx.take(x, last_idx, axis=1))
            logits = lm_head(x_last).reshape(-1).astype(mx.float32)
            return (logits, *kv)

        return prefill

    def _step_graph(self, *, biased: bool):
        mx = self.mx
        dec = self.model.model.decoder
        n_layers = len(dec.layers)
        cache_idx = self._cache_idx
        lm_head = self._lm_head
        masked = not self.shapeless

        def core(tok: Any, pos: Any, cross_mask: Any, kvs: tuple[Any, ...]):
            pos_s = pos.reshape(())
            self_mask = (cache_idx <= pos_s).reshape(1, 1, 1, -1)
            x = dec.embed_tokens(tok.reshape(1, 1))
            new_kv: list[Any] = []
            for i, layer in enumerate(dec.layers):
                sa = layer.self_attn
                h = layer.input_layernorm(x)
                q = sa.q_norm(sa.q_proj(h).reshape(1, 1, sa.heads, sa.head_dim)).transpose(0, 2, 1, 3)
                k = sa.k_norm(sa.k_proj(h).reshape(1, 1, sa.kv_heads, sa.head_dim)).transpose(0, 2, 1, 3)
                v = sa.v_proj(h).reshape(1, 1, sa.kv_heads, sa.head_dim).transpose(0, 2, 1, 3)
                q = mx.fast.rope(q, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=pos_s)
                k = mx.fast.rope(k, sa.head_dim, traditional=False, base=sa.rope_theta, scale=1.0, offset=pos_s)
                kb = mx.slice_update(kvs[2 * i], k, pos, (2,))
                vb = mx.slice_update(kvs[2 * i + 1], v, pos, (2,))
                y = mx.fast.scaled_dot_product_attention(q, kb, vb, scale=sa.scale, mask=self_mask)
                x = x + sa.o_proj(y.transpose(0, 2, 1, 3).reshape(1, 1, -1))
                new_kv += [kb, vb]

                ca = layer.encoder_attn
                h = layer.post_attention_layernorm(x)
                qc = ca.q_norm(ca.q_proj(h).reshape(1, 1, ca.heads, ca.head_dim)).transpose(0, 2, 1, 3)
                yc = mx.fast.scaled_dot_product_attention(
                    qc,
                    kvs[2 * n_layers + 2 * i],
                    kvs[2 * n_layers + 2 * i + 1],
                    scale=ca.scale,
                    mask=cross_mask if masked else None,
                )
                x = x + ca.o_proj(yc.transpose(0, 2, 1, 3).reshape(1, 1, -1))
                x = x + layer.mlp(layer.final_layernorm(x))
            logits = lm_head(dec.norm(x)).reshape(-1).astype(mx.float32)
            return logits, new_kv

        if not biased:

            def step(tok: Any, pos: Any, cross_mask: Any, *kvs: Any):
                logits, new_kv = core(tok, pos, cross_mask, kvs)
                return (mx.argmax(logits, axis=-1).astype(mx.int32), *new_kv)

            return step

        def step_biased(tok: Any, pos: Any, cross_mask: Any, bias_ids: Any, bias_deltas: Any, *kvs: Any):
            logits, new_kv = core(tok, pos, cross_mask, kvs)
            return (self._select_biased(logits, bias_ids, bias_deltas), *new_kv)

        return step_biased

    def _select_biased(self, logits: Any, bias_ids: Any, bias_deltas: Any) -> Any:
        """GPU form of `GlossaryTrie.apply_and_select`: a biased candidate wins only if strictly higher."""
        mx = self.mx
        base_tok = mx.argmax(logits, axis=-1).astype(mx.int32)
        cand = mx.take(logits, bias_ids) + bias_deltas
        best = mx.argmax(cand, axis=-1)
        return mx.where(mx.take(cand, best) > mx.take(logits, base_tok), mx.take(bias_ids, best), base_tok)

    def _pack_bias(self, ids: np.ndarray, deltas: np.ndarray) -> tuple[Any, Any]:
        mx = self.mx
        n = int(ids.size)
        width = max(_BIAS_BUCKET, ((n + _BIAS_BUCKET - 1) // _BIAS_BUCKET) * _BIAS_BUCKET)
        ids_buf = np.zeros(width, dtype=np.int32)
        d_buf = np.full(width, -1e9, dtype=np.float32)
        ids_buf[:n] = ids
        d_buf[:n] = deltas
        return mx.array(ids_buf), mx.array(d_buf)

    # ---- decoding

    def decode_chunk(
        self,
        mel: Any,
        seq_len: int,
        prompt_ids: tuple[int, ...],
        *,
        trie: GlossaryTrie | None = None,
        max_tokens: int | None = None,
    ) -> list[int]:
        """Greedy decode of one chunk. `max_tokens` is the chunk's runaway budget
        (`cohere_guard.max_tokens_for_duration`); the repeat trim runs on every token. On a chunk that
        doesn't loop and stays under the budget, the tokens are exactly what the model chose."""
        mx = self.mx
        if self.shapeless:
            # Frames past seq_len are zero, the same as the convolutions' own zero padding.
            cross = self.encode_fn(mel[None, :seq_len].astype(self.model_dtype))
            cross_mask = self._no_mask
        else:
            n_frames = int(mel.shape[0])
            total = self.mel_frames_for(n_frames)
            if total > n_frames:
                mel = mx.pad(mel, [(0, total - n_frames), (0, 0)])
            masks = self.encoder_masks(total, seq_len)
            cross = self.encode_fn(mel[None].astype(self.model_dtype), *masks)
            cross_mask = masks[-1].reshape(1, 1, 1, -1) > 0
        prompt = mx.array([prompt_ids], dtype=mx.int32)
        last_idx = mx.array([len(prompt_ids) - 1], dtype=mx.int32)
        pre = self.prefill_fn(prompt, last_idx, cross_mask, *self._kv_zeros, *cross)
        logits0, kv = pre[0], pre[1:]
        offset = len(prompt_ids)
        budget = self.max_decode_len - offset
        if max_tokens is not None:
            budget = min(budget, int(max_tokens))
        if budget <= 0:
            return []
        eos = self.eos_token_id
        tokens: list[int] = []

        if trie is None or not trie.enabled:
            cur = mx.argmax(logits0, axis=-1).astype(mx.int32)
            mx.async_eval(cur)
            for i in range(budget - 1):
                out = self.step_fn(cur, self._pos[offset + i], cross_mask, *kv, *cross)
                mx.async_eval(out[0])
                tok = int(cur.item())
                if tok == eos:
                    return tokens
                tokens.append(tok)
                if stop_decoding(tokens, budget):
                    return tokens
                cur, kv = out[0], out[1:]
            tok = int(cur.item())
            if tok != eos:
                tokens.append(tok)
                stop_decoding(tokens, budget)
            return tokens

        # Glossary biasing. Most tokens leave the trie at its root, so step i+1 is queued with the
        # root biases while token i is read back, and recomputed only when the trie moved off root.
        trie.reset()
        root_ids, root_deltas = trie.active_biases()
        root_ids = np.asarray(root_ids, dtype=np.int32)
        root_deltas = np.asarray(root_deltas, dtype=np.float32)
        root_mx = self._pack_bias(root_ids, root_deltas)

        def at_root(ids: np.ndarray, deltas: np.ndarray) -> bool:
            return (ids is root_ids) or (
                ids.size == root_ids.size and np.array_equal(ids, root_ids) and np.array_equal(deltas, root_deltas)
            )

        cur = self._select_biased(logits0, *root_mx)
        mx.async_eval(cur)
        for i in range(budget - 1):
            pos = self._pos[offset + i]
            spec = self.step_biased_fn(cur, pos, cross_mask, *root_mx, *kv, *cross)
            mx.async_eval(spec[0])
            tok = int(cur.item())
            if tok == eos:
                return tokens
            tokens.append(tok)
            if stop_decoding(tokens, budget):
                return tokens
            trie.step(tok)
            ids, deltas = trie.active_biases()
            ids = np.asarray(ids, dtype=np.int32)
            deltas = np.asarray(deltas, dtype=np.float32)
            if at_root(ids, deltas):
                cur, kv = spec[0], spec[1:]
            else:
                out = self.step_biased_fn(cur, pos, cross_mask, *self._pack_bias(ids, deltas), *kv, *cross)
                mx.async_eval(out[0])
                cur, kv = out[0], out[1:]
        tok = int(cur.item())
        if tok != eos:
            tokens.append(tok)
            stop_decoding(tokens, budget)
        return tokens


# --------------------------------------------------------------------------- public transcriber


class CohereMlxTranscriber:
    """Sidecar transcriber backed by Cohere Transcribe 2.0 Nano on Apple Silicon MLX."""

    def __init__(
        self,
        model_dir: str | Path,
        cfg: Any = None,
        *,
        name: str | None = None,
        compute: str = "q8",
        read_wav_fn: Callable[[str | Path], np.ndarray] | None = None,
        trie_bias: float = 2.0,
        post_correct: bool = True,
        shapeless: bool = True,
        bucket_frames: int = 256,
    ) -> None:
        import mlx.core as mx

        mx.set_cache_limit(MLX_CACHE_LIMIT_BYTES)
        self.folder = Path(model_dir)
        self.cfg = cfg
        self.name = name or self.folder.name
        self.device = "mlx"
        self.compute = compute
        self.engine = "cohere-mlx"
        self.engine_name = "cohere-mlx"
        self.vram_mb = 0
        self._mx = mx
        self._read_wav = read_wav_fn or _default_read_wav
        # Streaming: speculative tail after a 256 ms pause; phrase splits only after 24 s of speech
        # (the encoder sees whole sentences, and one 35 s chunk is cheap to re-encode).
        self.stream_speculative_pause_ms = 256
        self.stream_speculative_min_speech_ms = 500
        self.stream_min_speech_ms = 24000
        self.stream_pause_ms = 750
        # Bias 2.0. On the 41-clip corpus with 30 terms, 3.0 gives 6/7 custom words (it recovers "Wren",
        # which the model writes as the single piece "▁Ren"), but with a 185-term glossary 3.0 adds 10
        # non-term errors in clean mode and 2.5 adds 5. 2.0 adds none. Matches the Windows ONNX backend.
        self.trie_bias = float(trie_bias)
        self.post_correct = bool(post_correct)

        self.model, self.model_cfg, self.tokenizer, self.proc_cfg = load_local_cohere_mlx(self.folder)
        fe = (self.proc_cfg or {}).get("feature_extractor") or {}
        self.mel_extractor = CohereLogMelExtractor(
            sample_rate=int(fe.get("sampling_rate", SAMPLE_RATE)),
            n_fft=int(fe.get("n_fft", 512)),
            win_length=int(fe.get("win_length", 400)),
            hop_length=int(fe.get("hop_length", 160)),
            n_mels=int(fe.get("feature_size", 128)),
            preemphasis=float(fe.get("preemphasis", 0.97)),
        )
        self.runner = _CompiledCohereRunner(self.model, self.model_cfg, shapeless=shapeless, bucket_frames=bucket_frames)
        self.count_tokens: Callable[[str], int] = lambda text: len(
            self.tokenizer.encode(text, add_special_tokens=False).ids
        )
        self._excluded_trie_ids = self._special_token_ids()
        self._prompts: dict[tuple[str, str], tuple[int, ...]] = {
            ("en", "verbatim"): PROMPT_VERBATIM_EN,
            ("en", "clean"): PROMPT_CLEAN_EN,
        }
        self._glossary_key: tuple[Any, ...] | None = None
        self._trie: GlossaryTrie | None = None
        self._post: ConservativeGlossaryPostCorrector | None = None
        resident = int(mx.get_active_memory())
        # Process-wide, like the cache limit: it counts every model resident in this process.
        self.memory_limit_bytes = resident + MLX_TRANSIENT_HEADROOM_BYTES
        mx.set_memory_limit(self.memory_limit_bytes)
        self.vram_mb = max(1, int(round(resident / (1024 * 1024))))

    def _special_token_ids(self) -> frozenset[int]:
        c = self.model_cfg
        excl = set(range(255))  # control tokens, prompt tags and byte fallbacks
        excl.update(
            int(c.get(k, d))
            for k, d in (("decoder_start_token_id", 13764), ("eos_token_id", 3), ("pad_token_id", 2), ("bos_token_id", 4))
        )
        try:
            excl.update(int(t) for t, tok in self.tokenizer.get_added_tokens_decoder().items() if getattr(tok, "special", False))
        except Exception:  # noqa: BLE001
            pass
        return frozenset(excl)

    def prompt_tokens(self, language: str = "en", transcript_mode: str = "verbatim") -> tuple[int, ...]:
        lang = (language or "en").lower()
        if lang not in SUPPORTED_LANGUAGES:
            lang = "auto"
        mode = (transcript_mode or "verbatim").lower()
        if mode not in ("verbatim", "clean"):
            raise ValueError("transcript_mode must be 'verbatim' or 'clean'")
        ids = self._prompts.get((lang, mode))
        if ids is None:
            tag = "unklang" if lang == "auto" else lang
            text = f"<|startofcontext|><|startoftranscript|><|pnc|><|{mode}|><|{tag}|>"
            start = int(self.model_cfg.get("decoder_start_token_id", 13764))
            ids = (start, *self.tokenizer.encode(text, add_special_tokens=False).ids)
            self._prompts[(lang, mode)] = ids
        return ids

    def _glossary(self, bias_terms: list[str]) -> tuple[GlossaryTrie | None, ConservativeGlossaryPostCorrector | None]:
        terms = tuple(t.strip() for t in bias_terms if t and t.strip())
        if not terms:
            return None, None
        key = (terms, self.trie_bias, self.post_correct)
        if key != self._glossary_key:
            # SentencePiece already puts the word-start marker on the first piece, so a leading-space
            # variant would only add a bare "▁" root edge.
            self._trie = (
                GlossaryTrie.from_tokenizer(
                    list(terms),
                    self.tokenizer,
                    bias=self.trie_bias,
                    mode="depth_scaled",
                    root_scale_1char=0.45,
                    root_scale_multi=0.75,
                    include_lowercase=True,
                    include_leading_space=False,
                    excluded_ids=self._excluded_trie_ids,
                )
                if self.trie_bias > 0.0
                else None
            )
            self._post = ConservativeGlossaryPostCorrector(list(terms)) if self.post_correct else None
            self._glossary_key = key
        return self._trie, self._post

    def _decode_chunk(self, chunk: np.ndarray, prompt_ids: tuple[int, ...], trie: GlossaryTrie | None) -> str:
        mel, seq_len = self.mel_extractor(chunk)
        if seq_len <= 0:
            return ""
        budget = max_tokens_for_duration(chunk.shape[0] / SAMPLE_RATE)
        ids = self.runner.decode_chunk(mel, seq_len, prompt_ids, trie=trie, max_tokens=budget)
        return self.tokenizer.decode(ids, skip_special_tokens=True).strip() if ids else ""

    def transcribe_array(
        self,
        audio: np.ndarray,
        bias_terms: list[str] | None = None,
        prompt: str = "",
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        del prompt  # no free-text prompt; custom words go through the trie and post-corrector
        t0 = time.perf_counter()
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        if audio.shape[0] < MIN_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}
        use_vad = bool(getattr(self.cfg, "vad", True)) if vad_filter is None else bool(vad_filter)
        if use_vad:
            speech, speech_ms = _run_silero_vad(audio)
            if speech.shape[0] < MIN_SAMPLES:
                return {"text": "", "speech_ms": 0, "infer_ms": int((time.perf_counter() - t0) * 1000), "segments": []}
        else:
            speech = audio
            speech_ms = int(round(audio.shape[0] * 1000.0 / SAMPLE_RATE))

        prompt_ids = self.prompt_tokens(TRANSCRIBE_LANGUAGE, transcript_mode)
        trie, post = self._glossary(list(bias_terms or ()))
        try:
            parts = []
            for chunk in split_long_audio_energy(speech):
                if chunk.shape[0] >= MIN_SAMPLES:
                    txt = self._decode_chunk(chunk, prompt_ids, trie)
                    if txt:
                        parts.append(txt)
            text = " ".join(parts).strip()
        finally:
            try:
                self._mx.clear_cache()
            except Exception:  # noqa: BLE001
                pass
        if post is not None and text:
            text = post(text)
        infer_ms = int((time.perf_counter() - t0) * 1000)
        segments = (
            [{"start": 0.0, "end": round(speech_ms / 1000.0, 3), "text": text, "no_speech_prob": 0.0}] if text else []
        )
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
            self._read_wav(path), bias_terms, prompt, vad_filter=vad_filter, transcript_mode=transcript_mode
        )
