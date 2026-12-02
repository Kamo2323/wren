# 14: Starfield setting

**What to build:** A Starfield switch in Settings → Appearance, off by default. When on, the starfield patch
from the C2 mock-up shows behind the logo at the top left of the sidebar. On Windows it also runs behind the
title area. It works in both themes. The choice is saved in Wren's settings, survives a restart and an
update, and old settings files without it still load.

**Blocked by:** 04 (Window frame), 11 (Settings)

**Status:** ready-for-agent

- [ ] Off by default on a fresh install and on an upgraded one.
- [ ] Turning it on shows the starfield at once. It survives a restart.
- [ ] It looks right in dark and light, with the Mac layout and the Windows layout.
- [ ] `cargo test` covers the new setting's default and loading an old settings file.
