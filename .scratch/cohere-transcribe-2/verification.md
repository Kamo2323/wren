# Empirical Verification Suite: Cohere Transcribe 2 Nano and Model Picker

Every stage of this implementation is held to measurable pass/fail gates below. Claims of completion require raw command output and measured numbers logged in the Results Ledger at the bottom of this file.

## Gate V1: Numerical parity against upstream reference (Windows ONNX + macOS MLX)

**Purpose:** Verify that custom mel feature extraction, overflow-safe RMSNorm, RoPE angles, hoisted cross-attention K/V, static KV cache indexing, and SentencePiece/BPE token decoding match `CohereLabs/cohere-transcribe-2.0-nano` math without silent drift.

**Check:**
- Run both `cohere_onnx_backend.py` (Windows CUDA) and `cohere_mlx_backend.py` (macOS MLX 8-bit) against upstream `CohereLabs/cohere-transcribe-2.0-nano` English fixtures (`tests/samples.json` English clips) in both `verbatim` and `clean` modes.
- Check for NaN/Inf logits on a 1 s clip, a 15 s clip, and a 35 s clip.

**Pass criteria:**
- >= 95% exact transcript match and <= 0.10% mean CER delta against the upstream reference outputs in `verbatim` mode on both backends.
- `clean` mode strips fillers/false starts relative to `verbatim` mode on filler-bearing test clips without dropping meaningful words.
- 0 NaN or Inf values in encoder outputs or decoder logits across 1 s, 15 s, and 35 s inputs.

## Gate V2: Windows RTX 3060 Ti empirical benchmark

**Purpose:** Pick the fastest verified Windows ONNX decoder configuration and prove accuracy, latency, VRAM, biasing, and silence behavior on real dictations.

