# 07: Meetings and the open-meeting view

**What to build:** The Meetings list and the open-meeting view in the C2 style. Claude designs both from SPEC §11 and Home's
shared parts. The view covers the header (title, date, duration, people, Delete), the Notes, Transcript and
Enhanced tabs (including the Short / Medium / Long choice), export, and the quit confirm. Meetings is used
most on the Mac, so readability of long notes and transcripts comes first.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Every existing behaviour still works: recording state, Pause or Stop, note editing, transcript speakers, Enhanced lengths, export to PDF, email and copy, Delete, and the quit confirm.
- [x] Long notes and long transcripts read well at 960×640 in both themes.
- [x] Empty, loading and error states are designed, not left as plain text.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commits `140c007` and `55f7dab` on `worktree-agent-a7f1e35e0f337b33e`.

- **What it looks like now.**
  - **List:** the shared `PageHeader` (title, line, Start meeting notes), then one `Panel` with the day labels inside
    it, like the mock-up's Recent dictations. Each meeting is an agenda line on the shared `.row` styles (hover, focus,
    pressed, hairlines): start time and length in a left column, the title with a status chip (Recording, Paused,
    Interrupted), Claude's one-line summary under it (2 lines max), the shared `Avatars` on the right. A live row shows
    "12 min" so far, not a clock-like "12:02" that read as a second start time.
  - **Open meeting:** fills the window. A header panel on the dither band (the meeting title takes the greeting's
    place, as on Home): round back button, the title (click to rename, wraps to 2 lines), Delete or Pause/Resume + Stop
    on the same frosted pill as Home's hotkey hint, then the date and length (or the Recording/Paused timer, capture note
    and "Catching up…"), then the people with initials (you in the accent, more than 5 shows "+N"). Under it, one panel:
    its head holds the tabs on the left and the open tab's own tools on the right (formatting and "Saved" for My notes,
    Short / Medium / Long for Enhanced, "Click a name to fix it" for Transcript), and its body is the page's only
    scroller. The page itself never scrolls.
  - **Reading first (Mac):** notes, Enhanced and transcript text is 15 px Inter at a 1.7 line height in a centred column
    (680 px; 720 px with the transcript's avatars). Measured reading area: 552 / 500 px at 1200×800 (transcript and
    notes / Enhanced) and **398 / 346 px at 960×640** (the old transcript box was 310 px there). Enhanced keeps the
    model and cost line and Copy, Share or Email, PDF, Word, Regenerate in a bar pinned to the panel's foot, so a long
    note never hides them. Markdown restyled: "In short" in a soft accent box, plain section headings (no bars), hairline
    tables with a quiet header, quotes in grey italics.
  - **Speakers (ticket 03's note).** One accent can't give six speaker colours, so speakers are told apart by an initials
    avatar and the name on every run; only your own lines take the accent, everyone else is neutral, an unknown voice is a
    faint "?". The header's people use the same initials, so a person reads the same in both places. Rules in
    `src/pages/meeting/speakers.ts`. `assignColours` in `meetingText.ts` is no longer used by the page (left in place:
    shared lib, still unit-tested).
  - **States:** list loading (skeleton rows, shown only after 300 ms), list read failed (shared `LoadError`; before, a
    failed read said "No meetings yet"), no meetings (what a meeting gives you, and how long audio and notes are kept,
    checked against `store/meetings.rs`), meeting loading (skeleton the same height as the real header, so nothing
    jumps), meeting read failed (`LoadError` with Try again), meeting gone ("That meeting no longer exists" + Back to
    Meetings), Listening… (accent bars), nothing transcribed, Enhanced: live, no key, none yet, reading the transcript
    (skeleton lines), writing (status in the foot bar), stale (soft lavender: a suggestion, not a problem), error (centred
    with Retry or Open Settings; a bar above the note when an older note exists). Delete now asks in a small popover
    under the button (Escape or a click away closes it, Cancel has focus), so the header doesn't reflow. The quit dialog
    is a C2 panel with a red recording mark.
- **Small behaviour changes (all in this page's files).** A read that fails after the meeting is on screen keeps it on
  screen (before: the whole view became "no longer exists"). The header lists you once even if Teams also lists you. A
  renamed title shows at once instead of flashing the old title until the save returns.
- **Found and fixed: avatar rings stall long transcripts.** `check-pages`' 2,500-line scroll check failed at 92 ms. A/B
  with CSS overrides in fresh browsers (Edge, software raster): any ring on the 28 px circles (inset shadow, border, or
  dashed border) gave an 80 to 120 ms frame on the first fast scroll; a solid fill gave about 20 ms; base build 6 to 53 ms.
  Avatars are now solid `color-mix` fills (initials measure 6.4 to 7.0:1, yours 4.87:1 in Light, 6.99:1 in Dark). The
  remaining ~13 ms one-off frame is the header's dither band being composited (gone without the band; `will-change` and
  `contain` don't help); I kept the band. `check-pages` now reads 6.5 to 6.7 ms. **For ticket 05 / the hill climb:** the
  shared `.avatar` (list rows) also uses an inset ring; fine for a few rows, worth a fill if it's ever used in a long list.
- **Shared parts.** Used as they are: `PageHeader`, `Panel`, `RowList`, `.row`, `Avatars`, `Chip`, `Tabs`, `Button`,
  `IconButton`, `EmptyState`, `LoadError`, `DitherBand`, `.spinner`. Built locally, worth moving into the shared parts:
  - an agenda-style list row (a free left column and a third "detail" line). `ListRow` has a title and one meta line
    only, so `MeetingItem` in `Meetings.tsx` writes the `.row` markup itself.
  - skeleton bars (`.sk` in meetings.css) and the "tools in the panel head" slot (`.mdoc__head` / `.mdoc__tools`,
    filled by each tab through a React portal).
- **For ticket 06 (Home).** `MeetingRow` has no field saying whether Enhanced notes exist, so the mock-up's "Enhanced
  notes ready" / "Transcript only" pill can't be shown without a Rust change to `meeting_list`. Meetings doesn't show it.
- **Shared file touched:** `scripts/unit-tests.mjs`, one import and six tests placed next to the other meeting tests.
- **TDD seams chosen without Maximilian** (asleep): `speakerLook(run, meName)` (name, initials, you / them / unknown,
  low-confidence "unsure", who can be renamed) and `meetingPeople(participants, meName)` (you last, nobody twice), red
  then green one test at a time. Behaviour stays covered by `check-pages.mjs`; a one-off Playwright run (scratchpad, not
  committed) also passed 17 of 17: Delete asks, Escape and click-away close it, confirmed Delete removes the meeting,
  Enter renames at once and Escape cancels, the list shows the new title, each tab's tools land in the panel head, the
  export bar sits outside the scroller, avatars and the accent for you, the page itself never scrolls, the play button
  shows on hover, no console errors.
- **Checks.** `npm run build`: `✓ built`, exit 0. `node scripts/unit-tests.mjs`: 71 PASS, "all unit tests passed".
  `node scripts/check-pages.mjs --no-build`: 181 PASS, "all checks passed" (2,500-line scroll 6.7 ms). `npm run shots`:
  "64 of 64 shots clean" (Mac); `--windows` for the four Meetings pages: "16 of 16 shots clean".
- **Screenshots** (`docs/design/redesign/after-07/`): the 16 Meetings shots from `npm run shots` (list and the
  three tabs, both themes, both sizes) and `pages-sheet.png`; `states/` has 27 states at 960×640 in both themes, with
  `states-sheet-dark.png` and `states-sheet-light.png`. The three failure states (list error, meeting error, meeting
  gone) can't be reached in mock mode: they were shot with a temporary query switch in the code, removed before commit.
- **Not done.** No real-app run (ticket 15 checks the Mac). The many-people "+N" cap isn't shot (the mock's meetings have
  at most four people). Hover shots exist only for a list row.
- **Learned.** Playwright's `clock.install` keeps time flowing until `pauseAt`, so freezing a loading state needs both.
  Percentage side padding (`max(28px, calc((100% - 680px) / 2))`) centres a reading column inside a scroller without a
  wrapper, which keeps the transcript's windowing spacers in the column too.
