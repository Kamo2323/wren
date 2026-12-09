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

### Ticket 01 Checkpoint (commit `f9f34a4`, 2026-12-08)

- **Sidecar pytest (`C:\Wren\bench\out\_win_final_venv\Scripts\python.exe -m pytest sidecar/tests -v`):**
  `75 passed in 9.97s` (up from 48 baseline; added `test_glossary_bias.py`, `transcript_mode` protocol/routing/privacy tests, and `is_cohere_model_dir` tests).
- **Rust unit tests (`cargo test --manifest-path src-tauri\Cargo.toml --lib`):**
  `test result: ok. 533 passed; 0 failed; 17 ignored; 0 measured; 0 filtered out; finished in 21.45s`
- **Rust Clippy (`cargo clippy --manifest-path src-tauri\Cargo.toml --lib --tests`):**
  0 warnings in Ticket 01 code. Note for Gate V5: Rust 1.98 reports 27 pre-existing Clippy lints on untouched baseline files (`app_icons.rs`, `lib.rs`, `popup.rs`, `runtime_setup/{mod,tests}.rs`, `settings.rs`, `updater.rs`, `win_frame.rs`, `selftest.rs`, `meetings/{session,commands,commands_tests,teams/uia}.rs`, `session/tests.rs`), so verify 0 new Clippy warnings on touched files (or clean up baseline lints only if explicitly scoped).
- **Baseline JS unit tests (`node scripts/unit-tests.mjs`):**
  `all unit tests passed`.

### Verified Artifact Hashes and Local Bench Paths (Ready for Tickets 02, 03, 04)

- **Windows ONNX bench cache (`C:\Wren\bench\models\cohere-transcribe-2.0-nano-onnx`):**
  Repo `Masterx/cohere-transcribe-2.0-nano-ONNX`, commit `631c0c4e359270fa367d66941638e028265efdc4`.
  - `config.json`: 1,936 bytes, SHA-256 `257e3681520efc671c34dc065cb04efdb93cb0688ace7654ea2662e5ee506d95`
  - `processor_config.json`: 1,187 bytes, SHA-256 `c6b8badb39b4621af0348edf9c2fca088ff178d8b6e664933c5023ced493b773`
  - `generation_config.json`: 250 bytes, SHA-256 `66f1c7bee7c16a0ec29b660a9c178693aa3aebc527b5b49491eae5485f947bf4`
  - `special_tokens_map.json`: 4,086 bytes, SHA-256 `d385b32b139031cd70ae6d5010b6ad47803e4e5e672418a8e2a10353eddb09bf`
  - `tokenizer.json`: 1,816,684 bytes, SHA-256 `e1d0e811976d86979b8d4320d26b52c626b45588b1d9bb39846613bdb054fee5`
  - `tokenizer_config.json`: 4,238 bytes, SHA-256 `9acb489676f6933e83f121cb0974d1f055b283dca5b7bf7c99cc647c7942abc3`
  - `onnx/encoder_model_fp16.onnx`: 959,736 bytes, SHA-256 `b2ea3019521d6f700d7ef1365d6962e097a1ae84bd0d6a77a1847efd63167168`
  - `onnx/encoder_model_fp16.onnx_data`: 733,889,024 bytes, SHA-256 `86f4cf1b42cc3f48e15e2222b2970386d4e6a4709f890c75843196951add1d65`
  - `onnx/decoder_model_merged.onnx`: 138,976 bytes, SHA-256 `2e104abfdb442fae74550de28a20e129b9283f25b51bb6edae8f9e10807fec30`
  - `onnx/decoder_model_merged.onnx_data`: 369,152,000 bytes, SHA-256 `20f1f5dbfc215309aa828423591c9ee5c25bde79bcc75982d65c581af9b4de35`
  - `onnx/decoder_model_merged_int8.onnx`: 564,381 bytes, SHA-256 `82203c04bc1327ca01727366b31bf9ce1c1db339039382538de178009950d42a`
  - `onnx/decoder_model_merged_int8.onnx_data`: 142,659,584 bytes, SHA-256 `55036fc206fad17e8b4b9f40072d384c148610f4b4e80a40bc3ebaeb9add1b2e`
