# Ticket 06: Bundle identifier, public repo docs, and v0.2.0 release metadata

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decision 7)
**Blocked by:** 05

## Goal

Switch Wren to its neutral open-source bundle identifier (`io.github.kamo2323.wren`), tidy package metadata for `v0.2.0`, rewrite `README.md` for end users with fresh C2 screenshots, and add standard open-source GitHub repository docs.

## Scope

1. **Bundle identifier & metadata (`src-tauri/tauri.conf.json`, `.github/workflows/release.yml`, `package.json`, `src-tauri/Cargo.toml`, `docs/RELEASING.md`):**
   - Change `identifier` in `src-tauri/tauri.conf.json` from `com.maximilian.wren` to `io.github.kamo2323.wren`.
   - Update the macOS designated-requirement check in `.github/workflows/release.yml` and documentation in `docs/RELEASING.md` to reference `io.github.kamo2323.wren`.
   - Tidy `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` metadata (description, homepage, repository URL, license, version `0.2.0`).
   - Verify `scripts/nsis-template.mjs --check` still passes.
2. **Public end-user `README.md` rewrite:**
   - Lead with what Wren is (free, open-source, fully local dictation and meeting transcription for Windows and macOS), real C2 screenshots (Home, Welcome guide, Meetings, Settings — freshly captured and committed under `docs/screenshots/readme/`), and direct download links to GitHub Releases.
   - Document hardware requirements honestly (Windows x64 with NVIDIA GPU recommended / CPU fallback supported; macOS Apple Silicon 14.2+; English first).
   - Document the 2-click first-launch steps clearly for unsigned Windows (SmartScreen) and self-signed macOS (Gatekeeper) installs.
   - Keep a clear Privacy section (voice stays local; optional bring-your-own Claude API key only sends text when enabled).
   - Move developer build, test, and screenshot commands into a clean lower `Developing` section.
3. **Open-source GitHub files:**
   - Add `CONTRIBUTING.md` (how to run dev builds, tests, screenshot checks, and open PRs).
   - Add `.github/ISSUE_TEMPLATE/bug_report.yml` and `.github/ISSUE_TEMPLATE/feature_request.yml`.
   - Scan `src/`, `src-tauri/src/`, and `README.md` to ensure no stray personal references remain in user-facing text.

## Acceptance criteria

- `grep` across the repo confirms `com.maximilian.wren` only appears in historical changelog/handoff notes if at all, never in active config or CI checks.
- `node scripts/nsis-template.mjs --check`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml --lib` pass.
- All image links in `README.md` resolve to committed PNG files.

## Comments

- Resolved on `feat/v0.2.0-public-release`: switched bundle identifier to `io.github.kamo2323.wren` (`tauri.conf.json`, `.github/workflows/release.yml`, `docs/RELEASING.md`), bumped metadata to `0.2.0` (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `tauri.conf.json`), rewrote `README.md` with fresh C2 screenshots committed in `docs/screenshots/readme/`, and added `CONTRIBUTING.md` and `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.yml`.
- Verified: `git grep 'com\.maximilian\.wren'` clean outside historical docs/handoff, `node scripts/nsis-template.mjs --check` exit 0, `npm run build` exit 0, `node scripts/unit-tests.mjs` (`all unit tests passed`), `cargo test --manifest-path src-tauri/Cargo.toml --lib` (`600 passed; 0 failed; 18 ignored`).
