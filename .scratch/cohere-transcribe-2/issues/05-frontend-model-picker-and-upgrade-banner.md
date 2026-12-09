# 05: Frontend Model picker UI, non-blocking upgrade banner, and friendly model labels

Status: resolved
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

## Answer

Done on 2026-12-08 by the Ticket 05 agent (Claude Opus 5.5) on branch `t3/cohere-model-picker-banner`. Browser mock and Rust unit tests only. The picker has not run against a live Tauri build yet, which is Ticket 06's live check.

### Results (raw lines)

- `npm run build` (`tsc && vite build`): exit 0, `✓ built in 1.45s`. The only warning is Vite's existing chunk-size note.
- `node scripts/unit-tests.mjs`: exit 0, 171 PASS, 0 FAIL, `all unit tests passed`.
- `node scripts/check-pages.mjs`: exit 0, 348 PASS, 0 FAIL, `all checks passed`, including `PASS  no page errors or console errors` and `PASS  picker and offer: nothing clipped, overlapping or wrapping, dark and light, 1200x800 and 960x640`. One earlier run failed `the recording timer ticks`, an existing 1.3 s timing check, while `cargo test` compiled in parallel. The rerun on an idle machine passed.
- `npm run shots -- --pages <list> --out bench/out/ticket05-shots/mac` and `node scripts/shots.mjs --no-build --windows --pages <list> --out bench/out/ticket05-shots/windows`: `40 of 40 shots clean` each. Both themes, 1200x800 and 960x640 (the script's defaults).
- `cargo test --manifest-path src-tauri\Cargo.toml --lib`: `test result: ok. 554 passed; 0 failed; 17 ignored; 0 measured; 0 filtered out; finished in 20.41s`.

### Screenshots (not in git)

`C:\Users\maxha\.t3\worktrees\Wren\t3-33f5ae50-c3ddb909bf237547\bench\out\ticket05-shots\{mac,windows}\<page>-<theme>-<size>.png`, plus `contact-sheet.png`, `sheet-dark.png`, `sheet-light.png`, `sheet-1200.png` and `sheet-960.png` in each folder. Pages:

- `settings`: top of Settings, unchanged.
- `settings-models`: the picker with Cohere active, Parakeet on disk (Use, Remove), Whisper to download.
- `settings-models-download`: Parakeet at 40% with the dot bar, "40% · 503 MB of 1.3 GB" and Cancel. Whisper's Download is off until it finishes.
- `settings-models-meeting`: the meeting note, Use off, Download still on.
- `settings-models-custom`: a read-only `distil-large-v3` row, active. The engine facts and the sidebar show its own name.
- `settings-models-old`: Whisper active on a pre-v0.1.20 runtime, with the note that Setup runs first.
- `setup`: Setup's part list with "Speech model (Cohere Transcribe 2 Nano)" and "Backup model for slower computers (Whisper Small)".
- `home`: Home with no banner.
- `home-offer`: the Cohere banner for a Parakeet updater.
- `home-offer-old`: the Cohere banner for a Whisper updater whose runtime needs Setup.

I read every Windows picker and banner shot at full size in both themes and both sizes, plus the Mac 960 download and the Mac 1200 banner. I checked the rest on the per-size contact sheets.

### What changed

- `src/lib/speechModels.ts` (new, pure, tested) has `modelName`, `modelShortName`, `pickerRows`, `pickerNote`, `downloadProgress`, `downloadNote`, `upgradeOffer` and `setupPartLabel`. Rust decides installed, active, downloadable and removable. These helpers turn that into row states: active, loading, installed, available, downloading and custom. On top of Rust's flags, the helpers never show Remove on the active model or on `small.en`.
- `src/lib/useSpeechModels.ts` (new) is the shared state hook that App owns. Settings and the banner share one download. It handles select, download, cancel, remove and dismiss, the `app://model-download` events, and the Loading state after a switch. Loading ends when the engine has reported Starting and then Ready, with a 60 s fallback. A `runtimeUpdateNeeded` row or error runs Setup. When Setup reports `done`, App calls `afterSetup`. That call selects the model, or starts its download if Setup didn't bring it (Parakeet).
- `src/pages/Settings.tsx` and `settings.css` add the Model picker in Speech engine. It is a soft box of rows with a radio mark, the name, a chip, the trade-off, the size on disk and the actions. The page reads settings again after a switch (`reloadKey`).
- `src/components/Banner.tsx` and `components.css` add `ModelOfferBanner`. It uses the accent tone and scrolls with the page instead of sticking, so it doesn't cover a section heading the Settings index jumps to.
- `src/components/DotProgress.tsx` (new) is Setup's dot bar, moved from `setup.css` to `components.css` as `.dot-bar`. Setup's element keeps `.setup-bar` for the existing checks.
- Friendly names now show in the Settings engine facts, the sidebar footer (short names: "Cohere Nano on GPU"), Setup's part list and Setup's ready line.
- Mock: `?models=installed|downloading|meeting|custom|offer|offer-old` and `?engine=starting` (`src/lib/mock.ts`, `src/lib/api.ts`). Mock Use reloads the engine (Starting, then Ready after 1.2 s). A mock download ticks to done and switches. Mock Setup puts Cohere on disk.
- `scripts/shots.mjs` adds the `settings-models*` and `home-offer*` pages and a `section` option that clicks the Settings index.

### Two bugs found and fixed while testing

- Cancel shows as soon as Download is pressed. A Cancel pressed before `speech_model_download` had returned reached the backend first, and the download then carried on. Cancel now waits for the start call.
- When the engine reported Starting before the switch was recorded (the download-then-switch path), the row stayed on Loading until the 60 s fallback. The reset now runs before the engine check.

### Copy for Maximilian to review

- Banner: "**Cohere Transcribe 2 Nano is Wren's new default speech model.** It's a 1.1 GB download. Dictation keeps working meanwhile." (567 MB on the Mac.) Buttons: "Download and switch" and "Keep Parakeet v2" or "Keep Whisper Turbo". The Keep label uses the short name, so both buttons fit on one line at 960 px.
- Banner with an old runtime: "Switching runs Setup first, which pauses dictation."
- Banner while downloading: "**Downloading Cohere Transcribe 2 Nano.** Wren switches once it's checked. Dictation keeps working meanwhile."
- Banner when Cohere is on disk: "It's downloaded and ready to use." with "Switch now". During a meeting it reads "It's downloaded. Switch after the meeting." and the button is off.
- Picker row: "Speech model" with "Choose which model turns your voice into text. Each one runs on this PC." (or "this Mac").
- Meeting note: "Switching models is off while a meeting is recording. Downloads keep going."
- Old runtime note: "Cohere Nano and Parakeet v2 need a speech engine update. Downloading one runs Setup first."
- Toasts: "Updating the speech engine first." and "Removed <model>."
- The banner has no WER or memory figures. The spec's "15% fewer errors and half the memory" is not backed by the Windows 200-clip numbers (9.99% against 10.23%).

### Left open

- No live Tauri run. Not yet checked in the real app: the 6 to 7 s Windows Cohere load showing as Loading, a real download and cancel, and the Setup round trip.
- Remove has no confirm step. A removed model can be downloaded again.
- The picker's "Switched to ..." and "Couldn't download ..." line comes from the last download status Rust holds. It can still show on a later visit to Settings in the same session.

