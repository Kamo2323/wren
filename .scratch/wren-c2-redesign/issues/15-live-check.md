# 15: Live check on Windows and Mac

**What to build:** The real installed app, checked by hand on both systems, with a list of anything below the
standard. The Windows half gates Maximilian's council hill climb. The Mac half waits until he is at his
Mac, and the hill climb doesn't depend on it.

**Blocked by:** 01 to 14

**Status:** Windows half done (2026-12-02). The Mac half is ready-for-human: it needs Maximilian at his Mac.

## Windows half

- [x] Build and install the real app on Windows, and walk every page in both themes at both sizes.
      (Built and run with its own data, not installed: see Comments.)
- [x] Check the title bar colour, Snap Layouts, the popup in every state, the load-in, page fades, the Starfield switch and reduced motion.
      (The Snap Layouts flyout itself is switched off on this PC: see Comments.)
- [x] Produce a final contact sheet from the screenshot tool, plus real-app screenshots.
- [x] Write a plain list of anything below the standard. That list starts the council hill climb.

## Mac half (waits for Maximilian)

- [ ] On a real Mac, the title bar is transparent and the traffic lights sit inside the sidebar. They don't
      overlap the logo or the starfield, and dragging from the top strip moves the window.
- [ ] Walk Meetings and the open-meeting view in both themes. Meetings is used most on the Mac.
- [ ] Check the popup and the Accessibility permission banner on the Mac.
- [ ] Log anything below the standard under Comments.

## Comments

**Mac fixes checked, second subagent (2026-12-02, night).** On `c0a0be0`, in the real Mac app:
- **Passed:** page edges and scrollbars, popup letters, engine line, banner gap, meeting date, the Setup page. Unit tests passed, Rust 566 passed, 0 failed.
- **Measured:** `trafficLightPosition.y` 26 puts the lights' centre at 24.00 pt, the page name's is at 23.75. At 22 it was 20.00. The lights end at x 78.
- **Since then, on the Windows PC (not looked at on the Mac):** `y` 26, the starfield's kept-clear box to x 78, "Undo" on the same baseline as
  "Learned", one scrollbar instead of two under a banner (two banners at 960x640 still scroll), and a 0.001 px letter-spacing on the Mac's
  Enhanced notes for the narrow space before bold text. The subagent saw that spacing fix work in the app. Its cause is a guess.
- **Wren Test:** `/Users/maximilian/Code/Wren/.live-test/mac-real/`, own bundle ID `com.maximilian.wren.c2test`, built from `c0a0be0` with `y` 26. It doesn't
  have the other fixes above. Start and Stop scripts are beside it. Clean-up afterwards: run Stop, remove the "Wren Test" permission rows,
  delete the folder and `com.maximilian.wren.c2test` in `~/Library/WebKit` and `~/Library/Caches`.

**Mac half, agent part (2026-12-02, late evening).** A T3 subagent on Maximilian's MacBook tested commit `8b59556` in a separate test app (own bundle
ID, made-up data). The boxes above stay open until Maximilian has used the redesign on the Mac himself.
- **Checks:** build ok, unit tests passed, `cargo test --lib --bins --tests` 566 passed, 0 failed, 16 ignored. Plain `cargo test` doesn't compile on
  the Mac, because `examples/hotkey_probe.rs` is Windows only. That is older than the redesign, and it isn't fixed.
- **Passed:** title bar, traffic lights clear of logo and starfield, dragging, long titles, "In short", audio playback, 13 popup states (sent as
  events), 0 console errors in 40 shots. 1200x800 doesn't fit that screen (about 760 high). Setup wasn't walked.
- **Found, and fixed on Windows since** (not yet looked at on the Mac):
  1. WebKit reserves no scrollbar gutter, so pages were 10 px out of line. Reproduced and fixed in Playwright's WebKit: all six views end at
     the same edge as the theme switch, at 1200 and 960.
  2. The popup cut the bottoms off g and p. It did on Windows too. Fixed in WebKit and Edge.
  3. "large-v3-turbo-q4 on GPU" was cut off in the sidebar. The line leaves "-q4" out.
  4. The banner sat 2 px above the first panel. It has 12 px below it now, on Windows too.
  5. The meeting date read "2 Dec at 09:30". It reads "2 Dec, 09:30" on both.
