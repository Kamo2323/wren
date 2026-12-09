// Screenshots of every main-window page of the real front end, for the C2 redesign and its hill climb.
// Runs the built app in browser mock mode (no Tauri) with the C2 mock-up's data (`?mock=c2`, src/lib/mockC2.ts)
// and a clock fixed at Wednesday 2 December 2026, 09:30 in London, waits for every animation to finish,
// then shoots each page in dark and light at 1200×800 and 960×640. Two runs give the same pixels.
// Uses the installed Microsoft Edge (scripts/lib/browser.mjs). The README's "Screenshots of every page"
// section documents the flags and the output; `node scripts/shots.mjs --help` prints them.
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { launchEdge } from "./lib/browser.mjs";
import { settle, wait } from "./lib/util.mjs";
import { C2_NOW } from "../src/lib/mockC2.ts";
import { GALLERY_SECTIONS } from "../src/lib/gallery.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

// ---------------------------------------------------------------- what to shoot

const OPEN_MEETING = "Weekly sync with Sarah";

/** Page ids are the file-name prefix. `hash` is the app's page; `query` adds mock switches. */
const PAGES = [
  { id: "home", label: "Home", hash: "home" },
  { id: "meetings", label: "Meetings", hash: "meetings" },
  { id: "meeting-notes", label: "Meeting · My notes", hash: "meetings", tab: "My notes" },
  { id: "meeting-transcript", label: "Meeting · Transcript", hash: "meetings", tab: "Transcript" },
  { id: "meeting-enhanced", label: "Meeting · Enhanced", hash: "meetings", tab: "Enhanced" },
  { id: "history", label: "History", hash: "history" },
  { id: "dictionary", label: "Dictionary", hash: "dictionary" },
  { id: "stats", label: "Stats", hash: "stats" },
  { id: "settings", label: "Settings", hash: "settings" },
  // Settings → Speech engine's Model picker (Ticket 05), scrolled to its section: a second model on disk,
  // a download running, a meeting recording, a custom model, and an updater on an old speech runtime
  { id: "settings-models", label: "Settings · Model picker", hash: "settings", query: "models=installed", section: "Speech engine" },
  { id: "settings-models-download", label: "Settings · Model download", hash: "settings", query: "models=downloading", section: "Speech engine" },
  { id: "settings-models-meeting", label: "Settings · Models in a meeting", hash: "settings", query: "models=meeting", section: "Speech engine" },
  { id: "settings-models-custom", label: "Settings · Custom model", hash: "settings", query: "models=custom", section: "Speech engine" },
  { id: "settings-models-old", label: "Settings · Old speech runtime", hash: "settings", query: "models=offer-old", section: "Speech engine" },
  // the one-time Cohere Transcribe 2 Nano offer on Home, for an updater on Parakeet, then on old Whisper
  { id: "home-offer", label: "Home · Cohere offer", hash: "home", query: "models=offer" },
  { id: "home-offer-old", label: "Home · Cohere offer, old runtime", hash: "home", query: "models=offer-old" },
  // first-run speech setup, before the user starts it
  { id: "setup", label: "Setup", hash: "setup", query: "setup=needed" },
  // full-window C2 Welcome guide steps (v0.2.0)
  { id: "welcome-start", label: "Welcome · Start", hash: "home", query: "welcome=welcome&setup=needed" },
  { id: "welcome-cpu", label: "Welcome · Windows CPU", hash: "home", query: "welcome=welcome&setup=needed&tier=cpu" },
  { id: "welcome-profile", label: "Welcome · Name & shortcut", hash: "home", query: "welcome=profile&setup=running" },
  { id: "welcome-permissions", label: "Welcome · Permissions (Mac)", hash: "home", query: "welcome=permissions&setup=running" },
  { id: "welcome-microphone", label: "Welcome · Microphone", hash: "home", query: "welcome=microphone&setup=running" },
  { id: "welcome-speech", label: "Welcome · Speech progress", hash: "home", query: "welcome=speech&setup=running" },
  { id: "welcome-error", label: "Welcome · Speech error", hash: "home", query: "welcome=speech&setup=failed" },
  { id: "welcome-try", label: "Welcome · Try it", hash: "home", query: "welcome=try&setup=done" },
  // The shared-parts gallery (src/gallery, mock mode only), one shot per section at its full height.
  // Its hover / focus / pressed cells are forced through the DevTools protocol (forceStates below).
  ...GALLERY_SECTIONS.map((s) => ({ id: `gallery-${s.id}`, label: `Parts · ${s.label}`, query: `gallery=${s.id}`, full: true })),
];
const THEMES = ["dark", "light"];
const SIZES = ["1200x800", "960x640"];

