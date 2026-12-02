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
8. **Title bar.** Mac: transparent title bar, traffic lights inside the sidebar. Windows: native
   frame, title bar coloured the same black as the app (keeps Snap Layouts).
9. **Docs.** SPEC §11 rewritten as the new design rules after the pick, with a short decision
   record for the Willow-to-dark change.

## Next

Home page mock-ups for directions A to D, built by parallel subagents (Opus 5.5, extra-high
effort). Maximilian picks one, then the redesign is built into the app.
