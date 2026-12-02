# Pass 2, round r03: scores

Seats that scored: claude, gemini, gpt.

Round average: **9.08**, last kept 9.02, so **kept**.

Each seat's average: claude 8.86, gemini 9.12, gpt 9.25.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 8.97 | 8.90 | 9.03 | 9.27 | 9.03 | 9.00 | 9.27 | 9.17 |
| meeting-notes | 9.03 | 8.97 | 9.17 | 9.00 | 9.17 | 8.90 | 9.23 | 9.10 |
| meeting-transcript | 8.97 | 8.87 | 9.17 | 9.13 | 8.93 | 8.87 | 9.20 | 9.07 |
| meeting-enhanced | 9.07 | 9.07 | 9.20 | 9.13 | 9.13 | 9.00 | 9.00 | 9.13 |
| history | 9.03 | 9.07 | 9.23 | 9.23 | 8.93 | 9.03 | 9.20 | 9.30 |
| dictionary | 8.93 | 9.07 | 9.13 | 9.20 | 9.03 | 9.10 | 9.37 | 9.20 |
| stats | 9.00 | 8.97 | 9.13 | 9.23 | 8.73 | 9.10 | 9.10 | 9.20 |
| settings | 8.97 | 8.87 | 9.03 | 9.20 | 8.90 | 9.03 | 7.97 | 9.03 |
| setup | 9.23 | 9.13 | 9.20 | 9.30 | 9.10 | 9.23 | 9.40 | 9.27 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

Exact average: 9.07685185185185 (round 2: 9.023148148148147). All seven gates that apply pass by majority. GPT alone fails G7 (the true
Setup state) and G8 (the Settings index at 960 cuts "History" and hides "Updates", and the Enhanced fade).

Page averages, round 2 to round 3: meetings 8.86 to 9.08, notes 9.00 to 9.07, transcript 8.96 to 9.03, enhanced 9.00 to 9.09,
history 9.14 to 9.13, dictionary 9.10 to 9.13, stats 9.06 to 9.06, settings 8.93 to 8.87, setup 9.16 to 9.23.

## Checks

- Build and unit tests pass. 40 of 40 shots clean. Home's four shots are pixel-identical to round 0.
- `check-pages` passed 3 of 3 on a quiet PC. After the shots, one import in Setup was reordered, and only the type check was run on that.
- **Checks changed.** The Meetings total's pattern follows its new wording and accepts one-digit minutes. Setup's strip check is reversed
  (the strip now shows the page name). No limit was loosened.
- Not tested: the real app, a real microphone, real audio playback, WebKit.

## Council notes

### The gain is getting small, and the judges reverse themselves

Round averages: 8.4412, 8.7486, 9.0231, 9.0769. The same part has now been asked for in opposite directions:

- **Transcript times.** Beside the name in round 0. Round 1 asked for a fixed column, round 2 for the panel's edge, round 3 for beside the name or the text column.
- **"In short" box.** Round 2's judges all wanted full width. Round 3's Claude and Gemini want it at the text column.
- **Settings index at 960.** One tight row, two loose rows, outlined chips, one scrolling row. Each was criticised.
- **Settings row titles.** Round 2 wanted them lighter. Gemini now wants them at the old weight.
- **Speaking speed.** Round 1 wanted two-dot columns. Gemini now wants one.

### What most judges found

- **Settings at 960.** "History" is cut and "Updates" is hidden. All three (C7 7.97, the lowest score of the round). My round 3 plan caused it.
- **Transcript times.** They float too far from short lines. All three.
- **Meetings.** "2h 41m" doesn't use Home's small grey units, and the day hairlines sit close under the rows above (Claude, Gemini).
- **Open meeting.** The people chips look like cut-outs on the band (Claude, Gemini). Export should be one menu at 1200 too (Claude, GPT).
- **Stats.** The small totals don't end on the right edge, and the divider misses the lower panels' gap (Gemini, Claude in part).
- **Sample data.** History's fake list has 5 dictations today and Home says 23. Claude noticed. It is fake data, so it isn't a design change.

## Round 4 plan

Small on purpose: only faults most judges agree on, or ones round 3 caused. Parts that have gone back and forth get one last choice, based on Home
and on what reads best in real use. Home must stay pixel-identical.

- **Settings.** The 960 index shows all nine items on two compact rows, without borders except the active pill. The scroller and its
  arrows go. Row titles go back to weight 500, as on Home. The typing-speed pill fits its value. Quiet and Loud sit in the row's normal flow.
- **Meetings.** Small quiet units in the total, as on Home. Even space above and below the day hairlines.
- **Open meeting.** Transcript times go back beside the speaker's name, for good. People chips on the same frosted fill as Delete, still readable.
  One Export menu at every size. Round format buttons like the app's other icon buttons.
- **Stats.** The small totals end on the panel's right edge, as Home's do, and the divider lines up with the gap below.
- **Setup and History.** Good to know at 13.5 px, a clearer line above the total, and History's light hairlines as clear as Dictionary's.