const HELP = `Usage: npm run shots -- [options]      (or: node scripts/shots.mjs [options])

Builds the app, then shoots every page with the C2 mock-up's data at a fixed date
(Wed 2 Dec 2026, 09:30) in dark and light at 1200x800 and 960x640, Mac layout.

  --pages a,b       only these pages (default: all). Ids:
                    ${PAGES.map((p) => p.id).join(", ")}
  --themes a,b      dark, light (default: both)
  --sizes a,b       e.g. 1200x800,960x640 (default: both)
  --windows         Windows layout instead of Mac (no traffic lights, Windows wording)
  --starfield       Settings > Appearance > Starfield switched on (off by default, as on a new install)
  --out DIR         output folder (default: .screens/mac, or .screens/windows with --windows;
                    -starfield is added to the folder name with --starfield)
  --full            also shoot each page at its full scroll height (<name>-full.png);
                    the gallery-* pages (shared parts) are always shot at full height
  --scale N         device pixel ratio (default: 1)
  --compare DIR     compare each shot with the same file in DIR; differences go to <out>/diff/,
                    exit code 1 if any shot differs or is missing there
  --no-build        shoot the existing dist/ (skip npm run build)
  --list            print the page ids and exit
  --help            this text

Output in <out>: <page>-<theme>-<size>.png for every shot, contact-sheet.png (all shots),
sheet-dark.png, sheet-light.png, sheet-1200.png, sheet-960.png, and shots.json.
Exit code 1 if a page logs an error, a request fails, or a page never settles.`;

function parseArgs(argv) {
  const o = { pages: null, themes: THEMES, sizes: SIZES, windows: false, starfield: false, out: null, full: false, scale: 1, compare: null, build: true };
  const value = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) fail(`${flag} needs a value`);
    return v;
  };
  const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else if (a === "--list") {
      for (const p of PAGES) console.log(`${p.id.padEnd(20)} ${p.label}`);
      process.exit(0);
    } else if (a === "--pages" || a === "--only") o.pages = list(value(i++, a));
    else if (a === "--themes") o.themes = list(value(i++, a));
    else if (a === "--sizes") o.sizes = list(value(i++, a));
    else if (a === "--windows") o.windows = true;
    else if (a === "--starfield") o.starfield = true;
    else if (a === "--out") o.out = value(i++, a);
    else if (a === "--full") o.full = true;
    else if (a === "--scale") o.scale = Number(value(i++, a));
    else if (a === "--compare") o.compare = value(i++, a);
    else if (a === "--no-build") o.build = false;
    else fail(`unknown option ${a}\n\n${HELP}`);
  }
  const unknown = (o.pages ?? []).filter((id) => !PAGES.some((p) => p.id === id));
  if (unknown.length) fail(`unknown page ${unknown.join(", ")}. Pages: ${PAGES.map((p) => p.id).join(", ")}`);
  const badTheme = o.themes.filter((t) => !THEMES.includes(t));
  if (badTheme.length) fail(`unknown theme ${badTheme.join(", ")}. Themes: ${THEMES.join(", ")}`);
  for (const s of o.sizes) if (!/^\d+x\d+$/.test(s)) fail(`bad size ${s} (use WIDTHxHEIGHT, e.g. 1200x800)`);
  if (!(o.scale > 0)) fail("--scale needs a number above 0");
  o.out = resolve(root, o.out ?? join(".screens", `${o.windows ? "windows" : "mac"}${o.starfield ? "-starfield" : ""}`));
  if (o.compare) {
    o.compare = resolve(root, o.compare);
    if (!existsSync(o.compare)) fail(`--compare folder not found: ${o.compare}`);
  }
  return o;
}

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

