# Pass 2, round r01: scores

Seats that scored: claude, gemini, gpt.

Round average: **8.75**, last kept 8.44, so **kept**.

Each seat's average: claude 8.78, gemini 8.55, gpt 8.92.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 8.53 | 8.37 | 8.63 | 9.10 | 8.57 | 8.70 | 9.10 | 8.77 |
| meeting-notes | 8.70 | 8.47 | 8.97 | 8.83 | 8.80 | 8.67 | 9.23 | 8.83 |
| meeting-transcript | 8.60 | 8.43 | 8.93 | 8.77 | 8.67 | 8.60 | 8.43 | 8.77 |
| meeting-enhanced | 8.73 | 8.57 | 8.97 | 8.83 | 8.77 | 8.83 | 8.40 | 8.77 |
| history | 8.83 | 8.83 | 9.07 | 9.07 | 8.90 | 8.83 | 9.00 | 9.03 |
| dictionary | 8.53 | 8.77 | 8.93 | 8.90 | 8.67 | 8.77 | 9.17 | 8.83 |
| stats | 8.53 | 8.60 | 8.80 | 8.87 | 7.97 | 8.67 | 8.03 | 8.67 |
| settings | 8.53 | 8.57 | 8.70 | 8.97 | 8.37 | 8.57 | 8.37 | 8.73 |
| setup | 9.00 | 8.80 | 8.97 | 9.03 | 8.80 | 8.97 | 8.87 | 9.07 |

Gates (majority of judges): G1 pass, G2 pass, G3 pass, G4 pass, G6 pass, G7 pass, G8 pass.

Every criterion at 9.5 or higher: no.

Exact average: 8.748611111111115 (round 0: 8.441203703703703). All seven gates that apply pass by majority. GPT alone fails
G7 (Setup says "Set up speech", the true state) and G8 (the fade at 960 dims text).

Page averages, round 0 to round 1: meetings 8.38 to 8.72, notes 8.60 to 8.81, transcript 8.58 to 8.65, enhanced 8.40 to
8.73, history 8.52 to 8.95, dictionary 8.11 to 8.82, stats 8.35 to 8.52, settings 8.55 to 8.60, setup 8.49 to 8.94.

## Checks

- Build and unit tests pass. 40 of 40 shots clean. Home's four shots are pixel-identical to round 0.
- `check-pages` passed 3 of 3 on a quiet PC (load-in 954, 979 and 958 ms, limit 1000). It failed on two timing checks in many
  runs while seven builders worked. The untouched base failed the same checks under that load.
- Not tested: the real app, a loud microphone test, real audio playback in History.

## Council notes

### What most judges found

- **Stats charts.** Columns are 4, 2 and 1 dots wide on one page, and Speaking speed hides its starting value. 23,820 shows twice.
  All three.
- **Open meeting.** The text column floats about 105 px right of the tabs at 1200 (all three). The fade is too tall and leaves a
  name without words (Claude, GPT, Gemini). The glow's brightest part sits beside Delete (all three, Gemini in light).
- **Meetings.** Day headings sit too close under the hairline and are too quiet. All three.
- **Settings.** The idle meter looks like a divider (all three). The 960 index is uneven (Claude, Gemini) or too tall (GPT).
  Light off toggles have a dark knob (Claude, Gemini).
- **Radii.** Search is a pill, other fields are 10 px. Claude and Gemini.

### Where they disagreed

- **Field shape.** Claude wants pills, Gemini wants 10 px. Round 2 uses pills: Home's controls are pills.
- **Stats lower charts at 960.** Gemini (6.6 for C7) wants them stacked again. Round 0 kept them side by side. Round 2 stacks them
  like Home's middle row, which also makes room for two-dot columns.
- **Delete and people chips.** Gemini now wants frosted fills, after asking for solid ones in round 0. They stay solid.
- **Done tasks.** GPT wants no strikethrough, Gemini wanted it clearer. It stays.
- **"Hands-free" pill.** Claude and Gemini want it quieter, GPT likes it. Home has it, so it stays.
- **Page name in the top strip.** Gemini again. Ticket 15 shows the name once on purpose, so it stays.
- **Dictionary counts.** Claude now wants them grey after asking for brighter numbers. They stay. A "Most used" sort is a new
  feature, so it's out of scope.

## Round 2 plan

Home must not change. Its four shots have to match round 1's pixel for pixel.

### Shared parts (one builder, first)

1. `DotChart`: a cap so a chart can use Home's two-dot columns at any width, with wider gaps between columns. Optional quiet
   labels for the top value and the starting value. Softer dashed reference lines. All off by default except the softer line.
2. `meetingGlow` moves left so its brightest part ends before Delete, in both themes and sizes. `setupGlow` fades before the right
   edge and before the intro text. The peak strength stays capped.
3. Single-line inputs and selects are pills, like the search box. The search box's shortcut key is round to match, and tinted in
   light.
4. The off toggle has a white knob with a soft shadow in light.
5. The page header's right side is centred on the title block by default.
6. A disabled primary button's label is one step brighter.
7. The sidebar's "Set up speech" line has a selected fill while Setup is open.

### Pages (one builder each, in parallel, own files only)

- **Meetings.** Day headings a step larger and brighter, with more space above than below. A quiet total for the list.
- **Open meeting.**
  - One text column on all three tabs, starting under the title at both sizes. Transcript avatars hang to its left, on the 20 px edge.
  - A fade of about 22 px, with about 8 px less between turns. No name left without its words at either size.
  - Times in a fixed right-aligned column. The active H2 button neutral. Bullets and tasks on one indent. Clearer light toolbar icons.
  - The "In short" text on the column's edge. Header avatars outlined.
  - At 960, one labelled Export menu for PDF and Word.
- **History.** The header total names the kept days. Align it with the new header rule.
- **Dictionary.** "Sorted A to Z", and more space between the tabs and the form.
- **Stats.**
  - Two-dot columns in all three charts. Starting and top values labelled. "12 am" at both ends of Time of day.
  - Words per day leads with "794 a day", with "23,820 words on 26 days" in its note, so the total isn't repeated large.
  - The lead total has two lines, level with its number. The week's sparkline sits on its block's third line.
  - The two lower charts stack at 960.
- **Settings.** Row titles 13.5 px, less space under section titles, a brighter idle meter with "Quiet" and "Loud" at its ends,
  and an evenly spaced, tighter 960 index.
- **Setup.** Home's 3 px unit gap, "Enough space" beside the free space when it is enough, short leading phrases in "Good to know",
  and tighter 960 rows.
