// Walks every page of the running live-check Wren (scripts/live-check.ps1) in each theme and window size,
// saving a real-window shot of each (title bar included) and the numbers that go with it. Ticket 15.
//   node scripts/live-walk.mjs --out <dir> [--port 9355] [--ctl .live-test/ctl]
//        [--sizes 1200x800,960x640] [--themes dark,light] [--pages home,meetings,...]
// Pages are switched by clicking the sidebar (DevTools input events, nothing reaches Windows), the theme by
// clicking the top strip's switch. Writes <dir>/walk.json: per shot the caption and page pixels, the window
// and page sizes, sideways overflow, and every console error or page error seen during the walk.
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const port = Number(opt("--port", "9355"));
const ctl = resolve(opt("--ctl", join(repo, ".live-test", "ctl")));
const out = resolve(opt("--out", join(repo, ".live-test", "walk")));
const sizes = opt("--sizes", "1200x800,960x640").split(",");
const themes = opt("--themes", "dark,light").split(",");
const OPEN_MEETING = "Weekly sync with Sarah";
const ALL = [
  { id: "home", nav: "home" },
  { id: "meetings", nav: "meetings" },
  { id: "meeting-notes", nav: "meetings", tab: "My notes" },
  { id: "meeting-transcript", nav: "meetings", tab: "Transcript" },
  { id: "meeting-enhanced", nav: "meetings", tab: "Enhanced" },
  { id: "history", nav: "history" },
  { id: "dictionary", nav: "dictionary" },
  { id: "stats", nav: "stats" },
  { id: "settings", nav: "settings" },
  { id: "settings-bottom", nav: "settings", scroll: "bottom" },
];
const only = opt("--pages", null)?.split(",");
const pages = only ? ALL.filter((p) => only.includes(p.id)) : ALL;
mkdirSync(out, { recursive: true });

function grab(args) {
  const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(repo, "scripts", "lib", "live-grab.ps1"), "-Ctl", ctl, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`live-grab failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().includes("popup") && p.url() !== "about:blank");
if (!page) throw new Error("no main page");
const errors = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push({ type: m.type(), text: m.text(), at: Date.now() }); });
page.on("pageerror", (e) => errors.push({ type: "pageerror", text: String(e), at: Date.now() }));

/** Waits until nothing animates and the DOM has been quiet for 300 ms (max 6 s). */
async function settle() {
  await page.waitForTimeout(250);
  await page.evaluate(() => new Promise((done) => {
    let last = performance.now();
    const mo = new MutationObserver(() => { last = performance.now(); });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const t0 = performance.now();
    const tick = () => {
      const moving = document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity).length;
      if ((!moving && performance.now() - last > 300) || performance.now() - t0 > 6000) { mo.disconnect(); done(); } else requestAnimationFrame(tick);
    };
    tick();
  }));
}

async function goTo(p) {
  const onPage = await page.evaluate(() => document.querySelector(".nav-item.is-active")?.getAttribute("data-page"));
  // Leave an open meeting first: clicking Meetings again shows the list.
  if (p.nav !== onPage || p.tab || p.nav === "meetings") {
    if (p.nav === "meetings" && onPage === "meetings") await page.click('.nav-item[data-page="home"]');
    await page.click(`.nav-item[data-page="${p.nav}"]`);
    await settle();
  }
  // Wren reopens the last meeting when Meetings is clicked again (Meetings.tsx `lastOpen`): back to the list.
  if (p.nav === "meetings" && (await page.locator(".back-link").count())) {
    await page.click(".back-link");
    await settle();
  }
  if (p.tab) {
    await page.getByText(OPEN_MEETING, { exact: true }).first().click();
    await settle();
    await page.getByRole("tab", { name: p.tab }).first().click();
    await settle();
  }
  await page.evaluate((s) => {
    const sc = document.querySelector(".main-scroll");
    if (sc) sc.scrollTop = s === "bottom" ? sc.scrollHeight : 0;
    // An open meeting scrolls inside its own column too.
    for (const el of document.querySelectorAll(".main-scroll *")) {
      const st = getComputedStyle(el);
      if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 4) el.scrollTop = s === "bottom" ? el.scrollHeight : 0;
    }
  }, p.scroll ?? "top");
  await page.waitForTimeout(350);
}

const shots = [];
for (const size of sizes) {
  const [w, h] = size.split("x").map(Number);
  grab(["-Width", String(w), "-Height", String(h)]);
  for (const theme of themes) {
    await page.click(`.theme-switch__btn[data-theme-opt="${theme}"]`);
    await page.waitForTimeout(700);
    for (const p of pages) {
      const errBefore = errors.length;
      await goTo(p);
      const file = join(out, `${p.id}-${theme}-${size}.png`);
      const g = grab(["-Out", file]);
      const dom = await page.evaluate(() => {
        const sc = document.querySelector(".main-scroll");
        const wide = [...document.querySelectorAll(".main-scroll *")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > innerWidth + 1;
        }).length;
        return {
          viewport: `${innerWidth}x${innerHeight}`,
          dpr: devicePixelRatio,
          theme: document.documentElement.dataset.theme ?? document.documentElement.className,
          heading: document.querySelector(".main-head")?.textContent?.trim().slice(0, 40),
          sidewaysScroll: sc ? sc.scrollWidth > sc.clientWidth + 1 : null,
          pastRightEdge: wide,
        };
      });
      const shot = { id: p.id, theme, size, ...g, ...dom, newErrors: errors.slice(errBefore).map((e) => e.text) };
      shots.push(shot);
      console.log(JSON.stringify(shot));
    }
  }
}
writeFileSync(join(out, "walk.json"), JSON.stringify({ at: new Date().toISOString(), shots, errors }, null, 2));
console.log(`walk done: ${shots.length} shots, ${errors.length} console errors/warnings`);
await browser.close();