const opts = parseArgs(process.argv.slice(2));
const pages = opts.pages ? PAGES.filter((p) => opts.pages.includes(p.id)) : PAGES;
const platform = opts.windows ? "windows" : "macos";
const layout = opts.windows ? "Windows" : "Mac";
const look = `${layout} layout${opts.starfield ? ", starfield on" : ""}`;
const shotName = (page, theme, size, full = false) => `${page}-${theme}-${size}${full ? "-full" : ""}.png`;

if (opts.build) {
  const r = spawnSync("npm run build", { cwd: root, stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (!existsSync(join(dist, "index.html"))) fail("dist/index.html is missing: run without --no-build");
mkdirSync(opts.out, { recursive: true });

// ---------------------------------------------------------------- static server: dist/ and the shots

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};
function inside(dir, file) {
  const rel = relative(dir, file);
  return rel && !rel.startsWith("..") && !rel.includes(`..${sep}`);
}
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = decodeURIComponent(url.pathname);
  const [dir, rest] = path.startsWith("/__shots/") ? [opts.out, path.slice("/__shots/".length)] : [dist, path];
  let file = join(dir, rest);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!inside(dir, file) || !existsSync(file)) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- shooting

// Software rendering with Skia's portable code paths, so gradients and edges rasterise the same every run.
const browser = await launchEdge({ args: ["--disable-gpu", "--disable-skia-runtime-opts", "--disable-partial-raster"] });
const problems = [];

/**
 * Runs in the page before the app. Counts DOM changes from the start, so settle() (lib/util.mjs) can tell
 * when the page has stopped changing, and keeps a list of ResizeObservers, so freeze() can have every
 * measured drawing (a canvas sized to its box) measured again once nothing is moving.
 */
function instrument() {
  window.__settleMutations = 0;
  new MutationObserver(() => window.__settleMutations++).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  const observers = new Set();
  const Native = window.ResizeObserver;
  window.ResizeObserver = class extends Native {
    constructor(callback) {
      super(callback);
      this.targets = new Map();
      observers.add(this);
    }
    observe(target, options) {
      this.targets.set(target, options);
      super.observe(target, options);
    }
    unobserve(target) {
      this.targets.delete(target);
      super.unobserve(target);
    }
    disconnect() {
      this.targets.clear();
      observers.delete(this);
      super.disconnect();
    }
  };
  // Observing a target again reports its current size, so the callback runs with the final layout.
  window.__shotRemeasure = () => {
    for (const ro of observers) {
      for (const [target, options] of ro.targets) {
        Native.prototype.unobserve.call(ro, target);
        Native.prototype.observe.call(ro, target, options);
      }
    }
    window.dispatchEvent(new Event("resize"));
  };
}

/**
 * Makes the finished state permanent before a shot, so two runs give the same pixels:
 * - each finished animation's end state is written into the element's style and the animation is
 *   dropped. The page looks the same, but nothing is left on a compositor layer, whose rasterising varies
 *   from run to run (seen as 1 to 12 % of the pixels changing on Meetings and Setup);
 * - then anything drawn to a measured size is measured again, because a canvas drawn while its panel was
 *   still sliding in got a slightly different size (Home's wave, a few pixels).
 */
async function freeze(page) {
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      if (a.playState !== "finished") continue;
      try {
        a.commitStyles();
        a.cancel();
      } catch {
        // a pseudo-element's animation can't be committed: leave it as it is
      }
    }
    window.__shotRemeasure?.();
  });
  await settle(page, { minMs: 150, quietMs: 150 });
}

async function capture(page, path) {
  await freeze(page);
  await page.screenshot({ path, animations: "disabled", caret: "hide" });
}

/**
 * Forces :hover, :focus-visible, :active and the like on elements marked data-force="hover active" (the parts
 * gallery's state cells), through the DevTools protocol, so a shot shows each part's real state rules without
 * a mouse. The session has to stay open until the shot is taken; the caller detaches it.
 */
