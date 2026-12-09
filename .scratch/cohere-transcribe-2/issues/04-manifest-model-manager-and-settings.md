# 04: Rust manifest, on-demand model manager, settings migration, and IPC commands

Status: resolved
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

## Answer

Done on 2026-12-08 by the Ticket 04 agent (Claude Opus 5.5) on branch `t3/cohere-manifest-model-settings`. Windows only: the Mac `cargo test` half of Gate V5 has not run yet (Ticket 06).

### Results

- `cargo test --manifest-path src-tauri\Cargo.toml --lib`: `test result: ok. 554 passed; 0 failed; 17 ignored; 0 measured; 0 filtered out; finished in 20.80s`
- `cargo clippy --manifest-path src-tauri\Cargo.toml --lib --tests`: before `(lib test) generated 27 warnings (22 duplicates)`, after `(lib test) generated 26 warnings (21 duplicates)`. In touched files: lib.rs 2 before, 2 after; runtime_setup/mod.rs 2, 1 (the `contains()` lint went with the rewrite of `engine_files_missing`); runtime_setup/tests.rs 1, 1; settings.rs 1, 1; commands.rs 0, 0. All remaining ones are baseline lints. `-D warnings` still fails on the 27 baseline lints elsewhere, as noted in verification.md.
- `node scripts/unit-tests.mjs`: `all unit tests passed`. `npx tsc --noEmit -p .`: exit 0.

### IPC commands (Ticket 05 builds on these)

Model ids: `cohere-nano`, `parakeet-v2`, `whisper-turbo`. Errors reject with `ModelError { code, message }`; codes are `unsupported`, `unknownModel`, `notInstalled`, `alreadyInstalled`, `runtimeUpdateNeeded`, `meetingActive`, `activeModel`, `backupModel`, `notWrenMade`, `busy`, `setupRunning`, `failed`. Types are in `src/lib/types.ts` and bindings in `src/lib/api.ts` (`speechModelsList`, `speechModelSelect`, `speechModelDownload`, `speechModelCancelDownload`, `speechModelRemove`, `dismissCohereUpgradeOffer`, `onModelDownload`, `isModelError`).

| Command | Request | Response |
| --- | --- | --- |
| `speech_models_list` | none | `SpeechModels` |
| `speech_model_select` | `{ modelId }` | `SpeechModels`, or `meetingActive`, `notInstalled`, `runtimeUpdateNeeded`, `unknownModel` |
| `speech_model_download` | `{ modelId, switchWhenDone?: boolean = true }` | `void` at once; progress on `app://model-download`. Errors: `alreadyInstalled`, `runtimeUpdateNeeded`, `busy`, `setupRunning`, `unknownModel` |
| `speech_model_cancel_download` | none | `void`; the status goes back to `idle` and the staged files are deleted |
| `speech_model_remove` | `{ modelId }` | `SpeechModels`, or `activeModel`, `backupModel`, `busy`, `notInstalled`, `notWrenMade` |
| `dismiss_cohere_upgrade_offer` | none | `void` (error is a plain string) |

`SpeechModels` is `{ supported, models: SpeechModelEntry[], activeModel, showUpgradeOffer, meetingActive, runtimeUpdateNeeded, download: ModelDownloadStatus }`. `SpeechModelEntry` is `{ id, label, description, model, computeType, downloadBytes, diskBytes, installed, active, downloadable, removable, needsRuntimeUpdate, custom }`; a `custom` row appears when `engine.model` is not a picker model. `ModelDownloadStatus` is tagged by `state`: `idle`; `downloading { modelId, label, doneBytes, totalBytes, fraction }`; `done { modelId, label, switched, message }`; `failed { modelId, label, message }`.

### Behaviour Ticket 05 needs to know

- `speech_model_select` saves model and compute type together, sets `cohereOfferResolved`, and calls `replace_engine`, which reloads on its own thread. The engine status event reports `starting`, then `ready`. On Windows the Cohere load and warm-up takes 5.9 to 7.4 s, so the UI must show the loading state. (Corrected 2026-12-09, review finding 8: Ticket 06 measured 6.1 to 12.1 s warm, median 7.9 s, and 8.0 to 8.9 s cold.)
- After a verified download, Wren switches unless `switchWhenDone` is false, a meeting is recording (`done.switched = false`, message "... Switch to it after the meeting."), or another model was picked during the download.
- `runtimeUpdateNeeded` means the venv predates v0.1.20. Route the user to Setup (`runtime_setup_start`). Setup rebuilds the venv and downloads Cohere Nano plus `small.en`; when it reports `done`, call `speech_model_select`. While a picker download runs, `runtime_setup_start` refuses with a plain string.
- `save_settings` now keeps Rust's `engine.model`, `engine.computeType` and `cohereOfferResolved` (`Settings::keep_picker_state`), so a Settings page holding an old copy can't put the previous model back. The page should refetch settings after a switch to show the new model.
- Setup's part label now reads "Speech model (Cohere Transcribe 2 Nano)".

