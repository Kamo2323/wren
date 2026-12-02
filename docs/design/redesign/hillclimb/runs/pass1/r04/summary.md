# Pass 1, round r04: scores

Seats that scored: claude, gemini, gpt.

Round average: **8.83**, last kept 8.84, so **reverted**.

Each seat's average: claude 8.89, gemini 8.80, gpt 8.79.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| home | 8.90 | 8.90 | 9.00 | 8.97 | 8.60 | 8.87 | 8.53 | 8.83 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G5 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

# Council summary

**Reverted.** The exact averages are round 4 8.8250 and round 3 8.8375. Maximilian's rule reverts a round that scores lower than the last kept one. The gap is 0.0125, which is less than the spread between judges on a single criterion. Commit `576a1cf` was reverted by `6db3ae0`.

## What the judges agree on
- **Mixed meeting statuses (C8, C2, C1).** All three dislike "Transcript only" as an outlined pill beside plain "Enhanced notes ready" text. They want both plain, flush to the right edge. This is the main thing that lost points against round 3 (C8 fell from 9.07 to 8.83).
- **960 (C7).** The chart drops to 12 coarse rows of 7 px dots (Claude, Gemini). The hotkey pill sits on the date's line instead of the greeting's (Claude, Gemini).
- **Dither (C1, C4, C6).** The bright core near the pill is still called out. GPT and Claude want its peak a little lower. Maximilian locked the strength, so round 5 changes its shape and place, not its peak.

## What the judges liked in round 4, kept for round 5
- The soft left fade of the dither band, with its peak kept, and the dots and sparkline made stronger in light.
- "9h 42m" reading as one number, and the small stat values at weight 500.
- The true 9-day streak in the fake data.

## Where they disagree
- **Stat label weight.** Gemini wants weight 400 so the values lead. Claude wants the small values 2 to 3 px bigger. Round 5 tries 400 labels and leaves the sizes alone.
- **Small-window layout.** GPT wants the chart and meetings side by side at 960. The other two accept the stacked layout.
- **Meeting status wording.** Claude wants "Enhanced notes". The wording is locked.
