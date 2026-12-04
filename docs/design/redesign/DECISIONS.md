# Wren redesign: decisions

Settled in the grilling session with Maximilian on 2026-12-02. Words follow `GLOSSARY.md`.
These replace the "Willow's light theme and finish" rule in `docs/design/SPEC.md` §11 once a
design direction is picked; §11 gets rewritten then.

## References (from his vault)

| Reference | What we take from it |
|---|---|
| Quarra Labs dark dashboard (Augustas, video) | Layout, dense panel grid, stat tiles with tiny sparklines, dot charts, the load-in |
| T3 Code (his screenshot) | Near-black chrome, white text, muted grey secondary text, one accent, starfield patch in the sidebar header |
| Truely (Farhad, video) | Light-theme feel, single warm accent, ranked bar lists |
| Fulcrum (Yasir) | Big numerals, dot-matrix bar chart. He dislikes its large-text font |
| Nightshift (Bogdan) | Dark rounded panels, dithered gradients, pill chips |

Reference frames and contact sheets were extracted to the session scratchpad; the source links
are in the vault items.

## Main design direction A

1. **Themes.** Dark and Light, both kept. Dark is the default and the design target. Light is
   rebuilt from the same colour list. The theme switch stays small and always on screen.
2. **Main reference.** Quarra Labs sets structure, charts and load-in. T3 Code sets colour:
   near-black, white text, muted grey, one purple accent (matches the bird logo).
3. **Font.** Keep Inter for now, tabular numerals, no monospace caps labels. **Open:** Maximilian
   disliked Fulcrum's large-text font (headings, big numbers, body), which may be close to Inter.
   Revisit when he sees the mock-ups.
4. **Backdrop.** No photo. A faint accent glow plus one small starfield or dither patch in the
   sidebar header.
5. **Charts.** Dot charts throughout (Home 30-day chart, Stats charts).
6. **Motion.** Load-in under 1 s on the first window open per launch, not on every page switch.
   Short fade between pages. Nothing moves with reduced motion on.
7. **Scope.** Every main-window page (Home, Meetings and the open-meeting view, History,
   Dictionary, Stats, Settings, Setup). The popup keeps its pill shape and motion, takes the new
   accent. The tray menu stays native.
8. **Title bar.** Mac: transparent title bar, traffic lights inside the sidebar. Windows: no title
   bar (changed 2026-12-04, PR #13, at Maximilian's request). The page starts at the window's top
   edge and draws minimise, maximise and close at the top right of the top row, like T3 Code. An
   invisible native window over the page's maximise button answers Windows as a maximise button, for
   Snap Layouts (`src-tauri/src/win_frame.rs`, the set-up tauri-plugin-snap-layout uses). The flyout
   itself is not yet seen on Maximilian's PC, where it's switched off. Before that: native frame,
   title bar coloured like the app.
9. **Docs.** SPEC §11 rewritten as the new design rules after the pick, with a short decision
   record for the Willow-to-dark change.

## Pick (2026-12-02)

Maximilian picked **direction C (Dither)** for its layout, spacing, font sizes and overall look,
with these parts taken from direction A:

- A's colour scheme: purple and black instead of C's green and black.
- A's dot style for the "Words per day" card. That card keeps only "Words per day, Last 30 days"
  top left and "23,820 words" top right, plus the dots. C's bottom row (Today, Daily average,
  Best day) goes, and nothing else is added to the card.
- A's starfield patch at the top left, which he can switch on and off.

Settled in the second grilling round, built as **direction C2** (`directions/c2/`, C stays as is):

1. **Words per day card.** A's round dots (grey stacks, today in the accent). Header and dots only:
   no axis numbers, no date labels, no chips or notes. A hover label shows one day's words.
2. **Stat tiles.** Switch to A's style: thin bar sparklines, and a row of round dots for the streak.
   The review bar can flip the tiles back to C's square-cell strips to compare.
3. **Colour.** Keep C's colour relationships and swap every green for purple: the lime accent
   becomes A's lavender, the soft green secondary becomes a soft lavender, and the green-tinted
   blacks and the green dither become purple-tinted. Only the small "Ready" dot stays green. The
   logo goes back to Wren's purple tile with the white bird.
4. **Dither band.** Kept, recoloured purple, same strength as C. Review bar switch to hide it.
5. **Starfield.** A's patch at the top left, on by default. Review bar switch only for now. If he
   wants the choice in the app, it becomes a real setting later.
6. **Font.** Instrument Sans stays the default.

### Locked in after reviewing C2 (2026-12-02)

Maximilian picked these in the review bar:

- **Direction.** C2, dark theme.
- **Font.** Inter for headings and for body text. This closes the open font question. Instrument Sans is dropped.
- **Tiles.** A's style: thin bar sparklines, and round dots for the streak.
- **Dither band.** On.
- **Starfield.** Off in the mock-up. In the real app it is a setting in Wren, off by default, so you can turn it on.
- **Stats row.** He found the four stat tiles under the greeting "a bit too bloated". Four
  stats-row versions were built, and **he picked D, lead stat**. Time saved is large, with its context
  line and sparkline. Speed, day streak and busiest hour sit small beside it. D is now C2's default.

**Everything is locked in (2026-12-02).** SPEC §11 is rewritten to match, and the decision is
recorded in `docs/adr/0001-dark-first-c2-design.md`. Next: build every main-window page in C2
(scope in §7 of the main decisions above), then run Maximilian's council hill climb on it.

### Home as finished (Maximilian, 2026-12-02, after pass 1)

Maximilian: "I'm happy with how it looks". Home as it stands after pass 1 round 6 is the finished Home, and
the other pages are matched to it. Where it differs from the C2 mock-up, the app is right:

- Meeting status ("Enhanced notes ready") is plain quiet text, not a lavender pill.
- The dither band's glow sits higher and leans in from the right, at the same peak strength.
- App icons are grey. The Wren tile has no glow.
- The Words per day dots are small true circles in separate day columns, with a faint grid of unlit dots.
- The time saved sparkline has 30 bars, one per day.
- The stats row has a divider between the lead and the three small stats.
- The top panel is shorter, and the hotkey pill moved to fit.
- Home shows the 6 latest dictations.

### After pass 2 (Maximilian, 2026-12-02)

- Pass 2 is stopped after round 5, with round 5 kept. The other pages are finished as they stand.
- Red and amber are allowed for real errors and warnings. Lavender stays the only accent everywhere else.
- A maximised window keeps the 1320 px content cap.
- The behaviour changes from the build are kept (listed in `hillclimb/MORNING.md`, pass 1's open questions).
- The lavender "Hands-free" pill stays, on Home and History.
- Setup says "Your voice never leaves this Mac" (or PC).
