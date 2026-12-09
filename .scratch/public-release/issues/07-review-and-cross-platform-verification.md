# Ticket 07: Two-axis code review and cross-platform end-to-end verification

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Verification bar)
**Blocked by:** 01, 02, 03, 04, 05, 06

## Goal

Run a two-axis code review (Standards + Spec) across the full `feat/v0.2.0-public-release` diff, fix every real finding, verify tests and live app flows on both Windows and macOS, and prepare the PR superseding PR #16.

## Scope

1. **Two-axis code review:**
   - Run Standards review and Spec review in parallel against `origin/main...HEAD`.
   - Log all findings and fix every blocker/meaningful issue.
2. **Automated suites (Windows + macOS):**
   - Windows: `cargo test --manifest-path src-tauri/Cargo.toml --lib`, `cargo clippy` (0 new warnings), `pytest sidecar/tests`, `npm run build`, `npx tsc --noEmit`, `node scripts/unit-tests.mjs`, `node scripts/check-pages.mjs`, `node scripts/nsis-template.mjs --check`.
   - macOS (linked Apple Silicon Mac): `cargo test --manifest-path src-tauri/Cargo.toml --lib`, `pytest sidecar/tests`.
3. **Visual & live verification:**
   - Run `npm run shots` (Mac and `--windows`) and inspect contact sheets for every Welcome guide step, reorganized Settings, Home, and Meetings in Dark and Light at `1200x800` and `960x640`.
   - Launch a live debug/release build with an isolated temporary `WREN_HOME` to walk through the fresh-profile **Welcome guide**, test `WREN_FORCE_CPU_TIER=1` welcome copy, record and trigger a custom **Dictation shortcut**, and test a non-Teams meeting in `All system audio` mode.
   - Verify an existing profile (`settings.json` from v0.1.x) skips onboarding cleanly and keeps its saved settings.
4. **PR & handoff:**
   - Record raw verification outputs in `.scratch/public-release/verification.md` and `docs/HANDOFF.md`.
   - Open PR to `main` (referencing and superseding PR #16) and note the one-time Mac "Fix permissions" step for Maximilian's existing Mac install due to the bundle ID change.

## Acceptance criteria

- All automated suites pass with raw outputs recorded.
- Visual review passes on both themes and both window sizes with no clipping, overflow, or C2 brand drift.
- Live fresh-install and updater checks succeed without touching Maximilian's real `%APPDATA%\Wren` / `%LOCALAPPDATA%\Wren` data.

## Comments

- Resolved on `feat/v0.2.0-public-release` (`7880d0d`): completed parallel Standards + Spec reviews, fixed all findings (including cross-platform Rust runtime tier tests and macOS Clippy warnings), verified all Windows + macOS automated suites, inspected Mac + Windows dark/light screenshots, and passed all 3 live Windows app scenarios against isolated temporary `WREN_HOME` directories. Full raw outputs logged in `.scratch/public-release/verification.md`.
