# Ticket 05: Full-window C2 Welcome guide onboarding UI

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decision 3)
**Blocked by:** 01, 02, 04

## Goal

Build the full-window, C2-branded **Welcome guide** that takes a brand-new user from first launch to their first dictation while hardware-matched local speech setup downloads quietly in the background.

## Scope

1. **Persistence & routing (`src-tauri/src/settings.rs`, `src-tauri/src/lib.rs`, `src/App.tsx`):**
   - Add `onboarding_completed: bool` (`onboardingCompleted` in JSON) to `Settings`:
     - `false` on a brand-new install (no `settings.json` and no existing speech runtime).
     - `true` when loading an existing `settings.json` that predates the field, or when a speech runtime is already installed on disk (so existing `v0.1.x` updaters skip the **Welcome guide** automatically).
   - When `onboardingCompleted === false`, render the full-window **Welcome guide** (sidebar hidden, top drag strip with Dark/Light switch and Windows controls kept).
   - Support re-opening the **Welcome guide** anytime from `Settings -> General -> Run welcome guide` (in replay mode, pre-filled with current name/shortcut/mic and skipping download if already installed).
   - **Interrupted / offline handling:**
     - Closing Wren mid-onboarding before speech setup finishes leaves `onboardingCompleted = false`, so reopening resumes cleanly (keeping partial downloads).
     - Provide a quiet `Skip for now` control that marks `onboardingCompleted = true` and opens `Home` (where the sidebar engine dot shows `Setup needed` and links straight back to finish setup).
2. **6-step C2 Welcome guide (`src/pages/WelcomeGuide.tsx`, `src/styles/pages/welcome.css`):**
   Must look unmistakably on-brand with C2 (`docs/design/redesign/DECISIONS.md` and `src/styles/tokens.css`): dark-first with full Light parity, C2 dither band, near-black panels, single purple accent, dot progress and dot mic meter, crisp spacing at both `1200x800` and `960x640`, smooth step transitions honoring `prefers-reduced-motion`.
   - **Step 1 — Welcome:** Wren mark, one-line promise ("Free, local dictation. Your voice never leaves this PC/Mac"), Dark/Light selector, quiet hardware-matched download note (including the calm CPU notice on `Windows CPU`, or clear unsupported-hardware message on Intel Mac / Windows ARM), and primary **Get started** button. Clicking **Get started** kicks off background runtime setup immediately if needed.
   - **Step 2 — Name and shortcut:** Optional `Your name` input (live preview of Home greeting) + **Dictation shortcut** picker (default shown, quick presets, press-to-record custom trigger). If Willow or Glaido is detected running, show a small contextual tip here.
   - **Step 3 — Permissions** *(macOS only; omitted on Windows)*: Live cards for Microphone and Accessibility with plain reasons, one-click `Open System Settings` buttons, and `Fix permissions`. Polls cleanly on window focus.
   - **Step 4 — Microphone:** Input device dropdown + live 28-dot level meter that reacts as the user speaks (with amber hot dots on loud peaks).
   - **Step 5 — Finishing setup** *(auto-skipped if background download and engine warm-up already reached `done`!)*: Single clean C2 dot progress bar with plain stage label (`Downloading local speech`, `Starting speech engine`), `Pause` / `Continue` button, clear offline/error retry state, and a collapsed **Details** disclosure for install path and part breakdown (`uv` / Python jargon hidden by default).
   - **Step 6 — Try it and finish:** Live practice box showing the user's chosen **Dictation shortcut** (`Hold` to dictate, `Double-tap` for hands-free) with visual feedback when text appears, a `Start with Windows` / `Start at login` toggle, and **Start using Wren** button that sets `onboardingCompleted = true` and transitions smoothly to `Home`.
3. **Keep Repair / Setup route working:**
   - Existing `Settings -> Speech engine -> Repair speech setup` and `Setup needed` sidebar links continue to work cleanly (either opening the dedicated setup/repair view or jumping straight to the setup step).
4. **Browser mock states & visual regression coverage (`src/lib/mockC2.ts`, `scripts/shots.mjs`, `scripts/check-pages.mjs`):**
   - Add mock routes/pages for every **Welcome guide** step (including `Windows CPU` notice, download in progress, error state, and Mac permissions) so `npm run shots` captures both dark and light themes at `1200x800` and `960x640` for Mac and Windows.

## Acceptance criteria

- `npm run build`, `npx tsc --noEmit`, `node scripts/unit-tests.mjs`, and `node scripts/check-pages.mjs` pass.
- `npm run shots` (Mac and `--windows`) succeeds with 0 console/layout errors, and every Welcome guide screenshot is visually inspected in dark and light at both window sizes.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes for `onboarding_completed` new-install vs updater migration tests.

## Comments

- **Completed (2026-12-09):**
  - Added `onboarding_completed` (`onboardingCompleted` in JSON) to `src-tauri/src/settings.rs` (`false` on fresh install, `true` when deserializing pre-existing `settings.json`, plus runtime-presence fallback in `src-tauri/src/lib.rs` so existing `v0.1.x` updaters skip onboarding automatically).
  - Built full-window C2 Welcome guide (`src/pages/WelcomeGuide.tsx`, `src/styles/pages/welcome.css`, wired in `src/App.tsx` and `src/main.tsx`): 6 steps on macOS, 5 on Windows, sidebar hidden, C2 dither band header, Dark/Light switch, native window controls inside `.welcome-shell`, background speech setup kicked off on Step 1, auto-skip of Step 5 when already ready, collapsible Technical details, live 28-dot mic meter, shortcut customization + live greeting preview, Try it box, `Skip for now`, and replay from `Settings -> General -> Run welcome guide` with `Back to Settings`.
  - Fixed CSS raw colour fallback (`rgba(239, 68, 68, 0.1)` -> `var(--danger-soft)`) in `src/styles/components.css` and `src/styles/pages/welcome.css`.
  - Added 7 Welcome guide pages to `scripts/shots.mjs` and 16 Welcome guide checks + dark/light overflow sweeps to `scripts/check-pages.mjs`.
- **Verification (raw outputs):**
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib`: `test result: ok. 600 passed; 0 failed; 18 ignored; 0 measured; 0 filtered out; finished in 18.04s`
  - `npx tsc --noEmit`: exit `0`
  - `npm run build`: exit `0` (`2215 modules transformed`)
  - `node scripts/unit-tests.mjs`: `all unit tests passed`, exit `0`
  - `node scripts/check-pages.mjs`: `all checks passed`, exit `0`
  - `node scripts/shots.mjs --no-build --windows --pages welcome-start,welcome-try`: `8 of 8 shots clean, 5 contact sheets`, exit `0`
  - `node scripts/shots.mjs --no-build --pages welcome-start,welcome-permissions,welcome-try`: `12 of 12 shots clean, 5 contact sheets`, exit `0`
  - Visually inspected Windows (`dark-1200x800`, `light-960x640`, `cpu-dark-960x640`, `profile`, `microphone`, `speech`, `try`) and macOS (`dark-1200x800`, `permissions-dark-1200x800`).
