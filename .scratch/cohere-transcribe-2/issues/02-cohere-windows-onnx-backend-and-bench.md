# 02: Windows Cohere Transcribe 2 Nano ONNX CUDA backend and RTX 3060 Ti benchmark

Status: resolved (merged 40ba834; Hugging Face upload of the static FP16 decoder still open, needs Maximilian)
Type: task
Blocked by: 01

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md` (Locked decisions 2, 3, 4, 5, 6, 7, 8; Stage 1 & Stage 3)
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gates V1, V2, V4)
- ADR: `docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md`
- Shared bias module: `sidecar/wren_sidecar/glossary_bias.py`
- Reference ONNX backend style: `sidecar/wren_sidecar/parakeet_onnx_backend.py`, `sidecar/wren_sidecar/engine.py`, `sidecar/wren_sidecar/cuda.py`
- Windows CUDA venv (do not touch `%LOCALAPPDATA%\Wren`): `C:\Wren\bench\out\_win_final_venv\Scripts\python.exe`
- Windows benchmark corpus: `C:\Wren\bench\out\sample.json`, `C:\Wren\bench\out\terms.json`, `C:\Wren\bench\out\silence\`, `C:\Wren\bench\out\win_final_ab_6f67a97.json`

## Scope

1. **Build `sidecar/wren_sidecar/cohere_onnx_backend.py`:**
   - Pure-NumPy 128-bin log-mel extractor matching `CohereAsrFeatureExtractor` (`sample_rate=16000`, `n_fft=512`, `win_length=400`, `hop_length=160`, `preemphasis=0.97`, zero dither at inference, verified against upstream reference).
   - Offline model loader (`local_files_only`, zero network access at runtime) reading `config.json`, `tokenizer.json`, encoder ONNX, and decoder ONNX from a flat local directory.
   - Bucket-padded length-masked FP16 CUDA encoder with `ORT_ENABLE_BASIC`, `cudnn_conv_algo_search="HEURISTIC"`, `arena_extend_strategy="kSameAsRequested"`, hoisting cross-attention K/V once per chunk.
   - Fast greedy decoder with ONNX Runtime CUDA IO-binding (keeping KV cache tensors resident on GPU across decode steps where CUDA decoder is used), prompt token assembly `[13764, 7, 4, 5, 221|222, 62]` switching on `transcript_mode` (`"clean"` = 222 vs `"verbatim"` = 221), repetition/max-length safeguards, and clean handling of EOS (`3`).
   - Integrate `GlossaryTrie` depth-scaled logit biasing on the 16,384-token logits plus `ConservativeGlossaryPostCorrector` after decode, tuned on Maximilian's real clips.
   - Implement the 35-second lowest-energy 100 ms window splitter in `[30s, 35s]` matching Cohere's reference splitter for chunks exceeding 35 s.
   - Reuse Silero VAD silence gate and expose Cohere streaming thresholds (`stream_speculative_pause_ms=256`, `stream_speculative_min_speech_ms=500`, `stream_min_speech_ms=24000`, `stream_pause_ms=750`).
   - Wire `cohere_onnx_backend.py` into `sidecar/wren_sidecar/engine.py` for Windows CUDA Cohere model folders.
2. **Empirical verification and decoder benchmark (Gates V1 and V2):**
   - Download `Masterx/cohere-transcribe-2.0-nano-ONNX` and upstream `CohereLabs/cohere-transcribe-2.0-nano` `tests/samples.json` English fixtures into `C:\Wren\bench\models\` (untracked bench cache, never inside `%LOCALAPPDATA%\Wren`).
   - Run Gate V1 numerical parity against upstream English fixtures in both `verbatim` and `clean` modes, plus NaN/Inf check across 1 s, 15 s, and 35 s audio.
   - Benchmark on RTX 3060 Ti (`bench/bench_cohere_windows.py`):
     1. `Masterx` FP16 CUDA encoder + FP32 CUDA decoder (with IO-binding).
     2. `Masterx` FP16 CUDA encoder + INT8 CPU decoder.
     3. Custom FP16 CUDA decoder (test exporting/converting if feasible in the bench venv; only adopt if it beats Masterx on latency AND passes Gate V1 parity; if custom FP16 wins, record the exact export artifact and confirm whether Maximilian needs to publish it to Hugging Face or if `Masterx` FP32 CUDA already beats our 120 ms target cleanly).
   - Measure 200-clip WER (`verbatim` and `clean`), 149-term dictionary recall sweep (bias off vs Trie vs Trie + post-corrector), 10 silence clips (`0 / 10` target), 5 s / 10 s / 20 s / 30 s / 60 s warm latency (median & p90), and peak VRAM.
3. **Unit tests (`sidecar/tests/test_cohere_onnx.py`):**
   - Cover mel extractor shape/values, prompt token assembly (`clean` vs `verbatim`), 35 s energy splitter boundary cases, Trie logit bias integration, offline missing-file error behavior, and streaming threshold attributes.

## Done criteria

- Gate V1 passes for Windows ONNX.
- Gate V2 passes on RTX 3060 Ti with raw numbers appended to `.scratch/cohere-transcribe-2/verification.md`.
- Winning Windows ONNX Hugging Face repo, 40-char commit SHA, remote file paths, exact byte sizes, and SHA-256 hashes are recorded under `## Answer` in this ticket.
- `pytest sidecar/tests -v` passes with 0 failures.
