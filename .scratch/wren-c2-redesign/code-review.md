# Code review: `redesign/c2-build` vs `main`

- **Diff reviewed:** `git diff main...redesign/c2-build -- src src-tauri scripts`. That is 62 commits and 94 files. Merge-base `dd7ce5a`, tip `e8d665d`.
- **Not reviewed:** design docs, mock-ups and screenshots.
- **How it was done:**
  - The `mattpocock-skills:code-review` skill ran two independent sub-agents:
    - **Standards:** CLAUDE.md, GLOSSARY.md, ADR 0001, RULINGS.md, IMPLEMENTER.md, SPEC §11, plus the Fowler smell list.
    - **Spec:** spec.md, tickets 01–15, and every page on `main` compared with its rebuilt version.
  - I ran a separate correctness pass over:
    - the Rust changes, settings migration, `main_ready` / `main://shown` and the load-in gate
    - the theme cache, the Windows caption colours and the Mac title-bar config
    - the merge seams and leftover dead code.
- **Line numbers** are for the branch versions of the files.
- **Axis tags:**
  - **[C]** correctness pass
  - **[Spec]** spec axis
  - **[Std]** standards axis

Severity:
- **bug:** wrong behaviour a user can hit.
- **risk:** likely trouble, or something not yet proven in the real app.
- **cleanup:** dead, duplicated or misnamed code.

## Checks run (raw)

- `npx tsc --noEmit -p .` printed `tsc exit: 0`.
- `node scripts/unit-tests.mjs`, last lines:

  ```
  PASS  starfield: the real Mac's traffic lights are kept clear wherever ticket 04 reasons they land
  all unit tests passed
  exit: 0
  ```

- `cargo test --lib -- settings caption_tests mac_frame_tests store::stats` printed `test result: ok. 26 passed; 0 failed; 0 ignored; 0 measured; 499 filtered out`.

## Bugs

1. **Avatars show different initials for the same person on different pages.** [C][Std] — bug
   - **Where:** `src/components/ListRow.tsx:96` (`initials`) and `src/pages/meeting/speakers.ts:23` (`initials`).
   - **What's wrong:** these are two separate copies of the initials helper.
     - The ListRow copy takes the first character of each word, whatever it is.
     - The speakers copy takes the first letter or digit and falls back to "?".
   - **Failure scenario:** Teams names a participant "(Guest) Ben".
     - Home's Recent meetings row and the Meetings list row (both use `Avatars` from ListRow) show **"(B"**.
     - The open meeting's header and transcript show **"GB"**.
     - A name starting with a quote mark or an emoji breaks the same way.
   - **Fix:** keep one helper (the speakers.ts one) and import it in ListRow.

2. **The sidebar's Dictionary count is higher than what the Dictionary page lists.** [C][Spec] — bug
   - **Where:** `src/lib/useNavCounts.ts:26`.
   - **What's wrong:** the count is `dictionaryList().length`, the raw number of entries. The Dictionary page's Learned tab merges a learned replacement with its matching word into one row (`src/pages/Dictionary.tsx:50-62`, `learnedRows`). The file's own header says the counts are "the lengths of the lists those pages show".
   - **Failure scenario:**
     1. The user fixes three words in History. Each fix creates a replacement plus a term.
     2. The Learned tab shows 3 rows.
     3. The sidebar counts 6 for them, so it reads 3 more than the sum of the page's tab counts.
   - **Fix:** count with the same `words` / `replacements` / `learnedRows` derivation the page uses. Better, move that derivation into a lib function both can call.

3. **"Is this me?" is worked out three different ways, so the user appears in a meeting's people list on some pages and not others.** [C][Std] — bug
   - **Where:**
     - `src/pages/meeting/speakers.ts:45` (`meetingPeople`, exact match on the name)
     - `src/lib/home.ts:114` (`otherPeople`, ignores case and surrounding spaces)
     - `src/pages/Meetings.tsx:85` (`<Avatars names={m.participants} />`, never removes the user)
   - **Failure scenario:** Teams lists "maximilian haskell" and Settings has "Maximilian Haskell".
     - The open meeting's header shows the user **twice**: once from Teams' name, once as the "me" chip.
     - Home's row hides the user.
     - The Meetings list row shows the user's avatar.
   - **Fix:** use one shared "people other than me" helper everywhere.

## Risks

