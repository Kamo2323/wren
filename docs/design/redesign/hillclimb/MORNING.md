# Report: C2 build and hill climb pass 1 (2026-12-02)

## Where it stopped and why
Maximilian asked to stop after pass 1 round 6. Pass 2 has not started. No criterion reached 9.5.

## Before and after
- `report/pass1-before-after-1200.png` and `report/pass1-before-after-960.png`: baseline left, round 6 right, dark on top.

## Council review

Rounds: 7 (baseline plus 6)

| Delegate | r00 | r01 | r02 | r03 | r04 | r05 | r06 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Opus | 7.88 | 8.57 | 8.53 | 8.75 | 8.89 | 8.95 | 8.99 |
| GPT Sol | 8.46 | 8.44 | 8.85 | 8.96 | 8.79 | 8.79 | 8.84 |
| Gemini 4 Neon | 8.01 | 8.09 | 8.44 | 8.80 | 8.80 | 8.77 | 9.01 |
| **Average** | 8.1167 | 8.3667 | 8.6042 | 8.8375 | 8.8250 | 8.8375 | 8.9458 |
| Outcome | baseline | kept | kept | kept | reverted | kept, tie | kept |

No seat failed in any round.

## Criterion scores (mean of the three judges)

| Round | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| r00 | 8.23 | 8.20 | 8.40 | 8.30 | 7.57 | 8.07 | 7.83 | 8.33 |
| r01 | 8.37 | 8.40 | 8.50 | 8.53 | 8.00 | 8.30 | 8.27 | 8.57 |
| r02 | 8.70 | 8.57 | 8.67 | 8.77 | 8.20 | 8.60 | 8.53 | 8.80 |
| r03 | 8.80 | 9.00 | 8.97 | 8.90 | 8.60 | 8.73 | 8.63 | 9.07 |
| r04 | 8.90 | 8.90 | 9.00 | 8.97 | 8.60 | 8.87 | 8.53 | 8.83 |
| r05 | 8.93 | 8.77 | 8.93 | 9.03 | 8.50 | 8.80 | 8.63 | 9.10 |
| r06 | 8.97 | 9.03 | 9.07 | 9.07 | 8.70 | 8.97 | 8.70 | 9.07 |

Gates: the baseline failed G2, G4 and G8 by majority. Every round since passed all gates by majority. GPT alone
failed G8 in r01 and G2 in r02, r04 and r06. The G2 fails are about the Mac traffic lights. Per-seat scores are in each
round's `scores/` folder.

## Below standard
- All eight criteria are under 9.5. The weakest are C5 data display and C7 small window, both 8.70.
- The sparkline sits about 104 px from its text at 1200.
- `cargo test` had one failure in eight runs with a known result. Its name was not captured.
- Other pages changed through shared colours, dots and chips. They pass the checks, but nobody has reviewed how they look since.
- Not verified: anything on a Mac, the Snap Layouts flyout (off in this PC's settings), the fixed meeting scrollbars in the real app, and the hill-climb changes in the real app.

## Open questions for Maximilian
1. **Places where Home moved away from the locked C2 mock-up:**
   - "Enhanced notes ready" was a lavender pill. It is now plain text with a lavender sparkle.
   - The dither glow moved off the top-right corner and its shape changed. The peak strength was kept.
   - Dots are true circles, 4 px at 1200, with wider gaps between days.
   - App icons are greyscale, and the logo's glow is gone.
   - The sparkline has 30 bars at 1200, was 14.
   - The stats row divider moved, and label and number weights changed.
   - The top panel is shorter and the hotkey pill moved down.
2. **Six behaviour changes from the build:** Meeting Delete is a popover; a failed re-read keeps the meeting on
   screen; Dictionary highlights a matching row; the Settings index marks the section you're reading; the theme
   switch cross-fades; Home shows 6 recent dictations, was 8.
3. **Red and amber** are kept for errors and warnings, though G2 allows one accent only.
4. **Maximised window:** the 1320 px content cap leaves about 200 px empty on each side.
5. **Starfield on Windows** can't run behind the native title bar.
6. **Fake data:** 22 and 23 November were swapped in the app's and the mock-ups' data so the 9-day streak is true.

## Attention
Pending. GPT Sol's review of the decision log was started after this report was written.
