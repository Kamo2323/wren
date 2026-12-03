# 01: Redesign leftovers: check the last Mac fixes, one scrollbar under two banners

**Status:** needs-triage (parked. Maximilian starts this when he wants it. Don't pick it up before that.)

**Where this comes from (2026-12-04):** the C2 redesign went out in v0.1.16 (PR #12). A few small display
items were left, and Maximilian asked for them in one PR.

## What to do

1. **Check the last Mac fixes on a real Mac.** These were made after the last Mac walk and were checked only in
   Playwright's WebKit and Edge on Windows, or by unit test:
   - An open meeting under one banner has one scrollbar, not two (`src/styles/pages/meetings.css`,
     `.main-scroll:has(> .banner-wrap)`).
   - In the popup's "Learned" notice, "Undo" sits on the same baseline as "Learned" (`src/popup/popup.css`,
     `.pill__action`). Measured equal in WebKit and Edge, 92 px.
   - The starfield keeps clear of the traffic lights, which end at x 78 (`MAC_LIGHTS` in `src/lib/starfield.ts`).
   - The traffic lights' centre is level with the page name (`trafficLightPosition.y` 26 in `src-tauri/tauri.conf.json`).
     It was measured at 24.00 pt against 23.75 in a test build, not in the released app.
2. **Two banners in the smallest window.** With two warnings at once (another dictation app running, and on the
   Mac, Accessibility missing) at 960 x 640, an open meeting still scrolls the page by about 79 px. The meeting keeps
   a 440 px minimum height. Decide between a smaller minimum when banners show and letting the banners shrink,
   then fix it. Mock URL to reproduce: `index.html?mock=c2&platform=macos&others=Glaido&accessibility=0`, open
   "Weekly sync with Sarah".
3. **Bold text spacing on the Mac.** WebKit paints long Inter text about 1.5 px wider than it lays it out, so the
   space before bold text in Enhanced notes looked narrow. `.shell--mac .enh-body { letter-spacing: 0.001px }` fixed it
   in the real app. Find the real cause if it can be found in reasonable time (a guess: Inter's optical sizing),
   check whether My notes and the transcript have the same problem, and replace the workaround if a cleaner fix exists.

## Done when

- [ ] Each item in point 1 is confirmed on a real Mac in the released app, with screenshots, or fixed.
- [ ] No open meeting has two scrollbars at 960 x 640 with two banners, on either system.
- [ ] The bold spacing has a known cause, or a note saying why the workaround stays.
- [ ] `npm run build`, `node scripts/unit-tests.mjs`, `node scripts/check-pages.mjs` and the screenshot tool pass.
      Home stays pixel-identical (`node scripts/shots.mjs --compare`).

## Where to look

- Ticket 15's comments: `.scratch/wren-c2-redesign/issues/15-live-check.md` (both Mac walks, evidence paths on the MacBook).
- WebKit on Windows: Playwright's WebKit is installed (`%LOCALAPPDATA%\ms-playwright\webkit-2359\Playwright.exe`) and
  reproduces the Mac's scrollbar behaviour. It doesn't replace a real Mac check.

## Comments

- 2026-12-04: ticket written from the open items after v0.1.16. Nothing built, nothing tested.
