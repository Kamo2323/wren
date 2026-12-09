# Cohere Transcribe 2 Nano default and Model picker

Status: ready-for-implementation

## Summary

Make **Cohere Transcribe 2 Nano** the default **Speech model** on macOS and Windows, add a **Model picker** in Settings to switch between Cohere Transcribe 2 Nano, Parakeet TDT v2, and Whisper Large v3 Turbo with on-demand downloads and removal, and push single-clip transcription latency as low as possible on both platforms.

Design decisions from the 2026-12-08 `grill-with-docs` session are recorded in [GLOSSARY.md](../../GLOSSARY.md) and [ADR-0002](../../docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md). Empirical accountability gates and pass/fail criteria are recorded in [verification.md](./verification.md).

## Locked decisions

1. **Model lineup.** Three models in the **Model picker**:
   - **Cohere Transcribe 2 Nano** (default): 450M parameters, 15% fewer word errors than Parakeet and half the memory on the 41-clip Mac set.
   - **Parakeet TDT v2**: fastest raw English model.
   - **Whisper Large v3 Turbo**: native text prompt biasing and broad language support.
   - Skip Cohere Transcribe 2 (2B) for now. Keep `small.en` as the **Backup model** for CPU-only Windows PCs.
2. **Runtime architecture.** Custom compiled MLX backend on macOS (`cohere_mlx_backend.py`) and custom ONNX Runtime CUDA backend on Windows (`cohere_onnx_backend.py`) inside the existing Python sidecar. Zero new Python packages on either OS.
3. **Quantization and weights.**
   - macOS: `mlx-community/cohere-transcribe-2.0-nano-8bit` at 565 MB on disk, pinned by 40-char commit SHA and per-file SHA-256.
   - Windows: FP16 ONNX encoder with hoisted cross-attention K/V plus the fastest CUDA ONNX decoder measured on the RTX 3060 Ti. Benchmark `Masterx/cohere-transcribe-2.0-nano-ONNX` (FP16 encoder + FP32 CUDA decoder vs INT8 CPU decoder) against a custom FP16 CUDA decoder; if FP16 CUDA wins, publish a verified Apache-2.0 export under Maximilian's Hugging Face account and pin it.
4. **Performance tuning.**
   - macOS MLX: remove `mlx-audio`'s 24 per-layer `mx.eval` syncs; compile the 24-layer FastConformer encoder and the 4-layer GQA decoder step with `@mx.compile`; pre-allocate fixed static self-attention KV buffers; hoist cross-attention K/V once per chunk; double-buffer token reads with `mx.async_eval`; skip the CTC and word-boundary alignment heads during text-only decode; keep the 128 MB Metal cache cap and `mx.clear_cache()` after each clip.
   - Windows ONNX CUDA: pure-NumPy 128-bin log-mel extractor matching `CohereAsrFeatureExtractor` (`n_fft=512`, `win_length=400`, `hop_length=160`, `preemphasis=0.97`, zero dither at inference); bucket-padded length-masked FP16 CUDA encoder with `ORT_ENABLE_BASIC`, `cudnn_conv_algo_search="HEURISTIC"`, and `arena_extend_strategy="kSameAsRequested"`; hoisted cross-attention K/V; ONNX Runtime CUDA IO-binding on the 4-layer GQA decoder to avoid per-token CPU/GPU copies.
5. **Streaming and long-clip accuracy.**
   - Keep Wren's non-destructive 256 ms **Speculative tail** (`stream_speculative_pause_ms = 256`, `stream_speculative_min_speech_ms = 500`) so short and medium clips with a brief pause before key release land near 0 ms after release with zero added WER.
   - Avoid destructive mid-speech phrase splits on short and medium clips. Only finalize a chunk mid-dictation at a natural pause once buffered speech approaches Cohere's 35-second single-pass limit (for example `stream_min_speech_ms = 24000`, `stream_pause_ms = 750`).
   - For any single uninterrupted chunk over 35 s, split at the lowest-energy 100 ms window in the final 5 seconds before 35 s, matching Cohere's reference splitter.
6. **Transcript mode.**
   - Pass optional `transcript_mode` (`"clean"` or `"verbatim"`) on sidecar `transcribe` and `stream_start` requests.
   - Dictation sends `"clean"`, so Cohere removes fillers, repetitions, and false starts inside the model at zero extra latency.
   - Meetings send `"verbatim"`, so meeting transcripts preserve exact wording.
   - Parakeet and Whisper ignore `transcript_mode`.
