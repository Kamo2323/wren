# 01: Screenshot tool

**What to build:** One command that shows every page of the real app's front end with fixed fake data and
saves screenshots for review. It runs the app in its existing browser mock mode, with no Tauri. The data
matches the C2 mock-up's numbers and names (Maximilian, 23,820 words in 30 days, 9h 42m saved, 141 wpm,
9-day streak, busiest at 3 pm, the same four meetings and six dictations), so the app and the mock-up can
be compared side by side. The date is fixed at Wednesday 2 December 2026, 09:30. Every animation shows its
finished state. Mock mode has no meetings or Setup data today, so this ticket adds them, including one open
meeting with notes, a transcript and Enhanced notes.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] One command, documented in the README, builds and shoots everything.
- [ ] Pages covered: Home, Meetings list, the open meeting on each of the Notes, Transcript and Enhanced tabs,
      History, Dictionary, Stats, Settings and Setup.
- [ ] Each page is shot in dark and light at 1200×800 and 960×640. Each shot uses the Mac layout by default,
      and a flag shoots the Windows layout.
- [ ] The fake data and the fixed date are the same on every run, so two runs give the same pixels.
- [ ] Animations are finished in every shot, with no mid-animation frames.
- [ ] The command makes a contact sheet image of all shots, labelled by page, theme and size.
- [ ] The first run (today's look) is saved as the "before" set and committed.
- [ ] The existing screenshot script keeps working, or is replaced with a note saying so.
