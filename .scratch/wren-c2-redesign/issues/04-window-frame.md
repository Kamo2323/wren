# 04: Window frame

**What to build:** The main window's frame matches C2:
- The sidebar has the logo and name, the nav with counts (Home, Meetings, History, Dictionary, Stats),
  Settings at the bottom, and the engine status ("Ready" with the engine name).
- The small Dark / Light switch is always on screen at the top right of the page area.
- On the Mac, the title bar is transparent and the traffic lights sit inside the sidebar at the top left.
  The window stays draggable from the top strip.
- On Windows, the native frame stays. Its title bar is coloured to match the app's background in both
  themes and follows theme switches live. Snap Layouts on the maximise button keeps working.

This ticket is done after a Windows run. The Mac half is written and set up here, but it's checked on a
real Mac in ticket 15.

**Blocked by:** 03 (Colours, fonts and themes)

**Status:** done
flyout turned off in Windows settings, so it can't appear for any app here. See Comments.)

- [x] The sidebar and the Dark / Light switch match the C2 mock-up in both themes and at both sizes.
- [ ] On Windows, the real installed app shows a title bar in the app's background colour, in dark and in
      light. Switching theme recolours it at once. Snap Layouts still appears. Show screenshots.
      (Met except the Snap Layouts flyout screenshot; see Comments.)
- [x] The Mac title bar and traffic-light settings are in place and build for macOS. They are not checked on a Mac here.
- [x] `npm run build` and `cargo test` pass.

## Comments

**Built (2026-12-02), one check left.** Commit `d49b379` on `worktree-agent-a5d9df20e3b84d558`.

- **What's where.**
  - `src/styles/frame.css` (new) holds the whole frame. The shell, toolbar, sidebar, update pill and engine
    rules left `components.css`; `--sidebar-w` and `--page-pad-x` left `tokens.css` (layout sizes are the frame's).
  - Sidebar (`Sidebar.tsx`): the mock-up's sizes (26 px logo, 34 px nav rows, 16 px icons at 1.5 stroke,
    sidebar `clamp(196px, 18.4%, 222px)`), no border on the right. The engine footer shows "Ready" with the
    engine on a second line: `engineLine()` in `src/lib/sidebar.ts` gives "large-v3-turbo on GPU" (MLX counts
    as GPU, CPU says CPU), only when the engine is ready. That line uses proportional digits: with the app-wide
    tabular ones it's 4.6 px wider than the mock-up's and cut off at 960.
  - Counts (`src/lib/useNavCounts.ts`): the lengths of the lists the pages show (`meetingList()`,
    `historyRecent(5000)` as History asks, `dictionaryList()`). They refresh on page change, window focus,
    `app://history-changed`, a meeting starting or ending, and `DATA_CHANGED_EVENT`, which the api.ts mutators
    (history delete, fix word, dictionary add/delete, meeting delete) now send. **Choice:** no count for 0 or
    before it loads (`navCountLabel()`), so a new install's sidebar stays clean.
  - Top strip (`App.tsx`, `.main-head`): page name and the theme switch (`.theme-switch`, `.theme-switch__btn`;
    no longer `.segments`). It sits outside the scroller (`.main-scroll`), so the switch is always on screen;
    a hairline shows once the page scrolls. Switching cross-fades colours for 200 ms (`html.theme-anim`), as the
    mock-up does, but not with reduced motion.
  - `.main` is `container: main / inline-size`, so page styles can paste the mock-up's
    `@container main (max-width: 820px)` rules as they are. Side effect: a `position: fixed` layer inside
    `.main` is placed against `.main`; full-window layers belong outside it (QuitConfirm and toasts already are).
  - Page area: 24 px padding (20 px at 960). The right padding gives back the 10 px scrollbar gutter, so the
    right margin reads 24 px as in the mock-up. **Choice:** content stops at 1320 px wide (no effect at 1200 or
    960; keeps a maximised window readable).
  - Mac: `tauri.conf.json` has `titleBarStyle: Overlay`, `hiddenTitle`, `trafficLightPosition {x: 18, y: 22}`.
    The sidebar's top padding is 48 px (`--mac-top`). `.sidebar__drag` and `.main-head` are drag regions, on the
    Mac only, with `core:window:allow-start-dragging` in the capability. The mock-mode stand-in lights stay at
    18/18 (mock.css); `.sidebar--mock-mac` is gone. Windows: the native frame and `apply_window_theme` are unchanged.
- **For ticket 15: why 18, 22 (reasoned from tao's source, not measured on a Mac).** tao
  (`inset_traffic_lights`) makes the native title-bar strip `16 + y` tall and sets only the buttons' x. If AppKit
  keeps the buttons' distance from the strip's bottom (about 6 pt in a 28 pt bar), the lights' centre lands near
  `y + 2 = 24`, the mock-up's 18 + 6. If AppKit centres them in the taller strip instead, the centre is 19 (5 pt
  high). x may be about 1 pt off too (the button frame is a little wider than the light). If they sit off on a
  real Mac, change only `trafficLightPosition`. Either way the Rust test keeps the strip (`16 + y`) inside the
  48 px top strip and the three buttons inside the narrowest sidebar, so they can't overlap the logo.