- **Found, not fixed:** the traffic lights sit about 4 px above the page name (`trafficLightPosition.y`, has to be measured on the Mac), and a narrow
  space before bold text in Enhanced (cause unknown).
- **Not tested:** a real dictation, hands-free and a Teams meeting in the redesigned Mac app.
- **Incident:** Maximilian was using the Mac when the first test app opened, and "Fix permissions" was pressed in it twice. It only reset
  `com.maximilian.wren.t15`. Evidence is on the MacBook in `/Users/maximilian/Code/Wren/.live-test/mac-t15/`.

**Windows half done (2026-12-02).** Branch `worktree-agent-a4e3527ead1a3c224`. Raw numbers for everything below:
`docs/design/redesign/after-15/real-windows/measurements.txt`.

### Below the standard (the list for the hill climb)

1. **Open meeting: Windows' own scrollbar, with arrow buttons.** `.mdoc__scroll`
   (`src/styles/pages/meetings.css`, the `scrollbar-width: thin` and `scrollbar-color` lines) makes WebView2 skip
   base.css's `::-webkit-scrollbar` styles, so the Transcript and Enhanced tabs get the native thin scrollbar with
   ▲ / ▼ buttons, in both themes and sizes. Every other scroller has the quiet pill thumb. The screenshot tool hides
   scrollbars, so the hill climb can't see this. Likely fix: drop those two lines, then check the Mac still gets a thin
   bar. Because the real bar takes width, Enhanced's column also wraps a little earlier than in the tool's shot.
   Shots: `real-windows/finding-meeting-scrollbar-arrows.png` (Enhanced dark | Transcript light | the page's normal
   thumb), `real-windows/walk/meeting-enhanced-dark-1200x800.png`.
2. **Maximised, the page floats away from the sidebar.** On this 1920×1080 screen, the 1320 px content cap (ticket 04)
   centres the page in the main area. That leaves about 200 px empty on both sides, and the top strip's page name
   and theme switch move in with it: the switch ends about 200 px from the window's right edge. This is a judgement
   call, and the hill climb only shoots 1200×800 and 960×640. Shots: `real-windows/maximised-home-dark.png`,
   `maximised-stats-dark.png`.
3. **The page name shows twice.** Every page except Home has its name in the top strip and again as the big heading
   right under it ("Meetings" / "Meetings", "History" / "History", "Speech setup" / "Set up speech recognition").
   Ticket 04 flagged it, and no page ticket took it on. The mock-up's Home doesn't do this. It shows in both the real
   app and the tool (C1: "nothing is there without a reason"). Shots: any `walk/*-1200x800.png`.
4. **Home's summary line leaves "saved." alone at 960.** "…about 14 minutes / saved." breaks onto a second line in
   both themes at 960×640, in the real app and in the tool (a C3 nit). Shot: `walk/home-light-960x640.png`.
5. **G2 needs a ruling on red and amber.** SPEC §11 says everything other than the accent is black, white or grey,
   with only "Ready" green, and gate G2 says "No other hue appears". The app also shows red (Settings "Delete all…",
   the popup's error, engine stopped) and amber (the popup's CPU badge, "0:59 left" and "No sound", and the sidebar's
   "Set up speech" dot). They are status colours chosen in tickets 05 and 11. If the gate is read literally, they
   fail it. Shots: `real-windows/popup/popup-cap-warning.png`, `popup-error.png`, `setup-dark-1200x800.png`,
   `walk/settings-bottom-dark-1200x800.png`.

Nothing else fell short. These checks passed:
- **40 page shots, no problems.** Every page, both themes, both sizes: 0 console errors, no sideways scroll, and
  nothing cut off.
- **The real app matches the tool.** Side by side, the real pages and the tool's shots agree, apart from the data
  values Rust computes.
- **Title bar.** It matches the page in all 40 shots (`#08070a` / `#edecf1`) and in a maximised window. It changes
  with the theme click, and a launch with Light saved opens in Light.
