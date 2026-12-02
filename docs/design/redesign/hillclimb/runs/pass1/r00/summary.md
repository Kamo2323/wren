# Pass 1, round r00: scores

Seats that scored: claude, gemini, gpt.

Round average: **8.12** (baseline).

Each seat's average: claude 7.88, gemini 8.01, gpt 8.46.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| home | 8.23 | 8.20 | 8.40 | 8.30 | 7.57 | 8.07 | 7.83 | 8.33 |

Gates (majority of judges): G1 pass, G2 fail, G3 pass, G4 fail, G5 pass, G6 pass, G7 pass, G8 fail.

Every criterion at 9.5 or higher: no.

# Council summary

## Findings the judges agree on
- **Dot chart (C5, G4).** All three want true round dots, not rounded squares. They also want a clearer gap between the two-dot day stacks, stronger lit dots (light theme most of all), and a plot that reads day by day.
- **960×640 (C7).** The chart is too tall there. It pushes Recent meetings' first row off the bottom edge.
- **Left edge (C2).** The greeting starts 4 px to the right of "9h 42m" and the panels below, because the band's padding is 24 px and the rest uses 20 px.
- **Enhanced notes chips (C1, C4).** Claude and Gemini find three lavender chips in a row louder than the meeting titles.
- **Hotkey pill (C4).** All three say the brightest part of the dither band sits behind the pill, which makes its edge busy.
- **Stats row (C2, C3).** "Time saved" is brighter than its sibling labels (Claude, Gemini). Its small stats are spread thinly across the right side (Claude, Gemini).
- **Logo glow (G6, C4).** GPT fails G6 over the halo behind the Wren tile, and Gemini also wants it gone. Claude doesn't mention it.
- **App icon (G2).** Claude and GPT fail G2 because the Claude app icon is orange. Gemini passes it as a real app icon.

## Where they disagree
- **Dots per day.** GPT wants one stack per day. Gemini wants to keep the two-dot stacks, with fewer, chunkier rows and wider gaps between days. Claude asks only for round dots and stronger contrast.
- **Selected nav item, light.** Claude wants it quieter, with the outline removed. Gemini wants a crisp white fill like the theme switch.
- **Greeting size.** Claude wants it smaller. The others don't ask for that.
- **Link wording.** GPT wants "Open History" changed to "All dictations". The others don't ask for that.

## What I chose for round 1, and why
- **Agreed, making the change:** see the round 1 commit message for the list.
- **Not agreed, leaving as is:**
  - Greeting size: Maximilian locked C's font sizes.
  - "Open History" wording: it's in the locked mock-up.
  - Dimming the whole dither band: he said it doesn't have to be fainter. Round 1 makes the hotkey pill more opaque instead.
  - One dot stack per day: the locked design has two-dot stacks. Round 1 keeps them and follows Gemini's wider day gaps.
