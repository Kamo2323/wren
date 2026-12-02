# 13: Load-in animation and page fades

**What to build:** When the main window first opens after Wren starts, the page plays the C2 load-in.
Panels fade up in sequence, numbers count up, dots fill, and sidebar items stagger in. It takes under 1 s
in total. Opening the window again later in the same launch doesn't replay it. Switching pages uses a
short fade. With reduced motion on, everything shows its final state at once. The screenshot tool still
shoots finished states.

**Blocked by:** 06 (Home matched to C2)

**Status:** done

- [x] The load-in plays once per launch and takes under 1 s. Show the measured duration.
- [x] Opening the window again doesn't replay it.
- [x] Switching pages fades. Rapid switching doesn't stack up or flicker.
- [x] Reduced motion shows the final state at once.
- [x] The screenshot tool's output is unchanged.

## Comments

**Done (2026-12-02).** Branch `worktree-agent-a57aabecbcd44c71f`.

- **How it works** (`src/lib/loadIn.ts`, header comment has the whole flow).
  - `main.tsx` arms it before the first render: `html.is-preload` (`src/styles/load-in.css`) hides what the
    load-in brings in, never the frame. It plays when the page has painted (`mainReady`; Home now waits for its
    stats, dictations *and* meetings) **and** the window is on screen, then waits up to 400 ms for the page to
    stop changing (so a page whose data is still coming doesn't pop in half-way).
  - "On screen": at once in a browser. In Wren, Rust says so: `main_ready` now **returns** whether the window is
    visible, and `first_show` / `show_main` emit **`main://shown`** (`tray.rs`, `EVENT_MAIN_SHOWN`). Needed for
    `--hidden` (login) starts, where the page loads hours before the window opens. Safety nets: any input, focus
    or visibility change counts as shown; a page that never reports itself painted starts after 1.5 s.
  - The choreography is the mock-up's `playLoadIn()` (timings in `LOAD_IN`, unit-tested against `home.js`'s
    literals): logo and nav items slide in, top strip fades, the page's blocks (each panel, or anything outside a
    panel) rise in turn, then list rows, stats row units, sparkline bars, dot chart. Numbers count up
    (`components/CountUp.tsx`: Time saved in minutes keeping its "9h 42m" shape, Speed, Day streak, the Words per
    day total). The dither band's light comes up (`DitherBand` follows the clock). Every step ends by 900 ms
    whatever the page (a later step starts sooner instead); only on-screen parts move.
  - Page fade: the stage fades whenever its page changes (sidebar switch, or Meetings opening a meeting / going
    back), via a MutationObserver in `App.tsx`. A switch mid-fade carries on from the current opacity, so rapid
    switching never stacks or blinks. A switch during the load-in ends it.
  - Reduced motion: never armed; counts and band final at once; no page fade.
- **Measured** (`performance.measure("wren:load-in")`, readable in DevTools):
  - Browser, C2 mock data: Home 867 ms at 1200×800, 850 ms at 960×640; Meetings, History, Dictionary 800; Stats
    900; Settings 850 / 800. Steady over five runs (867 every time).
  - **Real Wren on Windows** (debug build, test home): `powershell -NoProfile -ExecutionPolicy Bypass -File
    scripts\live-load-in.ps1 -Wren src-tauri\target\debug\wren.exe` → 4 of 4 PASS: normal launch plays once in
    792 ms; closed and opened again: no replay; started `--hidden`: page waits (window hidden, preload on, no
    measure); opened: plays then, 792 ms. (Fresh profile, so no dots: shorter.)
- **Screenshot tool unchanged:** baselines shot before any change, compared after: Mac, Windows, Mac full-height,
  Windows full-height, 64 of 64 each, "every shot matches". The load-in plays on every shot (each is a fresh
  launch) and ends exactly on the static state.
- **Choices made without Maximilian:**
  - The old time-boxed entrances (`SETTLE_MS = 1400`, `.shell.is-settled`, rise-ins on `.home-top`, `.setgroup`,
    `.tcard`, `.empty`, `.page`) are gone: they only ever ran in the first 1.4 s, which the load-in now owns.
    Everything after that window behaves as before (a new or copied dictation still rises in; meeting open/back
    still fades). Page builders no longer list entrance parts anywhere: the load-in finds panels itself.
  - `.page { transform: translateY(0) }` stays, with a comment: the old `page-in` fade (fill both) always left
    that identity transform on every page, so the page has been its own stacking context all along. Without it
    two pixels at the dither band's clipped corner differ by one colour level. Kept so nothing renders differently.
  - Dots: not one Web Animation per dot (Home has ~1,300: up to 83 ms frames and one 1,016 ms run in testing).
    Each dot gets its start time and the plot a clock; `load-in.css` draws the same pop (fade up from 0.3 scale,
    ease-out, 150 ms). Same frame pacing as the locked mock-up's own load-in in the same browser, lighter start.
  - Count-ups only on Home (the mock-up's page, and the first page in practice). Stats' tiles fade and their
    sparklines grow but don't count; easy to add with `<CountUp>` if wanted.
  - Total cap 900 ms (not 950) so the measured time, which includes a frame or two of latency, stays under 1 s.
  - TDD seams (no one to ask): the play-once gate, the timing plan (vs the mock-up's literals, and under 1 s on
    any page), the count/band curves, `savedCountParts` (ends exactly on `savedParts`). DOM behaviour is covered by
    9 new checks in `scripts/check-pages.mjs` (plays once, Speed counts 0 → 141, no replay on re-show or revisit,
    fade, rapid switching: one fade, zero opacity drops, meeting open fades, reduced motion).
- **For ticket 14 (starfield):** any decorative (`aria-hidden="true"`) direct child of `.sidebar` fades in with
  the logo (the mock-up's sky timing), and `load-in.css` hides it until then, so a starfield placed there joins
  the load-in with no change. One placed inside `.sidebar__brand` slides with the logo. One behind the Windows
  title area inside `.main-head` (outside `.main-head__inner`) would appear at once: add it to `LOAD_IN.sky` in
  `choreograph()` and to `load-in.css` if so.
- **For ticket 15 (live check):** `scripts/live-load-in.ps1` is the Windows check above. On the Mac, the same
  signals apply (`main_ready`'s answer, `main://shown`); WebView2 reports `visibilityState` "visible" even while
  the window is hidden, so don't rely on it. In DevTools, Performance → Timings shows "wren:load-in".
- **Learned:** Playwright's fake clock replaces `performance` (entries vanish), so measure without it. A finished
  CSS animation with fill both leaves `translateY(0px)`, not `none`. .NET's `MainWindowHandle` can return the
  recording popup; find the main window by title without WS_EX_NOACTIVATE.
- **Screenshots** (`docs/design/redesign/after-13/`): filmstrips, a frame every 60 ms (110 ms for the last two)
  with the document timeline slowed 10× through DevTools: `load-in-home-dark-1200x800.png`,
  `load-in-mockup-home-dark-1200x800.png` (the reference; its count-up lags in this strip because its JS clock
  ignores the slow-down), `load-in-settings-light-960x640.png`, `load-in-stats-dark-1200x800.png`.
- **Not done:** no Mac run (no Mac here); the Rust side is shared code and the frontend is engine-neutral (Web
  Animations, CSS `clamp()` and custom properties, no `:has()`).
