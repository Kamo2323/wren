# Wren v0.2.0: Public open-source release readiness and Welcome guide

**Status:** ready-for-agent (all 20 design decisions locked with Maximilian on 2026-12-09 across 3 `grill-with-docs` rounds).

Supersedes placeholder [PR #16](https://github.com/Kamo2323/wren/pull/16) (`plan/onboarding`).

## Goal

Bring Wren from a personal working tool to a polished, public open-source desktop app (`v0.2.0`) on Windows x64 and macOS Apple Silicon (English first). A brand-new user downloads Wren from GitHub Releases, completes an on-brand C2 **Welcome guide** while a hardware-matched speech runtime installs quietly in the background, picks or keeps their **Dictation shortcut**, tests their microphone and dictation, and lands in a clean app with zero personal-build remnants.

## Locked decisions

1. **Platform and language scope (Q1):** Windows x64 and macOS Apple Silicon, English first. Clear upfront handling on unsupported hardware (Intel Mac, Windows ARM) and non-NVIDIA Windows PCs.
2. **Runtime delivery (Q2, Q14, ADR-0004):** Keep the small installer and Python sidecar. Detect the **Runtime tier** before downloading:
   - `Apple Silicon`: MLX runtime + Cohere Transcribe 2 Nano only (~930 MB; drop `small.en`).
   - `Windows GPU` (NVIDIA GPU detected): CUDA runtime + Cohere Transcribe 2 Nano only (~2.9 GB; skip `small.en`, offer on-demand download only if CUDA fails at runtime).
   - `Windows CPU` (no NVIDIA GPU detected): lightweight CPU-only venv + `small.en` (~600 MB), with a calm upfront notice on the Welcome step and a GPU upgrade path in Settings if hardware changes.
3. **Welcome guide layout and flow (Q11, Q12, Q13, Q17):**
   - Full-window C2 experience (sidebar hidden, C2 dither header, step indicator, Dark/Light switch, window controls) that transitions cleanly into `Home`. Must meet the C2 visual bar in Dark and Light at `1200x800` and `960x640`.
   - 6 steps on macOS, 5 steps on Windows:
     1. **Welcome:** One-line privacy promise, Dark/Light choice, quiet hardware-matched download size note, and **Get started** (triggers background download immediately after instant hardware + free-space check).
     2. **Name and shortcut:** Optional name (`Your name`) + **Dictation shortcut** (defaults shown, option to pick a preset or record a custom modifier/chord).
     3. **Permissions** *(macOS only)*: Live Microphone and Accessibility status, plain reasons, System Settings links, and Fix permissions.
     4. **Microphone:** Device picker and live dot level meter.
     5. **Finishing setup** *(auto-skipped if download and engine warm-up already finished)*: Clean C2 dot progress bar, Pause/Resume, plain error and retry, technical paths/parts collapsed behind a "Details" toggle.
     6. **Try it and finish:** Live practice box for Hold and double-tap Hands-free with the chosen **Dictation shortcut**, `Start with Windows` / `Start at login` toggle, and **Start using Wren**.
   - Contextual Willow/Glaido notice appears on the shortcut/try-it step only if actually detected running.
   - **Existing updaters:** `onboardingCompleted` flag in `settings.json` defaults to `false` on a fresh install and `true` when loading a pre-existing `settings.json` or when a speech runtime is already present. Existing users skip onboarding automatically and can re-run it anytime from `Settings -> General -> Run welcome guide`.
   - **Interrupted or offline onboarding:** Reopening Wren before speech setup completes resumes onboarding where the user left off (keeping partial downloads). A **Skip for now** link lets offline or curious users enter the main window with the sidebar showing `Setup needed` and a one-click return.
4. **Customizable Dictation shortcut (Q3, Q15, ADR-0003):**
   - Support any single modifier key (`Right Alt`, `Right Ctrl`, `Right Option`, `Right Command`, `Fn`, etc.) or two-modifier combination, with zero key swallowing.
   - Curated per-OS presets plus live "Press keys to record" capture in Settings and the **Welcome guide**.
   - Defaults stay `Left Ctrl + Left Win` (Windows) and `fn + Left Control` (macOS). Changes apply live without restarting Wren.
5. **Personal-remnant cleanup and Settings layout (Q4, Q7, Q18):**
   - Reorganize `Settings.tsx` into 8 sections:
     1. **General:** `Your name`, `Colour theme`, `Starfield`, `Start with Windows / Start at login`, `Run welcome guide`.
     2. **Microphone:** Device picker, live dot meter, `Keep the microphone open`.
     3. **Dictation:** **Dictation shortcut**, `Your typing speed`, `Sounds`.
     4. **Speech engine:** Engine status, hardware specs, **Model picker**, `Repair speech setup` (plus GPU upgrade button when on `Windows CPU` and an NVIDIA GPU is detected).
     5. **Learning:** `Learn from my corrections` toggle with generic status copy (no mention of "the Claude app's text box").
     6. **AI features (optional):** Shared `Claude API key` + monthly spend, `Tidy text with Claude` toggle, model, and coding style. Left out of the **Welcome guide**.
     7. **Meeting notes:** Default **Meeting audio source** (`Smart` vs `All system audio`), Enhanced notes model, `System audio recording` permission (Mac), `Save call diagnostics`.
     8. **History & Updates:** `Delete all history now` and `Updates`.
   - Hide `Other dictation apps` (Willow/Glaido) from Settings and banners unless a conflicting app is actually running. Remove Willow/Glaido from the `Start with Windows` description.
   - Replace hardcoded `en-GB` date and number formatting with the user's system locale.
6. **General Meeting audio source (Q5, Q16):**
   - Smart automatic mode by default: capture Teams isolated + pull participant/speaker names when Teams is active; capture `All system audio` (excluding Wren) when Teams is not active so Zoom, Google Meet, Slack, Discord, and browser calls work with one click.
   - Show a quiet status pill ("Capturing Teams" or "Capturing system audio") with a one-click switch to `All system audio` when Teams sits idle in the background during another call.
   - Update Meetings copy so it does not describe Meetings as Teams-only.
7. **Bundle identifier, signing, and public repo docs (Q6, Q8, Q9, Q10):**
   - Switch bundle ID from `com.maximilian.wren` to `io.github.kamo2323.wren` across `tauri.conf.json`, `.github/workflows/release.yml`, and docs/tests.
   - Keep current unsigned Windows + self-signed macOS signing (CI already supports Authenticode and Apple Developer ID secrets when added later); document the 2-click SmartScreen and Gatekeeper steps clearly.
   - Rewrite `README.md` for end users first (C2 dark/light screenshots, direct Windows + macOS release downloads, hardware requirements, privacy summary, Developer section below).
   - Add `CONTRIBUTING.md`, `.github/ISSUE_TEMPLATE/` (bug report and feature request), tidy `package.json` / `tauri.conf.json` metadata, and target version `0.2.0`.

## Task graph

Tickets live in `.scratch/public-release/issues/`:

| # | Ticket | Depends on |
| --- | --- | --- |
| 01 | `01-hardware-tiered-runtime-setup.md` | — |
| 02 | `02-custom-dictation-shortcut.md` | — |
| 03 | `03-general-meeting-audio-source.md` | — |
| 04 | `04-settings-cleanup-and-locale.md` | 01, 02, 03 |
| 05 | `05-welcome-guide-onboarding-ui.md` | 01, 02, 04 |
| 06 | `06-bundle-id-repo-docs-and-release-prep.md` | 05 (for fresh screenshots) |
| 07 | `07-review-and-cross-platform-verification.md` | 01 to 06 |

Tickets `01`, `02`, and `03` are independent Rust + sidecar tracks and can run in parallel.

## Verification bar

- Rust: `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes with 0 failures on both Windows and macOS, and 0 new Clippy warnings in touched files.
- Sidecar: `pytest sidecar/tests` passes on Windows and macOS, including CPU-only lockfile verification.
- Frontend: `npm run build`, `npx tsc --noEmit`, `node scripts/unit-tests.mjs`, `node scripts/check-pages.mjs`, and `node scripts/nsis-template.mjs --check` all pass.
- Visuals: `npm run shots` (Mac and `--windows`, dark and light, `1200x800` and `960x640`) covering every **Welcome guide** step and the reorganized Settings page, visually inspected for C2 alignment.
- Live app: real-app verification of a fresh profile (`WREN_HOME`) walking through the **Welcome guide**, recording and testing a custom **Dictation shortcut**, and recording a non-Teams meeting with `All system audio`.
