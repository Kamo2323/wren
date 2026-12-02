# Scoring

This is how the council judges score Wren's pages during the hill climb (`HILLCLIMB.md`). Judges
get the round's screenshots, the references below, this file, `DECISIONS.md` and the relevant context
the council skill calls for (see the judge brief in `HILLCLIMB.md`).

There are two parts:
- **Gates.** The locked decisions in `DECISIONS.md`. Each one is pass or fail, never scored.
- **Criteria.** Eight quality measures, each scored from 1 to 10.

## References

There are four reference images. No reference outranks the others. Each one is a reference only for
the parts named in its note. Judge Wren against these notes, not against the whole image.

| Image | Take from it | Ignore |
|---|---|---|
| `quarra-final-frame.jpg`, `quarra-load-in-sheet.jpg` (Quarra Labs) | Big numerals, round-dot charts. The load-in can't be judged from still screenshots. | Its layout |
| `t3-code.png` (T3 Code) | Near-black, white text, muted grey, one accent, thin rounded borders | Everything else |
| `nightshift-all-four.jpg`, `nightshift-prompt.jpg` (Nightshift) | The dithered band | The photo backdrops, the green |
| `fulcrum.jpg` (Fulcrum) | Panel finish and the dot chart. It's the reference for the light theme. | Its display font |

## Gates (pass or fail)

Each judge marks every gate pass or fail, with one line saying where they looked. A gate fails when
most of the judges who answered say fail.

| Gate | Passes when |
|---|---|
| G1 Themes | Dark is near-black with slightly purple-tinted panels. Light is a finished theme of its own, not an inversion of dark. |
| G2 One accent | The only accent is Wren's lavender/purple. Green appears only on the "Ready" status dot. No other hue appears. |
| G3 Type | Inter for headings and body, with tabular numbers. No serif, and no monospace caps labels. |
| G4 Charts | Charts are round-dot charts or thin sparklines. No solid bar charts and no line charts. |
| G5 Home layout | Home has, in order: the top panel with the purple dither band (date, greeting, summary line, hotkey hint), stats row D (time saved as the large lead with its sparkline, then speed, day streak and busiest hour small beside it), a Words per day card holding only its header and the dots, Recent meetings, and Recent dictations. |
| G6 Decoration | No photo backdrops. The only decoration is the dither band. The starfield is off by default, so it must not appear. |
| G7 Frame | The Dark / Light switch is on screen. The sidebar shows the nav with counts, Settings at the bottom and the "Ready" status. In the Mac layout, the traffic lights sit inside the sidebar. |
| G8 Nothing broken | No clipped, overlapping or cut-off text or panels, no horizontal scrollbar, and no text that is plainly too low in contrast to read. |

G5 applies only when Home is being judged.

## Criteria (1 to 10)

Scores use one decimal place, for example 6.3 or 7.8. Score what the screenshots show, not what the
design probably intends.

### Scale

| Score | Meaning |
|---|---|
| 1 | Broken or unusable |
| 3 | A rough prototype |
| 5 | A stock dashboard: template look, generic cards, uneven spacing, nothing anyone would remember |
| 7 | A good shipped product with a few visible flaws |
| 8.5 | Polished. You'd ship it proudly, with small nits left. |
| 9.5 | Close to perfect, and better than the references on this criterion. A designer would struggle to name a fix. |
| 10 | Nothing left to improve |

Any score below 9.5 must name the specific thing that holds it back, with where it is on screen.

### The eight criteria

| Criterion | What a 5 looks like | What a 9.5 looks like |
|---|---|---|
| C1 Hierarchy and calm | Everything competes. Nothing leads, and panels feel crowded or bloated. | Each panel has one clear lead, the eye reads in an obvious order, and big numerals lead the way Quarra's do. Nothing is there without a reason. |
| C2 Spacing and alignment | Uneven gaps and edges that almost line up. Padding varies from panel to panel. | One spacing rhythm everywhere. Edges and baselines line up, panel padding is consistent, and panels side by side are equal in height. |
| C3 Type | Default sizes and weights, weak contrast between labels and values, cramped or over-long lines. | Inter used with care: a clear size scale, numerals that read at a glance, labels quieter than values, comfortable line lengths, clean truncation. |
| C4 Colour and finish | Greys that fight each other, an accent spread everywhere, heavy borders or shadows. | T3 Code's restraint: near-black, white text, muted grey, the accent only where it means something, thin borders and consistent radii. |
| C5 Data display | Charts are decoration, scales are unclear, and you need to hover to understand them. | The dot charts and sparklines read at a glance. Today stands out, scales are sensible, and they're as clear as Quarra's and Fulcrum's. |
| C6 Light theme | Light looks like dark with the colours swapped, flat and washed out. | A finished theme in its own right, with Fulcrum-level panel finish, the same hierarchy as dark, and the accent still correct. |
| C7 Small window (960×640) | Cramped, clipped or squashed. The layout just shrinks. | Rearranges sensibly and still feels balanced and calm. Nothing is lost. |
| C8 Consistency | Panels, headers, rows and buttons each look a bit different. | **When judging Home:** every panel, header, row, chip and button on the page follows the same patterns. **When judging any other page:** it looks like the same app as the finished Home, with the same panels, spacing, type sizes, colours and chart style. |

## How scores combine

- **Criterion score.** The mean across the judges who scored it, kept per page.
- **Round average.** The mean of every score in the round: every judge, every criterion and, in pass 2,
  every page. A judge who gives no score is left out. No score is ever invented.
- **Target.** A criterion reaches the target when its score is 9.5 or higher. In pass 2 that must hold on
  every page.
