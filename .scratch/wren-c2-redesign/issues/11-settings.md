# 11: Settings

**What to build:** Settings in the C2 style. It keeps every current section: microphone with a live level test, dictation
(typing speed, sounds, start with Windows or Mac login), learning from corrections, the AI clean-up,
the speech engine, history, updates, theme and app version. Leave a clear Appearance section where
ticket 14 adds the Starfield switch.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Every setting still saves and loads. Show a before and after of the settings file for one change.
- [x] The Mac-only permission rows and the Windows-only rows appear on the right OS.
- [x] The Appearance section exists with the theme choice.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `db9aaee` on `worktree-agent-afae6e5c4a536e924`.

- **What it looks like.** No mock-up, so it's built from Home's shared parts: `PageHeader` ("Settings", "Changes save as
  you make them."), then one C2 panel per section with its title in the panel head (14.5 px, as the mock-up's panel
  heads), setting rows with a hairline between them inset to the text like the list rows, pill buttons, `Toggle`,
  `.select`, `.input`, `Chip` ("Key saved", "Allowed") and the tabs' pill track for Dark / Light / System and for
  Rewrite / Tidy. The old tinted section icons and per-section tints are gone (C2: icons grey, one accent).
  - **Section index.** At 1200 it sits beside the panels (148 px column, sticky) as a thin rail; the section being read
    gets an accent mark. At 960 it's one row of pills above the panels (12 px text, so all nine fit in the 724 px column).
    The marked section follows scrolling; a section picked in the index stays marked until you scroll by hand, because
    History and Updates can't be scrolled up to the top.
  - **Speech engine.** The status row, then Model / Runs on / memory as small label and value pairs behind a hairline,
    the same pattern as stats row D's small stats.
  - **Status lines.** Good news and facts are a quiet line (lavender tick, grey text); problems (no key, watcher too slow,
    update failed, Willow running) are a soft amber or red box. Busy buttons (Checking, 42 %, Restarting) keep full
    opacity, so their words stay readable.
- **Green only on Ready.** The engine row reuses the sidebar footer's own dot (`.engine--<tone> .engine__dot` from
  frame.css), so Ready is the same green in both places and ticket 03's test ("green only on `.engine--ok .engine__dot`")
  passes unchanged. Up to date, available and busy stay lavender / soft lavender; CPU fallback amber; stopped red.
- **Appearance for ticket 14.** `AppearanceSection` has one row (Colour theme) and a comment marking where the Starfield
  row goes: add a `SetRow` with a `Toggle` under it. Nothing else to move.
- **Every setting saves and loads: real app run on Windows.** Debug build of this branch (`npx tauri build --debug
  --no-bundle`), its own `WREN_HOME`, the real engine via `WREN_RUNTIME_ROOT`, driven over WebView2's remote debugging
  port. Lock taken in `%TEMP%`, installed Wren 0.1.15 stopped and started again, lock removed, no test processes left.
  Raw output of the one change (typing speed 52 → 70, after Sounds on had written the file):
  ```
  === changed lines ===
  -   "typingWpm": 52,
  +   "typingWpm": 70,
  UI after: {"c2Index":true,"panels":10,"typingWpm":"70","sounds":"true","startLabel":"Start with Windows","systemAudioRow":false,"engine":"Ready","readyDot":"rgb(111, 201, 168)","window":"1200x800"}
  UI after relaunch: {"c2Index":true,"panels":10,"typingWpm":"70","sounds":"true","startLabel":"Start with Windows","systemAudioRow":false,"engine":"Warming up","readyDot":"rgb(179, 166, 230)","window":"1200x800"}
  file before: {"codingStyle":"tidy","theme":"dark"}   (left over from a first try; reset to rewrite, then:)
  file after:  {"codingStyle":"tidy","theme":"light"}
  restored:    {"codingStyle":"rewrite","theme":"dark"}
  ```
  The whole `settings.json` before and after (only that line differs) and the raw driver output:
  `docs/design/redesign/after-11/real-windows/settings-json-before-after.txt`.
- **Right rows on the right OS.** Mac: "System audio recording" (Allowed chip, or Open System Settings + Fix permissions
  when denied), "Start at login", "macOS default", the private key file text. Windows: no permission row, "Start with
  Windows", "Windows default", Credential Manager text. Checked in mock mode (`?platform=`, check-pages' existing
  platform checks pass) and in the real Windows app (`systemAudioRow: false`, "Start with Windows").
- **Screenshots** (`docs/design/redesign/after-11/`): `mac/` and `windows/` from `npm run shots` (both themes, 1200 × 800
  and 960 × 640, plus `-full` heights); `states/` (every section in its other states: update available / downloading /
  up to date / failed, engine stopped / CPU, no key, watcher off, Mac permission denied, Windows rows, delete confirm, mic
  test, a rejected typing speed; dark and light at both widths); `real-windows/` (the real app, dark and light);
  `before/` (two shots of the old page).
- **Checks** (raw): `npm run build` → `✓ built`, exit 0. `node scripts/unit-tests.mjs` → 72 PASS, "all unit tests
  passed" (7 new). `node scripts/check-pages.mjs --no-build` → 185 PASS, "all checks passed" (4 new). `npm run shots`
  → "64 of 64 shots clean". No Rust changed, so no `cargo test`.
- **Shared files touched (minimal).**
  - `scripts/check-pages.mjs`: "Details opens Settings" now reads the frame strip's title (`.main-head__title`, as
    ticket 04's checks do) instead of `.page__title`, which the page header replaced; plus four checks for the index.
    `.setcard`, `.setrow`, `.confirm`, `#set-<id>`, `data-style-opt` and the heading-inside-its-section structure
    are kept, so the other Settings checks and `screens.mjs` run unchanged.
  - `scripts/unit-tests.mjs`: 7 tests at the end, importing the new `src/lib/settingsPage.ts`.
  - Reused (not edited): the tabs' classes for the two choices, frame.css's engine dot, `.bare` for "Reset to 52" and
    "Go back to automatic".
- **Choices made without Maximilian (asleep).**
  - A page header even though the top strip also says "Settings": it's the shared part for page titles and carries
    the "Changes save as you make them" line. If the page tickets settle on no in-page title, drop it here too.
  - The index as a sticky rail at full width (it was a row of links at the top). Settings is about 2,800 px tall.
  - The panel heading stays a direct child of its `section` (the old structure), not inside `.panel__head`, because a
    check finds the theme buttons from the heading's parent and `Panel` can't take the `set-<id>` id the jump links use.
    It uses `.panel` and `.panel__title`, so it looks the same.
  - TDD seams: `engineSpecs()` (Model / Runs on / memory, pinned to the old wording) and `currentSection()` (which
    section the index marks). The page itself was checked with screenshots and the browser checks.
- **Not done / for others.** No load-in or staggered motion (ticket 13); the panels keep the once-per-launch rise-in.
  The real-app run was at 1200 × 800 only (960 was checked in the screenshot tool). The Mac half is mock mode only.
- **Should move into the shared parts later.** `Status` (quiet line / soft problem box) and the `Choice` pill group
  (the tabs' look with `aria-pressed` buttons) are local to Settings; Setup and Meetings may want them.
- **Learned.** The frame's theme switch also carries `data-theme-opt`, so scope selectors to `.settings`. A full-height
  shot makes the page fit without scrolling, which made the index mark the last section; "at the end" now needs a
  page that actually scrolled.