- **Upstream English reference fixtures (`C:\Wren\bench\models\cohere-ref-tests\tests\`):**
  Repo `CohereLabs/cohere-transcribe-2.0-nano`, commit `5c711e69110b7a9759876fe2e1ad4d831ab7bdc8` (`samples.json`, `audio/en_us-1671__row_000110.wav`, `audio/en_us-1852__row_000300.wav`).
- **Linked 8 GB M2 Mac recon (`environmentId: 8dfac4df-75fb-4822-b848-6862dc31548a`, project `mcp:d3caf284-6f2f-4c2b-b32c-2f34c1a2d7f1`):**
  - Repo: `/Users/maximilian/Code/Wren` (currently on `perf/dictation-speed-hillclimb` `14fdf35`).
  - Cached 8-bit weights (`mlx-community/cohere-transcribe-2.0-nano-8bit`, rev `a672c2ff33b580749bd81473b4526a1a0b021e9f`): `/Users/maximilian/Code/Wren/bench/out/cohere_t2/models/cohere-transcribe-2.0-nano-8bit` (`model.safetensors`: 564,756,357 bytes, SHA-256 `f2f6c7d47702ff49b4b17d94f1876d92e136d6abfd74cc2364ddf0769764790f`).
  - Test/bench venv: `/Users/maximilian/Code/Wren/bench/.venv-parakeet/bin/python` (`mlx 0.32.5`, `tokenizers 0.23.3`, `numpy 2.5.5`, `pytest 9.2.0`).
  - 41-clip Mac corpus + 7 custom words + 6 silence clips: `/Users/maximilian/Code/Wren/bench/out/mac_corpus/` and `/Users/maximilian/Code/Wren/bench/out/cohere_t2/`.
  - Rust toolchain on Mac: `cargo 1.95.0`, `rustc 1.95.0` (`arm64`).

### Ticket 03 checkpoint, macOS MLX backend (Opus 5.5 high, 2026-12-08; code in `545cf7a`)

Backend: `sidecar/wren_sidecar/cohere_mlx_backend.py`, tests `sidecar/tests/test_cohere_mlx.py` (model tests skip off Apple Silicon). Raw outputs stay on the Mac in `bench/out/cohere_t2/wren_cohere_mlx_dev/results_*.txt`.

- **Gate V1: pass.** Both upstream fixtures exact in both modes, except `en_us-1852` verbatim adds a trailing "." that mlx-audio with the same 8-bit weights also writes (it comes from the 8-bit weights). NaN/Inf clean at 1, 15 and 35 s. 41-clip corpus vs mlx-audio 0.6.10 at equal dither: 41/41 exact, 0.0000% CER in both modes. Against mlx-audio's default dither 1e-5 with ours at 0: verbatim 38/41 and 0.154% CER, clean 34/41 and 0.237% CER. All of that gap is dither noise.
- **Fixes the Opus agent made to Gemini's version:** zero dither by default (mlx-audio uses 1e-5), MLX fp32 mel in mlx-audio's op order instead of the NumPy fp64 FFT, no bucket padding (padding drifted the bf16 encoder 3% by layer 24) under one `mx.compile(shapeless=True)` trace, and the 1x1 conv1d kept as a conv.
- **Gate V3 load: pass.** Load plus warmup 0.565 s median over fresh processes. The first fresh process with a cold file cache took 1.138 s.
- **Gate V3 latency.** On mlx-audio's settings (clean, no VAD, no bias) the median is short 79.4 ms, medium 199.1 ms, long 587.2 ms and all 171.3 ms. mlx-audio scored 167.9, 335.6, 827.6 and 266.7 ms. That passes. On shipping settings (verbatim, VAD on, bias 3.0, post-corrector) the medians are short 85.4 ms and all 213.2 ms, over the 190 ms aim. Silero VAD adds about 40 ms on medium clips.
- **Gate V3 memory: partial.** `mx.get_peak_memory` max is 851 MB and RSS max is 733 MB, which passes. Active memory is flat at 496.7 MB. The process peak footprint is 1.10 to 1.21 GB, which **misses** the 1.00 GB target. Quantized-matmul temporaries pile up within one Metal command buffer; `MLX_MAX_OPS_PER_BUFFER=8` cut them to 51 MB. Ticket 03b is following up.
- **Gate V3 accuracy: partial.** Raw WER verbatim is 2.89% (50 errors), which passes. Raw WER clean is 3.18% (55 errors), which **misses** the 53-error target. Clean mode is the dictation default, so Ticket 03b is following up.
- **Custom words.** Every bias from 0.0 to 2.0 gives 4/7, and 2.5 gives 5/7. Bias 3.0 gives 6/7 and 2.60% WER, with non-term errors falling from 47 to 44, so 3.0 is the backend default. The only miss is "Wren": the model writes "Ren" as one token, and the post-corrector skips terms under 5 characters.
- **Silence: pass with VAD.** 0/6 hallucinated clips with VAD on in both modes. With VAD off, 2/6 produce 8 to 49 words, so the Silero gate is required.
- **Streaming: pass.** 18/41 clips end on a pause and reuse the speculative tail, at a 0.5 ms post-release median. Streaming WER is 2.72% against batch 2.60%, +0.12 pp.
- **Pytest on the Mac:** `21 passed in 4.10s`. On Windows after the move into sidecar/tests: `79 passed, 17 skipped in 13.72s`.
- **8-bit MLX weights, rev a672c2ff (SHA-256 and bytes):**
  - `config.json` 1d19bb6e8606415cc7471971fc8dd9fb06793167c2205a926584f1e98a73bc59, 2422
  - `model.safetensors` f2f6c7d47702ff49b4b17d94f1876d92e136d6abfd74cc2364ddf0769764790f, 564756357
  - `tokenizer.json` e1d0e811976d86979b8d4320d26b52c626b45588b1d9bb39846613bdb054fee5, 1816684
  - `processor_config.json` c6b8badb39b4621af0348edf9c2fca088ff178d8b6e664933c5023ced493b773, 1187
  - `generation_config.json` 66f1c7bee7c16a0ec29b660a9c178693aa3aebc527b5b49491eae5485f947bf4, 250
  - `special_tokens_map.json` d385b32b139031cd70ae6d5010b6ad47803e4e5e672418a8e2a10353eddb09bf, 4086
  - `tokenizer_config.json` 9acb489676f6933e83f121cb0974d1f055b283dca5b7bf7c99cc647c7942abc3, 4238

### Ticket 02 checkpoint, Windows ONNX CUDA backend (Opus 5.5 high, 2026-12-08; branch head `8be95c5`, merged in `40ba834`)

Bench scripts and raw outputs (not committed): `C:\Wren\bench\out\cohere_win_bench\` (`RESULTS.md`, `bench_cohere_windows.py`, `make_static_decoder.py`).

- **Gate V1: pass for the shipped config (c2).** Both upstream fixtures exact in both modes (4/4, 0.0000% CER), padding-invariant across every bucket, 0 non-finite values at 1, 15 and 35 s of speech, noise and silence. Masterx's INT8 CPU decoder (b) **fails**: 0/4 exact and 30.5% mean CER, and one 25 s fixture decodes to "uir". Across 321 corpus clips, c2 matches Masterx FP32 on 320/321.
- **Gate V2: pass.** The shipped config is c2: Masterx FP16 encoder with a CUDA graph per bucket (3 buckets), plus a Wren-built static-KV FP16 decoder (`decoder_static_fp16.onnx`) on ORT EXTENDED. Warm median / p90 in ms: 5 s 66.2 / 70.2, 10 s 100.5 / 107.2, 20 s 199.7 / 219.4, 30 s 257.9 / 334.8, 60 s 419.6 / 560.4. The 10 s target is 120 ms or less. Masterx's stock FP32 CUDA decoder took 463 to 565 ms for 10 s.
- **Accuracy on 200 clips at bias 2.5 with the post-corrector.** Clean WER is 9.99% and verbatim 10.11%, against Parakeet's 10.23%. Verbatim misses the 10.1% figure by 0.01 pp. Term recall is 255/268 (95.15%), non-term WER is +0.05 pp, silence is 0/10, and the 41 clips over 35 s show no loops. Peak VRAM is +2,109 MiB and flat; the earlier 7-bucket set used +3,071 MiB.
- **Load plus warm-up is 5.9 to 7.4 s**, because CUDA graph capture is slow. Switching models and starting the app on Windows take this long, not the "about a second" in the spec.
- **Decoder hosting is open.** The Wren-built decoder is not on Hugging Face. Hashes: `decoder_static_fp16.onnx` 137,493 bytes, `7f33ad3979fda605381d2ff300136ece810b8cb0731d214c5c914d01460114de`; `decoder_static_fp16.onnx_data` 184,584,192 bytes, `085c304099e9f41c8b8787bfe242032bbfc48971d58af725c7257a6b7bee6b40`. Two builds are byte-identical. Until it is published, the backend falls back to Masterx's `onnx/decoder_model_merged.onnx` (FP32, about 460 ms for 10 s).
- **Masterx rev 631c0c4e files used:** `config.json` 1,936 B `257e3681…6d95`, `tokenizer.json` 1,816,684 B `e1d0e811…fee5`, `onnx/encoder_model_fp16.onnx` 959,736 B `b2ea3019…7168`, `onnx/encoder_model_fp16.onnx_data` 733,889,024 B `86f4cf1b…1d65`, `onnx/decoder_model_merged.onnx` 138,976 B `2e104abf…ec30`, `onnx/decoder_model_merged.onnx_data` 369,152,000 B `20f1f5db…de35`. The full hashes are in `RESULTS.md` and the agent's report.
- **Pytest on the branch:** `91 passed in 10.47s`.

### Ticket 03b checkpoint, Mac clean mode, footprint and bias safety (Opus 5.5 high, 2026-12-08; applied in `55c2d51`)

- **Clean mode at shipping settings: pass.** WER is 2.89% (50 errors), 6/7 terms at bias 3.0, 0/6 silence. Batch median 210.7 ms; streaming post-release median 0.5 ms on 18 pause-ending clips; streaming WER delta +0.06 pp. Of the extra errors clean makes against verbatim, 4 are fillers that the gold keeps and 2 are real deletions in one clip, which mlx-audio's clean mode also deletes. Raw clean with no bias still scores 3.18% (55), against mlx-audio's 53. mlx-audio's figure was measured with dither 1e-5.
- **Footprint: pass, with a thin margin.** `mx.set_memory_limit` is set to the resident weights plus 104 MiB, and the cache is cut to 32 MiB. The worst of 6 runs is 0.990 GB, against 1.19 to 1.25 GB before. The batch median is 210 ms against 207 ms, and output is bit-identical. Silero VAD's onnxruntime alone holds 150 to 280 MB of the footprint.
- **Bias safety: 3.0 is not safe.** The test glossary had 185 terms (30 from the corpus plus 155 absent ones). In clean mode, non-term errors at each bias, against 51 unbiased: 3.0 gives 59, 2.5 gives 56, 2.0 gives 51. **Both backends now default to bias 2.0** (`55c2d51`). On the Mac's 41 clips, 2.0 recovers no terms (4/7). On Windows, 2.0 scores 254/268 term hits against 255 at 2.5.
- **Pytest on the Mac (dev copy):** `24 passed in 5.16s`. The integration branch copy adds two memory-limit tests and the 2.0 default. It has not been run on a Mac yet; that waits for Ticket 06.

### Ticket 04 checkpoint, Gate V5 on Windows (Opus 5.5, 2026-12-08)

- `cargo test --manifest-path src-tauri\Cargo.toml --lib`: `554 passed; 0 failed; 17 ignored`.
- Clippy `--lib --tests`: 26 warnings, against 27 on the baseline. Touched files add 0 and drop 1 (`runtime_setup/mod.rs`).
- `node scripts/unit-tests.mjs`: `all unit tests passed`. `npx tsc --noEmit -p .`: exit 0.
- Coverage of the Gate V5 items: manifest pins, `remotePath`, per-file repo and the picker catalog are in `runtime_setup/manifest.rs` tests. The pre-v0.1.20 venv is in `a_pre_v0_1_20_venv_*` (runtime_setup/tests.rs). Download, bad hash, cancel cleanup, remove protection, the meeting lock and the custom row are in `runtime_setup::tests::picker`. The settings migration is in `settings::tests`. TranscriptMode is covered by the existing Ticket 01 tests (`session/tests.rs` 1263 and 1270, `meetings/session_tests.rs` 906).
- Not run: the Mac half of Gate V5.

### Static decoder published and pinned (2026-12-08)

- **Published** on Maximilian's go-ahead to `Kamo23/cohere-transcribe-2.0-nano-wren-onnx`, a public, Apache-2.0 repo, at commit `6921adc6fb75f31880f7eacfd3ce5060b70bfa72`. It holds `decoder_static_fp16.onnx` and its `_data` file, the model card and `make_static_decoder.py`. Hugging Face's own LFS hashes match the local build. An anonymous `curl` of both files at that revision gives `7f33ad39…14de` and `085c3040…6b40`, which also match.
- **Pinned** in `sidecar/runtime-manifest.json`. The two decoder files now come from the Wren repo, with `required` set to `decoder_static_fp16.onnx_data`. `scripts/setup-runtime.ps1` uses the same pins. `cargo test` gives `555 passed; 0 failed; 17 ignored`, including the new `windows_cohere_uses_wrens_static_decoder`, and `node scripts/unit-tests.mjs` passes.
- **Real load from the manifest's six files** on the RTX 3060 Ti: `loaded cohere-transcribe-2.0-nano on cuda (fp16, decoder static-cuda-graph) in 10842 ms, warm-up 152 ms`, VRAM 2109 MB. The 10.02 s fixture took 95 ms in both clean and verbatim. This load took 10.8 s, more than the 5.9 to 7.4 s Ticket 02 measured. Gate V7 will measure load time again.

### Ticket 05 checkpoint, Gate V6 in the browser mock (Opus 5.5, 2026-12-08)

- `npm run build`: exit 0, `✓ built in 1.45s`.
- `node scripts/unit-tests.mjs`: 171 PASS, 0 FAIL, `all unit tests passed`. New tests cover friendly names (checked against the manifest's picker labels), the picker row states (active, loading, installed, available, downloading, custom, meeting-locked, runtime update needed), the upgrade banner rules and the Setup part labels. The existing manifest against `setup-runtime.{ps1,sh}` check still passes.
- `node scripts/check-pages.mjs`: 348 PASS, 0 FAIL, `all checks passed`. It includes `no page errors or console errors`, click-throughs of Use, Remove, Download, Cancel, the meeting lock, the custom row, the Setup round trip and the banner, and a layout check in dark and light at 1200x800 and 960x640.
- `npm run shots`: 40 of 40 clean in the Mac layout and 40 of 40 in the Windows layout, under `bench/out/ticket05-shots/{mac,windows}` (not in git).
- `cargo test --manifest-path src-tauri\Cargo.toml --lib`: `554 passed; 0 failed; 17 ignored`.
- Not run: the picker against a live Tauri build (Ticket 06).


### Ticket 06g Windows Head-to-Head Live-Dictation Timing (commit `52a5545`, RTX 3060 Ti, 2026-12-09)

- **Harness:** Live streaming `Handler` replay in 160 ms chunks (`PYTHONDONTWRITEBYTECODE=1`, single model on GPU at a time, idle VRAM baseline `1871 MiB`), 3 passes over the 32-clip Windows subset (`win_corpus_subset.json`, 96 observations, 1,806 ref words) + 20 term clips (30 terms, 1,758 ref words) + 10 silence clips, Silero VAD + 27-term dictionary enabled.
- **Parakeet TDT v2 FP16 (`parakeet-v2-fp16`, `trie_bias=1.5`):**
  - Load + warm-up: `3,004 + 95 = 3,099 ms` (`load_transcriber` wall `3,318.0 ms`); peak VRAM delta `1,671 MiB` (`vram_mb=1,451 MB`).
  - `stream_finish` med / p90: short `51.28 / 69.11 ms`, medium `52.18 / 91.73 ms`, long `68.88 / 229.79 ms`, all `52.59 / 98.75 ms`.
  - Real-time release med / p90: short `56.51 / 75.15 ms`, medium `55.50 / 96.82 ms`, long `92.30 / 261.85 ms`, all `60.59 / 108.78 ms`.
  - Speculative-tail hits: `6/32` (`18/96`), hit med `0.29 ms` finish / `33.42 ms` real-time; zero-tail-decode clips `10/32`.
  - Sample WER strict / lenient: short `3.26% / 1.69%`, medium `7.54% / 6.11%`, long `12.97% / 8.57%`, all `10.47% / 7.18%`.
  - Terms: `30/30` (100.0%), WER `9.22% / 6.33%`. Silence: `0/10`.
- **Cohere Transcribe 2 Nano (`cohere-transcribe-2.0-nano`, `static-cuda-graph`, `transcript_mode=clean`, `trie_bias=2.0`):**
  - Load + warm-up: `5,786 + 108 = 5,894 ms` (`load_transcriber` wall `6,136.9 ms`); peak VRAM delta `2,109 MiB` (`vram_mb=2,109 MB`).
  - `stream_finish` med / p90: short `47.95 / 74.47 ms`, medium `80.67 / 131.59 ms`, long `140.97 / 334.35 ms`, all `60.39 / 217.52 ms`.
  - Real-time release med / p90: short `56.89 / 75.38 ms`, medium `101.56 / 136.10 ms`, long `141.11 / 334.63 ms`, all `70.41 / 217.55 ms`.
  - Speculative-tail hits: `10/32` (`30/96`), hit med `0.21 ms` finish / `5.74 ms` real-time; zero-tail-decode clips `10/32`.
  - Sample WER strict / lenient: short `3.26% / 1.69%`, medium `6.35% / 4.84%`, long `12.61% / 8.38%`, all `9.91% / 6.72%`.
  - Terms: `30/30` (100.0%), WER `8.82% / 6.03%`. Silence: `0/10`.

### Ticket 06f Mac Post-Fix Verification and Head-to-Head Timing (commit `52a5545`, 8 GB M2 Mac, 2026-12-09)

- **Sidecar pytest (8-bit MLX model present):** `140 passed, 1 skipped in 8.49s` (all 32 `test_cohere_mlx.py` + 6 `test_cohere_guard.py` + all new 06e tests passed).
- **macOS Rust tests (`cargo test --lib`):** `618 passed; 0 failed; 18 ignored; finished in 20.47s`.
- **Gate V1 + 41-clip parity (`52a5545` vs `d214837`):**
  - Gate V1 vs `mlx-audio dither 0`: `41/41` exact (`0.0000%` CER delta) in both `verbatim` and `clean`; 0 NaN/Inf on 1 s, 15 s, 35 s inputs.
  - Shipping (`VAD=True`, 30 terms, `trie_bias=2.0`, post-corrector on): **41/41 bit-identical** to `d214837` in both `clean` (`hyps_sha256: f2632970...`) and `verbatim` (`hyps_sha256: f7c0436b...`); peak `phys_footprint` `864.8 MB` (`0.845 GB`) clean / `980.4 MB` (`0.957 GB`) combined (`<= 1.00 GB`).
- **Findings 1, 2, 17, 19, 23:**
  - Debug SHA-256 speed: `HASH 256 MB in 0.75 s = 340 MB/s` (~2.2 s for 737 MB Parakeet file).
  - macOS `runtime_setup` Rust tests: `58 passed; 0 failed`.
  - Headless Chromium on built `dist/` (`inTauri=true`): `6/6` Cancel with stale list reply race passed, `"92% · Checking…"` / `"100% · Checking…"` verified, Setup lock disables Use and Remove with note, `0` page errors.
- **Head-to-head live-dictation streaming replay (41 Mac clips + 6 silence clips, 160 ms chunks, Silero VAD + 30-term dictionary, 2 warm passes, clean GPU):**
  - **Parakeet TDT v2 (`parakeet-v2-mlx-q8`):**
    - Load + warm-up: `0.984 s`. Peak `phys_footprint`: `1,316.2 MB` (`1.285 GB`, end `1,006.8 MB`); `mx.get_peak_memory()`: `1,067.4 MB`.
    - Release-to-text med / p90: short `86.2 / 138.1 ms`, medium `90.4 / 218.7 ms`, long `198.5 / 257.2 ms`, all `90.4 / 218.5 ms` (`stream_finish` med `80.0 ms`).
    - Speculative-tail hits: `9/41` (hit med `0.3 ms`, miss med `99.6 ms`).
    - WER vs gold (1,730 words): `4.10%` (`71` errors; short `3.77%`, medium `2.96%`, long `5.10%`), custom words `7/7`, silence `0/6`.
  - **Cohere Transcribe 2 Nano (`cohere-transcribe-2.0-nano-8bit`, `clean`, `trie_bias=2.0`):**
    - Load + warm-up: `0.614 s` (`-37.6%`). Peak `phys_footprint`: `839.2 MB` (`0.820 GB`, end `723.2 MB`, `-477.0 MB` / `-36.2%`); `mx.get_peak_memory()`: `608.9 MB`.
    - Release-to-text med / p90: short `65.3 / 109.6 ms`, medium `134.8 / 280.5 ms`, long `279.8 / 383.7 ms`, all `96.0 / 289.7 ms` (`stream_finish` med `62.7 ms`).
    - Speculative-tail hits: `18/41` (`2x`; hit med `0.4 ms`, miss med `162.8 ms`).
    - WER vs gold (1,730 words): `3.24%` (`56` errors, `-0.86 pp` / `-21.1%` errors; short `3.14%`, medium `2.40%`, long `3.94%`), custom words `4/7` (accepted bias `2.0` trade-off), silence `0/6`.
- **Mac cleanup:** Removed `/Users/maximilian/Code/Wren-cohere` (`5.8G`) and `$TMPDIR` scratch folders; `/Users/maximilian/Code/Wren` and live `/Applications/Wren.app` untouched.