4. **Home re-reads the whole meeting list every second while a meeting records.** [Spec][C] — risk
   - **Where:** `src/pages/Home.tsx:143`.
   - **What's wrong:** `onMeetingEvent` reloads on every `status` event. Rust sends one every second while recording (`src-tauri/src/meetings/session.rs:45`, `STATUS_EVERY = 1s`, plus the tick at `:918`).
     - Each reload runs `meeting_list`, a query with two subqueries per meeting.
     - `setMeetings` then gets a new array, so Home re-renders once a second for the whole call.
   - **Contrast:** `useNavCounts.ts:42-50` deliberately reloads only when the active meeting changes.
   - **Failure scenario:** a one-hour call with Home open on the Mac means about 3,600 list queries and re-renders, competing with live transcription.
   - **Fix:** reload only when the active meeting's id or status changes, the same way `useNavCounts` does.

5. **Opening the window waits on four full meeting reads.** [Spec][C] — risk
   - **Where:** `src/pages/Home.tsx:44-54` (`withNotes` calls `meetingGet` for each of 4 recent meetings, only to learn `notes.length > 0`) and `:139` (`mainReady` waits for all of it).
   - **What's wrong:** `meetingGet` returns every transcript segment. Rust shows the window when `main_ready` arrives, or after `MAIN_SHOW_FALLBACK_MS = 1500` (`src-tauri/src/constants.rs:197`). Until the page is ready, `html.is-preload` hides the page content.
   - **Failure scenario:** with a few long meetings, a cold start takes noticeably longer. If the reads pass 1.5 s, the window appears as an empty frame, then the load-in starts late.
   - **Fix:** a "has notes" flag on `MeetingRow` from `meeting_list`, which is a small Rust change. The builder flagged this in ticket 06 and left it.

6. **The Mac half of the frame has never run on a Mac.** [Spec] — risk
   - **Where:**
     - `src-tauri/tauri.conf.json:24-26` (`titleBarStyle: Overlay`, `hiddenTitle`, `trafficLightPosition {18, 22}`)
     - `src/components/Sidebar.tsx:172` (drag strip)
     - `src/App.tsx:347` (`data-tauri-drag-region="deep"` on the top strip)
     - `src/lib/starfield.ts:32` (`MAC_LIGHTS` keep-out box)
   - **What's unproven:** the box is "reasoned" from ticket 04, not measured. Ticket 15's Mac half is still open. The ticket 04 Snap Layouts screenshot (Windows) is still unchecked.
   - **What the tests do and don't cover:** they check the config values and that `"deep"` is supported by Tauri 2.12.5's `drag.js`. They can't show where macOS actually draws the traffic lights, or whether the overlay title bar covers the sidebar logo or the theme switch.
   - **Why it matters:** Meetings is used mostly on the Mac.
   - **Failure scenario:** the traffic lights overlap the logo row, or the drag strip misses, on the real Mac build.
   - **Fix:** run ticket 15's Mac checklist before release.

7. **Stats no longer shows the daily average or the typing-speed reference.** [Spec] — risk
   - **Where:** `src/pages/Stats.tsx:73-104` and `:149-185`.
   - **What `main` showed:** a visible "Average N words · x/y days" note plus an average line on the daily chart (`main:src/pages/Stats.tsx:135-144`), and a "Typing 52" reference line on the speed chart (`main:src/pages/Stats.tsx:251`).
   - **What the branch shows:** the average survives only in the chart's screen-reader label. The typing speed became a sentence under the dots.
   - **Status:** ticket 10 records this as deliberate ("dot charts only"). It still conflicts with spec.md's "Keep every current behaviour of a page".
   - **Failure scenario:** a user who checked their daily average on Stats can't find it any more.
   - **Fix:** either confirm the removal, or put the average note back as plain text above the dots (no chart work needed).

8. **Behaviour changes no ticket asked for, plus edits in another ticket's files.** [Spec] — risk (needs a yes or no)
   - **Rule:** spec.md says "Only the look changes, unless a ticket says otherwise".
   - **Behaviour changes no ticket asked for:**
     - Meeting Delete is now a popover that closes on Escape or a click outside (`src/pages/meeting/MeetingHeader.tsx:102-117`).
     - A failed re-read keeps the meeting on screen (`src/pages/meeting/MeetingView.tsx:81-86`).
     - The Dictionary add form highlights the row that already matches (`src/pages/Dictionary.tsx:66-72`).
     - The Settings index marks the section being read (`src/pages/Settings.tsx:171`).
     - The theme switch cross-fades the colours (`src/App.tsx:80`).
     - Home shows 6 recent dictations instead of 8 (`src/pages/Home.tsx:30`). This one matches the mock-up.
   - **Edits outside the ticket's own files:** ticket 06 (Home) edited `src/App.tsx` and `src/pages/Meetings.tsx` (`showOnMeetings`). That breaks "Don't touch another page's files" and "Don't edit … window frame". It caused no conflict, but it is the kind of merge seam the rule exists to prevent.
   - **Failure scenario:** none is a crash. Each is a behaviour the user didn't sign off.

