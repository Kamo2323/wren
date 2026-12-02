# Pass 2, round r00: scores

Seats that scored: claude, gemini, gpt.

Round average: **8.44** (baseline).

Each seat's average: claude 8.42, gemini 8.04, gpt 8.86.

Criterion scores (mean across judges):

| Page | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
|---|---|---|---|---|---|---|---|---|
| meetings | 8.20 | 8.07 | 8.57 | 8.80 | 8.10 | 8.47 | 8.77 | 8.03 |
| meeting-notes | 8.60 | 8.23 | 8.80 | 8.57 | 8.73 | 8.53 | 8.90 | 8.43 |
| meeting-transcript | 8.70 | 8.27 | 8.87 | 8.67 | 8.67 | 8.63 | 8.33 | 8.47 |
| meeting-enhanced | 8.50 | 8.07 | 8.73 | 8.47 | 8.57 | 8.57 | 8.10 | 8.20 |
| history | 8.30 | 8.37 | 8.77 | 8.60 | 8.80 | 8.50 | 8.60 | 8.23 |
| dictionary | 8.13 | 7.80 | 8.33 | 7.90 | 8.30 | 7.93 | 8.33 | 8.17 |
| stats | 8.37 | 8.40 | 8.40 | 8.93 | 7.93 | 8.57 | 7.93 | 8.27 |
| settings | 8.53 | 8.40 | 8.67 | 8.80 | 8.57 | 8.53 | 8.47 | 8.43 |
| setup | 8.73 | 8.40 | 8.50 | 8.10 | 8.73 | 8.47 | 8.53 | 8.43 |

Gates (majority of judges): G1 pass, G2 fail, G3 pass, G4 pass, G6 pass, G7 pass, G8 fail.

Every criterion at 9.5 or higher: no.

Exact average: 8.441203703703703. Each judge scored all nine pages, 72 scores per judge.

## Council notes

### What most judges found

- **Amber dot.** The "Set up speech" dot is amber. All three failed G2 for it.
- **Disabled button.** "Add word" is dark text on dim purple, about 2.2:1. All three named it, and Claude and GPT failed G8 partly for it.
- **Page header.** It has 4 px of side padding, so titles and buttons sit 4 px inside the panels. All three.
- **History.** App names are in filled chips. Home made them plain. All three.
- **Meetings.** The rows leave out "Enhanced notes ready" or "Transcript only", which Home shows, and have no dividers. All three.
- **Open meeting header.** The glow sits hard in the corner behind Delete, and dither shows through the people chips. Claude and Gemini. GPT also wants Delete quieter.
- **Open meeting toolbar.** Its padding is 13 and 12 px, where panels use 20. All three.
- **Cut text.** A sliver of the next line shows above the Enhanced footer and at the Transcript's lower edge. All three.
- **Stats.** The units touch the numbers (all three), and the charts have no date or hour labels (Claude, GPT).
- **Dictionary.** The add form and the last column stop short of the right edge. All three.
- **Settings.** The microphone test is a box inside a box (Claude, GPT). The selected tab is flatter than the theme switch (Gemini).
- **Setup.** The heading is 4 px right of the figures below it. All three.

### Where they disagreed

- **G8.** Gemini passed it and scored the disabled button under the criteria instead. Claude and GPT failed it, so it fails.
- **G7.** GPT failed it because Setup says "Set up speech", not "Ready". That is the true state before setup, so nothing changes.
- **"In short" box.** Claude wants the border gone, GPT wants the fill gone, and Gemini likes it. Round 1 drops the border and keeps a faint fill.
- **Lower Stats charts at 960.** Gemini wants them stacked. Claude says side by side holds. They stay side by side.
- **Page name in the top strip.** Gemini wants it on every page. Ticket 15 shows the name once on purpose, so it stays.
- **"Hands-free" pill.** Claude wants it plain. Home's Recent dictations has the same pill and Home is approved, so it stays.

## Round 1 plan

Home must not change. Its four shots have to match round 0's pixel for pixel.

### Shared parts (one builder, first)

1. `PageHeader`: no side padding, one shared gap below it, so the first panel starts at the same height on every page.
2. A disabled primary button is neutral and opaque, with a label of at least 4.5:1 in both themes.
3. Home's plain app label (grey icon, quiet name, no box, flush left) becomes the shared dictation-row style.
4. The selected tab uses the theme switch's raised fill.
5. A soft top-eased dither glow for the meeting header and Setup, in `lib/dither.ts`. It stays clear of the right-hand
   button and the text.
6. The "Set up speech" dot is lavender. Warnings and errors keep amber and red.
7. Stat tiles have a clear gap between number and unit.
8. In light, search boxes, selects and inputs have a white fill with a 1 px border.
9. Home's meeting status ("Enhanced notes ready", "Transcript only", recording states) becomes a shared component.
10. `DotChart` gets two optional props, both off by default: sparse labels under the dots, and Home's dot size.

### Pages (one builder each, in parallel, own files only)

- **Meetings.** Status on each row, hairlines between days, tighter gaps, quieter times, a one-line description, and a
  clean dot in the Start button.
- **Open meeting.**
  - Header: a quieter Delete, the new glow, opaque people chips with bigger initials.
  - Layout: 20 px padding, one column start on all three tabs, a fade above the footer and at the lower edge.
  - Transcript: outlined avatars, names and times on one baseline, less space under names, the hint kept at 960.
  - Enhanced: clear heading levels, the length control in a track, lighter footer icons, a labelled time, and a calmer
    footer at 960.
  - Notes: clearer unticked boxes.
- **History.** The 3-day rule is said once, in the description. The totals move to the header's right.
- **Dictionary.** The form and the last column reach the 20 px edge, hairlines between rows, brighter numbers.
- **Stats.** One lead total, date and hour labels, the average's value on its line, level plots side by side, nothing
  cropped at 960, and the all-time speed labelled as all-time.
- **Settings.** Section titles clearly above row titles, no box around the microphone test, a round-dot meter, the index
  selected like the sidebar, gaps in the 960 index, and no orphan word.
- **Setup.** 20 px padding, the new glow, the path in Inter, no long dash, plain "Good to know" icons level with the
  install rows, and tighter install rows at 960.
