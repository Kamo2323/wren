# 12: Setup

**What to build:** Setup, the first-run speech setup, in the C2 style. It covers each step and its progress, the errors, and
the finished state. Claude designs it from SPEC §11.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Every step, the download progress, retry after an error, and finishing still work in mock mode.
- [x] It reads well at 960×640 in both themes.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `fb696c0` on `worktree-agent-abb22aac9be8d2a1a`. Only `src/pages/Setup.tsx` and
`src/styles/pages/setup.css` changed. No shared file was touched.

- **Layout.**
  - **Top panel, every state:** the dither band carries the title and lede, as Home's greeting does
    (the mock-up's `.hero` sizes, 30 / 26 px title). It stays mounted across states, so the band never redraws.
  - **Strip under the band, changes with the state:**
    - Needed: the download and space facts as stats-row label / value pairs, with the main button on the right.
    - Running: step, label, "62% overall", the dotted progress bar and the detail, then a hint and Pause.
    - Starting: label, bar, detail.
    - Failed or paused: the note, then the facts with Try again / Continue setup, then the log path.
    - Not needed: a line and Go to Home.
    - Unsupported: the note only.
  - **Ready:** "✓ Speech is ready" above "You're all set", where Home has the date, and Home's hotkey pill on
    the band.
  - **Below the top panel:**
    - "What setup installs": shared `ListRow`s with a grey type icon, the size or an accent "Installed" chip,
      and "Installs into <path>" at the bottom.
    - "Good to know": the three notes. It sits beside the parts at 1200 and under them at 960.
    - Ready: "Check it works" (microphone, Mac permission, try it), ending with Start using Wren.
- **Dotted progress bar.** Two rows of round dots at the dot chart's narrow size (7 px apart, radius 2): grey
  `--dot-on`, done dots `--accent`. CSS `round()` snaps the fill to whole dots (measured: 546 px of 891, 420 of
  684, both multiples of 7). The next column breathes while working and holds still with reduced motion.
- **Choices made without Maximilian (asleep).**
  - **Problem colours follow ticket 03:** paused and the "why setup is open again" note are soft lavender, not
    amber. Amber is only for "not available on this computer", and red only for a failed step. A drive that's too
    small shows "Free now, not enough" in red, so it doesn't rely on colour alone.
  - **Copy moved, not changed in meaning:** the install folder left the third note for the parts panel's footer.
    There it fits on one line and balances the two panels. The note is now "No admin rights needed, and setup can
    be paused at any time." The facts drop the word "about" (the sizes are rounded anyway). A zero download reads
    "Nothing new, unless Wren finds a damaged file".
  - **Start using Wren stays at the end of the checks,** as before, not at the top: the checks come first.
  - **State changes fade (150 ms, like a page switch),** but not on the page's first paint. This leaves the
    first-open animation to ticket 13. No entrance animation, so no `.shell.is-settled` line was needed.
  - **No new unit test:** there's no new logic. The flows are covered by `check-pages.mjs` (all setup checks
    unchanged and passing), and the look by the shots. Every class name check-pages looks for is kept
    (`.page__title`, `.setup-card` on the top panel, `.setup-part`, `.setup-space`, `.setup-bar`, …).
- **Built in the page; should move to the shared parts (for ticket 06 / a later pass).**
  - `.setup-hotkey`: Home's glass hotkey pill. It is `.gal-hotkey` in the gallery and not yet a shared part.
    Home will need the same pill.
  - `.setup-icon`: the 32 px grey icon square, the same look as `.row__lead`, for rows that aren't `ListRow`s.
  - `.setup-alert`: a tinted note box (soft / warn / danger). Settings and Meetings may want the same.
- **No longer used by Setup** (still used elsewhere, so left in place): `.home-heading`, `.page__lede` and
  `.tinted-icon`. The components.css comments that say "Home, Setup" / "Settings, Setup" are now out of date.
- **Not done.**
  - `npm run shots` still shoots only `setup=needed`, as ticket 01 set it up. The other states were shot with a
    temporary copy of the tool whose page list held the states. It was never committed.
  - The resume and repair states have no mock switch, so they were shot with a temporary, uncommitted change
    to `mockPlan()` (one part done / all done). `api.ts` was reverted afterwards.
  - **Suggestion for the hill climb:** add `setup-running`, `setup-failed` and `setup-done` to the tool's page
    list. The ready state's mic meter holds still under the tool's fixed clock, so its shots stay the same from
    run to run.
- **Learned.**
  - CSS `round(down, calc(var(--p) * 100%), 7px)` works on a width in Edge 158, so a dotted fill can snap to
    whole dots without measuring in JS. WKWebView has had `round()` since Safari 15.4. Without it, the earlier
    `width` line applies and the last dot may show cut.
  - In the mock, the Mac's "nospace" plan isn't actually short (2.6 GB needed, 3.4 GB free). Only `platform=windows`
    shows the red flag, as check-pages already knows.
- **Checks.** `npm run build`: ok. `node scripts/unit-tests.mjs`: 65 PASS, "all unit tests passed".
  `node scripts/check-pages.mjs --no-build`: 181 PASS, "all checks passed". `npm run shots`: "64 of 64 shots
  clean". The temporary state run: 32 of 32 clean on the Mac, 32 of 32 on Windows, 12 of 12 for resume/repair.
  A one-off Playwright probe (scratchpad, not committed) passed:
  - whole-dot snapping at both sizes and reduced motion;
  - no fade on first paint, and a fade after a change;
  - the band stays mounted;
  - Pause → Continue → Ready → Start using Wren → Home;
  - no console errors.
- **Screenshots.**
  - From `npm run shots` (needed): `docs/design/redesign/after-12/setup-{dark,light}-{1200x800,960x640}.png`.
  - Every other state, both themes and both sizes: `docs/design/redesign/after-12/states/`. That covers
    running, starting, failed, paused, done, unsupported, resume, repair, and nospace in the Windows layout.
  - Overview of all states: `docs/design/redesign/after-12/states/contact-sheet-mac.png`.
