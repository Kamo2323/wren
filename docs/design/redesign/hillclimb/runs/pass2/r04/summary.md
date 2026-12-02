# Pass 2, round r04: scores

Seats that scored: claude, gemini, gpt.

Round average: **9.27**, last kept 9.08, so **kept**.

Each seat's average: claude 9.13, gemini 9.42, gpt 9.24.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 9.10 | 9.20 | 9.10 | 9.43 | 9.13 | 9.20 | 9.43 | 9.37 |
| meeting-notes | 9.17 | 9.27 | 9.37 | 9.23 | 9.37 | 9.17 | 9.47 | 9.33 |
| meeting-transcript | 9.20 | 9.10 | 9.37 | 9.23 | 9.23 | 9.07 | 9.30 | 9.30 |
| meeting-enhanced | 9.23 | 9.13 | 9.33 | 9.30 | 9.27 | 9.23 | 8.93 | 9.33 |
| history | 9.33 | 9.37 | 9.40 | 9.37 | 9.30 | 9.33 | 9.27 | 9.50 |
| dictionary | 9.17 | 9.23 | 9.33 | 9.40 | 9.17 | 9.23 | 9.40 | 9.33 |
| stats | 9.13 | 9.13 | 9.20 | 9.43 | 8.93 | 9.10 | 9.20 | 9.33 |
| settings | 9.17 | 9.13 | 9.30 | 9.33 | 9.17 | 9.27 | 9.13 | 9.30 |
| setup | 9.27 | 9.33 | 9.33 | 9.37 | 9.20 | 9.33 | 9.53 | 9.43 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

Exact average: 9.26527777777777 (round 3: 9.07685185185185). All seven gates that apply pass by majority. GPT alone fails G7 (the true Setup
state) and G8 (the scroll fades). 2 of 72 criteria are at 9.5: History C8 and Setup C7.

Page averages, round 3 to round 4: meetings 9.08 to 9.25, notes 9.07 to 9.30, transcript 9.03 to 9.22, enhanced 9.09 to 9.22, history 9.13
to 9.36, dictionary 9.13 to 9.28, stats 9.06 to 9.18, settings 8.87 to 9.22, setup 9.23 to 9.35.

**Correction.** After round 3 the orchestrator told Maximilian the climb was flattening and recommended stopping after round 4. Round 4 then
gained 0.19, more than rounds 2 to 3. The recommendation was wrong.

## Checks

- Build and unit tests pass. 40 of 40 shots clean. Home's four shots are pixel-identical to round 0.
- `check-pages` passed 3 of 3 on a quiet PC.
- **Checks changed.** Stats "small totals are equal columns" became "last total ends on the right edge, divider over the lower gap". The
  Settings scrolling-row checks became layout, Tab order and section checks at seven widths. The transcript time check now requires a 6 to
  12 px gap beside the name. PDF and Word are checked through Export.
- Not tested: the real app, a real microphone, real audio playback, WebKit.

## Council notes

### What most judges found

- **Open meeting.** The glow sits too near the centre and behind the people chips, unlike Home's, which leans in from the right. All three.
- **Enhanced.** The "In short" box is wider than the prose below it. All three. Round 2's judges wanted it full width.
- **Stats.** The "All time 141" label sits on lit dots (Claude, Gemini). The all-time total no longer shares a baseline with the small
  totals (Gemini), which round 4's plan caused.
- **Dictionary.** Counts sit close to the next column's words. Gemini, and GPT in round 3.
- **Meetings.** Day, time and duration are one grey, so nothing separates them. All three.
- **Setup.** The glow is a tighter burst than Home's (Claude, Gemini). The hero has spare space under its text (Gemini, twice).
- **Settings.** Off toggles look disabled in dark and heavy in light. Claude in four of five rounds, GPT in round 4.

### Where they disagreed

- **Scroll fade.** GPT wants none, Gemini wants it taller, Claude wants a hint that more follows. It stays.
- **Settings index at 960.** Claude wants one scrolling row again, the version all three marked down in round 3. It stays at two rows.
- **Dictionary counts.** Claude wants them quieter, GPT and Gemini praise them. They stay.
- **Fake data.** "Generated 09:30" is earlier than the meeting's end because the fake clock stands at 09:30. Not a design fault.

## Round 5 plan

Home must stay pixel-identical. Three builders.

- **Meetings and open meeting** (also `meetingGlow` and `setupGlow` in `lib/dither.ts`).
  - Both glows lean in from the right like Home's, at the same peak, with the brightest part clear of the people chips and the title.
  - The "In short" box ends at the prose column, with even padding and its text on the column's edge. This is the final width.
  - Meetings: the day label and start time are the clearer grey, the duration the quieter one.
- **Stats and Dictionary.**
  - Stats: the lead total shares the small totals' baselines again. Speaking speed keeps its line without a label on the plot, since its
    header already says "141 wpm all time". A little less height in Words per day, so the lower cards end with a page margin at 1200x800.
  - Dictionary: wider gutters between the word columns, at both sizes.
- **Settings and Setup** (also `Toggle`).
  - Off toggles that read as off, not disabled, in both themes, with at least 3:1 for the knob or the edge.
  - The typing-speed pill fits its content.
  - Setup: even space above and below the hero text, the install path broken only at a folder, first rows of both panels level.
