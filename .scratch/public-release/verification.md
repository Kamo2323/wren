# Wren v0.2.0 Public Open-Source Release — Verification Log

Branch: `feat/v0.2.0-public-release`
Verified HEAD: `7880d0d` (base: `origin/main` `8c47efa`)
Date: 2026-12-09

## 1. Two-Axis Code Review (`origin/main...HEAD`)

Ran parallel **Standards** and **Spec** review subagents against `origin/main...HEAD` and resolved all real findings before final verification:

### Standards findings fixed
- **Dark-mode step pill contrast** (`src/styles/pages/welcome.css`): replaced hardcoded `color: #fff` over `background: var(--accent)` with `color: var(--accent-ink)`.
- **Phantom CSS token** (`src/styles/components.css`, `src/styles/pages/welcome.css`): replaced undefined `var(--bg-soft, var(--hover))` with `var(--hover)`.
- **Glossary alignment** (`README.md`): replaced `"two-modifier chord"` with `"two-modifier combination"` per `GLOSSARY.md`.
- **macOS shortcut-recorder atomic race** (`src-tauri/src/hotkey/macos.rs`): re-asserted `shared.recording.store(true, Ordering::Release)` inside `Control::RecordStart` on the worker thread.
- **Fresh-install startup race** (`src/App.tsx`): waited on the `getSettings()` promise before checking `onboardingCompleted` to auto-open `Setup`, preventing a race on brand-new profiles.
- **Shortcut cache error lock & stale overwrite** (`src/lib/useDictationShortcut.ts`): cleared `loading` on rejection and added a generation counter so older in-flight reads never overwrite newer shortcut saves.
- **Duplicate settings write** (`src/pages/WelcomeGuide.tsx`, `src/App.tsx`): wired `onShortcutChange` to update local React state after `ShortcutPicker` persists via `setDictationShortcut`.
- **Command & constant cleanup** (`src-tauri/src/commands.rs`, `src-tauri/src/runtime_setup/mod.rs`, `src-tauri/src/hotkey/mod.rs`, `src/lib/api.ts`): removed unused `upgrade_to_gpu`/`backup_model` params from `runtime_setup_start`, deduplicated `ensure_not_downloading` and the `WindowsGpu` guard, and replaced hardcoded `0x00FF` with `ModifierKey::Fn.to_chord_vk()`.

### Spec & cross-platform findings fixed
- **Interrupted mid-onboarding & `WindowsCpu` reopen** (`src-tauri/src/lib.rs`, `src-tauri/src/runtime_setup/mod.rs`, `src-tauri/src/runtime_setup/tests.rs`): added `has_completed_install(&paths)` (requiring `.venv`, at least one manifest model, and no `setup-cache` or `setup-repair-pending` markers) and persisted `small.en`/`int8` unconditionally on `WindowsCpu` completion.
- **macOS Permissions step Microphone focus re-poll** (`src/pages/WelcomeGuide.tsx`, `src/lib/useMicLevel.ts`): added `retryKey` to `useMicLevel` and incremented it on window `focus` and after `Fix permissions` on the Permissions step.
- **Low-disk-space alert under `WindowsCpu`** (`src/pages/WelcomeGuide.tsx`): rendered `diskShort` independently so CPU-tier installs still see low-disk warnings.
- **Locale & personal-build copy** (`src/lib/meetingText.ts`, `src/lib/api.ts`): switched `clockAt()` from `"en-GB"` to `displayLocale()` and replaced `"Claude app's text box"` in mock `watcherStatus()`.
- **Dark/light README screenshots & error shot** (`README.md`, `docs/screenshots/readme/`, `scripts/shots.mjs`, `src/pages/WelcomeGuide.tsx`): added `<picture>` dark/light screenshots for Home, Welcome guide, Meetings, and Settings, added `welcome-error` to `shots.mjs`, and removed duplicate error text above the error-state dot bar.
- **Integration test & cross-platform Rust fixes** (`src-tauri/tests/meeting_live.rs`, `src-tauri/src/runtime_setup/{mod.rs,gpu.rs,tests.rs}`, `sidecar/tests/test_cohere_{mlx,onnx}.py`): updated `meeting_live.rs` for `backup_model_missing` and `audio_source`, made `venv_has_packages_for_tier` cross-platform, gated Windows-only helpers in `gpu.rs` for 0 macOS `dead_code` warnings, and updated sidecar tests to verify both `BackupModelMissing` and CPU fallback.