7. **Dictionary biasing.**
   - Extract the general `ConservativeGlossaryPostCorrector` from `parakeet_onnx_backend.py` into a shared sidecar module (`sidecar/wren_sidecar/glossary_bias.py`).
   - Implement depth-scaled subword Trie logit biasing over Cohere's 16,384-token SentencePiece/BPE vocabulary directly inside both MLX and ONNX greedy decoders, plus `ConservativeGlossaryPostCorrector` after decode.
   - Tune and gate bias weights on Maximilian's real clips on both platforms so custom-word recall rises without raising overall WER or causing silence hallucinations.
8. **Language.** Keep English (`"en"`) fixed in the UI for this release so short clips avoid the +2.29 pp `auto` language penalty on Nano.
9. **On-demand downloads and Model picker UI.**
   - First-run Setup downloads only the default **Speech model** (Cohere Transcribe 2 Nano) and the `small.en` **Backup model**.
   - In Settings → Speech engine, show three compact selectable rows with friendly names ("Cohere Transcribe 2 Nano", "Parakeet TDT v2", "Whisper Large v3 Turbo"), one-line trade-offs, disk size, and inline actions:
     - Active model: selected indicator + `Active` chip.
     - Installed inactive model: `Use` button + `Remove` button to free disk space.
     - Uninstalled model: `Download (<size>)` button; downloading shows an inline dot progress bar, percentage/MB detail, and `Cancel`, then switches automatically when verified unless a meeting is recording.
   - Display friendly names instead of raw folder IDs in Settings specs, Setup, and Sidebar status.
   - Choosing a model updates both `engine.model` and its platform `engine.computeType` atomically.
   - Lock switching while a meeting is recording with a short inline note; allow background downloads to continue.
   - Never allow deleting the active model or `small.en`.
   - If `settings.json` holds a custom unlisted model path or name, keep it active in a read-only custom row rather than overwriting it.
10. **Non-blocking upgrade experience.**
    - Existing users on an unmodified default (Parakeet or pre-v0.1.20 Whisper) keep running their already-installed model immediately after updating so dictation never stops working.
    - Track a one-time `cohere_upgrade_dismissed` (or `default_model_offer_seen`) flag in `Settings`. New installs start on Cohere Nano with the offer marked handled.
    - Eligible updaters see a top banner in the main window: Cohere Transcribe 2 Nano is now the default, with 15% fewer errors and half the memory, plus "Download and switch" and "Keep <current model>".
    - "Download and switch" runs the background model downloader and switches the engine once verified. On pre-v0.1.20 Windows venvs missing `onnxruntime-gpu`, clicking "Download and switch" (or downloading Cohere/Parakeet in Settings) routes cleanly through Setup to update the venv packages first, preserving the `verifyImports` and `venv_has_platform_packages` checks from commit `0d57cb6`.
    - Clicking "Keep <current model>" or picking any model manually in Settings dismisses the banner permanently.

## Architecture and file plan

### Stage 0. Clean branch and baseline preservation

- Create a fresh branch off `main` (`71d0b63`), for example `feat/cohere-transcribe-2-and-model-picker`.
- Cherry-pick or port only the Windows `onnxruntime-gpu` venv detection checks from `0d57cb6` (`verifyImports` `dist:` support in `runtime_setup/mod.rs` and `venv_has_platform_packages`) plus `GLOSSARY.md` and `docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md`.

### Stage 1. Windows ONNX benchmark and export verification

- Prototype and benchmark `cohere_onnx_backend.py` on the RTX 3060 Ti against the 200-clip corpus, 149-term dictionary set, and 10 silence clips in `bench/`.
- Compare:
  1. `Masterx/cohere-transcribe-2.0-nano-ONNX` FP16 encoder + FP32 CUDA decoder (with IO-binding).
  2. `Masterx` FP16 encoder + INT8 CPU decoder.
  3. Custom FP16 CUDA decoder (exported via `export.py` + FP16 conversion with overflow-safe RMSNorm and FP32 RoPE).
