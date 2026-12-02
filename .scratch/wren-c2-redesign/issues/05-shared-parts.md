# 05: Shared parts

**What to build:** Every part the pages share, in the C2 style, so the page tickets only put parts together:
- panel
- stats row D (lead stat with a sparkline, plus small stat pairs) and the A-style stat tile
- round-dot chart: grey dot stacks with today in the accent, and a hover and keyboard label for one column
- sparkline and dot row
- page header
- list row
- tabs
- buttons (primary, secondary, quiet, danger)
- inputs and search box
- toggles
- empty state
- the purple dither band

The parts are collected on a hidden gallery page in mock mode. The screenshot tool captures the gallery.

**Blocked by:** 03 (Colours, fonts and themes)

**Status:** ready-for-agent

- [ ] Each part matches the C2 mock-up where the mock-up has it, in both themes and at both sizes.
- [ ] Every clickable part has hover, focus-visible, active and disabled states.
- [ ] The dot chart and sparkline take any data length and sit correctly at 960 wide.
- [ ] The gallery page exists and appears in the screenshot tool's output and contact sheet.
- [ ] `npm run build` passes.
