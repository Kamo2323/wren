# Pass 2, round r05: scores

Seats that scored: claude, gemini, gpt.

Round average: **9.15**, last kept 9.27, so **lower, ask Maximilian**.

Each seat's average: claude 9.15, gemini 9.23, gpt 9.07.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 9.03 | 9.13 | 9.10 | 9.30 | 9.07 | 8.97 | 9.33 | 9.20 |
| meeting-notes | 9.07 | 9.03 | 9.27 | 9.20 | 9.17 | 8.93 | 9.30 | 9.20 |
| meeting-transcript | 9.13 | 9.03 | 9.27 | 9.17 | 9.13 | 8.97 | 9.13 | 9.23 |
| meeting-enhanced | 9.07 | 8.93 | 9.27 | 9.13 | 9.13 | 9.03 | 8.80 | 9.17 |
| history | 9.10 | 9.27 | 9.23 | 9.27 | 9.17 | 9.20 | 9.23 | 9.43 |
| dictionary | 9.07 | 9.20 | 9.27 | 9.23 | 9.13 | 9.10 | 9.37 | 9.23 |
| stats | 9.00 | 9.07 | 9.13 | 9.27 | 8.93 | 9.03 | 9.00 | 9.23 |
| settings | 9.00 | 9.00 | 9.17 | 9.20 | 9.00 | 8.97 | 9.03 | 9.17 |
| setup | 9.23 | 9.23 | 9.23 | 9.37 | 9.23 | 9.23 | 9.40 | 9.40 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

Exact average: 9.151851851851855 (round 4: 9.26527777777777). Lower by 0.1134. Not reverted: Maximilian decides (his rule of 2026-12-02).
All seven gates that apply pass by majority. GPT alone fails G7 and G8.

Page averages, round 4 to round 5: meetings 9.25 to 9.14, notes 9.30 to 9.15, transcript 9.22 to 9.13, enhanced 9.22 to 9.07, history 9.36
to 9.24, dictionary 9.28 to 9.20, stats 9.18 to 9.08, settings 9.22 to 9.07, setup 9.35 to 9.29.

## How much of the drop is the judges themselves

History's four shots are pixel-identical in rounds 4 and 5. The judges still scored History 9.36, then 9.24 (Claude 9.16 to 9.19, GPT 9.40 to
9.14, Gemini 9.51 to 9.39). Without History the average went from 9.2536 to 9.1411, about the same drop. So a change of about 0.1 in one
round can be judge variation alone. This is one sample. It also means round 4's gain of 0.19 may be partly variation.

## Checks

- Build and unit tests pass. 40 of 40 shots clean. Home's four shots are pixel-identical to round 0.
- `check-pages` passed 5 of 5 on a quiet PC.
- **Fixed before judging.** A long meeting title ran over the band's bright part (worst pixel 1.62:1). The band now starts after the title's
  last word. Checked by renaming a meeting, in both themes at 1200 and 960.
- **Limits changed.** Looser: light behind Setup's text at 960, 0.05 to 0.1 (Home's limit). Removed: "no light on Delete", since Delete is
  frosted glass (its text measured 7.50:1 at worst). "In short" must end at the prose edge, not the 20 px edge.
- Not tested: the real app, a real microphone, real audio playback, WebKit.

## Council notes

- **"In short" box.** All three dislike that it now hangs 16 px left of the text (C2 for Enhanced 9.13 to 8.93). In round 4 all three asked
  for it to end at the prose column. The right edge is right, the left edge isn't.
- **Speaking speed.** GPT and Gemini want the label back on the line. In round 4 Claude and Gemini wanted it off the dots.
- **Stats totals.** Claude and Gemini see an empty gap before the divider, and Gemini dislikes the third line under the lead.
- **Off toggles.** Claude and Gemini now find the white knob too bright in dark. Claude asked for a clearer knob in round 4.
- **Open meeting glow.** Gemini wants it higher and further right. Claude wants it further left or weaker near Delete.
- **Settings index.** Claude and GPT want other arrangements at 960, and Gemini wants a small alignment fix.

No round 6 plan: the run is waiting for Maximilian.
