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

**Status:** ready-for-agent

- [ ] The sidebar and the Dark / Light switch match the C2 mock-up in both themes and at both sizes.
- [ ] On Windows, the real installed app shows a title bar in the app's background colour, in dark and in
      light. Switching theme recolours it at once. Snap Layouts still appears. Show screenshots.
- [ ] The Mac title bar and traffic-light settings are in place and build for macOS. They are not checked on a Mac here.
- [ ] `npm run build` and `cargo test` pass.