- Measure median and p90 warm latency across 5 s, 10 s, 20 s, 30 s, 60 s clips, peak VRAM, WER (verbatim vs clean), custom-word recall (no bias vs Trie + post-corrector), and silence hallucinations (0/10 target).
- Finalize the Windows ONNX Hugging Face repo, commit SHA, and file SHA-256 hashes.

### Stage 2. Mac MLX backend and benchmark

- Build `sidecar/wren_sidecar/cohere_mlx_backend.py`:
  - Offline loader for `mlx-community/cohere-transcribe-2.0-nano-8bit` (`config.json`, `model.safetensors`, `tokenizer.json`, `processor_config.json`).
  - Pure-MLX FastConformer encoder without per-layer `mx.eval`, wrapped in `@mx.compile`.
  - Pure-MLX 4-layer GQA decoder with hoisted cross-attention K/V, static pre-allocated KV buffers, `@mx.compile` single-token step, and `mx.async_eval` double-buffering.
  - Shared `GlossaryTrie` logit biasing and `ConservativeGlossaryPostCorrector` from `sidecar/wren_sidecar/glossary_bias.py`.
  - Silero VAD gate, 35 s energy-split chunker, `clean` / `verbatim` prompt selection, and `mx.clear_cache()` cleanup.
- Benchmark on Maximilian's 8 GB M2 Mac (via linked Mac environment) on the 41-clip set, 7 custom words, and 6 silence clips:
  - Target: beat `mlx-audio`'s 168 ms short / 267 ms median raw batch latency, match or beat Parakeet's 6 of 7 custom words without hurting the 3.06% WER, keep peak memory under 1 GB, and 0 of 6 silence hallucinations.

### Stage 3. Sidecar integration and protocol

- `sidecar/wren_sidecar/glossary_bias.py`: extract shared `GlossaryTrie`, phonetic keys, and `ConservativeGlossaryPostCorrector` from `parakeet_onnx_backend.py` so both Parakeet and Cohere reuse one implementation.
- `sidecar/wren_sidecar/cohere_mlx_backend.py`: Mac MLX backend.
- `sidecar/wren_sidecar/cohere_onnx_backend.py`: Windows ONNX CUDA backend.
- `sidecar/wren_sidecar/protocol.py`: accept optional `transcript_mode` (`"clean"` | `"verbatim"`) on `transcribe` and `stream_start` (default `"verbatim"` when omitted for backward compatibility).
- `sidecar/wren_sidecar/engine.py`:
  - Detect Cohere model folders (`config.json` with `"model_type": "cohere_asr_v2"`) in `load_transcriber` on both Apple Silicon MLX and Windows CUDA.
  - Pass `transcript_mode` through `Handler._transcribe`, `_stream_start`, `_stream_audio`, and `_stream_finish`.
- `sidecar/tests/`: add `test_cohere.py` and extend `test_protocol.py` and `test_streaming.py` (prompt token assembly, clean vs verbatim routing, 35 s energy splitter, Trie biasing, speculative tail reuse).

### Stage 4. Rust manifest, on-demand model manager, settings, and protocol

- `sidecar/runtime-manifest.json` and `src-tauri/src/runtime_setup/manifest.rs`:
  - Add `cohere-transcribe-2.0-nano` (Windows) and `cohere-transcribe-2.0-nano-8bit` (macOS) with exact sizes and SHA-256 hashes.
  - Support optional `remotePath` per file when a Hugging Face repo stores files inside a subdirectory like `onnx/`, while installing flat locally.
  - Add a `catalog` (or platform `pickerModels`) section mapping logical model IDs (`cohere-nano`, `parakeet-v2`, `whisper-turbo`) to friendly labels, descriptions, platform folder names, and `computeType` pairs.
  - Set `platforms.*.models` (first-run setup list) to `[cohere-nano-platform-id, "small.en"]`.
- `scripts/setup-runtime.ps1`, `scripts/setup-runtime.sh`, and `scripts/unit-tests.mjs`:
  - Update primary model pins to Cohere Transcribe 2 Nano so dev scripts and `runtime-manifest.json` stay in sync.
