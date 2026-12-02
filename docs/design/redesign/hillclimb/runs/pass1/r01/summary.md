# Pass 1, round r01: scores

Seats that scored: claude, gemini, gpt.

Round average: **8.37**, last kept 8.12, so **kept**.

Each seat's average: claude 8.57, gemini 8.09, gpt 8.44.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| home | 8.37 | 8.40 | 8.50 | 8.53 | 8.00 | 8.30 | 8.27 | 8.57 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G5 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

# Council summary

## Findings the judges agree on
- **Dots at 1200×800 (C5).** All three say the chart is too dense. Claude counts about 34 rows, and Gemini about 29 that nearly fuse. They want fewer rows, at least 2 px between the dots in a pair, and a wider gap between days.
- **Stats row (C2).** The Time saved sparkline drifts away from its text toward the divider.
- **Dither band (C4).** The brightest area sits behind the hotkey pill. Gemini also found a real defect: the dither paints over the top panel's border at the top-right corner.
- **Fold at 1200×800 (G8).** GPT fails G8, and Gemini flags the same cut: the bottom edge slices the first dictation's second line.

## Where they disagree
- **Initials.** Gemini wants them all in capitals (LA, LO, BE). Claude wants one capital for a single name (L, L, B).
- **Greeting size.** Claude wants it smaller so "9h 42m" leads. Maximilian locked C's font sizes.
- **Chip wording.** Claude and Gemini want "Enhanced notes ready" shortened to "Notes ready". That wording is in the locked mock-up.
- **Row order.** Claude wants dictation rows to start with their text, like meeting rows do. The locked mock-up puts the app chip first.

## Round 2, the changes I agree with
- Fewer, clearly separate dots at 1200.
- A shorter middle row, so the first dictation shows whole.
- The sparkline grouped with its text and made stronger.
- The panel border painted over the dither, and the bright area moved off the pill at the same strength.
- Smaller polish: baseline alignment, the sidebar's "Ready" line, capital initials, quieter avatar rings, quieter chips and link edges.

Not done: greeting size, chip wording and row order, for the reasons above.
