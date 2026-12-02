# Home mock-up brief: directions A, B, C, D

You are building ONE Home page mock-up for Wren, a local dictation app (hold a key chord, speak,
let go, the text is typed where your cursor is; it also takes meeting notes). Maximilian will
compare four directions side by side and pick one. Read this whole file, then the section for
your direction.

## Read first

- `C:\Wren\docs\design\redesign\DECISIONS.md` — what Maximilian decided. Everything there applies.
- `C:\Wren\GLOSSARY.md` — words to use (panel, stat tile, dot chart, load-in, accent).
- References, look at every image (they are in `C:\Wren\docs\design\redesign\references\`):
  - `quarra-final-frame.jpg` and `quarra-load-in-sheet.jpg` (load-in, 5 frames per second, read
    left to right, top to bottom) — the main reference for layout, panels, charts and motion.
  - `t3-code.png` — the colour model: near-black, white text, muted grey, colour in one place.
  - `fulcrum.jpg` — big numerals, dot-matrix bar chart. **He dislikes its large-text font.**
  - `truely-home.jpg`, `truely-walkthrough-sheet.jpg` — light-theme feel, single warm accent.
  - `nightshift-all-four.jpg`, `nightshift-prompt.jpg` — dark panels, dithered gradients, pills.
  - `wren-home-current-light.png` — today's Wren Home (being replaced). Wren's bird logo is a
    white bird on a purple rounded square.
- Current app code for context only (do not edit it): `C:\Wren\src\pages\Home.tsx`,
  `C:\Wren\src\components\Sidebar.tsx`, `C:\Wren\src\styles\tokens.css`.

## What to build

One file: `C:\Wren\docs\design\redesign\directions\<letter>\home.html`. You may add
`home.css` / `home.js` next to it. Plain HTML, CSS and JS; no build step, no framework. Icons:
inline SVG (lucide-style, 1.5 px stroke) written into the file. No external JS libraries.

Load the shared pieces with relative paths, in this order, in `<head>`:

```html
<html lang="en" data-direction="A" data-direction-name="Main" data-theme="dark">
<link rel="stylesheet" href="../shared/fonts.css">
<script src="../shared/data.js"></script>
<script src="../shared/review-bar.js"></script>
```

The review bar contract (also at the top of `shared/review-bar.js`):

- The whole design lives inside one `<div class="wren-window">`. Do not style `<body>`. The
  review bar sizes the window to 1200×800 or 960×640 and scales it to fit; your layout must work
  at both sizes (fluid inside the window, no horizontal scroll, the page area scrolls vertically).
- Fonts: use `var(--font-display)` for headings and big numbers, `var(--font-body)` for
  everything else. Set your direction's defaults on `:root`. The review bar overrides them inline.
  Numbers use `font-variant-numeric: tabular-nums`.
- Frame: draw it from `html[data-os]`.
  - `mac`: no title bar strip. Three traffic lights (12 px circles, red #ff5f57, yellow #febc2e,
    green #28c840, 8 px apart) sit at the top left inside the sidebar, about 18 px from the top
    and left edges. Window corner radius about 10 px.
  - `windows`: a 32 px native-style title bar the same colour as the app background, title "Wren"
    small at the left, and minimise / maximise / close glyphs (thin, 46 px wide hit areas) at the
    right. Square-ish corners (8 px). The sidebar starts below it.
- Theme: `html[data-theme="dark"|"light"]`. Dark is the default and the design target. Light must
  be a real, finished theme built from the same token list, not an inversion.
- **Theme switch**: a small Dark / Light control always on screen in the app (top right of the
  page area today). Clicking it sets `document.documentElement.dataset.theme`. Smooth colour
  transition (about 200 ms), none under reduced motion.
- **Load-in**: plays on page load and again on `window` event `wren:replay`. Under 1 s total.
  Panels fade and rise in sequence, big numbers count up, dot charts fill dot by dot (or column by
  column), sidebar items stagger in. When `html[data-noanim]` is present or
  `prefers-reduced-motion: reduce` matches, render the final state at once.
- Data: read `window.WREN_DATA` (in `shared/data.js`). Do not edit `data.js` or `review-bar.js`.
  Every direction shows the same data.

### The Home page contents (all directions)

- Sidebar: Wren logo + name, nav (Home active, Meetings, History, Dictionary, Stats with counts
  where given), Settings at the bottom, a small engine status ("Ready"). Hotkey hint somewhere
  quiet is welcome (Mac: fn + Control; Windows: Ctrl + Win, follow `data-os`).
- Greeting: "Good morning, Maximilian" style header (morning is fine), with a one-line subtitle.
- Stat tiles: time saved, speed, day streak, busiest hour (values and context lines in the data).
  Small sparklines or dot strips inside tiles are welcome.
- A 30-day **dot chart** of words per day (today highlighted, total in the corner).
- **Recent meetings** panel (new): 3 or 4 meetings with title, when, duration, people, notes state.
- **Recent dictations**: app name, time ago, word count, "Hands-free" tag where set, the text.
  Clicking a dictation shows a "Copied" state (fake it, no clipboard needed).
- Hover and focus states on everything clickable. Visible keyboard focus ring.

### Shared rules

- One accent colour per direction. Everything else is black, white or grey (plus a quiet green
  for "Ready" if you want it).
- No photo backdrops. No monospace caps labels. No emoji. Sentence case everywhere.
- Use Wren's words: "dictation", "meeting", "Hands-free", "Enhanced notes". Straight quotes.
- Accessible contrast: body text at least 4.5:1 in both themes.
- It must look like a real, shipped desktop app, not a Dribbble shot: real spacing rhythm,
  aligned edges, nothing decorative that a user would find noisy after a week of daily use.

## Check before you hand back

Maximilian asked for no scoring loop yet, but the page must work. Render it with Playwright and
look at the screenshots yourself:

```js
// run with: node <your-script>.mjs   (from C:\Wren, playwright-core is installed there)
import { launchEdge } from "file:///C:/Wren/scripts/lib/browser.mjs";
```

Take `?noanim=1&bar=0` screenshots at both sizes, both themes and both OS frames, plus one
mid-load-in frame. Fix anything broken, clipped, overlapping or unreadable. Put screenshots in
`C:\Wren\docs\design\redesign\directions\<letter>\shots\`. Use a viewport of exactly the window
size when `bar=0`.

## Hand back

Reply in under 200 words: the file paths, the fonts and accent you used, what makes this
direction different from the others, and anything you could not do. Do not commit.

---

## Direction A — Main

Exactly Maximilian's answers. Quarra Labs' dense panel grid and load-in, T3 Code's colour.

- Background near-black (around #0a0a0b), panels one step up (#111113 to #141416), 1 px borders
  at about 7 % white. Sidebar the same black as the background, separated by a hairline.
- Accent: Wren purple / lavender (around #8b7cf6 to #a594ff in dark; deeper in light).
- A faint purple glow under the bottom edge of the window (like Quarra) and one small starfield
  patch behind the logo in the sidebar header (like T3 Code's header). Nothing else decorative.
- Layout: dense grid like Quarra. Greeting row; 2×2 block of stat tiles with sparklines beside a
  large 30-day dot chart panel; recent meetings and recent dictations below as list panels.
- Fonts: Inter for both display and body.

## Direction B — Quiet

Same black and purple as A, but far sparser, like T3 Code's empty new-thread screen.

- Mostly empty black. One huge hero number (time saved, set very large, around 96–120 px) with a
  short line under it; the other three stats as a single quiet row of small figures.
- One dot chart, wide and low. Recent dictations as a big, airy list (larger text, no card
  boxes, hairline dividers). Recent meetings as a compact list or a single row.
- Fewer borders: separation by space more than by boxes.
- Fonts: Geist Serif for display (the hero number and headings), Geist for body.

## Direction C — Dither

Nightshift's influence.

- Dark panels (#0d0f0d-ish, a touch green) with large radii. One panel at the top of the page
  carries a pixel-dithered gradient band (ordered/Bayer dither drawn on a canvas or with CSS,
  green to near-black, no photo). The rest stays dark and calm.
- Accent: lime green (around #b7d82a), with a softer green (#6fc9a8) for secondary states.
- Pill chips for app names and tags; stat tiles with thin dividers between them like Nightshift's
  stat tiles. Dot chart columns can use the dithered look.
- Fonts: Instrument Sans for both display and body.

## Direction D — Warm frame

Fulcrum and Truely's influence, in dark.

- Warm charcoal instead of pure black (window background around #1a1816, panels #211f1c, borders
  warm grey). Light theme warm off-white (around #f4f2ee with white panels, like Fulcrum).
- Accent: orange (around #ff6a2b / #f06b2c).
- The page content sits in a rounded frame inset from the window edges (8–12 px gap all round,
  radius about 16 px), with the sidebar outside the frame on the window background, like Truely
  and Fulcrum. Larger corner radii on panels (14–18 px).
- Big bold numerals in the stat tiles; ranked bar list for busiest hours or top apps is welcome.
- Fonts: Hedvig Letters Serif for display (headings and big numbers), Hedvig Letters Sans for body.
