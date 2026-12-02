// Reads the load-in's state (src/lib/loadIn.ts) from a running Wren's main window through WebView2's DevTools
// port. Used by scripts/live-load-in.ps1.
//   node scripts/lib/cdp-load-in.mjs <port>   prints one line of JSON:
//   measures: each load-in played (ms), preload: still waiting to play, moving: parts still animating
import { chromium } from "playwright-core";

const [port] = process.argv.slice(2);
let browser = null;
for (let i = 0; i < 60 && !browser; i++) {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
  if (!browser) await new Promise((r) => setTimeout(r, 500));
}
if (!browser) throw new Error(`no DevTools port at ${port}`);
try {
  let main = null;
  for (let i = 0; i < 40 && !main; i++) {
    main = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => !p.url().includes("popup") && p.url() !== "about:blank");
    if (!main) await new Promise((r) => setTimeout(r, 250));
  }
  if (!main) throw new Error("no main window page");
  const state = await main.evaluate(() => ({
    page: location.hash,
    measures: performance.getEntriesByName("wren:load-in").map((m) => Math.round(m.duration)),
    preload: document.documentElement.classList.contains("is-preload"),
    moving: [...document.querySelectorAll(".panel, .nav-item, .rows__item, .sidebar__brand")].filter((el) => el.getAnimations().length > 0).length,
    visibility: document.visibilityState,
  }));
  console.log(JSON.stringify(state));
} finally {
  // Disconnect only; the WebView2 keeps running.
  await browser.close();
}
