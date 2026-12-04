# 01: Windows: no title bar, window buttons inside the app

**Status:** ready-for-human (built and checked on 2026-12-04. Two things are left for Maximilian, under "Left for Maximilian".)

**What Maximilian asked for (2026-12-03):** Wren on Windows has a bar across the top with the bird icon, the
name "Wren" and the minimise, maximise and close buttons. He wants no bar. The three buttons should sit on
the app itself, like in T3 Code.

**What to build:**
- The title bar strip goes, with its small icon and "Wren" text. The sidebar already shows the logo and name.
- The page starts at the very top edge of the window.
- Minimise, maximise / restore and close sit at the top right, in the same row as the page name ("Home")
  and the Dark / Light switch. The switch moves left to make room for them.
- The Mac stays as it is. Its buttons are already inside the sidebar.

**This replaces an earlier decision.** Number 8 in `docs/design/redesign/DECISIONS.md` kept the native frame
on Windows, coloured like the app, because that keeps Snap Layouts (the layout picker Windows 11 shows
when you hover over maximise). Update that line when this is built.

## Done when

- [x] No separate bar on Windows, in Dark and in Light, at 1200 x 800 and 960 x 640.
- [x] Minimise, maximise / restore and close work, and have hover and keyboard focus states. The maximise
      icon changes when the window is maximised.
- [x] Close does exactly what the native close button does today.
- [x] The empty part of the top row drags the window, and a double-click on it maximises or restores.
      The theme switch still takes clicks.
- [x] The window still resizes from every edge and corner, keeps its shadow and rounded corners, and
      a maximised window isn't cut off at the screen edges.
- [ ] Snap Layouts still appears on the maximise button. If it can't, ask Maximilian before dropping it.
      (Built; the flyout itself not yet seen. See "Left for Maximilian".)
- [x] The buttons stay usable while a dialog such as the quit question is open.
- [x] The Mac layout is unchanged.
- [x] Checked in the real Windows app, with screenshots.

## Where to look

- `src-tauri/tauri.conf.json`: the main window. `titleBarStyle: Overlay` only affects the Mac.
- `src-tauri/src/lib.rs`: `apply_window_theme` colours the native bar. `mac_frame_tests` requires
  `decorations` not to be `false` in the shared config, because the Mac's buttons need it. So turn
  decorations off for Windows only.
- `src-tauri/capabilities/default.json`: the page may drag the window today. Minimise, maximise and close
  need their own permissions if the page calls them.
- `src/App.tsx` (`.main-head`) and `src/components/Sidebar.tsx` (`.sidebar__drag`): drag regions are Mac only.
- `src/styles/frame.css`: the top row is 48 px tall (`--head-h`).
- `scripts/check-pages.mjs`: one check says Windows has no drag regions. It has to change with this.

Snap Layouts is the risky part. Windows shows it when its hit test on the button returns `HTMAXBUTTON`, and
a plain HTML button doesn't do that. The flyout was switched off on Maximilian's PC on 2026-12-02
(`EnableSnapAssistFlyout = 0`), so seeing it there needs that setting on.

## Open question

- Maximilian's message named a reference screenshot (read as "T3 screenshot"), but only the one of Wren's
  current bar arrived. Confirm T3 Code is the reference before building.

## Comments

- 2026-12-03: ticket written from his message and from reading the code. Nothing built, nothing tested.

## Plan (2026-12-04)

How it fits together, from reading Tauri 2.12.5, tao 0.37.2 and wry 0.57.1:

- **No frame, Windows only.** `setup` in `lib.rs` calls `set_decorations(false)` on the main window under
  `cfg(windows)`, before the first show. The shared config keeps `decorations` on, so `mac_frame_tests` still holds
  and nothing is copied into a `tauri.windows.conf.json` (merge patches replace the whole `windows` array).
  Tauri then does the rest: `shadow` is on by default, which keeps the DWM shadow and Windows 11's rounded corners,
  and its `undecorated_resizing` module puts a thin native window along the top edge for resizing. The other three
  edges resize through the invisible DWM border. `apply_window_theme` keeps colouring the 1 px border.
- **Buttons in the page.** A `WindowControls` component (minimise, maximise / restore, close) renders at the shell
  level on Windows, fixed to the top right, above the quit dialog's scrim (`z-index` over 100). It calls
  `getCurrentWindow().minimize()`, `.toggleMaximize()` and `.close()`. `close()` raises `CloseRequested`, the same
  event the native button raised, so the window still hides to the tray. The maximise icon follows `isMaximized()`
  on every `onResized`. New permissions: `core:window:allow-minimize`, `allow-toggle-maximize`, `allow-close`.
