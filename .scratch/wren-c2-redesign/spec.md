# Spec: build the C2 design into Wren

The design is locked. Its sources, in order of authority:

- `docs/design/SPEC.md` §11 ("Look" and "Home") gives the rules every page follows.
- `docs/design/redesign/DECISIONS.md` holds every decision with Maximilian, including "Locked in after reviewing C2".
- The mock-up `docs/design/redesign/directions/c2/home.html` is the visual reference for Home and for the
  shared parts. Its defaults are dark, Inter, A's dotted tiles, dither band on, starfield off and stats row D.
  Open it through the review bar to see light, 960×640 and Windows.
- `GLOSSARY.md` holds the words (panel, stat tile, dot chart, stats row, load-in, starfield, dither band, accent).
- `docs/adr/0001-dark-first-c2-design.md` records why the app is changing.

Claude designs the pages that have no mock-up: Meetings and the open-meeting view, History, Dictionary,
Stats, Settings and Setup. They follow SPEC §11 and reuse Home's shared parts.

## Rules for every ticket

- Keep every current behaviour of a page. Only the look changes, unless a ticket says otherwise.
- Both themes, both window sizes (1200×800 and the 960×640 minimum), and reduced motion.
- Text contrast is at least 4.5:1 in both themes.
- From ticket 01 on, verify with the screenshot tool and look at the shots. Also run `npm run build`,
  and run `cargo test` when Rust changes.
- Report raw results (command output, screenshot paths), not summaries.
- Commit at the end of each ticket. Append a short note under `## Comments` in the ticket covering what
  was done, what wasn't, and what was learned. Then set `Status:` to `done`.

## Parallel page tickets (06 to 12)

Each runs in its own subagent at the same time as the others. To avoid clashes:

- Edit only that page's own components and its own stylesheet (ticket 02 splits the styles per page).
- Don't edit the colour list, fonts, window frame or shared parts. If a page needs a shared part that
  doesn't exist, build it locally in the page, and add a note under `## Comments` saying it should
  move into the shared parts.
- Don't touch another page's files.
