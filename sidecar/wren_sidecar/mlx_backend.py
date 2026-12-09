"""Apple Silicon MLX Whisper backend for macOS.

Uses Apple Silicon Metal (MLX) for Whisper inference + faster-whisper's bundled ONNX Silero VAD for
identical silence filtering and speech duration measurement as the Windows CUDA backend.

Wave 1 optimizations (zero accuracy change, zero extra resident RAM):
- Fused Flash Attention (`mx.fast.scaled_dot_product_attention`) + `mx.fast.layer_norm` across both
  the 32-layer AudioEncoder and 4-layer TextDecoder.
- Per-layer on-the-fly dequantization to FP16 for compute-bound encoder GEMMs (M=1500) wrapped in
  `@mx.compile`, avoiding slow 4-bit quantized matmul in the encoder while keeping persistent model
  weights quantized (~460 MB active Metal memory on 8 GB unified-memory Macs).
- Pure-MLX zero-sync greedy decoder with precomputed cross-attention KV, precomputed suppression
  masks, pure-MLX `ApplyTimestampRules` (eliminating per-token GPU->CPU `tokens.tolist()` stalls
  and NumPy allocations), and `mx.async_eval` pipelining, with automatic fallback to temperature
  sampling if compression ratio or logprob thresholds trip.
"""
from __future__ import annotations

import platform
import sys
import time
import zlib
from pathlib import Path
from typing import Any, Callable

import numpy as np

SAMPLE_RATE = 16000
MIN_SAMPLES = SAMPLE_RATE // 100
# Cap Metal allocator cache at 128 MiB to keep total unified memory lean on 8 GB Macs.
MLX_CACHE_LIMIT_BYTES = 128 * 1024 * 1024


def is_apple_silicon() -> bool:
    return sys.platform == "darwin" and platform.machine().lower() in ("arm64", "aarch64")


def mlx_problem() -> str | None:
    """Return a short reason why MLX cannot be used here, or None if Apple Silicon MLX is ready."""
    if not is_apple_silicon():
        return "not Apple Silicon macOS"
    try:
        import mlx.core as mx
        import mlx_whisper  # noqa: F401
    except Exception as e:  # noqa: BLE001
        return f"mlx-whisper unavailable ({type(e).__name__})"
    try:
        if not mx.metal.is_available():
            return "Metal GPU unavailable"
    except Exception:  # noqa: BLE001
        pass
    return None


def has_mlx_weights(folder: Path) -> bool:
    return (folder / "config.json").is_file() and (
        (folder / "weights.npz").is_file()
        or (folder / "weights.safetensors").is_file()
        or (folder / "model.safetensors").is_file()
    )


def resolve_mlx_model_dir(models_dir: Path, name: str) -> Path:
    """Resolve an MLX model directory strictly on disk (never downloads).

    If `name` is e.g. `large-v3-turbo` or `parakeet-tdt-0.6b-v2` (such as from a synced Windows
    settings.json) and only the quantized `-q8` / `-q4` / `-8bit` sibling is installed locally, fall back
    to that sibling cleanly.
    """
    p = Path(name)
    direct = p if p.is_absolute() else Path(models_dir) / name
    if has_mlx_weights(direct):
        return direct
    if not p.is_absolute():
        for suffix in ("-q8", "-q4", "-8bit"):
            if not name.endswith(suffix):
                sib = Path(models_dir) / f"{name}{suffix}"
                if has_mlx_weights(sib):
                    return sib
    raise FileNotFoundError(f"MLX model {name} is not installed")


def _run_silero_vad(audio: np.ndarray) -> tuple[np.ndarray, int]:
    """Filter audio with faster-whisper's bundled ONNX Silero VAD.

    Returns `(speech_audio, speech_ms)`. If no speech is found, `speech_audio` is empty and
    `speech_ms` is 0 so the Whisper decoder never runs on silence.
    """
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


def _compression_ratio(text: str) -> float:
    text_bytes = text.encode("utf-8")
    if not text_bytes:
        return 0.0
    return len(text_bytes) / len(zlib.compress(text_bytes))


