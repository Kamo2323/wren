# 03: Colours, fonts and themes

**What to build:** The whole app switches to the C2 colour list and Inter in one step, even on the old
layouts. Dark is near-black with purple-tinted panels and one lavender accent. Light is built from the same
colour list. Green appears only on the "Ready" status dot. Copy the colour values from the C2 mock-up's
stylesheet for both themes. The popup keeps its pill shape and motion, but its mark colour and its
hands-free colour switch from mint to the C2 accent family. The Dark / Light / System choice keeps working.
Dark becomes the default for new installs.

**Blocked by:** 01 (Screenshot tool)

**Status:** ready-for-agent

- [ ] Every colour in the app comes from the new colour list, for both themes. No stray old blue-slate values remain.
- [ ] Inter, with tabular numbers, is used for headings and body. No monospace caps labels remain.
- [ ] Text contrast is at least 4.5:1 in both themes. Show the measured values for the main text colours.
- [ ] The popup uses the C2 accent in every state. The popup screenshots are regenerated.
- [ ] New installs default to Dark. An existing user's saved choice is kept.
- [ ] Before and after contact sheets are attached under Comments.