9. **Users who chose "System" may see Dark briefly on their first launch after the upgrade.** [C] — risk (low)
   - **Where:** `src/lib/theme.ts:36-38` and `index.html:13-19`.
   - **What changed:** on `main`, "System" was cached by *removing* `wren.theme`. The new code reads a missing key as Dark.
   - **Failure scenario:** an existing user with System on a light OS has no key.
     1. On the first launch after updating, the pre-paint, the first React state and `setWindowTheme("dark")` (`src/App.tsx:144`) all go Dark.
     2. Then `getSettings` resolves to System and flips everything back to Light. From then on "system" is cached and the problem is gone.
     3. The window normally shows only after Home's data, so this is usually invisible. If `get_settings` is slow or fails, the user stays on Dark for that run.
   - **Fix:** a one-off migration, for example treating a missing key as "unknown" and holding the theme until settings arrive. Or accept it as a one-time blip.

10. **On Windows, part of the starfield sits under the native title bar.** [Spec] — risk (low)
    - **Where:** `src/components/Starfield.tsx`, `src/styles/starfield.css`.
    - **What's wrong:** ticket 14 asks for the patch to "also run behind the title area" on Windows. The native caption can't show page content, so the top of the patch is cut off and fades in over the page's top 16 px.
    - **Status:** documented as partial in ticket 14's comments.
    - **Failure scenario:** with Starfield on, a Windows user sees a sky cut off at the top edge, unlike the mock-up.

## Cleanups

11. **Mock data and mock CSS ship in the production bundle.** [Std] — cleanup
    - **Where:** `src/lib/api.ts:27` and `src/lib/meetings.ts:6` import `src/lib/mockC2.ts` (487 lines of sample data); `src/main.tsx:19` always loads `src/styles/mock.css`.
    - **Context:** this follows the existing `mock.ts` pattern, and the gallery is correctly lazy-loaded and skipped inside Tauri.
    - **Effect:** bundle weight only. The data can't show inside Tauri.
    - **Fix:** a dynamic `import()` behind `!inTauri`, or a build-time flag.

12. **Rules for deleted parts are still in `src/styles/components.css`.** [Std] — cleanup
    - **Where:** no `.tsx` uses these classes any more:
      - `.page__lede` :21
      - `.segments` :43 and `.segments__btn` :54
      - `.tinted-icon` :416
      - `.home-heading` :428
      - `.activity-metric`, `.metric-label`, `.metric`, `.metric__part` and `.hero-metric-period` :433-495
      - `.day__cards` :511
    - **Source:** the old Home hero, WaveHero, and the old Stats page.
    - **Checked clean:** there are no leftover `BarChart`, `LineChart`, `WaveHero` or `.shell.is-settled` references anywhere in `src/` or `scripts/`, and every `var(--…)` used in `src/` is defined.

13. **Dead or test-only helpers.** [Std][C] — cleanup
    - `src/lib/format.ts:16` `formatSaved` and `:42` `formatSavedText` have no callers left.
    - `src/lib/chart.ts:7` `niceTicks` is used only by `scripts/unit-tests.mjs`, since BarChart and LineChart went. `dayWpm` in the same file is still used.
    - `src/lib/home.ts:49` `savedParts` is used only by the unit tests.
    - The `strength` prop on `src/components/DitherBand.tsx:13` is never passed by any caller.
    - `src/lib/theme.ts:40` `themeCacheValue` just returns its argument.

