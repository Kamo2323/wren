# 04: Rust manifest, on-demand model manager, settings migration, and IPC commands

Status: open
Type: task
Blocked by: 01, 02, 03

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md` (Locked decisions 1, 3, 9, 10; Stage 0 & Stage 4)
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gate V5)
- Verified model hashes & repos: `## Answer` sections of `.scratch/cohere-transcribe-2/issues/02-cohere-windows-onnx-backend-and-bench.md` and `03-cohere-mac-mlx-backend-and-bench.md`
- Reference commit for `onnxruntime-gpu` venv detection: git commit `0d57cb6` (`sidecar/runtime-manifest.json`, `src-tauri/src/runtime_setup/mod.rs`, `src-tauri/src/runtime_setup/tests.rs`)
- Files: `sidecar/runtime-manifest.json`, `scripts/setup-runtime.ps1`, `scripts/setup-runtime.sh`, `src-tauri/src/runtime_setup/{manifest.rs,mod.rs,tests.rs}`, `src-tauri/src/settings.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/meetings/mod.rs`

## Scope

1. **Manifest schema and pins (`sidecar/runtime-manifest.json`, `src-tauri/src/runtime_setup/manifest.rs`, `scripts/setup-runtime.{ps1,sh}`):**
   - Support optional `remotePath` on `ModelFile` so nested Hugging Face paths (such as `onnx/encoder_model_fp16.onnx`) download into flat local filenames while keeping flat local storage checks intact.
   - Add verified `cohere-transcribe-2.0-nano` (Windows) and `cohere-transcribe-2.0-nano-8bit` (macOS) model entries with exact 40-char commit SHAs, byte sizes, and SHA-256 hashes from Tickets 02 and 03.
   - Set `platforms.*.models` (first-run setup list) to `[cohere-nano-platform-id, "small.en"]`.
   - Port `verifyImports` `dist:onnxruntime-gpu` and `dist:nvidia-cuda-runtime-cu12` (Windows) from `0d57cb6`.
   - Add a `pickerModels` (or `catalog`) manifest section defining the three picker models (`cohere-nano`, `parakeet-v2`, `whisper-turbo`) with friendly display names ("Cohere Transcribe 2 Nano", "Parakeet TDT v2", "Whisper Large v3 Turbo"), one-line descriptions, per-platform folder IDs, and paired `computeType` values.
   - Update `scripts/setup-runtime.ps1` and `scripts/setup-runtime.sh` primary model pins to match `runtime-manifest.json`.
2. **Pre-v0.1.20 venv check and on-demand model manager (`src-tauri/src/runtime_setup/mod.rs`, `tests.rs`):**
   - Port `venv_has_platform_packages`, `has_dist_info`, and `VERIFY_PY` `dist:` support from `0d57cb6`, generalizing it so both Cohere and Parakeet require the updated platform venv packages while old Whisper continues to work without forcing Setup.
   - Add single-model manager APIs reusing `download::fetch` and `install_model`:
     - `model_catalog_status(layout, settings, active_download)`: returns the three picker entries (plus a read-only custom entry if `settings.engine.model` is unlisted), friendly labels, descriptions, disk bytes, installed status, active status, downloadable/removable flags, and whether the platform venv needs a Setup update first.
     - `model_download_start(model_id)` + `model_download_cancel()`: downloads one picker model into `setup-cache/models/<name>`, verifies SHA-256, installs atomically, and emits `app://model-download` progress events. Rejects cleanly with a structured "runtime update needed" code if the venv lacks required platform packages (pre-v0.1.20 Windows guard).
     - `model_remove(model_id)`: deletes an inactive optional model folder; refuses to remove the active model or `small.en`.
3. **Default model and non-blocking upgrade offer (`src-tauri/src/settings.rs`):**
   - Update `EngineSettings::default_model_and_compute()` to `("cohere-transcribe-2.0-nano-8bit", "q8")` on macOS and `("cohere-transcribe-2.0-nano", "fp16")` on Windows.
   - Add `cohere_offer_resolved: bool` (defaults `true` on fresh `Settings::default()`, deserializes as `false` when absent from pre-update `settings.json`).
   - Preserve pre-update `engine.model` and `engine.compute_type` on load so existing Parakeet and Whisper users keep dictating immediately without interruption.
   - Compute `show_cohere_upgrade_offer` (true only when `!cohere_offer_resolved`, current model is an unmodified prior default Parakeet or Whisper, and not already Cohere Nano).
   - Provide helper/command to mark `cohere_offer_resolved = true` permanently when dismissed or when the user manually picks any model.
4. **IPC commands and meeting lock (`src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`):**
   - Register `speech_models_list`, `speech_model_select`, `speech_model_download`, `speech_model_cancel_download`, `speech_model_remove`, and `dismiss_cohere_upgrade_offer`.
   - `speech_model_select`: check `MeetingService::is_active()` and return a clear user-facing error while a meeting is recording; atomically update `engine.model` + platform `engine.compute_type`, mark `cohere_offer_resolved = true`, persist settings, and trigger engine reload.
   - Allow `speech_model_download` to run while a meeting is active (auto-switch only happens after download if no meeting is active).
5. **Rust tests (TDD):**
   - Update/add tests in `manifest.rs`, `runtime_setup/tests.rs`, `settings.rs`, and `commands.rs` covering every item in Gate V5.

## Done criteria

- `cargo test --manifest-path src-tauri\Cargo.toml --lib` passes with 0 failures.
- `cargo clippy --manifest-path src-tauri\Cargo.toml --lib --tests -- -D warnings` exits 0 with 0 warnings.
- `node scripts/unit-tests.mjs` manifest/script agreement check passes.
