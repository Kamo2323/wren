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

**Status:** ready-for-agent

- [ ] Side by side with the mock-up at 1200×800 and 960×640, dark and light, the layout, spacing, type sizes and colours match. Attach the pairs.
- [ ] Every existing Home behaviour still works: copy on click with "Copied", Fix a word, Delete with confirm, and the empty state for a new user.
- [ ] Recent meetings opens the meeting when clicked, and "All meetings" opens Meetings.
- [ ] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [ ] `npm run build` passes.
