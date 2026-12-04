// Measures page overflow in an open meeting at 960x640 with banners, in WebKit and Chromium.
// node .scratch/c2-ui-polish/tools/measure-banners.mjs [query]   (serves dist/)
import { chromium, webkit } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
const dist = resolve("dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let file = join(dist, decodeURIComponent(url.pathname));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const queries = process.argv[2] ? [process.argv[2]] : [
  "mock=c2&platform=macos&others=Glaido&accessibility=0",
  "mock=c2&platform=macos&others=Glaido",
  "mock=c2&platform=windows&others=Glaido",
  "mock=c2&platform=macos",
];
const sizes = [[960, 640], [1200, 800]];
for (const [name, type] of [["webkit", webkit], ["chromium", chromium]]) {
  const browser = name === "chromium" ? await type.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }) : await type.launch();
  for (const q of queries) for (const [w, h] of sizes) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(`${base}/index.html?${q}#meetings`);
    await page.getByText("Weekly sync with Sarah").first().click();
    await page.waitForSelector(".meeting-view:not(.meeting-view--loading)");
    await page.waitForTimeout(1200);
    const m = await page.evaluate(() => {
      const s = document.querySelector(".main-scroll");
      const mv = document.querySelector(".meeting-view");
      const banners = [...document.querySelectorAll(".main-scroll > .banner-wrap")].map((b) => Math.round(b.getBoundingClientRect().height));
      return { overflow: s.scrollHeight - s.clientHeight, banners, meeting: Math.round(mv.getBoundingClientRect().height), scroll: s.clientHeight };
    });
    console.log(name.padEnd(9), `${w}x${h}`, q.padEnd(56), JSON.stringify(m));
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-${w}x${h}-${q.replace(/[^a-z0-9]+/gi, "_")}.png` });
    await page.close();
  }
  await browser.close();
}
server.close();
