# 03: macOS Cohere Transcribe 2 Nano compiled MLX backend and M2 benchmark

Status: resolved (backend 545cf7a, engine wiring 5b158c4, memory fix and bias 2.0 in 55c2d51; Mac pytest of the integration copy waits for Ticket 06)
Type: task
Blocked by: 01

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md` (Locked decisions 2, 3, 4, 5, 6, 7, 8; Stage 2 & Stage 3)
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gates V1, V3, V4)
- ADR: `docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md`
- Shared bias module: `sidecar/wren_sidecar/glossary_bias.py`
- Reference MLX backends: `sidecar/wren_sidecar/parakeet_mlx_backend.py`, `sidecar/wren_sidecar/mlx_backend.py`, `sidecar/wren_sidecar/engine.py`
- Target Mac weights: `mlx-community/cohere-transcribe-2.0-nano-8bit`
- Linked 8 GB M2 Mac environment for remote benchmark & Mac pytest: `environmentId: "8dfac4df-75fb-4822-b848-6862dc31548a"`

## Scope

1. **Build `sidecar/wren_sidecar/cohere_mlx_backend.py`:**
   - Offline loader for `mlx-community/cohere-transcribe-2.0-nano-8bit` reading `config.json`, `model.safetensors`, `tokenizer.json`, and `processor_config.json` from a local directory with zero network calls and zero dependency on `mlx-audio`.
   - Pure-NumPy/MLX 128-bin log-mel frontend matching `CohereAsrFeatureExtractor` (`n_fft=512`, `win_length=400`, `hop_length=160`, `preemphasis=0.97`, zero dither at inference).
   - 24-layer FastConformer encoder in pure MLX:
     - 8x conv subsampling, RoPE (`theta=10000`, fp32 angles), QK-norm, RMSNorm (`eps=2.44140625e-10`), SwiGLU, depthwise conv (`kernel_size=9`).
     - Zero per-layer `mx.eval` syncs; wrap forward pass in `@mx.compile` (with static or bucketed shapes so graphs compile once and stay hot).
     - Skip alignment heads (layer 8 CTC and layer 18 boundary head) during text-only transcription.
   - 4-layer GQA decoder (`hidden_size=1024`, 8 Q heads, 4 KV heads, `head_dim=128`, tied embeddings `vocab_size=16384`):
     - Hoist cross-attention K/V projections once per chunk from encoder output.
     - Pre-allocate fixed static self-attention KV buffers (`max_length=512`) updated via slice/scatter index rather than dynamic concatenation.
     - Compile single-token decode step with `@mx.compile` and double-buffer token ID host reads via `mx.async_eval` so the GPU queues step N+1 while the CPU reads step N.
   - Prompt token assembly `[13764, 7, 4, 5, 221|222, 62]` switching on `transcript_mode` (`"clean"` = 222 vs `"verbatim"` = 221).
   - Integrate `GlossaryTrie` depth-scaled logit biasing plus `ConservativeGlossaryPostCorrector` from `glossary_bias.py`.
   - Implement the 35-second lowest-energy 100 ms window splitter in `[30s, 35s]`, Silero VAD silence gate, Cohere streaming thresholds (`stream_speculative_pause_ms=256`, `stream_speculative_min_speech_ms=500`, `stream_min_speech_ms=24000`, `stream_pause_ms=750`), 128 MB Metal cache cap (`mx.set_cache_limit(128 * 1024 * 1024)`), and `mx.clear_cache()` after each clip.
   - Wire `cohere_mlx_backend.py` into `sidecar/wren_sidecar/engine.py` for Apple Silicon MLX Cohere model folders.
2. **Unit tests (`sidecar/tests/test_cohere_mlx.py`):**
   - Mock-safe unit tests (runnable on both Windows CI without MLX and macOS with MLX) covering prompt assembly, 35 s energy splitter, config/weight key mapping, and streaming thresholds; plus MLX-gated tests covering forward math and static KV cache consistency on Apple Silicon.
3. **Remote benchmark on linked 8 GB M2 Mac (Gates V1 and V3):**
   - Sync/test `cohere_mlx_backend.py` on the linked Mac against upstream `CohereLabs/cohere-transcribe-2.0-nano` English fixtures (Gate V1 parity) and Maximilian's 41 real clips, 7 custom words, and 6 silence clips (Gate V3), comparing raw batch and streaming speculative-tail latency, WER, custom-word recall, load time, and peak unified memory.
   - Verify exact `mlx-community/cohere-transcribe-2.0-nano-8bit` commit SHA, byte sizes, and SHA-256 hashes of every required file.

## Done criteria

- Gate V1 passes for macOS MLX.
- Gate V3 passes on the 8 GB M2 Mac with raw benchmark numbers appended to `.scratch/cohere-transcribe-2/verification.md`.
- Verified `mlx-community/cohere-transcribe-2.0-nano-8bit` commit SHA, file sizes, and SHA-256 hashes are recorded under `## Answer` in this ticket.
- `pytest sidecar/tests -v` passes with 0 failures on both Windows and macOS.
