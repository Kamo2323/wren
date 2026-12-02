# 01: Screenshot tool

**What to build:** One command that shows every page of the real app's front end with fixed fake data and
saves screenshots for review. It runs the app in its existing browser mock mode, with no Tauri. The data
matches the C2 mock-up's numbers and names (Maximilian, 23,820 words in 30 days, 9h 42m saved, 141 wpm,
9-day streak, busiest at 3 pm, the same four meetings and six dictations), so the app and the mock-up can
be compared side by side. The date is fixed at Wednesday 2 December 2026, 09:30. Every animation shows its
finished state. Mock mode has no meetings or Setup data today, so this ticket adds them, including one open
meeting with notes, a transcript and Enhanced notes.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] One command, documented in the README, builds and shoots everything.
- [x] Pages covered: Home, Meetings list, the open meeting on each of the Notes, Transcript and Enhanced tabs,
      History, Dictionary, Stats, Settings and Setup.
- [x] Each page is shot in dark and light at 1200×800 and 960×640. Each shot uses the Mac layout by default,
      and a flag shoots the Windows layout.
- [x] The fake data and the fixed date are the same on every run, so two runs give the same pixels.
- [x] Animations are finished in every shot, with no mid-animation frames.
- [x] The command makes a contact sheet image of all shots, labelled by page, theme and size.
- [x] The first run (today's look) is saved as the "before" set and committed.
- [x] The existing screenshot script keeps working, or is replaced with a note saying so.

## Comments

**Done (2026-12-02).** `npm run shots` (`scripts/shots.mjs`, README "Screenshots of every page").

- **How to use it (for page tickets and the hill climb).**
  - `npm run shots` builds, then shoots into `.screens/mac/` (git-ignored). About 40 s for all 40 shots.
  - `--pages home,stats` shoots only some pages. Ids: `home`, `meetings`, `meeting-notes`,
    `meeting-transcript`, `meeting-enhanced`, `history`, `dictionary`, `stats`, `settings`, `setup`.
  - `--out <dir>` picks the folder, `--windows` shoots the Windows layout (default folder `.screens/windows/`),
    `--no-build` reuses `dist/`.
  - `--compare <dir>` diffs pixel by pixel against an earlier run, writes `<out>/diff/<name>.png` and exits 1
    if anything changed. Use it for ticket 02 (split must be pixel-identical) and ticket 13 (output unchanged).
  - Output: `<page>-<theme>-<size>.png`, `contact-sheet.png` (every shot, labelled), `sheet-dark.png`,
    `sheet-light.png`, `sheet-1200.png`, `sheet-960.png` (the names HILLCLIMB.md uses) and `shots.json`.
  - Exit code 1 on any console error, page error, failed request, a page that never settles, or a meeting tab
    that doesn't open. Each problem is printed with the shot's name.
- **Data.** `?mock=c2` switches the browser mock to `src/lib/mockC2.ts`, with the C2 mock-up's names and
  numbers from `directions/shared/data.js`: Maximilian; 23,820 words over 3 Nov to 2 Dec; 9h 42m saved,
  2h 18m this week; 141 wpm; 9-day streak; busiest hour 3 pm; the four meetings; the six recent dictations
  first in History (12 in all, the nav count); 38 dictionary entries (the nav count); version 0.1.14.
  "Weekly sync with Sarah" has My notes, a 16-line transcript (Sarah Lee, Tom Ng, Maximilian) and Medium
  Enhanced notes. Setup is shot with the existing `?setup=needed` mock (mock mode already had Setup and
  meetings data; the ticket text was out of date). Seven unit tests in `scripts/unit-tests.mjs` check the
  data against `data.js` itself.
- **Choice: a separate data set, not a replacement.** `scripts/check-pages.mjs` (172 checks) and
  `scripts/screens.mjs` depend on the everyday mock data ("Sarah Jones", "Supplier call", the example.com link),
  so that data stays the default and C2's sits beside it. Both scripts were run after the change: check-pages
  passed 172/172 and screens.mjs wrote its 84 shots.
- **Fixed date.** Playwright fixes the page clock at Wed 2 Dec 2026, 09:30, Europe/London, locale en-GB. Mock
  times are offsets from "now", so they land on the mock-up's "3 min ago", "Yesterday, 18:40", "Mon 30 Nov, 19:15".
- **Same pixels: what it took (learned the hard way).** Waiting for animations wasn't enough. Three causes:
  1. Panels that faded in stay on a compositor layer, whose rasterising varied between runs (up to 12 % of
     the pixels on Setup and Meetings). Fix: before each shot, write every finished animation's end state into
     the element's style and drop the animation (`commitStyles` + `cancel`). The look doesn't change.
  2. Home's wave canvas is drawn at its measured size while the hero card is still animating, so it varied by
     a few pixels. Fix: the tool re-observes every ResizeObserver target after the freeze so measured drawings
     redraw at the final layout. Ticket 06's dither band and dot chart get the same treatment for free.
  3. Edge runs with `--disable-gpu --disable-skia-runtime-opts --disable-partial-raster`.
  Result: three full runs and the committed "before" set compare identical, 40 of 40.
- **Mac traffic lights.** In mock mode on the Mac layout the sidebar draws stand-in traffic lights at
  top 18 px, left 18 px (as in the C2 mock-up) and moves its content down to `padding-top: 48px`
  (`src/styles/mock.css`, `.sidebar--mock-mac`, rendered by `Sidebar.tsx` only when `!inTauri`). **For ticket 04:**
  when the real Mac title bar becomes transparent, give the sidebar its own Mac top padding and the native
  traffic-light position, then make the mock stand-ins match it (or drop the mock padding rule).
  No stand-in Windows title bar is drawn: on Windows the native frame sits outside the web page.
- **Before set:** `docs/design/redesign/before/` (40 shots, 5 sheets, `shots.json`, 12 MB).
- **Gaps the page builders should know about** (the mock-up's own numbers disagree with each other):
  - Home's "Time saved" tile today computes the last 7 days from the daily words: 1h 32m, not the mock-up's
    "2h 18m this week". Stats computes 4h 47m for 30 days, not 9h 42m. Both are what the mock-up's own
    `words30` gives at 52 wpm typing. `timeSavedMsAll` / `timeSavedMsWeek` do carry 9h 42m and 2h 18m.
  - The mock-up's streak is 9 days, but its `words30` has 10 active days in a row. The data says 9.
  - The mock-up's word counts for four of the six dictations don't match their text. The data uses the mock-up's
    counts (32, 12, 55, 21, 47, 38) because they're on screen.
  - The mock-up's "23 dictations so far today" has no field in `Stats` (Rust has none). Ticket 06 needs one if it
    keeps that line.
  - "Weekly sync with Sarah" starts at 09:30, the same minute as the fixed clock, as in the mock-up.
  - Notion has no bundled app icon, so its dictation shows the generic icon.
- **Not done:** no shots of interaction states (hover, copied, fix a word) or the popup. `npm run screens`
  still covers those with the everyday data.
- **TDD seams chosen without Maximilian** (he was asleep): the public functions of `mockC2.ts`, checked
  against `data.js`; the tool itself is checked end to end by repeat runs with `--compare`.
