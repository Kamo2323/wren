# 13: Load-in animation and page fades

**What to build:** When the main window first opens after Wren starts, the page plays the C2 load-in.
Panels fade up in sequence, numbers count up, dots fill, and sidebar items stagger in. It takes under 1 s
in total. Opening the window again later in the same launch doesn't replay it. Switching pages uses a
short fade. With reduced motion on, everything shows its final state at once. The screenshot tool still
shoots finished states.

**Blocked by:** 06 (Home matched to C2)

**Status:** ready-for-agent

- [ ] The load-in plays once per launch and takes under 1 s. Show the measured duration.
- [ ] Opening the window again doesn't replay it.
- [ ] Switching pages fades. Rapid switching doesn't stack up or flicker.
- [ ] Reduced motion shows the final state at once.
- [ ] The screenshot tool's output is unchanged.