**Check:**
- Run `bench/bench_cohere_windows.py` in the CUDA 12 venv (`C:\Wren\bench\out\_win_final_venv\Scripts\python.exe`, leaving `%LOCALAPPDATA%\Wren` untouched) against:
  - 200-clip dictation corpus (`C:\Wren\bench\out\sample.json`) compared against the Parakeet TDT v2 baseline (`C:\Wren\bench\out\win_final_ab_6f67a97.json`).
  - 149-term dictionary corpus (`C:\Wren\bench\out\terms.json`), sweeping dictionary bias off vs Trie-only vs Trie + `ConservativeGlossaryPostCorrector`.
  - 10 silence clips (`C:\Wren\bench\out\silence\`).
  - Length profile at 5 s, 10 s, 20 s, 30 s, and 60 s (verifying the 35 s energy splitter on 60 s audio).
- Benchmark decoder candidates on the RTX 3060 Ti:
  1. `Masterx/cohere-transcribe-2.0-nano-ONNX` FP16 CUDA encoder + FP32 CUDA decoder (with IO-binding).
  2. `Masterx` FP16 CUDA encoder + INT8 CPU decoder.
  3. Custom FP16 CUDA decoder (if exported and passing Gate V1 parity).

**Pass criteria:**
- Warm 10 s clip median latency <= 120 ms (p90 <= 160 ms), selecting whichever verified decoder wins on latency without losing WER.
- Peak GPU VRAM <= 2.5 GB, with no steady growth across all 200 clips.
- Silence hallucinations: `0 / 10`.
- 200-clip WER <= Parakeet TDT v2 baseline (`<= 10.1%` vs Willow reference; report both `verbatim` and `clean`).
- Custom-word recall >= 90% on `terms.json` with <= +0.20 pp non-term WER regression relative to unbiased Cohere.
- 60 s clip completes cleanly via the 35 s energy splitter with zero repetition loops.

## Gate V3: macOS 8 GB M2 empirical benchmark (linked Mac)

**Purpose:** Verify that removing per-layer `mx.eval` syncs, compiling the encoder and decoder step with `@mx.compile`, using static KV buffers, hoisting cross-attention K/V, skipping alignment heads, and double-buffering token reads beats `mlx-audio` 0.6.10 while keeping 8 GB Mac memory headroom intact.

**Check:**
- Run `bench/bench_cohere_mac.py` on Maximilian's 8 GB M2 Mac on the exact 41 real dictations, 7 custom dictionary words, and 6 silence clips used in the baseline comparison.
- Compare raw batch decode vs streaming (`stream_speculative_pause_ms = 256`, `stream_min_speech_ms = 24000`, `stream_pause_ms = 750`).

**Pass criteria:**
- Raw batch median latency strictly beats `mlx-audio` 0.6.10 (`267 ms` baseline -> target <= 190 ms median; `168 ms` short baseline -> target <= 120 ms short).
- Streaming post-release latency on clips with a >= 256 ms pre-release pause <= 25 ms median, with <= +0.20 pp WER change vs raw batch.
- Warm OS-cache model load time <= 1.00 s.
- Peak unified memory <= 1.00 GB with the 128 MB Metal cache cap active and flat memory across all 41 clips.
- Raw WER <= `3.06%` (<= 53 word errors across 41 clips).
- Custom-word recall >= `6 / 7` (matching or beating Parakeet TDT v2) without increasing non-term word errors.
- Silence hallucinations: `0 / 6`.

## Gate V4: Sidecar Python unit, protocol, and streaming tests

**Command:**
- Windows: `$env:PYTHONPATH = "C:\Wren\sidecar"; & C:\Wren\bench\out\_win_final_venv\Scripts\python.exe -m pytest sidecar/tests -v`
- macOS (linked Mac): `PYTHONPATH=sidecar <mac-venv>/bin/python -m pytest sidecar/tests -v`

**Pass criteria:**
- 0 failures across all existing and new tests (`test_glossary_bias.py`, `test_cohere.py`, `test_protocol.py`, `test_streaming.py`).
- Automated coverage for:
  - Shared `GlossaryTrie` and `ConservativeGlossaryPostCorrector` parity with prior Parakeet results.
  - `transcript_mode` handling (`"clean"`, `"verbatim"`, omitted -> `"verbatim"`, invalid value rejected, Parakeet/Whisper ignore safely).
  - Exact Cohere prompt token assembly `[13764, 7, 4, 5, 221|222, 62]`.
  - 35 s lowest-energy 100 ms window splitter (no split <= 35 s; trough split inside `[30s, 35s]`; multi-chunk > 70 s preserves all speech).
  - Speculative tail cache hit/miss and `stream_min_speech_ms = 24000` (no premature mid-speech split on 8 s or 18 s clips with 600 ms pauses).
  - Offline safety (`HF_HUB_OFFLINE=1`, missing model files return structured error codes with zero network access).
  - Privacy invariant: dictated transcripts never appear in stderr or `log`/`error` JSONL frames.

## Gate V5: Rust unit tests, manifest integrity, and Clippy (Windows + macOS)

**Commands:**
- Windows:
  - `cargo test --manifest-path src-tauri\Cargo.toml --lib`
  - `cargo clippy --manifest-path src-tauri\Cargo.toml --lib --tests -- -D warnings`
- macOS (linked Mac):
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib`

**Pass criteria:**
- 0 test failures and 0 Clippy warnings on both platforms.
- Automated Rust tests cover:
  - `runtime-manifest.json` integrity (`platforms.*.models` lists Cohere Nano + `small.en`, `remotePath` maps nested HF paths to flat local files, all 3 picker models define valid platform `computeType` pairs and SHA-256 hashes).
  - Pre-v0.1.20 Windows venv missing `onnxruntime-gpu` triggers Setup upgrade when downloading/switching to Cohere or Parakeet while keeping existing Whisper working.
  - Single-model download SHA-256 verification, bad-hash rejection, cancel cleanup, and `model_remove` protection against deleting the active model or `small.en`.
  - Non-blocking migration: fresh install defaults to Cohere Nano with `cohere_offer_resolved = true`; pre-update `settings.json` on Parakeet or old Whisper keeps its active model and sets `cohere_offer_resolved = false`; dismissing the banner or picking any model marks `cohere_offer_resolved = true` permanently; custom unlisted models remain untouched.
  - Active-meeting switch guard: `speech_model_select` fails with a clear message while a meeting is active while downloads still run.
  - `TranscriptMode::Clean` sent on dictation requests and `TranscriptMode::Verbatim` sent on meeting requests.

## Gate V6: Frontend build, unit tests, static checks, and visual inspection

**Commands:**
- `npm run build`
- `node scripts/unit-tests.mjs`
- `node scripts/check-pages.mjs`
- `npm run shots -- --pages settings,setup,home`

**Pass criteria:**
- Production Vite + TypeScript build exits 0 with 0 errors.
- `scripts/unit-tests.mjs` passes 100%, including manifest vs `scripts/setup-runtime.{ps1,sh}` pin agreement, friendly display name mapping, Model picker row states (active, installed, downloading, uninstalled, custom, meeting-locked), and upgrade banner visibility rules.
- `scripts/check-pages.mjs` exits 0 with 0 console errors and 0 layout violations across dark and light themes at 1200x800 and 960x640.
- Captured screenshots of Settings, Setup, and Home inspected directly to verify no text truncation, broken spacing, or overlap in either theme or viewport width.

## Gate V7: Live end-to-end sidecar stdio smoke test (Windows + macOS)

**Check:**
- Launch real `python -m wren_sidecar` over stdio pointing at an isolated model directory containing the pinned Cohere Transcribe 2 Nano weights (never modifying `%LOCALAPPDATA%\Wren`).
- Run a scripted JSONL session exercising:
  1. `ready` handshake (reporting CUDA on Windows / MLX on Mac and load duration).
  2. Dictation `stream_start` (`transcript_mode: "clean"`) -> `stream_audio` -> `stream_finish` on a real speech clip with a trailing pause, verifying clean output and speculative-tail reuse.
  3. Meeting `transcribe` (`transcript_mode: "verbatim"`) on the same clip, verifying verbatim output.
  4. Switching engine config to Parakeet TDT v2 (if present in bench models) and back to Cohere Transcribe 2 Nano.
  5. Confirming `HF_HUB_OFFLINE=1` with zero network attempts.

**Pass criteria:**
- Every JSONL round-trip returns valid structured responses with 0 protocol errors, 0 leaked transcript text on stderr, and verified `clean` vs `verbatim` behavior.

---

## Results Ledger

Raw command outputs and measured metrics will be appended below as each gate completes.
