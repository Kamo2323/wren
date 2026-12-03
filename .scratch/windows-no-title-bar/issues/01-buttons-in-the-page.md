# 01: Windows: no title bar, window buttons inside the app

**Status:** needs-triage (parked. Maximilian starts this when he wants the fix. Don't pick it up before that.)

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

- [ ] No separate bar on Windows, in Dark and in Light, at 1200 x 800 and 960 x 640.
- [ ] Minimise, maximise / restore and close work, and have hover and keyboard focus states. The maximise
      icon changes when the window is maximised.
- [ ] Close does exactly what the native close button does today.
- [ ] The empty part of the top row drags the window, and a double-click on it maximises or restores.
      The theme switch still takes clicks.
- [ ] The window still resizes from every edge and corner, keeps its shadow and rounded corners, and
      a maximised window isn't cut off at the screen edges.
- [ ] Snap Layouts still appears on the maximise button. If it can't, ask Maximilian before dropping it.
- [ ] The buttons stay usable while a dialog such as the quit question is open.
- [ ] The Mac layout is unchanged.
- [ ] Checked in the real Windows app, with screenshots.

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
