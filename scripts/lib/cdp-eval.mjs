// Runs JavaScript in a running Wren window through WebView2's DevTools port and prints the result as JSON
// (scripts/live-check.ps1, ticket 15). Nothing reaches Windows' input: clicks and hovers are DevTools input events.
//   node scripts/lib/cdp-eval.mjs <port> <main|popup> <script.js | -e "<async function body>">
// The body runs in the page as an async function; `return` a JSON-able value.
// With --click <selector> (before the body) it clicks that element through DevTools first;
// with --press <key> it presses that key through DevTools first;
// with --shot <file.png> it saves the page (content only, device pixels) after the body has run;
// with --reduced-motion it keeps prefers-reduced-motion: reduce emulated while the body runs (and reloads first
// with --reload, so a launch-time choice like the load-in sees it).
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { argValue } from "./util.mjs";

const argv = process.argv.slice(2);
const [port, target] = argv;
const opt = (name) => argValue(argv, name);
const flag = (name) => argv.includes(name);
const inline = opt("-e");
const file = !inline && argv[2] && !argv[2].startsWith("-") ? argv[2] : null;
const body = inline ?? (file ? readFileSync(file, "utf8") : "return document.title;");

let browser = null;
for (let i = 0; i < 60 && !browser; i++) {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
  if (!browser) await new Promise((r) => setTimeout(r, 500));
}
if (!browser) throw new Error(`no DevTools port at ${port}`);
try {
  let page = null;
  for (let i = 0; i < 40 && !page; i++) {
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => (target === "popup" ? p.url().includes("popup") : !p.url().includes("popup") && p.url() !== "about:blank"));
    if (!page) await new Promise((r) => setTimeout(r, 250));
  }
  if (!page) throw new Error(`no ${target} page`);
  if (flag("--reduced-motion")) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (flag("--reload")) {
      await page.reload();
      await page.waitForTimeout(2500);
    }
  }
  const click = opt("--click");
  if (click) await page.click(click, { timeout: 5000 });
  const hover = opt("--hover");
  if (hover) await page.hover(hover, { timeout: 5000 });
  const press = opt("--press");
  if (press) await page.keyboard.press(press);
  const result = await page.evaluate(`(async () => { ${body} })()`);
  const shot = opt("--shot");
  if (shot) await page.screenshot({ path: shot });
  if (flag("--reduced-motion") && !flag("--keep")) await page.emulateMedia({ reducedMotion: null });
  console.log(JSON.stringify(result ?? null));
} finally {
  await browser.close(); // disconnect only; the WebView2 keeps running
}