async function forceStates(ctx, page) {
  if (!(await page.locator("[data-force]").count())) return null;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-force]" });
  for (const nodeId of nodeIds) {
    const { attributes } = await cdp.send("DOM.getAttributes", { nodeId });
    const states = (attributes[attributes.indexOf("data-force") + 1] ?? "").split(/\s+/).filter(Boolean);
    if (states.length) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: states });
  }
  return cdp;
}

/** Grows the window to the page's full height (the page scrolls inside the window, not the body). */
async function growToFullHeight(page, width, height) {
  // Only real scrollers count: a visually hidden table (overflow hidden in a 1 px box) isn't page height.
  const extra = await page.evaluate(() =>
    Math.max(
      0,
      ...[...document.querySelectorAll("*")]
        .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY))
        .map((el) => el.scrollHeight - el.clientHeight)
        .filter((d) => d > 0),
    ),
  );
  const full = Math.min(height + extra, 6000);
  await page.setViewportSize({ width, height: full });
  await settle(page, { minMs: 200 });
  return full;
}

/** Clicks without moving the mouse, so nothing is hovered or focused in the shot. */
async function press(locator, what) {
  await locator.first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => {
    throw new Error(`couldn't find ${what}`);
  });
  await locator.first().dispatchEvent("click");
}

async function shoot(spec, theme, size) {
  const [width, height] = size.split("x").map(Number);
  const name = shotName(spec.id, theme, size);
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: opts.scale,
    locale: "en-GB",
    timezoneId: "Europe/London",
    colorScheme: theme,
    reducedMotion: "no-preference",
  });
  await ctx.clock.setFixedTime(C2_NOW);
  await ctx.addInitScript(instrument);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console error: ${m.text()}`));
  page.on("requestfailed", (r) => errors.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  page.on("response", (r) => r.status() >= 400 && errors.push(`HTTP ${r.status()}: ${r.url()}`));
  const query = ["mock=c2", `theme=${theme}`, `platform=${platform}`, opts.starfield && "starfield=on", spec.query].filter(Boolean).join("&");
  let file = null;
  let full = null;
  let shotHeight = height;
  let cdp = null;
  try {
    await page.goto(`${base}/index.html?${query}${spec.hash ? `#${spec.hash}` : ""}`);
    // past the load-in (src/lib/loadIn.ts: under 1 s, plays on every shot, as each is a fresh launch)
    let settled = await settle(page, { minMs: 1600 });
    if (spec.tab) {
      await press(page.getByText(OPEN_MEETING, { exact: true }), `the "${OPEN_MEETING}" meeting`);
      await press(page.getByRole("tab", { name: spec.tab }), `the ${spec.tab} tab`);
      settled = (await settle(page, { minMs: 300 })) && settled;
      const selected = await page.getByRole("tab", { name: spec.tab }).first().getAttribute("aria-selected");
      if (selected !== "true") errors.push(`the ${spec.tab} tab didn't open`);
    }
    if (spec.section) {
      await press(page.locator(".settings-index").getByRole("button", { name: spec.section }), `the ${spec.section} section`);
      settled = (await settle(page, { minMs: 600 })) && settled;
    }
    cdp = await forceStates(ctx, page);
    if (cdp) settled = (await settle(page, { minMs: 300 })) && settled;
    if (!settled) errors.push("the page never stopped changing (still animating or updating after 12 s)");
    const empty = await page.evaluate(() => !document.querySelector("#root")?.textContent?.trim());
    if (empty) errors.push("the page is blank");

    if (spec.full) shotHeight = await growToFullHeight(page, width, height);
    await capture(page, join(opts.out, name));
    file = name;
    if (opts.full && !spec.full) {
      await growToFullHeight(page, width, height);
      await capture(page, join(opts.out, shotName(spec.id, theme, size, true)));
      full = shotName(spec.id, theme, size, true);
    }
  } catch (e) {
    errors.push(e.message.split("\n")[0]);
  } finally {
    await cdp?.detach().catch(() => {});
    await ctx.close();
  }
  for (const e of errors) problems.push(`${name}: ${e}`);
  console.log(`  ${name}${errors.length ? `  (${errors.length} problem${errors.length > 1 ? "s" : ""})` : ""}`);
  // `file` and `full` are null when that shot wasn't taken; a shot with problems still goes on the sheets.
  return { page: spec.id, theme, size, file, full, height: shotHeight, ok: !errors.length };
}

