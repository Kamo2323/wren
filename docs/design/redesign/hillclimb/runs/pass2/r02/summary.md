# Pass 2, round r02: scores

Seats that scored: claude, gemini, gpt.

Round average: **9.02**, last kept 8.75, so **kept**.

Each seat's average: claude 9.02, gemini 9.02, gpt 9.03.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 8.60 | 8.90 | 8.70 | 9.20 | 8.63 | 8.83 | 9.17 | 8.87 |
| meeting-notes | 8.83 | 8.97 | 9.17 | 9.03 | 8.97 | 8.83 | 9.23 | 9.00 |
| meeting-transcript | 8.93 | 8.67 | 9.13 | 9.03 | 8.90 | 8.90 | 9.17 | 8.93 |
| meeting-enhanced | 8.97 | 8.77 | 9.17 | 9.17 | 9.00 | 9.03 | 8.90 | 8.97 |
| history | 9.07 | 9.20 | 9.27 | 9.17 | 9.03 | 9.00 | 9.17 | 9.20 |
| dictionary | 8.90 | 9.13 | 9.13 | 9.13 | 8.93 | 9.10 | 9.33 | 9.10 |
| stats | 9.07 | 9.07 | 9.10 | 9.23 | 8.87 | 9.13 | 8.80 | 9.20 |
| settings | 8.93 | 8.90 | 8.97 | 9.17 | 8.80 | 8.93 | 8.77 | 9.00 |
| setup | 9.20 | 9.07 | 9.20 | 9.30 | 9.07 | 9.13 | 9.27 | 9.07 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

Exact average: 9.023148148148147 (round 1: 8.748611111111115). All seven gates that apply pass by majority. GPT alone fails
G7 (Setup says "Set up speech", the true state) and G8 (the 22 px fade over the last transcript and Enhanced lines).

Page averages, round 1 to round 2: meetings 8.72 to 8.86, notes 8.81 to 9.00, transcript 8.65 to 8.96, enhanced 8.73 to 9.00,
history 8.95 to 9.14, dictionary 8.82 to 9.10, stats 8.52 to 9.06, settings 8.60 to 8.93, setup 8.94 to 9.16.

## Checks

- Build and unit tests pass. 40 of 40 shots clean. Home's four shots are pixel-identical to round 0.
- `check-pages` on a quiet PC: 1 failure in the first 3 runs, on Setup's new grid check, which could measure before the load-in
  had started. The check now waits for the load-in. Its requirement is unchanged. Then 5 of 5 passed.
- **Limits changed.** The `homeDots` unit test is looser: small dot pairs may sit 2 px apart, was 4 px. At 960, the check that the
  lower Stats charts' rows are level became "stacked, equal height", because they stack now. Setup's text and glow limits are tighter.
- **Removed before judging.** The open-meeting builder had tuned where the text stops, per tab and window size, so the fake
  meeting never left a name without its words. My brief had asked for that. It is now 1 px everywhere, and builders have a rule
  against tuning to the fake data.
- Not tested: the real app, a loud microphone test, real audio playback in History.

## Council notes

### What most judges found

- **Meetings.** The total sits on Today's line, so it reads as today's. The day labels compete with the titles. All three.
- **Open meeting.** The "In short" box stops short of the panel's right edge (all three). Times float mid-panel at 1200 (all three).
- **Stats.** The This week bars are stubby (Claude, Gemini). "Average" has no value (GPT, Gemini). "All time 141" crowds "146 wpm" (Gemini).
- **Settings.** Nine outlined chips at 960 are busy (all three). Section and row titles are too close (Claude, GPT).
- **Setup.** Good to know has an empty foot (all three). The strip has no page name (Claude, Gemini). Settings moves 11 px in the
  sidebar (Claude).
- **History.** The search key is a pill, and Home's keys are rounded rectangles (Claude, Gemini).

### Where they disagreed, or reversed

- **Day labels.** Round 1's judges wanted them brighter. Round 2's all want Home's small quiet label. Round 3 uses Home's.
- **Transcript times.** Round 1 asked for a fixed column. Now GPT wants them beside the name, Claude and Gemini at the panel's edge.
  Round 3 uses the panel's edge.
- **Fade.** Gemini wants it taller, GPT wants none. It stays at 22 px.
- **Glow in the open meeting.** Claude now wants it further right, after all three wanted it away from Delete. It stays.
- **23,820 twice on Stats.** In the fake data, all time equals the last 30 days. Real data differs, so nothing changes for it.
- **"Hands-free" pill.** Claude and Gemini have asked for it quieter three rounds running. Home has the same pill and Maximilian
  approved Home, so this is a question for him.

## Round 3 plan

Home must not change. Its four shots have to match round 0's pixel for pixel. No separate shared-parts step: each shared change
below is needed by one page, so that page's builder makes it.

- **Meetings.** Day labels in Home's small quiet style. A real panel head, "All meetings", with the total at its right, as
  "2h 41m" like Home.
- **Open meeting.**
  - Times at the panel's right edge. The "In short" box runs to that edge, with its text at the column's width.
  - Topic headings 16 px. Delete on Home's frosted fill. Participant names quieter. Done tasks at a clearer contrast.
  - The active format button has a soft fill without a ring, visible in light.
  - Copy is the one outlined footer action. At 960 Regenerate keeps its label and the model line shortens.
- **History.** The search key uses Home's key shape (shared `SearchBox`).
- **Dictionary.** A hairline under the tabs, and "New" as plain accent text instead of a pill.
- **Stats.** (Also `DotChart` and `DotRow`.)
  - Thin This week bars in Home's proportions, with days still to come as faint dots.
  - "Average 794". A reference label near the top goes below its line. Clearer unlit streak dots.
  - Equal columns for the small totals. At 960, "since Monday" is for screen readers only.
- **Settings.** Row titles one weight lighter, "52 wpm" as one pair, more room under Quiet and Loud, an idle label on the test. At
  960 the index is one scrolling row with an edge fade, and only the active item has a fill.
- **Setup.** (Also the sidebar foot.)
  - Bare icons in both panels. "Total download 1.3 GB" as the left list's last row, and "Installs into" as the right list's last row.
  - "Setup" in the top strip. Settings stays at one height in the sidebar, with more room above the setup line.
  - Hairlines in Good to know at 960.