- **The switch moves left.** `.shell--win .main-head__inner` reserves the buttons' width on its right, less any free
  space the 1320 px page cap already leaves, so on a wide maximised window the switch stays lined up with the page.
- **Dragging.** The top row gets `data-tauri-drag-region="deep"` on Windows too, and the sidebar's logo row. Tauri's
  drag script skips buttons, so the theme switch takes clicks, and a double-click on empty space maximises.
- **Snap Layouts.** Windows shows the flyout when a hit test on the button returns `HTMAXBUTTON`. WebView2's own child
  windows sit in another process and answer `HTCLIENT`, so a new module `win_frame.rs` copies Tauri's resize trick:
  a native child window of the main window, in Wren's own thread, sized and placed over the HTML maximise button,
  above the webview. Its `WM_NCHITTEST` returns `HTMAXBUTTON`. It handles the click itself (press, release over it,
  then toggle maximise) and tells the page about hover and press through a `window-max-state` event, so the HTML
  button still shows its hover look. The page sends the button's box with a `set_max_button_rect` command on every
  layout change. Keyboard focus and Enter still go to the HTML button. If the flyout doesn't appear this way, the
  fallback is the child returning `HTTRANSPARENT` and the main window's subclass returning `HTMAXBUTTON`.
- **Checks.** `check-pages.mjs`: the Windows drag-region check is rewritten, plus new checks for the buttons, their
  focus ring, the switch's new place, and the buttons above the quit dialog. Rust tests for the rect maths and the
  permissions. Then the real app through `scripts/live-check.ps1`, with screenshots at both sizes in both themes,
  maximised and restored, and the flyout (with `EnableSnapAssistFlyout` switched on for the test, then back to 0).
- `DECISIONS.md` number 8 is updated once it works.

Open question kept from above: T3 Code as the reference is assumed. Its buttons are 46 px wide, the full height of
the top row, with a red hover on close, the same as Windows' own.
- 2026-12-04: built on this branch and checked. What was checked, with the numbers:
  - Page checks 323 passed (new: buttons 46 x 48 at the top right at both sizes, switch 12 px to their left,
    drag regions, maximise turns to restore, close's red, Tab and focus ring, buttons above the quit question,
    switch lined up with the page when maximised). Unit tests 145 passed. Rust 517 passed, 16 ignored.
  - Mac: all 64 screenshots identical to main, from a baseline shot in a worktree of main.
  - Real Windows app, release build, own `WREN_HOME` (`.live-test/pr13/`): 29 checks without the mouse
    (`pr13-live.ps1`): no bar in both themes and sizes, the hit area over maximise answers HTMAXBUTTON and
    follows the button, Enter maximises and restores, maximised fills the work area exactly, double-click on
    the top row, the theme switch, resize hit tests on every edge and all four corners, minimise, the quit
    question, Tab, close hides to the tray. Then the real mouse while the PC was idle (`pr13-snap.ps1`): hover
    shows and clears, a click maximises and another restores, a drag of the top row moved the window 80, 50.
    Screenshots in `.live-test/pr13/shots/`.
  - Found and fixed on the way: the top corners resized only up and down (Tauri's top strip answers "top"
    along its whole width, so `win_frame.rs` hooks its two ends); a press could leave the hover look stuck;
    the hover tint was too faint for window buttons.
- 2026-12-04: Snap Layouts research. tauri-plugin-snap-layout and a dev.to write-up on frameless Tauri apps
  ("the part every guide gets wrong") use the same set-up: a child window with WS_CHILD | WS_CLIPSIBLINGS, no
  extended styles and no brush, answering HTMAXBUTTON itself. The plan's fallback was not needed. The same
  write-up warns that a minimum width over about 500 px stops the narrow layouts: Wren's 960 means no thirds on
  a 1920 screen, which was already so with the native bar.

## Left for Maximilian

- **See the Snap Layouts flyout once.** It's off on his PC (`EnableSnapAssistFlyout = 0`). Switching it on in
  the registry for a test didn't reach Explorer: a plain WinForms window with a native title bar showed no
  flyout either. Settings > System > Multitasking > Snap windows > "Show snap layouts when I hover over a
  window's maximise button" tells Explorer properly. Switch it on, hover Wren's maximise button, switch it off.
- **Confirm T3 Code is the look.** Built as T3 Code / Windows: 46 px buttons, the top row's height, Windows'
  red on close.
- **Small design question, not changed:** on Windows the sidebar's "Wren" sits 6 px lower than the page name
  in the same top band (logo row centre 30 px, top row centre 24 px). It was so before too, under the bar.
