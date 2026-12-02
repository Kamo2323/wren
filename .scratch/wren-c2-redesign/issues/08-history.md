# 08: History

**What to build:** History in the C2 style. It has the search box, the last 3 days grouped by day, the same dictation rows as
Home with audio playback, and the "Deleted after 3 days" note.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Search, the day groups, copy on click, audio playback, Fix a word and Delete all still work.
- [x] The no-results, empty and load-error states are designed in both themes.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `45e1cae` on `worktree-agent-af53c14f966327b96`.

- **What the page is now.** `PageHeader` (title, the "kept on this Mac for 3 days" line, and a plain `Chip` with a
  clock: "Deleted after 3 days"), then the `SearchBox` with the day filter beside it, the results line
  ("12 dictations · 326 words", or "2 matches for “settings”"), then **one `Panel` per day**: title "Today", note
  "5 dictations · 167 words" (or "1 match" while searching), and a `PanelBody flush` > `RowList` of the same
  `TranscriptCard` rows as Home. The empty, no-results and load-error states are the shared `EmptyState` /
  `LoadError` panels. `history.css` only places the parts: the old `.search*`, `.keep-note`, `.day__count`,
  `.results-line`, `.history-controls` rules are gone (nothing else used them).
- **Logic moved to `src/lib/history.ts`** (TDD, red then green, three tests in `scripts/unit-tests.mjs`):
  `historyDays` (the filter's choices, newest first, each once), `rowsOnDay` (the filter), `daySummary` (the day
  panel's note). Expected values are literal rows at fixed times, not the mock data.
- **Choices made without Maximilian (asleep).**
  - One panel per day, not one panel with day labels inside like Home's Recent dictations. History is the whole
    list, so each day gets a panel head with its count and words (this replaces the old `.day__count` badge).
  - `PageHeader` keeps the title "History" although the frame's top strip also names the page. It's the part
    ticket 05 built for every page's header; if the hill climb finds the title doubled, drop it on all pages together.
  - The day filter stays a native `<select>`: keyboard and screen-reader behaviour for free, and a fixed width, so
    the search box doesn't change size while you type. I tried segmented `Tabs` on paper and rejected them: the days
    on offer follow the search results, so the tabs (and the search box beside them) would reflow on every keystroke.
    In `history.css` it is 36 px tall and a pill, to sit beside the pill search box; the shared `.select` stays
    10 px rounded everywhere else.
  - The keep note is a plain grey chip (it was lavender text): the accent stays for emphasis (marks, Copied).
  - "Click a card to copy it" became "Click one to copy it" (the mock-up's words; the rows aren't cards any more).
  - Clearing the search with × now also stops a playing recording, as typing already did (`SearchBox` reports both
    through one `onChange`).
- **Shared files touched (minimal, selectors only).** `scripts/check-pages.mjs`: `.search__input` →
  `.searchbox__input`, `.search__kbd` → `.searchbox__kbd`, and the "View history opens History" check reads
  `.page--history .page-header__title` instead of `.page__title`. `scripts/screens.mjs`: two `.search__input` →
  `.searchbox__input`. `scripts/unit-tests.mjs`: one import line and three tests at the end. No shared part, token,
  frame file or `mockC2.ts` changed.
- **Checks.** `npm run build` ok. `node scripts/unit-tests.mjs`: 68 passed. `node scripts/check-pages.mjs --no-build`:
  181 PASS, 0 FAIL. `npm run shots`: 64 of 64 clean (Mac); `--windows --pages history`: 4 of 4 clean. A one-off
  Playwright run (scratchpad, not committed) passed 18 of 18 with no console errors: 12 rows in 3 panels titled
  Today / Yesterday / Mon 30 Nov, day notes, Ctrl+F and "/" focus, search narrows and marks, results line, notes
  count matches, Escape and × clear (focus kept), day filter shows one panel, no-results Clear search, click copies,
  Delete with confirm (and the day note follows), Fix a word, Windows "Ctrl F" and "this PC".
- **Contrast.** Only existing tokens: the results line and panel notes are `--text-3` (lowest 4.92:1, ticket 03's
  measurements), titles `--text-1`, the chip and query `--text-2`.
- **Screenshots** (`docs/design/redesign/after-08/`):
  - From `npm run shots`: `history-{dark,light}-{1200x800,960x640}.png`, and `windows/` (same four, Windows layout).
  - States, same clock and data (`states/`): `history-search-*`, `history-noresults-*`, `history-empty-*`
    (`?mock=empty`), `history-error-*` (`?fail=1`), `history-hover-*`, `history-fix-*` (all four theme × size),
    `history-full-{dark,light}-1200x800.png` (full height), `history-copied-dark-1200x800.png`,
    `history-windows-dark-1200x800.png`.
- **Not done / not verified.**
  - **Audio playback wasn't played.** The browser mock has no recordings (`historyAudioIds` returns `[]` outside
    Tauri), so the play button never shows there. History's wiring (`historyAudioIds` after each load, `hasAudio`,
    `playingId`, `onPlayToggle`) is unchanged and the player is the shared `TranscriptCard`'s. Ticket 15's live
    check should play one recording on History.
  - The states aren't in `npm run shots`. Worth adding `history-search`, `history-empty` (`?mock=empty`) and
    `history-error` (`?fail=1`) to its `PAGES` so the hill climb sees them; I left `shots.mjs` alone so the parallel
    page tickets don't clash in that list.
- **For the shared parts (suggestions, not done).** Inside a day panel a row still says "Yesterday, 18:40", which
  repeats the panel title: `TranscriptCard` could take a prop to show only the time. `LoadError` has no `plain`
  variant for use inside a panel (not needed here).
- **Learned.** `src/lib/history.ts` imports `./format.ts` with the extension so Node can load it in the unit tests
  (no lib module did this before); Vite's output is identical either way (same chunk hashes). "/" only jumps to the
  search box when you aren't typing, so a test has to blur the box first.
