# 02: Split page styles into one file per page

**What to build:** Prep work for the parallel page tickets. Today most page styles share one large stylesheet,
so seven builders working at once would edit the same file. After this ticket, each page (Home, Meetings
and the open-meeting view, History, Dictionary, Stats, Settings, Setup) owns its own stylesheet. Styles used
by more than one page stay with the shared styles. The look doesn't change at all.

**Blocked by:** 01 (Screenshot tool)

**Status:** done

- [x] Each page has its own stylesheet, and no page's styles live in another page's file.
- [x] The screenshot tool's output is pixel-identical before and after the split, on every page in both themes.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `cd65083` on `worktree-agent-a84cb4061dc9ff5ea`.

- **Which file is whose (for tickets 06 to 12).** Each page ticket edits only its own file in `src/styles/pages/`:
  - 06 Home: `home.css` (waveform hero, section title, recent list)
  - 07 Meetings: `meetings.css` (the list, the open-meeting view and the quit dialog, `.modal*`)
  - 08 History: `history.css` (keep note, search box, day filter, results line, `.day__count`)
  - 09 Dictionary: `dictionary.css`
  - 10 Stats: `stats.css` (summary, chart cards, `BarChart` and `LineChart` styles)
  - 11 Settings: `settings.css` (includes the API key row that used to sit in meetings.css)
  - 12 Setup: `setup.css`
- **Shared styles** stay in `src/styles/components.css` (ticket 05's file): shell, sidebar (now including the
  Meetings nav accent and live dot), buttons, inputs, toggle, chips, tinted icons, `.home-heading` (Home and
  Setup), activity metrics (`.activity-metric`, `.metric*`, `.hero-metric-period`: Home's hero and Stats'
  summary), day groups (`.day*`: Home, History, Meetings), transcript card, empty state, toast, page head,
  banner, tabs (Dictionary and the open meeting), `.is-bad` (Settings, Setup), `.select` (History, Settings),
  level meter (Settings, Setup), spinner (sidebar, Settings, Enhanced). `pages.css` and the old `meetings.css`
  are gone. `tokens.css`, `base.css` and `mock.css` are untouched.
- **Entrance animation.** The `.shell.is-settled :is(...)` rule that stops entrance animations on a revisit
  listed classes from five pages, so every page builder would have edited that one line. It's split: the shared
  file keeps `.empty` and `.tcard`, and each page file starts with its own
  `.shell.is-settled :is(...) { animation: none; }` (same specificity). A page that adds a new
  entrance-animated part adds it there.
- **Load order** (`src/main.tsx`): tokens, base, components, then home, history, dictionary, stats, settings,
  setup, meetings, then mock. Pages come after the shared file, so a page's rule wins a tie with a shared one.
  The page order copies the old files' order, which keeps the cascade exactly as it was.
- **Choice made without Maximilian.** Modifiers of a shared part stay with the part even when one page uses
  them (`.spinner--dark`, `.chip--plain`, `.icon-btn--danger`). `.btn--secondary.btn--danger-outline` and
  `.chip--live` stay with their page (Settings, Meetings), where they were before.
- **How "the look doesn't change" was proved.**
  - `npm run shots -- --compare docs/design/redesign/before`: 40 of 40 identical
    ("every shot matches ...\docs\design\redesign\before").
  - Before the split I shot full-height baselines in both layouts (`--full`, and `--full --windows`), then
    compared after: Mac 80 of 80 identical, Windows 80 of 80 identical. That covers the parts of long pages
    (Settings, Stats, History) below the fold.
  - A cascade check (a one-off postcss script, not committed) compared every declaration before and after:
    2,539 declarations and 13 `@keyframes`, none missing, changed or added. For every pair of rules whose order
    flipped, it looked for pairs that could decide the same property on the same element (same specificity,
    overlapping property, classes the TSX writes together). Four remain, all `.history-day-select` against
    `.select`. Harmless: `.select.history-day-select`, which has higher specificity, sets all four of those
    properties. This also covers hover, focus and other states the screenshots don't show.
  - `node scripts/check-pages.mjs --no-build`: 172 PASS, 0 FAIL. `node scripts/unit-tests.mjs`: 45 PASS.
- **Learned.** Ordering is the trap: `.select { width: 240px }` in the narrow-window block has to come after
  `.select` itself, so the shared narrow-window and reduced-motion rules sit at the end of components.css.
  `.input` against `.input--lg` (Dictionary) and `.input` against `.setup-try__box` (Setup) both rely on the
  page file loading after components.css. Keep page files after the shared one.
- **Not done:** nothing in the ticket left. Page-specific colour tokens (`--hero*`, `--transcript-*`) stay in
  tokens.css, which ticket 03 owns.
- **Screenshots:** `.screens/mac/` (git-ignored, the canonical compare run). The full-height before/after sets
  were in the session scratchpad only.