/** Runs `jobs` with at most `n` at a time, keeping their order in the result. */
async function pool(jobs, n) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
      }
    }),
  );
  return out;
}

console.log(`Shooting ${pages.length} page(s) × ${opts.themes.length} theme(s) × ${opts.sizes.length} size(s), ${look}, into ${relative(root, opts.out) || "."}`);
const jobs = [];
for (const spec of pages) for (const theme of opts.themes) for (const size of opts.sizes) jobs.push(() => shoot(spec, theme, size));
const shots = await pool(jobs, 4);

// ---------------------------------------------------------------- contact sheets

const pageLabel = (id) => PAGES.find((p) => p.id === id).label;
const sizeLabel = (s) => s.replace("x", "×");

/** One sheet: a row per page, a column per (theme, size). Thumbnails keep the shots' relative sizes. */
async function sheet(file, title, columns, scale) {
  const cols = columns.filter((c) => shots.some((s) => s.theme === c.theme && s.size === c.size && s.file));
  if (!cols.length) return null;
  const maxW = Math.max(...cols.map((c) => Number(c.size.split("x")[0])));
  const cell = (s) => {
    const w = Number(s.size.split("x")[0]);
    const h = s.height; // taller than the window for the full-height gallery shots
    return `<figure><figcaption><b>${pageLabel(s.page)}</b> · ${s.theme} · ${sizeLabel(s.size)}</figcaption>
      <img src="${base}/__shots/${encodeURIComponent(s.file)}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}"></figure>`;
  };
  const rows = pages
    .map((p) => {
      const cells = cols.map((c) => shots.find((s) => s.page === p.id && s.theme === c.theme && s.size === c.size && s.file));
      return cells.some(Boolean) ? `<div class="row">${cells.map((s) => (s ? cell(s) : `<figure class="gap"></figure>`)).join("")}</div>` : "";
    })
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; padding: 20px 24px 28px; background: #18181b; color: #d4d4d8; font: 13px/1.3 "Segoe UI", system-ui, sans-serif; }
    h1 { margin: 0 0 16px; font-size: 15px; font-weight: 600; color: #fafafa; }
    .row { display: flex; gap: 18px; margin-bottom: 18px; align-items: flex-start; }
    figure { margin: 0; width: ${Math.round(maxW * scale)}px; }
    figcaption { margin-bottom: 6px; white-space: nowrap; }
    figcaption b { color: #fafafa; font-weight: 600; }
    img { display: block; border-radius: 6px; outline: 1px solid #3f3f46; }
  </style></head><body><h1>${title}</h1>${rows}</body></html>`;
  const width = 24 * 2 + cols.length * Math.round(maxW * scale) + (cols.length - 1) * 18;
  const page = await browser.newPage({ viewport: { width, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: join(opts.out, file), fullPage: true });
  await page.close();
  return file;
}

const all = [];
for (const size of opts.sizes) for (const theme of opts.themes) all.push({ theme, size });
const sheets = [];
const add = (f) => f && sheets.push(f) && console.log(`  ${f}`);
console.log("Contact sheets");
add(await sheet("contact-sheet.png", `Wren · ${look} · every page`, all, 0.32));
for (const theme of opts.themes) {
  add(await sheet(`sheet-${theme}.png`, `Wren · ${look} · ${theme}`, opts.sizes.map((size) => ({ theme, size })), 0.5));
}
for (const size of opts.sizes) {
  add(await sheet(`sheet-${size.split("x")[0]}.png`, `Wren · ${look} · ${sizeLabel(size)}`, opts.themes.map((theme) => ({ theme, size })), 0.5));
}

// ---------------------------------------------------------------- compare with an earlier run

let differing = 0;
if (opts.compare) {
  console.log(`Compared with ${relative(root, opts.compare) || opts.compare}`);
  const diffDir = join(opts.out, "diff");
  const page = await browser.newPage();
  for (const file of shots.flatMap((s) => [s.file, s.full].filter(Boolean))) {
    const mine = join(opts.out, file);
    const theirs = join(opts.compare, file);
    if (!existsSync(mine)) continue;
    if (!existsSync(theirs)) {
      differing++;
      console.log(`  ${file}: missing in the other folder`);
      continue;
    }
    const a = readFileSync(mine);
    const b = readFileSync(theirs);
    if (a.equals(b)) {
      console.log(`  ${file}: identical`);
      continue;
    }
    // Different bytes: count the pixels that differ and draw them in magenta over a faded copy.
    const r = await page.evaluate(
      async ([x, y]) => {
        const load = async (b64) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          return img;
        };
        const [ia, ib] = await Promise.all([load(x), load(y)]);
        if (ia.width !== ib.width || ia.height !== ib.height) return { size: `${ib.width}×${ib.height} → ${ia.width}×${ia.height}` };
        const read = (img) => {
          const c = new OffscreenCanvas(img.width, img.height);
          const g = c.getContext("2d");
          g.drawImage(img, 0, 0);
          return g.getImageData(0, 0, img.width, img.height);
        };
        const da = read(ia);
        const db = read(ib);
        const out = new ImageData(ia.width, ia.height);
        let n = 0;
        for (let i = 0; i < da.data.length; i += 4) {
          const same = da.data[i] === db.data[i] && da.data[i + 1] === db.data[i + 1] && da.data[i + 2] === db.data[i + 2] && da.data[i + 3] === db.data[i + 3];
          const grey = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 3;
          if (!same) n++;
          out.data.set(same ? [grey, grey, grey, 60] : [255, 0, 200, 255], i);
        }
        const c = new OffscreenCanvas(ia.width, ia.height);
        c.getContext("2d").putImageData(out, 0, 0);
        const blob = await c.convertToBlob({ type: "image/png" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { n, total: da.data.length / 4, png: btoa(bin) };
      },
      [a.toString("base64"), b.toString("base64")],
    );
    if (r.size) {
      differing++;
      console.log(`  ${file}: size differs (${r.size})`);
    } else if (r.n === 0) {
      console.log(`  ${file}: identical pixels (different PNG bytes)`);
    } else {
      differing++;
      mkdirSync(diffDir, { recursive: true });
      writeFileSync(join(diffDir, file), Buffer.from(r.png, "base64"));
      console.log(`  ${file}: ${r.n} px differ (${((100 * r.n) / r.total).toFixed(2)}%), see ${relative(root, join(diffDir, file))}`);
    }
  }
  await page.close();
}

await browser.close();
server.close();

// ---------------------------------------------------------------- manifest and result

const git = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" });
writeFileSync(
  join(opts.out, "shots.json"),
  `${JSON.stringify(
    {
      layout: platform,
      starfield: opts.starfield,
      clock: new Date(C2_NOW).toISOString(),
      timezone: "Europe/London",
      data: "?mock=c2 (src/lib/mockC2.ts, from docs/design/redesign/directions/shared/data.js)",
      scale: opts.scale,
      commit: git.status === 0 ? git.stdout.trim() : null,
      shots: shots.map(({ page, theme, size, file, full }) => ({ page, theme, size, file, ...(full ? { full } : {}) })),
      sheets,
    },
    null,
    2,
  )}\n`,
);

const ok = shots.filter((s) => s.ok).length;
console.log(`${ok} of ${shots.length} shots clean, ${sheets.length} contact sheets, in ${opts.out}`);
if (problems.length) {
  console.error(`${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ${p}`);
}
if (opts.compare) console.log(differing ? `${differing} shot(s) differ from ${opts.compare}` : `every shot matches ${opts.compare}`);
process.exit(problems.length || differing ? 1 : 0);
