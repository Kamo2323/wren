# 06: Home matched to C2

**What to build:** Home looks like the C2 mock-up with stats row D, using real data. From top to bottom:
- The top panel has the date, "Good morning, <name>", today's summary and the hotkey hint, all over the
  dither band.
- Stats row D.
- A Words per day card with only its header (title, "Last 30 days", total) and the dots. A hover label
  shows one day's words.
- Recent meetings.
- Recent dictations. Clicking a dictation copies it. Fix a word and Delete stay on hover.
The waveform hero is gone.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Side by side with the mock-up at 1200×800 and 960×640, dark and light, the layout, spacing, type sizes and colours match. Attach the pairs.
- [x] Every existing Home behaviour still works: copy on click with "Copied", Fix a word, Delete with confirm, and the empty state for a new user.
- [x] Recent meetings opens the meeting when clicked, and "All meetings" opens Meetings.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Branch `worktree-agent-ac34ea8a6bcff31ed`.

- **What's where.** `src/pages/Home.tsx` puts the shared parts together: a `.panel` with `DitherBand` (date,
  "Good morning, <name>", today's line, the hotkey pill) and `StatsRow`; `Panel` + `DotChart` (Words per day,
  header and dots only) beside `Panel` + `RowList`/`ListRow` (Recent meetings); `Panel` + day groups of
  `TranscriptCard`s (Recent dictations). Wording and figures are pure functions in `src/lib/home.ts`
  (unit-tested). Styles: `src/styles/pages/home.css` (classes `home-top*`, `home-hotkey`, `home-row`,
  `home-chart*`, `home-meetings`, `home-day*`). `src/components/WaveHero.tsx` is deleted (Home was its only user).
- **Against the mock-up** (`home.html?noanim=1&bar=0&stats=d`, Mac layout, same clock and data). Measured in Edge,
  24 boxes per combination (panels, band, greeting lines, hotkey, stats row and its parts, chart plot and total,
  meeting row and chip, dictation head, day label, rows, meta, text): every box is identical in all four
  combinations except the hotkey pill (0.3 px narrower, so the greeting column is 0.3 px wider) and the first
  meeting chip (0.1 px, its icon). Pixel difference (> 40/255): 1.34 % dark 1200, 0.70 % dark 960, 1.30 % light 1200,
  0.88 % light 960, all on glyph edges: the bundled Inter draws "Good morning, Maximilian" 2.9 px wider than the
  mock-up's Google Fonts Inter (333.1 vs 336.0 px, both with optical sizes), so letters drift a pixel. Not a
  Home matter; only matters if the fonts are ever re-sourced.