class _FastWhisperRunner:
    """Compiled Flash-Attention AudioEncoder + zero-sync pure-MLX greedy TextDecoder."""

    def __init__(self, model: Any, tokenizer: Any, mx: Any, nn: Any):
        from mlx_whisper.audio import CHUNK_LENGTH, HOP_LENGTH, N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
        from mlx_whisper.decoding import DecodingOptions

        self.model = model
        self.tokenizer = tokenizer
        self.mx = mx
        self.nn = nn
        self._log_mel = log_mel_spectrogram
        self._pad_or_trim = pad_or_trim
        self._DecodingOptions = DecodingOptions
        self.N_FRAMES = N_FRAMES
        self.N_SAMPLES = N_SAMPLES
        self.HOP_LENGTH = HOP_LENGTH
        self.CHUNK_LENGTH = CHUNK_LENGTH

        self.n_vocab = int(model.dims.n_vocab)
        self.n_text_ctx = int(model.dims.n_text_ctx)
        self.sample_len = self.n_text_ctx // 2
        self.eot = int(tokenizer.eot)
        self.sot = int(tokenizer.sot)
        self.sot_prev = int(tokenizer.sot_prev)
        self.no_speech = tokenizer.no_speech
        self.ts_begin = int(tokenizer.timestamp_begin)
        self.no_ts = tokenizer.no_timestamps
        self.sot_sequence = tuple(tokenizer.sot_sequence)

        precision = CHUNK_LENGTH / model.dims.n_audio_ctx
        self.max_initial_ts_tok = self.ts_begin + round(1.0 / precision)
        self.input_stride = N_FRAMES // model.dims.n_audio_ctx
        self.time_precision = self.input_stride * HOP_LENGTH / SAMPLE_RATE

        # Precompute static suppression masks once (never allocated per dictation).
        suppress = set(tokenizer.non_speech_tokens)
        suppress.update(
            [
                tokenizer.transcribe,
                tokenizer.translate,
                tokenizer.sot,
                tokenizer.sot_prev,
                tokenizer.sot_lm,
            ]
        )
        if self.no_speech is not None:
            suppress.add(self.no_speech)
        if self.no_ts is not None:
            suppress.add(self.no_ts)

        sup_np = np.zeros(self.n_vocab, dtype=np.float32)
        sup_np[sorted(suppress)] = -np.inf
        self._suppress_mask = mx.array(sup_np)

        blank_np = np.zeros(self.n_vocab, dtype=np.float32)
        blank_np[list(tokenizer.encode(" ")) + [self.eot]] = -np.inf
        # At the very first sampled position (sample_begin), ApplyTimestampRules also forces an
        # initial timestamp token in [ts_begin, max_initial_ts_tok].
        blank_np[: self.ts_begin] = -np.inf
        blank_np[self.max_initial_ts_tok + 1 :] = -np.inf
        self._first_step_mask = mx.array(sup_np + blank_np)

        self._vocab_idx = mx.arange(self.n_vocab, dtype=mx.int32)
        self._cache_idx = mx.arange(self.n_text_ctx, dtype=mx.int32)
        self._enc_n_head = int(model.encoder.blocks[0].attn.n_head)
        self._enc_head_dim = int(model.dims.n_audio_state // self._enc_n_head)
        self._enc_scale = self._enc_head_dim ** -0.5

        self._dec_n_head = int(model.decoder.blocks[0].attn.n_head)
        self._dec_head_dim = int(model.dims.n_text_state // self._dec_n_head)
        self._dec_scale = self._dec_head_dim ** -0.5

        self._encode_and_cross_kv = self._build_compiled_encoder()
        self._decode_step_fn = self._build_compiled_decode_step()
        mx.eval(self._suppress_mask, self._first_step_mask, self._vocab_idx, self._cache_idx)

    def _linear_fp16_dequant(self, layer: Any, x: Any) -> Any:
        mx, nn = self.mx, self.nn
        if isinstance(layer, nn.QuantizedLinear):
            w = mx.dequantize(layer.weight, layer.scales, layer.biases, group_size=layer.group_size, bits=layer.bits)
            y = x @ w.T
            if "bias" in layer:
                y = y + layer.bias
            return y
        return layer(x)

    def _build_compiled_encoder(self):
        mx, nn = self.mx, self.nn
        enc = self.model.encoder
        dec_blocks = self.model.decoder.blocks
        n_head = self._enc_n_head
        head_dim = self._enc_head_dim
        scale = self._enc_scale
        d_n_head = self._dec_n_head
        d_head_dim = self._dec_head_dim
        linear_dq = self._linear_fp16_dequant

        def forward(mel_seg: Any):
            x = nn.gelu(enc.conv1(mel_seg))
            x = nn.gelu(enc.conv2(x))
            t = x.shape[1]
            x = x + enc._positional_embedding[:t]
            for b in enc.blocks:
                h = mx.fast.layer_norm(x, b.attn_ln.weight, b.attn_ln.bias, b.attn_ln.eps)
                q = linear_dq(b.attn.query, h).reshape(1, t, n_head, head_dim).transpose(0, 2, 1, 3)
                k = linear_dq(b.attn.key, h).reshape(1, t, n_head, head_dim).transpose(0, 2, 1, 3)
                v = linear_dq(b.attn.value, h).reshape(1, t, n_head, head_dim).transpose(0, 2, 1, 3)
                wv = mx.fast.scaled_dot_product_attention(q, k, v, scale=scale)
                wv = wv.transpose(0, 2, 1, 3).reshape(1, t, n_head * head_dim)
                x = x + linear_dq(b.attn.out, wv)
                h2 = mx.fast.layer_norm(x, b.mlp_ln.weight, b.mlp_ln.bias, b.mlp_ln.eps)
                x = x + linear_dq(b.mlp2, nn.gelu(linear_dq(b.mlp1, h2)))
            xa = mx.fast.layer_norm(x, enc.ln_post.weight, enc.ln_post.bias, enc.ln_post.eps)
            # Precompute & pre-transpose cross-attention K/V for all 4 decoder layers once!
            cross_kvs = []
            for db in dec_blocks:
                ck = linear_dq(db.cross_attn.key, xa).reshape(1, t, d_n_head, d_head_dim).transpose(0, 2, 1, 3)
                cv = linear_dq(db.cross_attn.value, xa).reshape(1, t, d_n_head, d_head_dim).transpose(0, 2, 1, 3)
                cross_kvs.append((ck, cv))
            return xa, cross_kvs

        return mx.compile(forward)

    def _prefill(self, init_tokens: Any, cross_kvs: list[tuple[Any, Any]], sot_index: int):
        """Prefill initial prompt + SOT sequence, returning first sampled token and KV caches."""
        mx, nn = self.mx, self.nn
        dec = self.model.decoder
        n_head = self._dec_n_head
        head_dim = self._dec_head_dim
        scale = self._dec_scale

        seq_len = init_tokens.shape[1]
        x = dec.token_embedding(init_tokens) + dec.positional_embedding[:seq_len]
        self_kvs = []
        for idx, b in enumerate(dec.blocks):
            h = mx.fast.layer_norm(x, b.attn_ln.weight, b.attn_ln.bias, b.attn_ln.eps)
            q = b.attn.query(h).reshape(1, seq_len, n_head, head_dim).transpose(0, 2, 1, 3)
            k = b.attn.key(h).reshape(1, seq_len, n_head, head_dim).transpose(0, 2, 1, 3)
            v = b.attn.value(h).reshape(1, seq_len, n_head, head_dim).transpose(0, 2, 1, 3)
            wv = mx.fast.scaled_dot_product_attention(q, k, v, scale=scale, mask="causal")
            wv = wv.transpose(0, 2, 1, 3).reshape(1, seq_len, n_head * head_dim)
            x = x + b.attn.out(wv)
            # Pad into fixed static (1, n_head, n_text_ctx, head_dim) cache so decode never recompiles.
            pad_len = self.n_text_ctx - seq_len
            if pad_len > 0:
                k_buf = mx.pad(k, [(0, 0), (0, 0), (0, pad_len), (0, 0)])
                v_buf = mx.pad(v, [(0, 0), (0, 0), (0, pad_len), (0, 0)])
            else:
                k_buf, v_buf = k, v
            self_kvs.append((k_buf, v_buf))

            h_c = mx.fast.layer_norm(x, b.cross_attn_ln.weight, b.cross_attn_ln.bias, b.cross_attn_ln.eps)
            qc = b.cross_attn.query(h_c).reshape(1, seq_len, n_head, head_dim).transpose(0, 2, 1, 3)
            ck, cv = cross_kvs[idx]
            wvc = mx.fast.scaled_dot_product_attention(qc, ck, cv, scale=scale)
            wvc = wvc.transpose(0, 2, 1, 3).reshape(1, seq_len, n_head * head_dim)
            x = x + b.cross_attn.out(wvc)

            h_m = mx.fast.layer_norm(x, b.mlp_ln.weight, b.mlp_ln.bias, b.mlp_ln.eps)
            x = x + b.mlp2(nn.gelu(b.mlp1(h_m)))

        x = mx.fast.layer_norm(x, dec.ln.weight, dec.ln.bias, dec.ln.eps)
        pre_logits = dec.token_embedding.as_linear(x).astype(mx.float32)

        if self.no_speech is not None:
            probs_sot = mx.softmax(pre_logits[0, sot_index], axis=-1)
            no_speech_prob = probs_sot[self.no_speech]
        else:
            no_speech_prob = mx.array(0.0, dtype=mx.float32)

        logits = pre_logits[0, -1] + self._first_step_mask
        # Timestamp-sum rule on step 0 as well (matches ApplyTimestampRules).
        logprobs = logits - mx.logsumexp(logits, axis=-1, keepdims=True)
        ts_lp = mx.logsumexp(logprobs[self.ts_begin :], axis=-1)
        max_txt_lp = mx.max(logprobs[: self.ts_begin], axis=-1)
        logits = mx.where((ts_lp > max_txt_lp) & (self._vocab_idx < self.ts_begin), -mx.inf, logits)
        logprobs = logits - mx.logsumexp(logits, axis=-1, keepdims=True)

        next_tok = mx.argmax(logits, axis=-1).astype(mx.int32)
        sum_lp = logprobs[next_tok]
        last_was_ts = next_tok >= self.ts_begin
        penult_was_ts = mx.array(True)
        max_ts = mx.where(next_tok > self.ts_begin, next_tok, mx.array(self.ts_begin, dtype=mx.int32))
        has_ts = next_tok > self.ts_begin
        return next_tok, sum_lp, no_speech_prob, self_kvs, last_was_ts, penult_was_ts, max_ts, has_ts

    def _build_compiled_decode_step(self):
        """Pure-MLX static-shape single-token decode step (compiled ONCE for all token lengths)."""
        mx, nn = self.mx, self.nn
        dec = self.model.decoder
        n_head = self._dec_n_head
        head_dim = self._dec_head_dim
        scale = self._dec_scale
        ts_begin = self.ts_begin
        eot = self.eot
        suppress_mask = self._suppress_mask
        vocab_idx = self._vocab_idx
        cache_idx = self._cache_idx
        n_layers = len(dec.blocks)
        pos_table = dec.positional_embedding
        zero_f16 = mx.array(0.0, dtype=mx.float16)
        ninf_f16 = mx.array(-1e4, dtype=mx.float16)

        def step(tok, pos_arr, sum_lp, last_was_ts, penult_was_ts, max_ts, has_ts, *flat_kvs):
            # flat_kvs = [sk0, sv0, ..., ck0, cv0, ...]
            self_kvs = [(flat_kvs[2 * i], flat_kvs[2 * i + 1]) for i in range(n_layers)]
            cross_kvs = [(flat_kvs[2 * n_layers + 2 * i], flat_kvs[2 * n_layers + 2 * i + 1]) for i in range(n_layers)]

            pos_s = pos_arr[0]
            self_mask = mx.where(cache_idx <= pos_s, zero_f16, ninf_f16).reshape(1, 1, 1, -1)
            x = dec.token_embedding(tok.reshape(1, 1)) + pos_table[pos_s].reshape(1, 1, -1)
            new_self_kvs = []
            for idx, b in enumerate(dec.blocks):
                h = mx.fast.layer_norm(x, b.attn_ln.weight, b.attn_ln.bias, b.attn_ln.eps)
                q = b.attn.query(h).reshape(1, 1, n_head, head_dim).transpose(0, 2, 1, 3)
                k = b.attn.key(h).reshape(1, 1, n_head, head_dim).transpose(0, 2, 1, 3)
                v = b.attn.value(h).reshape(1, 1, n_head, head_dim).transpose(0, 2, 1, 3)
                pk, pv = self_kvs[idx]
                k_buf = mx.slice_update(pk, k, pos_arr, (2,))
                v_buf = mx.slice_update(pv, v, pos_arr, (2,))
                wv = mx.fast.scaled_dot_product_attention(q, k_buf, v_buf, scale=scale, mask=self_mask)
                wv = wv.transpose(0, 2, 1, 3).reshape(1, 1, n_head * head_dim)
                x = x + b.attn.out(wv)
                new_self_kvs.append((k_buf, v_buf))

                h_c = mx.fast.layer_norm(x, b.cross_attn_ln.weight, b.cross_attn_ln.bias, b.cross_attn_ln.eps)
                qc = b.cross_attn.query(h_c).reshape(1, 1, n_head, head_dim).transpose(0, 2, 1, 3)
                ck, cv = cross_kvs[idx]
                wvc = mx.fast.scaled_dot_product_attention(qc, ck, cv, scale=scale)
                wvc = wvc.transpose(0, 2, 1, 3).reshape(1, 1, n_head * head_dim)
                x = x + b.cross_attn.out(wvc)

                h_m = mx.fast.layer_norm(x, b.mlp_ln.weight, b.mlp_ln.bias, b.mlp_ln.eps)
                x = x + b.mlp2(nn.gelu(b.mlp1(h_m)))

            x = mx.fast.layer_norm(x, dec.ln.weight, dec.ln.bias, dec.ln.eps)
            logits = dec.token_embedding.as_linear(x)[0, 0].astype(mx.float32) + suppress_mask

            # Pure-MLX ApplyTimestampRules:
            forbid_ts = last_was_ts & penult_was_ts
            forbid_txt = last_was_ts & mx.logical_not(penult_was_ts)
            logits = mx.where(forbid_ts & (vocab_idx >= ts_begin), -mx.inf, logits)
            logits = mx.where(forbid_txt & (vocab_idx < eot), -mx.inf, logits)

            min_ts = max_ts + mx.where(penult_was_ts, mx.array(1, dtype=mx.int32), mx.array(0, dtype=mx.int32))
            logits = mx.where(has_ts & (vocab_idx >= ts_begin) & (vocab_idx < min_ts), -mx.inf, logits)

            lp_pre = logits - mx.logsumexp(logits, axis=-1, keepdims=True)
            ts_lp = mx.logsumexp(lp_pre[ts_begin:], axis=-1)
            max_txt_lp = mx.max(lp_pre[:ts_begin], axis=-1)
            logits = mx.where((ts_lp > max_txt_lp) & (vocab_idx < ts_begin), -mx.inf, logits)

            logprobs = logits - mx.logsumexp(logits, axis=-1, keepdims=True)
            next_tok = mx.argmax(logits, axis=-1).astype(mx.int32)
            not_done = tok != eot
            next_tok = mx.where(not_done, next_tok, mx.array(eot, dtype=mx.int32))
            next_sum_lp = sum_lp + mx.where(not_done, logprobs[next_tok], mx.array(0.0, dtype=mx.float32))

            next_penult = last_was_ts
            next_last = next_tok >= ts_begin
            is_gt_ts = next_tok > ts_begin
            next_max_ts = mx.where(is_gt_ts, mx.maximum(max_ts, next_tok), max_ts)
            next_has_ts = has_ts | is_gt_ts

            flat_out = []
            for nk, nv in new_self_kvs:
                flat_out.append(nk)
                flat_out.append(nv)
            return (next_tok, next_sum_lp, next_last, next_penult, next_max_ts, next_has_ts, *flat_out)

        return mx.compile(step)

    def _greedy_decode_window(self, cross_kvs: list[tuple[Any, Any]], prompt_tokens: list[int]):
        mx = self.mx
        dec = self.model.decoder
        if prompt_tokens:
            max_p = self.n_text_ctx // 2 - 1
            init = [self.sot_prev] + prompt_tokens[-max_p:] + list(self.sot_sequence)
        else:
            init = list(self.sot_sequence)
        sot_index = init.index(self.sot)
        init_arr = mx.array([init], dtype=mx.int32)

        tok, sum_lp, no_speech_prob, self_kvs, last_ts, penult_ts, max_ts, has_ts = self._prefill(
            init_arr, cross_kvs, sot_index
        )
        mx.async_eval(tok, sum_lp, no_speech_prob)

        flat_cross = []
        for ck, cv in cross_kvs:
            flat_cross.append(ck)
            flat_cross.append(cv)

        offset = len(init)
        max_steps = min(self.sample_len, self.n_text_ctx - offset)
        collected: list[Any] = [tok]

        # Double-buffered async_eval loop: launch step i+1 on Metal while reading step i's scalar!
        cur_tok = tok
        cur_sum_lp = sum_lp
        cur_last = last_ts
        cur_penult = penult_ts
        cur_max_ts = max_ts
        cur_has_ts = has_ts
        cur_self_flat = []
        for sk, sv in self_kvs:
            cur_self_flat.append(sk)
            cur_self_flat.append(sv)

        for i in range(1, max_steps):
            pos_arr = mx.array([offset + i - 1], dtype=mx.int32)
            out = self._decode_step_fn(
                cur_tok,
                pos_arr,
                cur_sum_lp,
                cur_last,
                cur_penult,
                cur_max_ts,
                cur_has_ts,
                *cur_self_flat,
                *flat_cross,
            )
            nxt_tok, nxt_sum_lp, nxt_last, nxt_penult, nxt_max_ts, nxt_has_ts = out[:6]
            nxt_self_flat = out[6:]
            mx.async_eval(nxt_tok, nxt_sum_lp)

            # Check previous token (already evaluated/nearly done while GPU runs nxt_tok!)
            prev_id = int(cur_tok.item())
            if prev_id == self.eot:
                collected.pop()  # drop the EOT itself
                break

            collected.append(nxt_tok)
            cur_tok = nxt_tok
            cur_sum_lp = nxt_sum_lp
            cur_last = nxt_last
            cur_penult = nxt_penult
            cur_max_ts = nxt_max_ts
            cur_has_ts = nxt_has_ts
            cur_self_flat = nxt_self_flat
        else:
            if collected and int(collected[-1].item()) == self.eot:
                collected.pop()

        mx.eval(cur_sum_lp, no_speech_prob)
        tok_ids = [int(t.item()) for t in collected]
        # Guard against trailing EOT if loop hit max_steps
        if self.eot in tok_ids:
            tok_ids = tok_ids[: tok_ids.index(self.eot)]
        text_tokens = [t for t in tok_ids if t < self.eot]
        text = self.tokenizer.decode(text_tokens).strip()
        avg_logprob = float(cur_sum_lp.item()) / (len(tok_ids) + 1)
        nsp = float(no_speech_prob.item())
        cr = _compression_ratio(text)
        return tok_ids, text, avg_logprob, nsp, cr

    def transcribe(
        self,
        audio: np.ndarray,
        *,
        initial_prompt: str | None = None,
        condition_on_previous_text: bool = False,
        language: str = "en",
        compression_ratio_threshold: float = 2.4,
        logprob_threshold: float = -1.0,
        no_speech_threshold: float = 0.6,
        fallback_temperatures: tuple[float, ...] = (0.2, 0.4, 0.6, 0.8, 1.0),
    ) -> dict[str, Any]:
        mx = self.mx
        mel = self._log_mel(audio, n_mels=self.model.dims.n_mels, padding=self.N_SAMPLES)
        content_frames = int(mel.shape[-2]) - self.N_FRAMES
        if content_frames <= 0:
            return {"text": "", "segments": [], "language": language}

        all_tokens: list[int] = []
        all_segments: list[dict[str, Any]] = []
        prompt_reset_since = 0

        if initial_prompt:
            initial_prompt_tokens = self.tokenizer.encode(" " + initial_prompt.strip())
            all_tokens.extend(initial_prompt_tokens)
        else:
            initial_prompt_tokens = []

        seek = 0
        while seek < content_frames:
            time_offset = float(seek * self.HOP_LENGTH / SAMPLE_RATE)
            segment_size = min(self.N_FRAMES, content_frames - seek)
            segment_duration = segment_size * self.HOP_LENGTH / SAMPLE_RATE
            mel_segment = self._pad_or_trim(mel[seek : seek + segment_size], self.N_FRAMES, axis=-2).astype(mx.float16)

            xa, cross_kvs = self._encode_and_cross_kv(mel_segment[None])
            prompt_toks = all_tokens[prompt_reset_since:]
            tok_ids, text, avg_lp, nsp, cr = self._greedy_decode_window(cross_kvs, prompt_toks)
            used_temp = 0.0

            needs_fallback = (cr > compression_ratio_threshold) or (avg_lp < logprob_threshold)
            if nsp > no_speech_threshold:
                needs_fallback = False

            if needs_fallback:
                # Rare temperature fallback: pass already-encoded `xa` so encoder is NEVER re-run!
                best = (tok_ids, text, avg_lp, nsp, cr, used_temp)
                for temp in fallback_temperatures:
                    opts = self._DecodingOptions(
                        language=language,
                        fp16=True,
                        temperature=temp,
                        prompt=prompt_toks,
                    )
                    res = self.model.decode(xa[0], opts)
                    fb_toks = list(res.tokens)
                    fb_text = res.text
                    fb_lp = float(res.avg_logprob)
                    fb_nsp = float(res.no_speech_prob)
                    fb_cr = float(res.compression_ratio)
                    fb_needed = (fb_cr > compression_ratio_threshold) or (fb_lp < logprob_threshold)
                    if fb_nsp > no_speech_threshold:
                        fb_needed = False
                    if not fb_needed:
                        best = (fb_toks, fb_text, fb_lp, fb_nsp, fb_cr, temp)
                        break
                    # Never overwrite a non-looping decode with a looping higher-temperature sample.
                    if best[4] > compression_ratio_threshold and fb_cr < best[4]:
                        best = (fb_toks, fb_text, fb_lp, fb_nsp, fb_cr, temp)
                tok_ids, text, avg_lp, nsp, cr, used_temp = best

            # No-speech skip rule (matches mlx_whisper.transcribe)
            if nsp > no_speech_threshold and avg_lp <= logprob_threshold:
                seek += segment_size
                continue

            tokens_np = np.array(tok_ids, dtype=np.int32)
            if tokens_np.size == 0:
                seek += segment_size
                continue

            ts_mask = tokens_np >= self.ts_begin
            single_ts_ending = (tokens_np.size >= 2) and (not bool(ts_mask[-2])) and bool(ts_mask[-1])
            consecutive = np.where(np.logical_and(ts_mask[:-1], ts_mask[1:]))[0] + 1

            def make_seg(start: float, end: float, slice_toks: list[int]) -> dict[str, Any]:
                txt_toks = [t for t in slice_toks if t < self.eot]
                return {
                    "start": start,
                    "end": end,
                    "text": self.tokenizer.decode(txt_toks),
                    "tokens": slice_toks,
                    "no_speech_prob": nsp,
                }

            current_segments: list[dict[str, Any]] = []
            if consecutive.size > 0:
                slices = consecutive.tolist()
                if single_ts_ending:
                    slices.append(len(tok_ids))
                last_slice = 0
                for cur_slice in slices:
                    stoks = tok_ids[last_slice:cur_slice]
                    st_pos = stoks[0] - self.ts_begin
                    en_pos = stoks[-1] - self.ts_begin
                    current_segments.append(
                        make_seg(
                            time_offset + st_pos * self.time_precision,
                            time_offset + en_pos * self.time_precision,
                            stoks,
                        )
                    )
                    last_slice = cur_slice
                if single_ts_ending:
                    seek += segment_size
                else:
                    last_ts_pos = tok_ids[last_slice - 1] - self.ts_begin
                    seek += max(1, last_ts_pos * self.input_stride)
            else:
                duration = segment_duration
                ts_vals = tokens_np[ts_mask]
                if ts_vals.size > 0 and int(ts_vals[-1]) != self.ts_begin:
                    duration = (int(ts_vals[-1]) - self.ts_begin) * self.time_precision
                current_segments.append(make_seg(time_offset, time_offset + duration, tok_ids))
                seek += segment_size

            for seg in current_segments:
                if seg["start"] == seg["end"] or seg["text"].strip() == "":
                    seg["text"] = ""
                    seg["tokens"] = []

            all_segments.extend(current_segments)
            for seg in current_segments:
                all_tokens.extend(seg["tokens"])

            if not condition_on_previous_text or used_temp > 0.5:
                prompt_reset_since = len(all_tokens)

        final_text = self.tokenizer.decode([t for t in all_tokens[len(initial_prompt_tokens) :] if t < self.eot])
        return {"text": final_text, "segments": all_segments, "language": language}


class MlxTranscriber:
    """Drop-in equivalent of `engine.Transcriber` backed by Apple Silicon MLX."""

    def __init__(
        self,
        model_dir: Path,
        cfg: Any,
        *,
        name: str,
        compute: str,
        build_prompt_fn: Callable[[list[str], str, Callable[[str], int]], str | None],
        read_wav_fn: Callable[[str | Path], np.ndarray],
        estimate_tokens_fn: Callable[[str], int],
    ):
        import mlx.core as mx
        import mlx.nn as nn
        import mlx_whisper  # noqa: F401
        from mlx_whisper.tokenizer import get_tokenizer

        # Load and keep the model warm in mlx_whisper's ModelHolder.
        mt = sys.modules["mlx_whisper.transcribe"]
        try:
            mx.set_cache_limit(MLX_CACHE_LIMIT_BYTES)
        except Exception:  # noqa: BLE001
            pass

        self._mx = mx
        self._transcribe = mlx_whisper.transcribe
        self._model_path = str(model_dir)
        self.model = mt.ModelHolder.get_model(self._model_path, mx.float16)
        self.cfg = cfg
        self.name = name
        self.device = "mlx"
        self.compute = compute
        self.engine_name = "mlx-whisper"
        # Fixed-30s MLX Whisper encoder: only split mid-speech once past 14 s so short/medium clips
        # stay single-pass while long clips pre-transcribe earlier phrases before release.
        self.stream_min_speech_ms = 14000
        self.stream_pause_ms = 750
        self._build_prompt = build_prompt_fn
        self._read_wav = read_wav_fn

        try:
            active = int(mx.get_active_memory())
            self.vram_mb = max(1, int(round(active / (1024 * 1024))))
        except Exception:  # noqa: BLE001
            self.vram_mb = 0

        self._tokenizer = None
        try:
            is_multi = bool(getattr(self.model, "is_multilingual", True))
            num_langs = int(getattr(self.model, "num_languages", 99))
            tok = get_tokenizer(
                multilingual=is_multi,
                num_languages=num_langs,
                language=(cfg.language or "en") if is_multi else None,
                task="transcribe",
            )
            self._tokenizer = tok
            self.count_tokens: Callable[[str], int] = lambda text: len(tok.encode(" " + text.strip()))
        except Exception:  # noqa: BLE001
            self.count_tokens = estimate_tokens_fn

        self._fast_runner: _FastWhisperRunner | None = None
        if self._tokenizer is not None and (cfg.language or "en"):
            try:
                self._fast_runner = _FastWhisperRunner(self.model, self._tokenizer, mx, nn)
            except Exception:  # noqa: BLE001
                self._fast_runner = None

    def transcribe_array(
        self,
        audio: np.ndarray,
        bias_terms: list[str],
        prompt: str,
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        del transcript_mode  # Whisper ignores transcript_mode
        t0 = time.perf_counter()
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        if audio.shape[0] < MIN_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}

        use_vad = self.cfg.vad if vad_filter is None else bool(vad_filter)
        if use_vad:
            speech_audio, speech_ms = _run_silero_vad(audio)
            if speech_audio.shape[0] < MIN_SAMPLES:
                infer_ms = int((time.perf_counter() - t0) * 1000)
                return {"text": "", "speech_ms": speech_ms, "infer_ms": infer_ms, "segments": []}
        else:
            speech_audio = audio
            speech_ms = int(round((audio.shape[0] / SAMPLE_RATE) * 1000))

        initial_prompt = self._build_prompt(bias_terms, prompt, self.count_tokens)

        try:
            if self._fast_runner is not None:
                out = self._fast_runner.transcribe(
                    speech_audio,
                    initial_prompt=initial_prompt,
                    condition_on_previous_text=self.cfg.condition_on_previous_text,
                    language=self.cfg.language or "en",
                )
            else:
                kwargs: dict[str, Any] = dict(
                    path_or_hf_repo=self._model_path,
                    verbose=None,
                    fp16=True,
                    temperature=(0.0, 0.2, 0.4, 0.6, 0.8, 1.0),
                    condition_on_previous_text=self.cfg.condition_on_previous_text,
                )
                if self.cfg.language:
                    kwargs["language"] = self.cfg.language
                if initial_prompt:
                    kwargs["initial_prompt"] = initial_prompt
                out = self._transcribe(speech_audio, **kwargs)
        finally:
            # Release intermediate Metal buffers immediately so idle footprint stays strictly at
            # quantized weights (~460 MB Metal, ~150 MB RSS) on 8 GB unified-memory Macs (~1 ms cost).
            try:
                self._mx.clear_cache()
            except Exception:  # noqa: BLE001
                pass

        segments = []
        for s in out.get("segments") or []:
            segments.append(
                {
                    "start": round(float(s.get("start", 0.0)), 3),
                    "end": round(float(s.get("end", 0.0)), 3),
                    "text": str(s.get("text", "")).strip(),
                    "no_speech_prob": round(float(s.get("no_speech_prob", 0.0)), 4),
                }
            )
        infer_ms = int((time.perf_counter() - t0) * 1000)
        text = " ".join(s["text"] for s in segments if s["text"]).strip()
        if not text:
            text = str(out.get("text", "")).strip()
        return {"text": text, "speech_ms": speech_ms, "infer_ms": infer_ms, "segments": segments}

    def transcribe_file(
        self,
        path: str | Path,
        bias_terms: list[str],
        prompt: str,
        *,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        return self.transcribe_array(self._read_wav(path), bias_terms, prompt, transcript_mode=transcript_mode)
