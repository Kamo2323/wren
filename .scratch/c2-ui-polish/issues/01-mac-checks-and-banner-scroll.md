# 01: Redesign leftovers: check the last Mac fixes, one scrollbar under two banners

**Status:** done (2026-12-04), waiting for Maximilian's yes to merge.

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

- [x] Each item in point 1 is confirmed on a real Mac in the released app, with screenshots, or fixed. (See the comment:
      the traffic lights in the released app, the other three in the Mac's own WKWebView.)
- [x] No open meeting has two scrollbars at 960 x 640 with two banners, on either system.
- [x] The bold spacing has a known cause, or a note saying why the workaround stays.
- [x] `npm run build`, `node scripts/unit-tests.mjs`, `node scripts/check-pages.mjs` and the screenshot tool pass.
      Home stays pixel-identical (`node scripts/shots.mjs --compare`).

## Where to look

- Ticket 15's comments: `.scratch/wren-c2-redesign/issues/15-live-check.md` (both Mac walks, evidence paths on the MacBook).
- WebKit on Windows: Playwright's WebKit is installed (`%LOCALAPPDATA%\ms-playwright\webkit-2359\Playwright.exe`) and
  reproduces the Mac's scrollbar behaviour. It doesn't replace a real Mac check.

## Comments

- 2026-12-04: ticket written from the open items after v0.1.16. Nothing built, nothing tested.
- 2026-12-04, done on the MacBook (macOS 26.4, Wren 0.1.16 installed and running). Evidence in `../evidence/`, tools in `../tools/`.
  - **How it was checked.** The released app's main window was on another desktop behind full-screen T3 Code, and a hands-free
    dictation was running, so the app wasn't driven. `screencapture -l` still captures its window. Everything else ran the built
    front end in a bare WKWebView (`tools/wk.swift`). That is the system WebKit the Tauri app uses, with the Mac's own scrollbars.
    A hidden window pauses WebKit's animations, so the tools switch them off before measuring.
  - **Traffic lights: confirmed in the released app.** The red light's centre is at y 24.00 pt and the ink of "Home" is centred at 23.75 pt,
    half a device pixel apart. The lights run x 18 to 77.5 and y 17 to 31, inside `MAC_LIGHTS` (16 to 78, 10 to 38). The unit test
    "the real Mac's traffic lights are kept clear where they were measured" uses these same numbers, so the starfield's clear area is
    right too. `evidence/released-0.1.16-traffic-lights.png`.
  - **"Undo" baseline: confirmed** in WKWebView (`popup.html?state=learned&platform=macos`). "Learned" and "Undo" both sit on the
    baseline at 116.80 px, with identical text boxes. A real correction wasn't made, because the app couldn't be driven.
  - **One scrollbar under one banner: confirmed** in WKWebView, with 0 px of page overflow at 960 x 640 and 1200 x 800.
  - **Two banners: fixed.** At 960 x 640 the two banners are 116 + 80 px in WKWebView (119 + 82 in Playwright), which left the
    meeting 361 to 366 px against its 440 px minimum. The page scrolled 74 px (WKWebView) or 79 px (Playwright WebKit and Chrome).
    Under a banner the minimum is now 340 px, and the overflow is 0 in all three. The notes pane keeps its own scrollbar.
    Banners keep their full text. A new check in `check-pages.mjs` covers it. `evidence/*two-banners-after.png`.
  - **Bold spacing: the cause is known, and the workaround stays, now on all three tabs.** On its fast text path, WebKit lays out a long
    run of Inter (the variable font) narrower than it paints it. The next inline element moves in by the difference, which grows with
    the length of the run on the line. Ruled out, none of which changes the gap: `font-optical-sizing: none`, `opsz` 14,
    weight 400, sizes 14, 15 and 16 px, `text-rendering` auto, optimizeSpeed and geometricPrecision, and no ligatures.
    No kerning makes it worse. The system font doesn't do it. Any `letter-spacing` or `word-spacing` fixes it, because
    either one moves WebKit to its slower per-glyph path. A static (non-variable) Inter wasn't tried, because it would change
    every page.
  - **My notes and the transcript had it too**, and My notes worse. In a test sentence, the space before bold measured
    2.0 px in Enhanced without the workaround, 0.78 px in My notes and 2.92 px before a transcript line's tag. With the
    workaround, all three are 4.3 to 5.1 px. The 0.001 px letter-spacing moved from `.shell--mac .enh-body` to
    `.shell--mac .mdoc__scroll`, the scrolling body of all three tabs, and the comment there records the cause.
    `evidence/bold-space-enhanced-*.png`.
  - **Tests.** `npm run build`, `node scripts/unit-tests.mjs` and `node scripts/check-pages.mjs` all pass, including the new
    two-banner check. `node scripts/shots.mjs --compare` against a Mac baseline shot from the same commit before any change: Home is
    pixel-identical. My notes and the transcript differ by 0.1 to 0.3 %, from the letter-spacing. `gallery-home` differs on its
    chart tooltip, and it differs the same way when the code is unchanged, so that is existing flakiness.
  - **Not done.** A `tauri dev` build wasn't run, because the installed Wren was running a dictation. The two-banner case
    wasn't seen in the released app: it needs Accessibility switched off.