- **Screenshots** (`docs/design/redesign/after-06/`):
  - `home-<theme>-<size>.png` and `-full.png` (the screenshot tool's shots, plus full height), both themes, both sizes.
  - `vs-mockup/mockup-vs-app-<theme>-<size>.png` (mock-up left, app right) and `difference-<theme>-<size>.png`
    (mock-up, app, differing pixels in red).
  - `states/`: new user (dark 1200, light 960 Windows), a live meeting (the "Recording" chip and a long meta line),
    the Windows layout (Ctrl + Win).
- **The mock-up's numbers, from the app's own sums** (no calculation changed):
  - Time saved is `timeSavedMsAll` (9h 42m) with `timeSavedMsWeek` as "2h 18m this week" (Monday to today, as
    Rust counts it). The old hero computed the last 7 days itself (1h 32m); that's gone with the hero.
  - Streak 9, 141 wpm, 3 pm, 23,820 words (sum of the 30 days), 1,160 words today and "about 14 minutes saved"
    (today's words and speaking time at the typing speed) come straight from the C2 data.
  - **"23 dictations": a new field.** `Stats.dictationsToday` (Rust `dictations_today`, summed from
    `hourly_totals` like `dictations_all`, so deleted dictations still count). `?mock=c2` sets 23. Counting History's
    rows would have said 5, and 23 rows today would break History's 12. Test first: the Rust stats test asserted
    `dictations_today == 3` and failed to compile before the field existed.
  - The lead sparkline is minutes saved per day for 14 days from the real daily words and speaking time, so bar
    heights differ from the mock-up's (which uses one speed for every day) by a pixel at most.
- **Shared files touched (kept minimal):** `src-tauri/src/store/stats.rs` (+ the field and its test lines),
  `src/lib/types.ts` (+1 field), `src/lib/mock.ts` (+1 line in each of 3 mock stats), `src/lib/mockC2.ts` (+23),
  `src/App.tsx` (Home loses `theme`, gains `onOpenMeetings`), `src/pages/Meetings.tsx` (+ `showOnMeetings(id | null)`,
  4 lines beside `lastOpen`: Home sets which meeting Meetings shows, then switches page; null shows the list),
  `scripts/unit-tests.mjs` (10 Home tests, after the C2 mock tests), `scripts/check-pages.mjs` (Home checks updated
  for C2, 19 new ones in their own London-clock page after the greeting checks).
- **Choices made without Maximilian (asleep).**
  - Six recent dictations (was 8), four recent meetings, as in the mock-up.
  - Greeting by local time: morning 5 to 12, afternoon 12 to 18, evening otherwise; no name, no comma.
  - Today's line when there's nothing: "Nothing dictated yet today." (quiet day), "Your dictations and the time they
    save show up here." (new user); the minutes clause drops under half a minute.
  - Meeting chips: "Enhanced notes ready" (any notes) or "Transcript only"; "Recording", "Paused" and "Interrupted"
    win. `MeetingRow` has no notes flag, so Home asks `meeting_get` for the four rows it shows, cached per
    id + status + end + preview (new medium notes change the preview) and refreshed on note-done and meeting events.
    A notes flag on `meeting_list` would be cheaper; left alone to keep Rust changes small.
  - Faces on a meeting row leave out the user's own meeting name.
  - New user: the Recent meetings panel shows a plain "No meetings yet" empty state; Recent dictations keeps the old
    "Hold, speak, let go" empty state, now `plain` inside the panel.
  - The top panel keeps the old hero's rise-in on first open (once per session). The real load-in is ticket 13.
  - Proportional digits for the date, today's line (figures stay tabular) and the "2h 18m this week" line, as the
    mock-up draws them; that removed the 3.4 px gap ticket 05 measured on the lead stat.
- **For the shared parts (should move into components.css).**
  - `.row__meta` doesn't wrap: with real data ("Mon 30 Nov, 07:30 · 1 h 11 min" + "Enhanced notes ready") the chip
    ran out of the panel. Home wraps it (`.home-meetings .row__meta { flex-wrap: wrap; row-gap: 6px }`).
  - `.tcard__text` is a `-webkit-box` (for the 3-line clamp), which skips `text-wrap: pretty`, so at 1200 the first
    dictation breaks after "At the moment" where the mock-up breaks after "At the". Same box width (688.9 px).
    Edge 158 has no unprefixed `line-clamp`, so I left it.
  - The mock-up's sparkle icon is its own four-point star; the app uses lucide's Sparkles in the chips.
- **Checks.** `npm run build` ok. `node scripts/unit-tests.mjs`: all passed (10 new Home tests). `cargo test`:
  508 passed, 0 failed. `node scripts/check-pages.mjs --no-build`: 200 passed, 0 failed (19 new: greeting and date,
  today's line, stats row D figures, 30 stacks and the total, hover label "1,580 words / Mon 23 Nov", the four
  chips, six dictations under Today and Yesterday, a meeting row opens that meeting, All meetings opens the list,
  copy shows Copied, Fix a word and Delete show on hover, Fix a word opens, Delete asks then removes, no sideways
  overflow in 4 combinations, the new-user Home). `npm run shots`: 64 of 64 clean (Mac); Home 4 of 4 clean in the
  Windows layout.
- **Not done.** No real-app (Tauri) run: nothing here needs one, but `meeting_get` per recent meeting is only
  exercised in mock mode. Ticket 15's live check should open Home with real meetings once.