### Decisions made here

- Picker downloads stage in `<local>/model-downloads/`, not `setup-cache/models/<name>` as the ticket said. `unfinished()` treats any `setup-cache/` folder as an interrupted Setup, so a cancelled picker download there would reopen Setup on the next launch for a Parakeet or Whisper user. A finished Setup also deletes `setup-cache/`, which would wipe a picker download in progress.
- A profile with no `settings.json` that has Parakeet (or else Whisper) on disk and no Cohere Nano is treated as an updater. Wren keeps that model and leaves the offer unanswered (`adopt_installed_prior_default`, called in `lib.rs`). Wren only writes `settings.json` on a save, so a user who never changed a setting has no file, and without this rule they would land on Cohere Nano and see Setup.
- The venv check (`venv_has_platform_packages`) applies to any picker model with `requiresPlatformPackages` (Cohere Nano and Parakeet), not only the first Setup model. On the Mac it still looks for `parakeet_mlx`, as `0d57cb6` did, so a pre-v0.1.20 Mac venv also goes through Setup before Cohere Nano.
- `tokenizers` is added to `verifyImports` on both platforms because both Cohere backends import it.
- Remove refuses a folder without `.wren-revision` (`notWrenMade`), the same rule Setup follows.
- `engine_files_missing` checks presence only for Setup's two models (Cohere Nano and `small.en`). A Parakeet user whose folder goes missing is not sent to Setup, because Setup would not download Parakeet.
- `scripts/setup-runtime.ps1` fetches only the six pinned Masterx files and lands them flat. A `Files` entry written `owner/repo@revision:path` comes from another repo. This was checked against a stub `huggingface_hub`, not against Hugging Face.

### Static decoder: manifest swap once it is on Hugging Face

In `sidecar/runtime-manifest.json`, under `models["cohere-transcribe-2.0-nano"].files`, replace the two `decoder_model_merged*` entries with the entries below. Fill in the repo and the 40-character commit. Add `"remotePath": "onnx/decoder_static_fp16.onnx"` (and the same for `_data`) only if the files sit in a subfolder of the repo.

```json
{
  "name": "decoder_static_fp16.onnx",
  "size": 137493,
  "sha256": "7f33ad3979fda605381d2ff300136ece810b8cb0731d214c5c914d01460114de",
  "repo": "<hf-user>/<repo>",
  "revision": "<40-char commit sha>"
},
{
  "name": "decoder_static_fp16.onnx_data",
  "size": 184584192,
  "sha256": "085c304099e9f41c8b8787bfe242032bbfc48971d58af725c7257a6b7bee6b40",
  "repo": "<hf-user>/<repo>",
  "revision": "<40-char commit sha>"
}
```

Set `"required": ["decoder_static_fp16.onnx_data"]` in the same model. Then a folder installed before the swap no longer counts as present. Setup reopens once for Cohere Nano users and, because the folder has a `.wren-revision`, reuses the verified config, tokenizer and encoder and downloads only the 185 MB decoder. If `required` stays on the encoder, existing installs keep the FP32 decoder (about 460 ms for a 10 s clip) until the user repairs. In `scripts/setup-runtime.ps1`, replace the two `onnx/decoder_model_merged*` entries in `Files` with `<hf-user>/<repo>@<sha>:decoder_static_fp16.onnx,<hf-user>/<repo>@<sha>:decoder_static_fp16.onnx_data`. `node scripts/unit-tests.mjs` fails until the script names the new repo and commit.

### Left open

- Gate V5 on the Mac (`cargo test` on the linked M2) is for Ticket 06.
- The `commands.rs` handlers have no unit tests of their own, because they need a running Tauri app. Their logic is in `runtime_setup/models.rs` and is tested there: the meeting lock, the venv guard, download, bad hash, cancel cleanup, remove protection, and the auto-switch decision.
- No live download from Hugging Face was run. The download path was tested against a local HTTP server, and the pins come from Tickets 02 and 03.
- The one-line descriptions in the catalog are mine: "Most accurate. Drops ums and repeats from dictation.", "Fastest. English only.", "Slower. Takes your Dictionary as a text prompt." Maximilian may want to reword them.