14. **Helpers that pages built in parallel each wrote their own copy of.** [Std] — cleanup
    - `chartDay`: `src/lib/home.ts:101` and `src/lib/statsView.ts:53`. The date parsing is repeated again at `statsView.ts:7`.
    - "N word / N words": `src/lib/home.ts:16`, `src/lib/history.ts:27`, `src/pages/Stats.tsx:21`.
    - The hotkey is drawn two ways: `KeyChord` (`src/components/Chip.tsx:34`) and `ChordKeys` (`src/components/Empty.tsx:7`). The `isMac ? ["fn","Control"] : ["Ctrl","Win"]` choice is repeated at `src/pages/Home.tsx:192` and `src/pages/Setup.tsx:92`. One hotkey change would need three edits.
    - Four "ms → h/m" cascades: `src/lib/format.ts:16`, `:31` and `src/lib/home.ts:49`, `:71`.
    - The History limit: `HISTORY_ALL = 5000` (`src/lib/useNavCounts.ts:10`) copies `ALL_LIMIT` (`src/pages/History.tsx:21`), and a comment says the two must match. Export one constant.
    - In `scripts/`: `settle` (`scripts/live-walk.mjs:53`, `scripts/shots.mjs:221`), `wait` three times and `opt` twice, although `scripts/lib/` exists for shared helpers.

15. **The sidebar counts fetch whole lists just to count them.** [C][Spec] — cleanup
    - **Where:** `src/lib/useNavCounts.ts:26`.
    - **What's wrong:** on every page switch, window focus, history change and in-window data change, it pulls the full meeting list, up to 5,000 transcriptions with their text, and the whole dictionary, then takes `.length`.
    - **Why it's only a cleanup:** dictations are kept for 72 h (`RETENTION_HOURS`), so the payload stays small. A `nav_counts` command would be cleaner, and would also fix #2 if it counts what the pages show.

16. **The Starfield is also called "sky" in the code.** [Std] — cleanup (hard rule, low impact)
    - **Where:** `src/components/Starfield.tsx:9` (`interface Sky`) and `:82` (`className="sky"`); `src/lib/starfield.ts:7` (`SkyBox`) and `:47` (`skyStars`).
    - **Rule broken:** GLOSSARY.md's "one name per thing", which IMPLEMENTER.md tells builders to follow.

17. **`"dark" | "light"` is spelled out again in several places.** [Std] — cleanup
    - **Where:** `src/App.tsx:315`, `src/components/DitherBand.tsx:9`, `src/lib/dither.ts:15` and `:71`, `src/lib/api.ts:148`.
    - **Fix:** use the existing `ResolvedTheme` type (`src/lib/theme.ts:5`).

18. **Lock race in `scripts/live-check.ps1`.** [C] — cleanup
    - **Where:** `scripts/live-check.ps1:65-66`.
    - **What's wrong:** the script checks `Test-Path $lock` and then calls `New-Item`, and `New-Item` runs outside the `try`.
    - **Failure scenario:** two builders pass the check together. The second `New-Item` throws, so that script dies without its `finally`. No harm comes of it, because the installed Wren hasn't been stopped yet at that point.
    - **Fix:** make `New-Item -ErrorAction Stop` itself the lock, inside a retry loop.

## Checked and fine

- **Settings migration** (`src-tauri/src/settings.rs:108-112`, `:135-136`):
  - A new install starts on Dark.
  - Files saved before the theme setting existed keep "follow the system".
  - A saved `null` stays as System.
  - `starfield` is off on new installs and upgrades.
  - All of this is covered by tests, which pass.
- **`main_ready` → bool plus `main://shown`** (`src-tauri/src/commands.rs:407-410`, `src-tauri/src/tray.rs:131,143,147-150`, `src/lib/loadIn.ts:81-101`):
  - The gate starts the load-in in either order.
  - It covers the 1.5 s fallback show, a hidden start (`--hidden`) followed by the tray, and reopening the window (no replay).
- **Windows caption colours:** `caption_colours` is tested against `tokens.css` in both themes.
- **Popup:** it always uses the dark token list, as intended.
- **Drag permission:** the capability `core:window:allow-start-dragging` is present and tested.
- **Theme saves:** the top theme switch and the Settings page don't overwrite each other's saves (`src/pages/Settings.tsx:1109-1113`).
- **Kept behaviour:** History's Ctrl+F and `/` shortcuts, every Settings row, Setup's states, and all meeting and dictionary Tauri calls, compared with `main`.

## Summary per axis

