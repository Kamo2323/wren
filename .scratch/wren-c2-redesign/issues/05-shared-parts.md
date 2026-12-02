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

**Status:** done

- [x] Each part matches the C2 mock-up where the mock-up has it, in both themes and at both sizes.
- [x] Every clickable part has hover, focus-visible, active and disabled states.
- [x] The dot chart and sparkline take any data length and sit correctly at 960 wide.
- [x] The gallery page exists and appears in the screenshot tool's output and contact sheet.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `59f7cc6` on `worktree-agent-a118861a31a5ef1a6`.

- **The parts (for tickets 06 to 12).** All in `src/components/`, styles in `src/styles/components.css`
  (one block, "C2 shared parts (ticket 05)", plus the restyled buttons, inputs, toggle, chips, tabs, empty
  state, toast and dictation row).
  - `Panel` (`title`, `note`, `aside`, `label`, `level`), `PanelBody` (`flush` for row lists), `PanelTotal`.
  - `StatsRow` (stats row D: `lead` = label, value parts, context, `viz`; `items` = small label / value pairs).
    It draws its own top divider when it follows other content, as under the dither band.
  - `StatTile` + `StatTiles` (A style: icon, label, `delta` chip, value parts, `viz`, context).
    Values are parts: `[{ value: 9, unit: "h" }, { value: 42, unit: "m" }]`.
  - `DotChart` (`values`, `highlight` = today by default or the busiest hour, `label(i)`, `valueText(i)`,
    `ariaLabel`, `step`, `emptyText`). It fills its box (min 150 px tall); give the parent a height or flex.
    Hover label, arrow keys / Home / End when focused, a live region and a hidden table for screen readers.
  - `Sparkline` (`hi`, `min`/`max`, `tight`, `size="lg"` for stats row D) and `DotRow` (`total`, `on`).
  - `DitherBand`: wraps the content that sits on the band; sizes itself and follows the theme.
    Put it first in a panel with `overflow: hidden` (the mock-up's `.hero`).
  - `PageHeader` (`title`, `description`, `actions`). Class `.page-header`, on purpose not `.page-head`
    (the old in-page header pages use today, and the mock-up's name for the frame's 48 px strip).
  - `RowList` (wraps each child in an `li`, hairlines between that hide next to a hovered, focused, selected
    or copied row), `ListRow` (`title`, `titleAside`, `meta` array joined with dots, `metaAside`, `leading`,
    `trailing`, `onClick`, `selected`, `disabled`, `hint`), `Avatars`.
  - `SearchBox` (`value`, `onChange`, `shortcut` key hint, `onClear`, `ref`), `Chip` (`plain`, `app`, `soft`,
    `accent`, `warn`, `danger`), `Kbd`, `KeyChord`, `LinkButton` ("All meetings ›"), `ToastView`.
  - Restyled, same props: `Button` (new `quiet`; `ghost` still works as its alias), `IconButton`, `Tabs`
    (now also `disabled` items and Home / End), `Toggle`, `EmptyState` (new `plain` for inside a panel),
    `.input`, `.select`, `.chip`, `.key`, the toast, and `TranscriptCard` (now the mock-up's dictation row:
    app chip with the real icon, text, actions on hover, lavender "Copied").
- **Gallery.** `?mock=c2&gallery` (all) or `&gallery=home|charts|tiles|controls|inputs|lists`, browser mock
  mode only: `src/lib/gallery.ts` returns null inside Tauri (unit-tested), and `src/gallery/` is a lazy
  chunk the app never loads. `npm run shots` shoots the six sections as `gallery-<section>-...png` at full
  height and puts them on every contact sheet. Hover / focus / pressed cells are forced through Edge's
  DevTools protocol (`data-force`, `forceStates` in `scripts/shots.mjs`), so the shots show the real CSS.
- **Screenshots:** `docs/design/redesign/after-05/gallery-*.png` (24: six sections, both themes, both sizes).
  Full run: `.screens/mac/` (git-ignored), `contact-sheet.png`, `sheet-dark.png`, `sheet-light.png`.
- **Matches the mock-up (measured in Edge, gallery vs `home.html?noanim=1&bar=0`):** hero 931×218 / 724×216,
  band 931×140 / 724×142, stats row 931×78 / 724×74, words chart 538×352 with a 498×272 plot / 724×270 with
  684×190, meetings 379×352, lead sparkline 68×28, dots 2 across at 5 px (r 1.5) in 39 rows / 7 px (r 2) in 21
  rows: all identical. The lead stat is 365 px against the mock-up's 362 (323 vs 326 narrow) because the app
  sets tabular numbers on all text (ticket 03) and "2h 18m this week" gets slightly wider. The hover label on
  20 Nov's stack reads "1,580 words, Mon 23 Nov" in both.
- **Checks.** `npm run build` ok. `node scripts/unit-tests.mjs` 62 passed (10 new: dot layout at both mock-up
  sizes, any length fits, dot fill, sparkline heights, dither ramp and shape, gallery switch).
  `npm run shots` 64 of 64 shots clean. `node scripts/check-pages.mjs --no-build` 172 passed.
  A one-off Playwright run (scratchpad, not committed) passed 20 of 20: hover label, arrow / Home / End,
  live region, blur, copy on click, actions on hover, hairline hiding, search clear and key hint, tab keys,
  toggle, theme switch repaints the band, no gallery without `?gallery`, no console errors.
- **Choices made without Maximilian (asleep).**
  - TDD seams: the pure maths (`src/lib/dots.ts`, `src/lib/dither.ts`) with the mock-up's measured numbers as
    expected values, and the gallery switch. The components were checked with the gallery shots and the
    Playwright run.
  - "Any data length": up to one value per 2 px the dot chart shrinks its dots (mock-up rule from 6 px columns
    up); past that it leaves out the oldest values, the way the mock-up's sparkline crops its oldest bars.
  - Hover / pressed mix the fill towards the text colour, so they lighten in Dark and darken in Light; danger
    always darkens (white ink). Primary and danger text gets more contrast on hover, not less; secondary's
    text-1 drops only from about 14.8 to 13.5:1 in Dark.
  - Everything clickable is a pill (buttons, tabs, chips, link buttons, the search box), as the mock-up's
    pills and theme switch; text fields and the select are 10 px rounded. Icons in parts are grey, the accent
    stays for emphasis.
  - The toast stays themed (raised grey in Dark, white in Light) rather than the chart label's dark style.
  - The old main-area rule `.panel` is now `main.panel`, and the C2 panel is `.panel:where(:not(main))`, so the
    two never mix while App.tsx still calls `<main>` "panel". **For ticket 04:** once `<main>` has its own class,
    the `:where(:not(main))` can go.
  - Added `--r-panel`, `--r-row`, `--gap` to `tokens.css` (the mock-up's names), next to the other radii.
- **For the page tickets.**
  - Home and History still put `TranscriptCard`s in `.day__cards` (7 px gaps). Put them in a `RowList` inside a
    `Panel` with `PanelBody flush` for the mock-up's look; the day label is `.day__label` (now 12 px, 500).
  - Meetings still uses `.day__cards` for its own cards; that container is unchanged.
  - The old `.metric` / `.activity-metric` (Home hero, Stats summary), `BarChart`, `LineChart` and `WaveHero`
    are untouched; tickets 06 and 10 replace them with `StatsRow`, `StatTile`, `DotChart` and `Sparkline`.
  - History's own `.search` box stays in history.css; ticket 08 can swap in `SearchBox`.
- **Not done / not shown.** The "Copied" moment isn't in the gallery shots (it lasts 1.6 s, shorter than the
  tool's settle); the Playwright run checks it. No load-in motion here (ticket 13); `DitherBand` takes a
  `strength` for it. `npm run screens` (old tool, writes into `docs/screenshots/`) was not re-run.
- **Learned.** A 1 px visually hidden table counts as overflow: the tool's full-height growth now only
  measures real scroll containers (`overflow-y: auto|scroll`), which also fixes `--full` on Stats.
  `<kbd>` falls back to monospace unless the font is set, so `.key` and `.kbd` set `--font-sans`.
