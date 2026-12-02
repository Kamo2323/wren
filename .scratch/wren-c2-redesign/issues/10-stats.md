# 10: Stats

**What to build:** Stats in the C2 style, using Home's parts. It has totals (all time, this week, today), the 30-day daily
dot chart, the hour-of-day chart with the busiest hour, and the words-per-minute trend. Every chart uses
round dots or the C2 sparkline style. No old bar or line charts remain.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Every chart is built from the shared dot chart or sparkline.
- [x] The figures match the fake data, and the busiest hour reads 3 pm.
- [x] The empty state and reduced motion work.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `51c7337` on `worktree-agent-a81372a1acbdc4102`.

- **The page, top to bottom** (`src/pages/Stats.tsx`, `src/styles/pages/stats.css`, all shared parts):
  - `PageHeader` "Stats" with the old line under it.
  - Totals panel: three `StatTile`s, no icons (as the gallery's "Totals" panel). All time 23,820 words,
    "412 dictations · 9h 42m saved". This week 4,210 words with a Monday-to-Sunday `Sparkline` (days still to come
    are off stubs, today in the accent), "Since Monday · 2h 18m saved". Today 1,160 words with the day streak as a
    `DotRow` (a week to a line, 9 of 14 lit, three lines at most), "14m saved · 9-day streak".
  - Words per day: `DotChart`, today in the accent, "Last 30 days" and "23,820 words" in the head, plus the
    7 / 30 day switch as the shared `Tabs` (pill track) with the chart as its tab panel. Header and dots only,
    like Home's card; the old average / days-used line moved into the chart's accessible name.
  - Time of day (last 30 days, as Rust counts it): `DotChart` of words per hour, 3 pm in the accent, "3 pm
    busiest" in the head, and "13% of your words come between 3 pm and 4 pm." under the dots.
  - Speaking speed: `DotChart` per day (follows the 7 / 30 switch), today in the accent, "141 wpm" in the head,
    "On average 2.7× your typing speed of 52 wpm." under the dots. The hover label shows each day's real wpm,
    "Nothing spoken" on a day off.
  - The "Time saved = ..." note at the bottom is kept (check-pages reads it for the typing speed).
- **Choices made without Maximilian (asleep).**
  - Kept the 7 / 30 day switch (current behaviour), as pill tabs. It changes Words per day and Speaking speed;
    the totals are fixed periods now (all time, this week, today) instead of following the switch.
  - Speed trend: stacks counted from zero would all be 86 % to 100 % full (126 to 146 wpm), so the dots count
    from a floor half the spread below the slowest day (115 wpm here). The chart has no axis and the label gives
    the real wpm. The typing-speed reference line of the old line chart became the sentence under the dots.
  - The speed total is `wpmAll` (141, the mock-up's figure). A 30-day weighted average would read 140.
  - This week's sparkline has 7 bars, not a tile's 14, so `.stats-week` in stats.css widens its bars to 4 px
    (3 px gaps) to fill the same space. If other pages want a 7-bar sparkline, that could become a Sparkline size.
  - Empty state: the panels stay, with 0 words, first-run context lines, and each chart's own empty pill; no
    busiest hour, speed total or lines under the dots until there's data.
- **Tests (TDD seams, picked without asking).** `src/lib/statsView.ts`: `weekDays`, `todaySavedMs`, `speedTrend`,
  `hourShare`, `chartDay`, `hourSpan`; 5 tests in `scripts/unit-tests.mjs` with the mock-up's `data.js` as the
  independent source (4,210 this week, about 14 min saved today, the 126 to 146 wpm climb, 3 pm and 13 %,
  "Mon 23 Nov").
- **Checks.** `npm run build` ok. `node scripts/unit-tests.mjs` 70 passed, 0 failed. `npm run shots` 64 of 64 shots
  clean. `node scripts/check-pages.mjs --no-build` 181 PASS, 0 FAIL. A one-off Playwright run (scratchpad, not
  committed) passed 31 of 31: figures, 30 / 24 / 30 stacks with 3 pm and today in the accent, no old chart
  markup, hover labels ("3,064 words / 3 pm to 4 pm", "1,580 words / Mon 23 Nov", "126 wpm", "Nothing spoken"),
  arrow keys on the tabs and in the chart (live region "Tue 1 Dec, 1,180 words"), empty state in both themes and
  sizes, nothing animating with reduced motion, no console errors. `npm run screens` (old tool) also ran clean
  with its Stats steps updated; its `docs/screenshots/` output was not committed.
- **Screenshots** (`docs/design/redesign/after-10/`): from `npm run shots`: `stats-{dark,light}-{1200x800,960x640}.png`
  and `-full.png`. From the one-off run: `stats-empty-{dark,light}-{1200x800,960x640}.png`,
  `stats-reduced-motion-{dark,light}-1200x800.png`, `stats-hover-daily-dark-1200x800.png`,
  `stats-hover-hour-dark-1200x800.png`, `stats-7days-keyboard-dark-1200x800.png`.
- **Files outside Stats' own.** Deleted `src/components/BarChart.tsx` and `LineChart.tsx` (only Stats used
  them; their CSS was in stats.css). New `src/lib/statsView.ts`. Stats-only lines in `scripts/check-pages.mjs` (the
  7 / 30 switch checks now count `.stats-dots--daily .dotchart__col` and click tabs) and `scripts/screens.mjs`
  (selectors). Tests added to `scripts/unit-tests.mjs` (import after chart.ts, tests after the C2 hourly test).
  `src/lib/chart.ts` stays: `dayWpm` is used, `niceTicks` is now used only by its unit tests.
- **For the Home builder (mock data, not edited).** `c2Stats` stores time saved 9h 42m all time and 2h 18m this
  week (the mock-up's figures), but its own words and speeds at 52 wpm give 4h 47m and 51m. Stats shows the stored
  values, as the real app shows Rust's. Today's 14m is computed and agrees with the mock-up's "about 14 minutes".
- **Not done.** No load-in motion (ticket 13). Not run in the real Tauri app (not needed for this ticket).
- **Learned.** The shared `.dotchart__plot` has a 150 px min-height, so a shorter plot (130 px in the 960 rules)
  needs `min-height: 0` on it, as the gallery's short plot does. A Tabs tab panel id must match
  `${idPrefix}-panel-${id}` for its `aria-controls`.
