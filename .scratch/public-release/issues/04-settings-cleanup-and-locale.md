# Ticket 04: Settings cleanup, personal-remnant removal, and system locale

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decisions 5, 7)
**Blocked by:** 01, 02, 03

## Goal

Reorganize `Settings.tsx` into the 8-section public layout, wire in the new controls from Tickets 01 to 03, remove all personal-build remnants, and switch date/number formatting from hardcoded `en-GB` to the user's system locale.

## Scope

1. **8-section Settings layout (`src/pages/Settings.tsx`, `src/styles/pages/settings.css`):**
   Update `SECTIONS` and section index to:
   1. **General:** `Your name` (moved from `Meeting notes`), `Colour theme` (Dark / Light / System), `Starfield`, `Start with Windows` / `Start at login` (rewrite Windows description with no Willow/Glaido mention), and `Run welcome guide` button (wired to launch the **Welcome guide** in Ticket 05).
   2. **Microphone:** Device picker, live dot meter, `Keep the microphone open`.
   3. **Dictation:** **Dictation shortcut** control (curated presets + live "Press keys to record" button + hands-free tip), `Your typing speed`, `Sounds`.
   4. **Speech engine:** Engine status, hardware specs, **Model picker**, `Repair speech setup`, plus a one-click `Switch to NVIDIA GPU` button when `gpuUpgradeAvailable` is true on a `Windows CPU` install.
   5. **Learning:** `Learn from my corrections` toggle with generic status copy. Update `PROBE_REASON` in `src-tauri/src/watcher/mod.rs` and fallback copy in `Settings.tsx` to remove `"The Claude app's text box..."` (use generic wording like `"Wren reads pasted text via Windows UI Automation to learn words you fix."`).
   6. **AI features (optional):** Shared `Claude API key` + monthly spend (moved from `Meeting notes`), `Tidy text with Claude` toggle, model selector, and coding-app style selector. Update any "Go to Meeting notes" links to point to `#set-ai`.
   7. **Meeting notes:** Default **Meeting audio source** (`Smart` vs `All system audio`), Enhanced notes model (Opus / Sonnet), `System audio recording` permission (macOS, updated generic wording), `Save call diagnostics`.
   8. **History & Updates:** `Delete all history now` and `Updates`.
2. **Conditional Other dictation apps (`src/pages/Settings.tsx`, `src/components/Banner.tsx`):**
   - Only render the `Other dictation apps` warning card in Settings when `others.length > 0` (conflicting app actually running). Keep the top `OthersBanner` conditional on `others.length > 0`.
3. **System locale formatting (`src/lib/format.ts`, `src/lib/home.ts`, `src/lib/notesExport.ts`, `src/lib/sidebar.ts`, `src/pages/Meetings.tsx`, etc.):**
   - Replace hardcoded `"en-GB"` locale arguments in `toLocaleDateString`, `toLocaleTimeString`, and `toLocaleString` with `undefined` (browser/OS default locale), while keeping deterministic mock formatting in `npm run shots` (`?mock=c2`) so screenshot baselines stay reproducible.
4. **Update tests and page checks:**
   - Update `scripts/check-pages.mjs`, `scripts/unit-tests.mjs`, and `src/lib/settingsPage.ts` for the new section IDs and layout.

## Acceptance criteria

- `npm run build`, `npx tsc --noEmit`, `node scripts/unit-tests.mjs`, and `node scripts/check-pages.mjs` pass.
- No personal-build references ("Willow", "Glaido", "Claude app's text box") appear in default Settings when no conflicting app is running.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes after updating `watcher::PROBE_REASON`.

## Answer

Implemented on `feat/v0.2.0-public-release`:
- Reorganized `src/pages/Settings.tsx` into 8 sections (`General`, `Microphone`, `Dictation`, `Speech engine`, `Learning`, `AI features (optional)`, `Meeting notes`, `History & Updates`), with `Other dictation apps` conditional on `others.length > 0`.
- Built reusable `src/components/ShortcutPicker.tsx` with C2 presets, live press-to-record, and validation; wired into `Settings -> Dictation` (ready for Welcome guide Step 2).
- Wired `Meeting audio source` (`Smart` vs `All system audio`) in `Meeting notes`, plus on-demand `Download backup model` and `Switch to NVIDIA GPU` controls in `Speech engine`.
- Rewrote Windows `watcher::PROBE_REASON` generically in `src-tauri/src/watcher/mod.rs` and switched date/number formatting to system locale via `displayLocale()` in `src/lib/format.ts` (preserving deterministic `en-GB` in `?mock=c2` screenshots and Node unit tests).
- Raw verification outputs: `cargo test --lib watcher`: `29 passed; 0 failed`; `npx tsc --noEmit`: exit `0`; `npm run build`: exit `0`; `node scripts/unit-tests.mjs`: exit `0`; `node scripts/check-pages.mjs`: `all checks passed` (exit `0`).

## Comments