- **Window size.** The minimum is 960×640 (WM_GETMINMAXINFO).
- **Load-in.** `scripts/live-load-in.ps1` on this build: 4 of 4 PASS, 792 ms, once per launch, and it waits while
  the window is hidden.
- **Page fade.** 160 to 190 ms, with no frame gap over 10 ms.
- **Reduced motion.** No load-in, no fade, nothing running and no theme cross-fade.
- **Starfield.** It shows at once, is saved, keeps clear of the logo and name, and is off again afterwards.
- **Popup.** All 13 SPEC states show in the real popup window, with focus unchanged. The bars follow the level, and
  the listening pill is 116×38.
- **Ticket 06.** Home opens real meetings through `meeting_get`, including "Design review" straight onto Enhanced,
  and "All meetings" opens the list.
- **Ticket 08.** A History row plays its recording (0:02 / 0:04).
- **Setup.** It shows in the real app when the engine is missing, and nothing downloads until you press the button.

### What was done
- **Build.** Release build of this branch (`npx tauri build --no-bundle`, build id `t15-live-20261202`), copied out
  of the shared target folder. **Not installed:** it would replace Maximilian's everyday Wren and the branch is
  unreleased (the orchestrator's decision). It ran with its own `WREN_HOME`. The live lock was taken under `%TEMP%`,
  the installed Wren was stopped and started again (twice: also by live-load-in.ps1), and the lock is removed.
- **Test data.** The C2 mock data was written into the real database (`scripts/lib/live-seed.mjs`), so the real
  shots line up with the tool's.
- **Popup states.** They were sent as `popup://state` events from the popup's own page, and the real popup window was
  shown without activating it, as Rust does.
- **Contact sheets.** From the screenshot tool: `after-15/windows/contact-sheet.png` (plus all 64 Windows-layout
  shots, usable as a `--compare` baseline) and `after-15/mac/contact-sheet.png`. The popup tool's sheets are in
  `after-15/popup-tool/`.
- **Real-app shots** (`after-15/real-windows/`): `real-sheet-1200x800.png`, `real-sheet-960x640.png`,
  `real-popup-sheet.png`, `walk/` (40), `popup/` (13), `setup-*` (4), `starfield-on-*`, `maximised-*`,
  `history-playing-*`, `home-opens-meeting-*`, `relaunch-saved-light-*` and `theme-switch-*`.

### Not done
- **Snap Layouts flyout.** It's switched off on this PC (`EnableSnapAssistFlyout = 0`, `EnableSnapBar = 0`, read
  only, not changed), so no app shows it. The maximise button answers `HTMAXBUTTON` (9), which is what Snap Layouts
  uses. This is still Maximilian's open question from ticket 04.
- **A real hotkey dictation.** That needs keys sent to Windows, so the popup states were shown through its events
  instead. `scripts/live-test.ps1 -GrabDir` is the route if a real one is wanted.
- **Not exercised:** click-to-copy (it would overwrite the clipboard) and meeting audio playback (History's playback
  already played through the speakers once).
- No Mac run.

### Re-check after fixes (the tooling is committed)
```
node scripts/lib/live-seed.mjs .live-test/t15-home
powershell -File scripts/live-check.ps1 -Wren <exe> -TestHome .live-test/t15-home     (background; holds the lock)
  create .live-test/ctl/launch, then: node scripts/live-walk.mjs --out <dir>
  powershell -File scripts/lib/live-popup-states.ps1 -Out <dir>
  create .live-test/ctl/stop when done (quits Wren, removes the lock, restarts the installed Wren)
```

### Learned
- **Meeting ids must be UUIDs.** `meeting_get` refuses any other id ("That meeting doesn't exist."), and the page
  then says "Couldn't load this meeting".
- **Clicking Meetings reopens the last meeting** (`lastOpen`, same as on main). Press Back before shooting the list.
- **SetWindowPos ignores the minimum size.** Ask `WM_GETMINMAXINFO` for the real one.
- **Windows PowerShell 5.1 drops double quotes** from a native command's arguments. Pass JS with single quotes.
- **A running PowerShell script keeps the version it started with.** Edits made during a session don't apply until
  it restarts.