## 2. Automated Test Suites

### Windows (Windows 11 x64, RTX 3060 Ti)
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`:
  `test result: ok. 601 passed; 0 failed; 18 ignored; 0 measured; 0 filtered out; finished in 18.46s` (exit `0`)
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets`:
  exit `0` (`wren` lib: `22` pre-existing warnings, `0` new warnings in touched files; `tests/meeting_live.rs` compiles cleanly)
- `pytest sidecar/tests` (`bench\out\_win_final_venv\Scripts\python.exe`, `PYTHONDONTWRITEBYTECODE=1`, `PYTHONPATH=sidecar`):
  `116 passed, 25 skipped in 15.57s` (exit `0`)
- `npx tsc --noEmit`: exit `0`
- `npm run build`: exit `0`
- `node scripts/unit-tests.mjs`: `all unit tests passed` (exit `0`)
- `node scripts/check-pages.mjs`: `all checks passed` (exit `0`)
- `node scripts/nsis-template.mjs --check`: `NSIS template up to date` (exit `0`)

### macOS (Linked Apple Silicon Mac, `arm64`)
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` (commit `7880d0d`):
  `test result: ok. 649 passed; 0 failed; 18 ignored; 0 measured; 0 filtered out; finished in 20.53s` (exit `0`)
- `cargo clippy --manifest-path src-tauri/Cargo.toml --lib --tests --bins` (commit `b69a203`):
  exit `0` (`wren` lib: `19` pre-existing warnings, `0` warnings in `gpu.rs`, `hotkey/mod.rs`, `mac_tap.rs`, `tests/meeting_live.rs`)
- `pytest sidecar/tests` (`uv run --offline --project sidecar/macos --with pytest`, commit `5dffae3`, sidecar unchanged in `b69a203`/`7880d0d`):
  `140 passed, 1 skipped in 48.03s` (exit `0`)

## 3. Visual Verification (`scripts/shots.mjs`)

- Mac layout (`home`, `meetings`, `settings`, `welcome-start`, `welcome-cpu`, `welcome-profile`, `welcome-permissions`, `welcome-microphone`, `welcome-speech`, `welcome-error`, `welcome-try`):
  `44 of 44 shots clean, 5 contact sheets` (`dark`/`light` x `1200x800`/`960x640`).
- Windows layout (`home`, `settings`, `welcome-start`, `welcome-cpu`, `welcome-profile`, `welcome-microphone`, `welcome-speech`, `welcome-error`, `welcome-try`):
  `36 of 36 shots clean, 5 contact sheets` (`dark`/`light` x `1200x800`/`960x640`).
- Visually inspected dark and light contact sheets plus full-size `welcome-start`, `welcome-error`, `home`, `meetings`, and `settings` renders: verified `--accent-ink` contrast, zero clipping/overflow, and C2 alignment.

## 4. Live Windows App End-to-End Verification

Ran compiled debug binary `src-tauri/target/debug/wren.exe` against isolated temporary `WREN_HOME` profiles (zero writes to `%APPDATA%\Wren` or `%LOCALAPPDATA%\Wren`):

- **Scenario A (fresh profile + `WREN_FORCE_CPU_TIER=1`):**
  - Opened full-window **Welcome guide** with sidebar hidden.
  - Displayed `Lighter processor mode` CPU notice.
  - `Skip for now` opened `Home` with sidebar showing `Setup needed`, persisting `onboardingCompleted: true`, `engine.model = "small.en"`, `engine.computeType = "int8"`.
- **Scenario B (fresh walkthrough + custom Dictation shortcut + live Meeting audio source switch):**
  - 5-step Windows **Welcome guide**.
  - Entered name `Alex` and selected `Right Alt` preset; `settings.json` persisted `{"keys":["rightAlt"]}` live.
  - Step 4 rendered live 28-dot mic meter; Step 5 auto-skipped when runtime was ready; Step 6 showed `Right Alt`.
  - Finished to `Home` greeting `Good evening, Alex`.
  - Started a live meeting (`Capturing Teams` with Teams running), clicked `All system audio`, confirmed live switch to `Capturing system audio`, and stopped cleanly.
- **Scenario C (existing v0.1.x updater profile):**
  - Seeded `{"version":1,"typingWpm":62}` without `onboardingCompleted`; launched straight to `Home` (skipped **Welcome guide**) with `typingWpm: 62` preserved.
