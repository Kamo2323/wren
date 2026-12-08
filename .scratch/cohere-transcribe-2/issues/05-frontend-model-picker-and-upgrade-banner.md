# 05: Frontend Model picker UI, non-blocking upgrade banner, and friendly model labels

Status: open
Type: task
Blocked by: 04

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md` (Locked decisions 1, 9, 10; Stage 5)
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gate V6)
- Glossary: `GLOSSARY.md` (**Speech model**, **Backup model**, **Model picker**)
- IPC contract: Rust commands added in Ticket 04 (`src-tauri/src/commands.rs`, `src-tauri/src/runtime_setup/mod.rs`, `src-tauri/src/settings.rs`)
- Frontend files: `src/lib/{types.ts,api.ts,settingsPage.ts,sidebar.ts,mock.ts}`, `src/pages/Settings.tsx`, `src/styles/pages/settings.css`, `src/components/Banner.tsx`, `src/App.tsx`, `src/pages/Setup.tsx`, `scripts/unit-tests.mjs`, `scripts/check-pages.mjs`

## Scope

1. **Types, IPC client, mock data, and friendly model labels:**
   - Update `src/lib/types.ts` and `src/lib/api.ts` with typed IPC calls for `speech_models_list`, `speech_model_select`, `speech_model_download`, `speech_model_cancel_download`, `speech_model_remove`, `dismiss_cohere_upgrade_offer`, and the `app://model-download` event payload.
   - Add a single pure helper (in `src/lib/settingsPage.ts` or dedicated pure helper imported by `settingsPage.ts`, `Setup.tsx`, and `Sidebar.tsx`) mapping known folder IDs to friendly display names ("Cohere Transcribe 2 Nano", "Parakeet TDT v2", "Whisper Large v3 Turbo", "Whisper Small (English backup)") while gracefully falling back to the raw string for custom models.
   - Update `src/lib/mock.ts` so browser preview, `scripts/check-pages.mjs`, and `npm run shots` render realistic Model picker states cleanly.
2. **Model picker inside Settings -> Speech engine (`src/pages/Settings.tsx`, `src/styles/pages/settings.css`):**
   - Render three compact selectable rows inside `EngineSection` following Wren's C2 panel/row design language:
     - Model friendly name, one-line trade-off description, and disk size.
     - Active row: selected indicator + `Active` chip.
     - Installed inactive row: `Use` button + `Remove` button.
     - Uninstalled row: `Download (<size>)` button.
     - Downloading row: inline dot progress bar matching Setup/C2 styling, percentage/MB status text, and `Cancel` button; auto-switches when verified unless a meeting is recording.
     - If the backend reports `runtimeUpdateNeeded` on click (pre-v0.1.20 Windows venv missing `onnxruntime-gpu`), route cleanly to Setup to update the runtime packages first.
     - While a meeting is active, disable switching (`Use`) with a concise inline note while keeping downloads active.
     - Never show `Remove` on the active model or `small.en`.
     - If `settings.json` has a custom unlisted model active, render a read-only custom row showing it as active without overwriting it.
3. **Non-blocking Cohere upgrade banner (`src/components/Banner.tsx`, `src/App.tsx`):**
   - Show the top upgrade banner when `showCohereUpgradeOffer` is true: concise copy ("Cohere Transcribe 2 Nano is now the default: 15% fewer errors and half the memory") with "Download and switch" and "Keep <current model name>" actions.
   - Wire "Download and switch" to the shared model downloader (showing inline progress inside the banner, or routing to Setup if the venv needs updating first) and "Keep <current model>" to `dismiss_cohere_upgrade_offer`.
4. **Setup and Sidebar friendly names (`src/pages/Setup.tsx`, `src/components/Sidebar.tsx`):**
   - Show friendly display names ("Cohere Transcribe 2 Nano") instead of raw folder IDs in Setup copy/parts, Settings engine specs, and Sidebar status.
5. **Tests and visual checks (Gate V6):**
   - Extend `scripts/unit-tests.mjs` to test friendly name mapping, Model picker row states (active, installed, downloading, uninstalled, custom, meeting-locked), upgrade banner visibility rules, and `runtime-manifest.json` <-> `setup-runtime.{ps1,sh}` sync.
   - Verify `npm run build`, `node scripts/unit-tests.mjs`, `node scripts/check-pages.mjs`, and inspect `npm run shots -- --pages settings,setup,home` across dark/light themes and 1200x800 & 960x640 viewports.

## Done criteria

- Gate V6 passes completely with raw build/test output and screenshot verification logged in `.scratch/cohere-transcribe-2/verification.md`.
- Zero console errors, zero clipped text, zero layout regressions across both themes and both window sizes.