- **Standards:** about 12 findings. Worst: the duplicated helpers that already behave differently (initials, "me" detection; #1, #3).
- **Spec:** about 10 findings. Worst: Home polling the meeting list every second while recording (#4), and the Mac frame untested on a Mac (#6).
- **Correctness pass:** it confirmed #1–#5 and added #9 and #18. It found no crash-level bugs in the Rust, settings, load-in or theme paths.
- **Totals:** 3 bugs, 7 risks, 8 cleanups.

## Fixes (implementer)

Done 2026-12-02 on branch `worktree-agent-a2b655c7be74cdaca`, from `redesign/c2-build` at `73d9605` (8 fix
commits, `ea5d22b`..`5205422`, then this note). Failing tests were written first for the initials helper, the
"is this me?" helper, the Dictionary count, the polling filter, `has_notes` / `nav_counts` (Rust), the theme
cache, the time-saved phrase and the reference-line maths.

### One line per finding

1. **Initials: fixed.** One `initials()` in `src/lib/people.ts`; ListRow's copy is gone, and a unit test fails
   if any other file defines one. "(Guest) Ben" reads "GB" on Home, the Meetings list and the open meeting.
2. **Dictionary count: fixed.** The page's Words / Replacements / Learned derivation moved to
   `src/lib/dictionary.ts` (`dictionaryShown`); the sidebar counts its rows. The C2 mock gained three hand-added
   words, so the page still lists the mock-up's 38 (41 entries, 3 learned pairs merged).
3. **"Is this me?": fixed.** One `isMe()` / `otherPeople()` in `src/lib/people.ts` (ignores case and surrounding
   spaces, each name once), used by Home, the Meetings list (which now leaves the user out; App passes
   `userName`) and the open meeting's header.
4. **Home polling: fixed.** `src/lib/activeMeeting.ts` `whenActiveMeetingChanges` reloads only when a meeting
   starts, pauses, resumes or ends (test: an hour of 1 s ticks → 4 reloads). Home and `useNavCounts` share it.
5. **Four meeting reads before the window shows: fixed.** `meeting_list` / `meeting_get` return `has_notes`
   (Rust, `EXISTS` on `meeting_notes`, tested); Home's `withNotes` / `meetingGet` calls are gone.
6. **Mac frame never run on a Mac: not fixed.** Nothing in the code is clearly wrong; where macOS draws the
   traffic lights and whether the strip drags can only be seen on a Mac. Ticket 15's Mac half still needs
   Maximilian at his Mac.
7. **Stats average and typing speed: fixed.** DotChart takes a `reference` (a dashed grey line with a short
   label, placed by `dotReference` in `src/lib/dots.ts`). Words per day draws "Average" and says under the dots
   "794 words a day on average. You dictated on 26 of the last 30 days." Speaking speed draws "Typing N" on the
   same scale when it falls inside the chart; with the C2 data it doesn't (typing 52 is below the chart's floor
   of about 115 wpm, which keeps the trend readable), and the existing line under the chart says how the two
   compare. No locked decision is broken: DECISIONS' "header and dots only" is Home's Words per day card, and
   SPEC §11 only asks for round dot charts.
8. **Unrequested behaviour changes: partly fixed.** Home no longer imports from the Meetings page
   (`src/lib/meetingNav.ts`). The six behaviour changes are kept, since none removes a behaviour; **they need
   Maximilian's yes or no** (listed under "For Maximilian" below).
9. **System users flashed Dark: fixed (Windows build only, not run live).** Nothing cached is now "unknown"
   (`cachedThemeChoice` → null). The pre-paint still guesses a new install's Dark, but App never caches the guess
   or sends it to the native title bar (Rust coloured that from the saved settings at startup), and `mainReady`
   waits for the settings (`showMainAfter`), so the window opens in the saved theme.
10. **Starfield under the Windows title bar: not fixed.** Running the patch behind the title area needs the page
    to draw in the title bar, which DECISIONS §8 rules out (native Windows frame, keeps Snap Layouts). The
    current fade over the page's top 16 px stays: `after-fixes/windows/starfield-on-home-dark-1200x800.png`.
11. **Mock data in the bundle: fixed.** `mock.ts`, `mockC2.ts` and `mock.css` load with a top-level
    `await import()` only outside Tauri. Main chunk 703 kB → 648 kB. Loaded with a stand-in
    `__TAURI_INTERNALS__`, the page fetches none of the mock chunks. (meetings.ts keeps its own small inline mock,
    as on main.)
12. **Dead CSS: fixed.** All the listed rules are gone from `components.css`.
13. **Dead helpers: fixed.** `formatSaved`, `formatSavedText`, `niceTicks` (and its tests), `savedParts`
    (tests moved onto `savedCountParts`), DitherBand's `strength` prop and `themeCacheValue` are gone.
14. **Copies: fixed.** One each of `chartDay` + date parsing (`format.ts`), `plural`, the time-saved breakdown
    (`format.ts savedUnits`: the copies had drifted, 1,234h vs 1234h), the dictation keys (`Chip.tsx
    dictationKeys`, used by KeyChord hints and ChordKeys), `HISTORY_ALL` (`lib/history.ts`), and the scripts'
    `wait` / `settle` / argument helpers (`scripts/lib/util.mjs`). KeyChord and ChordKeys both stay: one is the
    small inline hint, the other the big empty-state keycaps.
15. **Counts fetched whole lists: fixed.** Rust `nav_counts` counts meetings and dictations (tested against
    `meeting_list` / `recent`). The Dictionary count still reads the list, because it must merge learned pairs
    like the page does (#2).
16. **"Sky": fixed.** `StarfieldBox`, `starfieldStars`, `.starfield`, `LOAD_IN.starfield`. The `--sky-a` /
    `--sky-b` tokens keep the locked mock-up's names, because a test checks tokens.css against it.
17. **`"dark" | "light"`: fixed.** `ResolvedTheme` everywhere.
18. **Lock race: fixed.** `scripts/lib/live-lock.ps1` `Enter-LiveLock` takes the lock with `cmd /c mkdir`
    (atomic); live-check.ps1 and live-load-in.ps1 (same race) both use it. Two jobs racing on a scratch lock: one
    took it at once, the other only after it was released.

### Ticket 15's list (items 1, 3, 4)

1. **Arrow scrollbars in Transcript / Enhanced: fixed in code, not seen in the real app.** `.mdoc__scroll` no
   longer sets `scrollbar-width` / `scrollbar-color`, so base.css's pill applies (computed `scrollbar-width` is
   now `auto`). A unit test keeps every stylesheet free of both. Headless Edge hides scrollbars, so the bar
   itself needs the next live check.
3. **Page name twice: fixed** with the suggested approach. While a page's own title is on screen the strip
   leaves the name out (`PageHeader`'s `usePageTitleRef`, an IntersectionObserver on the scroll area); once the
   title scrolls away the name fades in (160 ms, none with reduced motion). It hides at once, so a new page's
   name never fades out on arrival. Home keeps "Home", Setup's heading counts as its title, and an open meeting's
   strip says "Meetings" over the meeting's own title. Why this over the alternatives: removing the strip names
   loses the page name on long scrolled pages, and removing the big headings loses their descriptions and
   actions. check-pages covers all of it.
4. **"saved." alone at 960: fixed.** "about 14 minutes saved." is one unbreakable phrase (`Phrase.keep`), so the
   line breaks at the comma: `after-fixes/windows/home-light-960x640.png`.

### Checks (raw, last lines)

- `npm run build`: `✓ built in 960ms` (exit 0; the `__dirname` config warning and the 500 kB chunk warning were
  already there).
- `node scripts/unit-tests.mjs`: 109 PASS, 0 FAIL, `all unit tests passed`, exit 0.
- `node scripts/check-pages.mjs --no-build`: 228 PASS, 0 FAIL, `all checks passed`, exit 0.
- `cargo test` (src-tauri, shared target): `test result: ok. 512 passed; 0 failed; 16 ignored`.
- `npm run shots`: `64 of 64 shots clean` (Mac layout) and `64 of 64 shots clean` (`--windows`). Looked at every
  page in both themes. Kept in `docs/design/redesign/after-fixes/` (Windows page shots and contact sheet, Mac
  contact sheet, Windows starfield).

### Not verified

- The real app (no live run): the Windows scrollbar (ticket 15 #1), the theme hold on a first launch after
  updating (#9), and `scripts/live-walk.mjs`, whose `settle` now comes from `scripts/lib/util.mjs`.
- Anything on a Mac (#6).

### For Maximilian

- **Six behaviour changes nobody asked for (#8), kept:** Meeting Delete is a popover that closes on Escape or a
  click outside; a failed re-read keeps the meeting on screen; the Dictionary add form highlights the row that
  already matches; the Settings index marks the section being read; the theme switch cross-fades; Home shows 6
  recent dictations instead of 8 (as the mock-up does). Yes or no to each.
- Still his from ticket 15: item 2 (the maximised content cap) and item 5 (red and amber against gate G2).