- `src-tauri/src/runtime_setup/mod.rs`:
  - Add per-model operations reusing `download::fetch` and `install_model`:
    - `model_catalog_status()`: returns each picker model's friendly metadata, download size, installed state, active state, and whether deleting is allowed.
    - `model_download_start(model_id)` + `model_download_cancel()`: downloads a single model into `setup-cache/models/<name>` with SHA-256 verification and emits `app://model-download` progress events. Rejects or redirects to Setup if the platform venv is missing required packages (pre-v0.1.20 Windows `onnxruntime-gpu` guard).
    - `model_remove(model_id)`: deletes an inactive optional model folder (refuses active model and `small.en`).
- `src-tauri/src/settings.rs`:
  - Update `EngineSettings::default_model_and_compute()` to `("cohere-transcribe-2.0-nano-8bit", "q8")` on macOS and `("cohere-transcribe-2.0-nano", "fp16")` on Windows.
  - Add `cohere_offer_resolved: bool` (defaults `true` on fresh installs, `false` when deserialised from pre-update `settings.json`). Keep unmodified pre-update `engine.model` working on load and expose whether the non-blocking upgrade banner should show.
  - Mark `cohere_offer_resolved = true` when the user dismisses the banner or picks any model manually.
- `src-tauri/src/engine/protocol.rs`, `src-tauri/src/engine/mod.rs`, `src-tauri/src/engine/supervisor.rs`, `src-tauri/src/session.rs`, `src-tauri/src/meetings/session.rs`:
  - Add `TranscriptMode` (`Clean`, `Verbatim`) to `TranscribeRequest` and `stream_start`.
  - Send `TranscriptMode::Clean` from dictation (`session.rs`) and `TranscriptMode::Verbatim` from meetings (`meetings/session.rs` adapter).
- `src-tauri/src/commands.rs` and `src-tauri/src/lib.rs`:
  - Register `speech_models_list`, `speech_model_select`, `speech_model_download`, `speech_model_cancel_download`, `speech_model_remove`, and `dismiss_cohere_upgrade_offer`.
  - Guard `speech_model_select` against active meetings via `MeetingService::is_active()` and return a clear user-facing error if called during a live meeting.

### Stage 5. Frontend Model picker, upgrade banner, and friendly model labels

- `src/lib/types.ts`, `src/lib/api.ts`, `src/lib/settingsPage.ts`, `src/lib/sidebar.ts`:
  - Add TypeScript types and IPC bindings for the model catalog, download progress events, selection, removal, and upgrade banner dismissal.
  - Map model folder IDs to friendly display names in `engineSpecs`, `Setup.tsx`, and Sidebar status.
- `src/pages/Settings.tsx` and `src/styles/pages/settings.css`:
  - Add the three-row **Model picker** inside `EngineSection` (Speech engine panel), using C2 panel/row styling, dot progress bar, `Active` chip, `Use`, `Download`, `Cancel`, and `Remove` actions, plus active-meeting lock note and custom-model fallback row.
- `src/components/Banner.tsx` and `src/App.tsx`:
  - Add the non-blocking Cohere Transcribe 2 Nano upgrade banner for eligible updaters, wired to the shared model downloader with inline progress, "Download and switch", and "Keep <model>".
- `src/pages/Setup.tsx`:
  - Update labels to show friendly model names ("Cohere Transcribe 2 Nano").

### Stage 6. End-to-end verification on Windows and macOS

- Rust unit tests: `cargo test --manifest-path src-tauri\Cargo.toml --lib` and `cargo clippy --manifest-path src-tauri\Cargo.toml --lib --tests`.
- Sidecar Python tests: `pytest` on both Windows and Mac venvs.
- Frontend tests and checks: `npm run build`, `node scripts/unit-tests.mjs`, and `scripts/check-pages.mjs` (both light and dark themes, 1200x800 and 960x640).
- Real live checks on both Windows PC and M2 Mac:
  - Fresh setup downloads Cohere Nano + `small.en`.
  - Dictation uses `clean` mode with speculative tail and dictionary biasing.
  - Meetings use `verbatim` mode and lock model switching while recording.
  - Model picker downloads Parakeet and Whisper on demand, switches cleanly, and removes inactive models.
  - Simulated pre-update `settings.json` shows the non-blocking upgrade banner, keeps Parakeet working, and switches cleanly on click.

## Comments

- 2026-12-08: Created from two rounds of `grill-with-docs` with Maximilian. Awaiting confirmation of shared understanding before cutting the branch and starting Stage 1.
