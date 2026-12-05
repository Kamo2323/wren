# Dark-first "C2" design replaces Willow's light theme

Wren's main window first copied Willow's light theme and Glaido's layout (SPEC §11). Maximilian
didn't like how it looked. On 2026-12-02 he compared four Home mock-ups (directions A to D in
`docs/design/redesign/directions/`) and picked C, then reshaped it into C2. C2 uses dark as the
default, near-black with one purple accent. It keeps C's dense panel grid and dithered band, uses
A's round-dot charts and Inter, and has stats row D. Light stays as a second theme.

**Considered options.**
- A, a dense grid with Quarra's look in purple. It became the source of C2's colours, dots and
  starfield.
- B, a sparse layout with one huge serif number.
- D, a warm charcoal and orange page in a rounded frame.
- Keeping the old light look.

**Consequences.** Every main-window page and the popup's accent change. The Windows title bar is
coloured to match. (Changed 2026-12-04 in PR #13: Windows has no title bar, and the page draws the
window buttons. See DECISIONS 8.) The Mac gets a transparent title bar with the traffic lights in the sidebar.
The starfield is a user setting, off by default. The decision list is
`docs/design/redesign/DECISIONS.md`.
