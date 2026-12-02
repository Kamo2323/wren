# 14: Starfield setting

**What to build:** A Starfield switch in Settings → Appearance, off by default. When on, the starfield patch
from the C2 mock-up shows behind the logo at the top left of the sidebar. On Windows it also runs behind the
title area. It works in both themes. The choice is saved in Wren's settings, survives a restart and an
update, and old settings files without it still load.

**Blocked by:** 04 (Window frame), 11 (Settings)

**Status:** done

- [x] Off by default on a fresh install and on an upgraded one.
- [x] Turning it on shows the starfield at once. It survives a restart.
- [x] It looks right in dark and light, with the Mac layout and the Windows layout.
- [x] `cargo test` covers the new setting's default and loading an old settings file.

## Comments

**Done (2026-12-02).** Commit `8525e16` on `worktree-agent-af23d66b96b5c1206`.

- **What's where.**
  - Setting: `starfield: bool` in `src-tauri/src/settings.rs` (`Settings::default()` has it `false`; the struct's
    `#[serde(default)]` gives an old file the same), `starfield: boolean` in `src/lib/types.ts`. New cargo test
    `the_starfield_is_off_on_a_new_install_and_an_upgrade_and_turning_it_on_is_kept`: no file → off; a file without
    the field → off, its other choices kept, not set aside as `.bad`; on → saved as `"starfield": true` → reloads on; off again.
  - Stars: `src/lib/starfield.ts` (`skyStars`, `MAC_LIGHTS`), the mock-up's `drawSky` as a pure function: seed 11,
    60 candidates, 3 twinkles, 6 / 5 px kept clear round the logo, the name and the traffic lights.
  - Patch: `src/components/Starfield.tsx`, first child of `.sidebar` (`Sidebar` prop `starfield`, from App's saved
    settings). It measures the kept-clear boxes from layout (offsetLeft/Top plus each part's position inside
    `.sidebar__brand`), so a load-in sliding the brand row doesn't shift the gaps. Redraws on resize and when fonts load.
  - Look: `src/styles/starfield.css` (own file, imported after frame.css, to stay out of frame.css while 13 works there).
    Colours are the existing `--star`, `--sky-a`, `--sky-b` tokens.
  - Settings → Appearance: a second row, "Starfield", with a `Toggle`, in ticket 11's marked slot.
- **Windows: the title area.** The mock-up runs the patch 32 px up behind its drawn title bar. The real title bar is
  native (DECISIONS "Title bar"; ticket 04 kept it for Snap Layouts), so nothing can be drawn there. **Choice:** the patch
  keeps the mock-up's Windows box (top −32 px, 92 px, glow centred on the logo row), so the part above the page is
  hidden under the title bar and what shows is the mock-up's patch star for star. A straight cut looked wrong (a purple
  band ending in a line at the title bar, seen with a stand-in band), so on Windows it fades in over the page's top
  16 px (tried 24 px: too few stars above the logo). Real window: title bar `#09080c` → page top `#0b0a10`, no line.
- **Shows at once.** The switch saves, and the sidebar draws the patch when the save returns: 23 ms after the click in
  the real app. No fade-in, so nothing moves with reduced motion either.
- **Bug fixed on the way (Settings.tsx).** After a theme change in the top strip, flipping any Settings switch wrote
  the old theme back (the page kept its own stale copy). The Starfield switch sits right under the theme row, so this
  would have hit it. A `useEffect` keeps the page's copy in step; check-pages has a check for it (it failed before).
- **Screenshot tool.** Mock flag `?starfield=on` (api.ts mock settings). `npm run shots -- --starfield` adds it and writes
  to `.screens/mac-starfield/` or `.screens/windows-starfield/`; `shots.json` records it. README updated. Default shots:
  shot from this branch with `--compare` against the base commit's (`d019cd8`): Mac 60 of 64 identical, Windows 60 of
  64 identical; the 4 that differ in each are `settings-*` (the new row pushes the page down). Everything else, Home
  included, is pixel-identical: off by default means no patch in the page at all.
- **Against the mock-up** (`after-14/vs-mockup.png`, mock-up | Wren, 2x): Mac patch 0.01 to 0.08 % of pixels differ by
  more than 40/255 (dark 1200: 67 of 84,864). Windows rows show the real window under its native title bar.
  The unit test matches the mock-up's 48 stars and 2 twinkles exactly at 1200 (its one quirk: home.js scales its boxes by
  221 / 220.8, the viewBox over the on-screen width; the component does the same).
- **Real Windows run** (`after-14/real-windows/`, raw lines in `measurements.txt`). Debug build of this branch copied out
  of the shared target dir, own `WREN_HOME`, lock in `%TEMP%`, installed Wren stopped and started again, lock removed.
  Fresh home: off; switch on → `"starfield": true` in settings.json; on at 1200 and 960, dark and light; quit and start
  again → still on, switch reads on. Upgrade home with `{"version":1,"typingWpm":60,"theme":"dark","sounds":true}`:
  off, switch off, no `.bad` file.
- **Mac.** Checked in mock mode (stand-in lights). In the real Mac app the lights are native, so a fixed box
  `MAC_LIGHTS` {16, 10, 74, 34} is kept clear instead; it covers both centres ticket 04 reasons for (y 19 or 24) and sits
  inside the 48 px strip (unit test). Not seen on a real Mac: for ticket 15. The patch has `pointer-events: none` and
  sits under `.sidebar__drag`, so the top strip still drags the window (browser check: elementFromPoint finds the drag region).
- **Checks** (raw): `cargo test` → `test result: ok. 509 passed; 0 failed; 16 ignored` (1 new). `npm run build` →
  `✓ built`. `node scripts/unit-tests.mjs` → 100 PASS, "all unit tests passed" (4 new). `node scripts/check-pages.mjs
  --no-build` → 215 PASS, "all checks passed" (11 new). `npm run shots` (both layouts) → "64 of 64 shots clean";
  `--starfield` → "8 of 8 shots clean" per layout (Home, Settings).
- **Screenshots.** `docs/design/redesign/after-14/`: `vs-mockup.png`, `mac-starfield/`, `windows-starfield/` (Home and
  Settings with it on, both themes and sizes), `real-windows/` (7 shots and `measurements.txt`).
- **For ticket 13.** The mock-up fades the patch in with the load-in (`fade(sky, 0, 420, "none")`, home.js). The patch is
  `.sidebar > .sky`, present only when the setting is on; 13 can add it to the sidebar's load-in. Measuring uses layout,
  not transforms, so sliding the brand row is safe.
- **TDD seams chosen without Maximilian (asleep):** Rust `Settings::load` / `save`; `skyStars()` against the mock-up's own
  output; browser checks for off by default, the switch, layout and click-through. The look was checked with the screenshot
  tool, pixel diffs against the mock-up and the real window.
- **Not done.** No real Mac run (ticket 15). Nothing persists across a reload in mock mode (its store is in memory), so the
  restart was shown in the real app only.
- **Learned.** A shared scratchpad folder named `base` already existed (another builder's); I extracted the base commit
  into it once by mistake (same commit, tracked files only) before switching to `t14-base`. Use ticket-named folders.