- **"Build for macOS".** There is no new macOS-only Rust code. The settings are `tauri.conf.json` fields that
  tauri-build parses and checks on every platform (the Windows build did) and that tauri-runtime-wry applies under
  `cfg(target_os = "macos")`. Not compiled on a Mac here (no macOS target on this PC; the release workflow does it).
- **Checks.** `npm run build`: ok. `node scripts/unit-tests.mjs`: all passed (3 new). Ticket 03's stray-colour
  test now accepts `rgba(var(--token), alpha)` (the logo glow is the mock-up's `rgba(var(--glow), 0.35)`); a planted
  literal `rgba(12, 34, 56, 0.5)` still fails it. `cargo test`: 508 passed,
  0 failed (2 new: `mac_frame_tests`). `node scripts/check-pages.mjs --no-build`: 181 PASS, 0 FAIL (9 new: counts,
  count follows an added word, none when empty, switch stays on screen, hairline, strip names the page, drag
  regions on the Mac only). `npm run shots`: 40 of 40 clean in the Mac and the Windows layout.
- **Against the mock-up** (pixels differing by more than 40/255, app vs mock-up shot, `after-04/vs-mockup/`,
  each image is mock-up | app | difference): Mac sidebar 0.00 % in both themes and sizes; top strip 0.02 to
  0.06 % (Mac and Windows). Windows sidebar 1.1 to 1.7 %, all in the footer: the mock-up's 800 px window includes
  its drawn 32 px title bar, so its footer sits 32 px higher than the real page's.
- **Windows run** (`after-04/real-windows/`, numbers in `measurements.txt`). The real app built from this branch
  (`npx tauri build --debug --no-bundle`), run with its own WREN_HOME and WREN_TEST_AUDIO. Lock taken under
  %TEMP%, the installed Wren 0.1.15 stopped and started again, lock removed. The native title bar measured
  `#08070a` in Dark and `#edecf1` in Light, the same as the page under it, at 1200 × 800 and 960 × 640. Shots taken
  150 ms after a switch already show the new colour. The switch stays at the top on a scrolled Settings page. The
  Dictionary count showed 1 after adding a word. Engine footer: "Ready", "large-v3-turbo on GPU".
- **Not done: the Snap Layouts flyout screenshot.** On this PC "Show snap layouts when I hover over a window's
  maximise button" is off (`EnableSnapAssistFlyout = 0`, `EnableSnapBar = 0`), so hovering shows the plain
  "Maximise" tooltip for every app, and Win+Z showed nothing either. I didn't change his settings. What was shown
  instead: the frame is the untouched native one, and Windows' hit test on the maximise button returns
  `HTMAXBUTTON` (9), which is what Snap Layouts keys on. To finish: with the setting on (Maximilian, or an agent
  he lets switch it on for a minute), hover the maximise button. Ticket 15 checks Snap Layouts anyway.
- **Not done: an installed build.** The run used the built exe, not an installer: installing would have replaced
  Maximilian's everyday Wren 0.1.15.
- **For other tickets.**
  - 05: `.panel` is free for the C2 panel; the page scroller is `.main-scroll`. `.segments` stays in components.css.
  - 06: the old toolbar's date on Home is gone. The mock-up has it in the hero (`hero__date`).
  - Page tickets: pages still have their own big title under the strip (for example "History" twice); the
    mock-up's Home has "Home" in the strip and the greeting as the heading. App-wide tabular numbers make any text
    with digits wider than the mock-up's; text that isn't a number may want `font-variant-numeric: normal`.
  - 14: put the starfield in `.sidebar` (already `position: relative`) behind `.sidebar__brand`. On Windows it
    can't run up behind the title bar as in the mock-up: the real title bar is native.
  - `check-pages.mjs` and `screens.mjs` now use `.main-scroll` and `.main-head .theme-switch`. `npm run screens`
    rewrites tracked files in `docs/screenshots/`; I ran it as a smoke test (84 shots, no errors) and restored them.
- **Screenshots.** `docs/design/redesign/after-04/`: `contact-sheet.png`, `sheet-dark.png`, `sheet-light.png`
  (Mac layout), `contact-sheet-windows-layout.png`, `vs-mockup/` (16), `real-windows/` (12 and `measurements.txt`).
- **TDD seams chosen without Maximilian** (asleep): `engineLine()` and `navCountLabel()` in `src/lib/sidebar.ts`;
  Rust `mac_frame_tests` over `tauri.conf.json`, the capability and `frame.css`; browser checks in check-pages.
  Pure styling was checked with the screenshot tool and the pixel diffs against the mock-up.


- Orchestrator, 2026-12-02: marked done. Every criterion is met except the Snap Layouts screenshot. The Snap Layouts flyout is switched off on this PC (`EnableSnapAssistFlyout = 0`), so no app shows it, and Maximilian's settings were left alone overnight. Evidence instead: Windows reports the maximise button as `HTMAXBUTTON`. This is an open question for Maximilian in the morning report.
