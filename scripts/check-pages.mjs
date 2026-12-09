// Behaviour checks for the Task 7 pages in mock mode (no Tauri): keyboard, saving, undo, banner.
// Run after `npm run build`:  node scripts/check-pages.mjs   (exit code 1 on any failure)
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchEdge } from "./lib/browser.mjs";
import { wait } from "./lib/util.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let file = join(dist, decodeURIComponent(url.pathname));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchEdge();
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(`console.error: ${m.text()} ${m.location()?.url ?? ""}`));

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const toast = () => page.locator(".toast").textContent().catch(() => "");

// History: Ctrl+F focuses search, search narrows, Escape restores
await page.goto(`${base}/index.html#history`);
await page.waitForSelector(".tcard");
const all = await page.locator(".tcard").count();
// The retention rule is said once, in the description; the totals are a live region in the header, level with the panels
const historyHead = () =>
  page.evaluate(() => {
    const results = document.querySelector('.page-header .history-results[aria-live="polite"]');
    return {
      desc: document.querySelector(".page-header__desc")?.textContent ?? "",
      rule: (document.querySelector(".page--history")?.textContent?.match(/deleted/gi) ?? []).length,
      results: results?.textContent ?? "",
      offEdge: Math.abs((results?.getBoundingClientRect().right ?? 0) - document.querySelector(".history-day").getBoundingClientRect().right),
    };
  });
const head = await historyHead();
check("History says once that dictations are deleted after 3 days, and that a click copies", head.rule === 1 && /3 days, then deleted\. Click one to copy it\./.test(head.desc), head.desc);
check("History's totals are a live region in the header, ending at the panels' right edge", head.results.startsWith(`${all} dictations · `) && head.results.endsWith(" in 3 days") && head.offEdge < 1, `${head.results}, ${head.offEdge} px off`);
await page.keyboard.press("Control+f");
check("Ctrl+F focuses the search box", await page.evaluate(() => document.activeElement?.classList.contains("searchbox__input")));
await page.keyboard.type("settings");
await wait(400);
const some = await page.locator(".tcard").count();
check("search narrows the list", some > 0 && some < all, `${all} → ${some}`);
const found = (await historyHead()).results;
check("History's header counts the matches while searching", found === `${some} ${some === 1 ? "match" : "matches"} in 3 days for “settings”`, found);
check("matches are marked", (await page.locator(".tcard mark").count()) >= some);
await page.keyboard.press("Escape");
await wait(300);
check("Escape clears the search", (await page.locator(".tcard").count()) === all);

// Fix a word: the card keeps the fix after leaving the page (the store rewrote it), and Undo works
await page.goto(`${base}/index.html#history`);
await page.waitForSelector(".tcard");
const card = page.locator(".tcard", { hasText: "normaliseEngineStatus" });
await card.hover();
await card.getByRole("button", { name: "Fix a word" }).click();
await page.locator(".tcard.is-fixing .word", { hasText: "normaliseEngineStatus" }).click();
await page.keyboard.type("normaliseEngineState");
await page.keyboard.press("Enter");
await wait(300);
check("fix shows Undo in its toast", (await toast())?.startsWith("Fixed") && (await page.locator(".toast__action").count()) === 1);
await page.evaluate(() => (location.hash = "#home"));
await page.waitForSelector(".page--home");
await page.evaluate(() => (location.hash = "#history"));
await page.waitForSelector(".tcard");
check("the fix is still there after leaving History", (await page.locator(".tcard", { hasText: "normaliseEngineState " }).count()) === 1);
const fixCard = page.locator(".tcard", { hasText: "normaliseEngineState " });
await fixCard.hover();
await fixCard.getByRole("button", { name: "Fix a word" }).click();
await page.locator(".tcard.is-fixing .word", { hasText: "Rename" }).click();
await page.keyboard.type("Retitle");
await page.keyboard.press("Enter");
await wait(250);
await page.locator(".toast__action").click();
await wait(300);
check("Undo on a fix puts the card text back", (await page.locator(".tcard", { hasText: "Rename this function" }).count()) === 1, await toast());

// Dictionary: arrow keys move tabs; add word; undo a removal
await page.goto(`${base}/index.html#dictionary`);
await page.waitForSelector(".wordchip");
{
  // The form's button, the sort note and the last column's counts all end at the panel's 20 px edge, at rest; on
  // hover or keyboard focus the count slides clear of the delete button.
  const gaps = await page.evaluate(() => {
    const edge = document.querySelector(".dict-panel").getBoundingClientRect().right;
    const gap = (sel) => Math.round(Math.min(...[...document.querySelectorAll(sel)].map((e) => edge - e.getBoundingClientRect().right)));
    return [gap(".addbar__submit"), gap(".dict-panel__head .panel__note"), gap(".wordchip .dict-count")];
  });
  check("Dictionary: the button, the note and the last counts end at the 20 px edge", gaps.every((g) => g === 20), gaps.join(", "));
  const clear = () =>
    page.evaluate(() => {
      const chip = [...document.querySelectorAll(".wordchip")].find((c) => c.matches(":hover") || c.contains(document.activeElement));
      const [c, d] = [".dict-count", ".dict-del"].map((s) => chip.querySelector(s));
      return getComputedStyle(d).opacity === "1" && c.getBoundingClientRect().right <= d.getBoundingClientRect().left;
    });
  await page.locator(".wordchip").first().hover();
  await wait(400);
  const hovered = await clear();
  await page.mouse.move(0, 0);
  await page.locator(".addbar input").focus();
  await page.keyboard.press("Tab");
  await wait(400);
  check("Dictionary: delete never covers the count, on hover or keyboard focus", hovered && (await clear()), await page.evaluate(() => document.activeElement.getAttribute("aria-label")));
}
await page.getByRole("tab", { name: /Words/ }).focus();
await page.keyboard.press("ArrowRight");
check("ArrowRight moves to Replacements", (await page.getByRole("tab", { selected: true }).textContent())?.startsWith("Replacements"));
await page.keyboard.press("ArrowLeft");
const before = await page.locator(".wordchip").count();
await page.locator(".addbar input").fill("Nginx");
await page.keyboard.press("Enter");
await wait(250);
check("Add word adds a chip", (await page.locator(".wordchip").count()) === before + 1);
check("duplicate is refused", await (async () => {
  await page.locator(".addbar input").fill("NGINX");
  return page.getByRole("button", { name: "Add word" }).isDisabled();
})());
await page.locator(".addbar input").fill("");
await page.getByRole("button", { name: "Remove Tauri" }).click();
await wait(250);
check("remove shows Undo toast", (await toast())?.includes("Removed") && (await page.locator(".toast__action").count()) === 1);
await page.locator(".toast__action").click();
await wait(300);
check("Undo puts the word back", (await page.locator(".wordchip", { hasText: "Tauri" }).count()) === 1);
await page.getByRole("tab", { name: /Replacements/ }).click();
await page.locator(".drow input, .drow .toggle").first().click();
await wait(150);
check("replacement can be switched off", (await page.locator(".drow.is-muted").count()) === 1);
await page.getByRole("tab", { name: /Learned/ }).click();
await wait(200);
const firstLearned = page.locator(".drow", { hasText: "cash" });
await firstLearned.getByRole("button", { name: "Undo" }).click();
await wait(250);
await page.locator(".toast__action").click();
await wait(300);
check("undoing an Undo restores a candidate as a candidate", (await firstLearned.textContent())?.includes("Seen once"));
await firstLearned.getByRole("button", { name: "Keep" }).click();
await wait(250);
{ const t = await toast(); check("Keep promotes a candidate", t?.startsWith("Kept"), t); }
await page.locator(".drow").nth(1).getByRole("button", { name: /Delete/ }).click();
await page.locator(".drow").nth(1).getByRole("button", { name: "Delete?" }).click();
await wait(250);
check("Delete asks, then deletes", (await toast())?.startsWith("Deleted"));

// Settings: typing speed saves and Stats uses it; invalid value is put back
await page.goto(`${base}/index.html#settings`);
await page.waitForSelector("#typing-wpm");
await page.locator("#typing-wpm").scrollIntoViewIfNeeded();
{
  const pill = await page.evaluate(() => {
    const box = document.querySelector(".wpm__box").getBoundingClientRect();
    const unit = document.querySelector(".wpm__unit").getBoundingClientRect();
    const text = getComputedStyle(document.querySelector("#typing-wpm"));
    return { gap: unit.left - document.querySelector("#typing-wpm").getBoundingClientRect().right, align: text.textAlign, unit: { x: unit.left + 4, y: unit.top + 4 }, left: { x: box.left + 4, y: box.top + 17 } };
  });
  check("the typing speed sits right beside its unit", pill.align === "right" && pill.gap > 0 && pill.gap <= 8, JSON.stringify(pill));
  const fit = await page.locator("#typing-wpm").evaluate((el) => {
    const was = el.value;
    el.value = "200";
    const room = el.clientWidth - el.scrollWidth;
    el.value = was;
    return { room, pill: el.closest(".wpm__box").offsetWidth };
  });
  check("the typing speed pill fits closely round three digits", fit.room >= 0 && fit.pill <= 84, JSON.stringify(fit));
  const focused = [];
  for (const at of [pill.unit, pill.left]) {
    await page.mouse.click(at.x, at.y);
    focused.push(await page.evaluate(() => document.activeElement.id));
    await page.evaluate(() => document.activeElement.blur());
  }
  check("pressing anywhere on the typing speed pill edits it", focused.join() === "typing-wpm,typing-wpm", focused.join());
}
await page.locator("#typing-wpm").fill("70");
await page.keyboard.press("Enter");
await wait(200);
await page.locator("#typing-wpm").fill("7");
check("no error while still typing", (await page.locator("#typing-wpm").getAttribute("aria-invalid")) !== "true");
await page.locator("#typing-wpm").fill("70");
await page.keyboard.press("Enter");
check("Reset link appears after a change", (await page.getByRole("button", { name: /Reset to 52/ }).count()) === 1);
await page.getByRole("link", { name: "Stats" }).count(); // no-op
await page.locator(".nav-item", { hasText: "Stats" }).click();
await page.waitForSelector(".stats-foot");
check("Stats uses the new typing speed", (await page.locator(".stats-foot").textContent())?.includes("70 wpm"));
await page.locator(".nav-item", { hasText: "Settings" }).click();
await page.waitForSelector("#typing-wpm");
check("typing speed kept after leaving the page", (await page.locator("#typing-wpm").inputValue()) === "70");
await page.locator("#typing-wpm").fill("5");
await page.keyboard.press("Tab");
check("out-of-range speed is put back", (await page.locator("#typing-wpm").inputValue()) === "70");
check("out-of-range speed is flagged", (await page.locator("#typing-wpm").getAttribute("aria-invalid")) === "true" && (await page.locator(".wpm__error").count()) === 1);
const idleNote = await page.locator(".mictest__note").textContent();
check("the idle mic test says what it will do", idleNote === "Ready to test how loud you are.", idleNote);
await page.getByRole("button", { name: "Test microphone" }).click();
await wait(300);
check("mic test names the device it reads", (await page.locator(".mictest__note").textContent())?.includes("Listening to"));
await page.getByRole("button", { name: "Stop test" }).click();
await page.getByRole("switch", { name: "Sounds" }).click();
check("toggle flips", (await page.getByRole("switch", { name: "Sounds" }).getAttribute("aria-checked")) === "true");
await page.getByRole("button", { name: /Delete all/ }).click();
await page.getByRole("button", { name: "Delete all", exact: true }).click();
await wait(300);
check("Delete all reports how many", /Deleted \d+ dictations/.test((await toast()) ?? ""), await toast());
await page.locator(".nav-item", { hasText: "History" }).click();
await page.waitForSelector(".empty");
check("History is empty afterwards", (await page.locator(".tcard").count()) === 0);

// Banner: shown with other apps, Details goes to Settings, dismiss hides it
await page.goto(`${base}/index.html?others=Glaido#home`);
await page.waitForSelector(".banner");
check("banner names Glaido", (await page.locator(".banner").textContent())?.includes("Glaido is running"));
await page.getByRole("button", { name: "Details" }).click();
await page.waitForSelector(".setcard");
check("Details opens Settings", (await page.locator(".main-head__title").textContent()) === "Settings");
await page.evaluate(() => document.querySelector(".banner")?.setAttribute("data-probe", "1"));
await page.locator(".nav-item", { hasText: "Stats" }).click();
await page.waitForSelector(".stats-foot");
check("banner is not remounted on a page switch", (await page.locator(".banner[data-probe]").count()) === 1);
await page.getByRole("button", { name: "Hide this warning" }).click();
check("banner can be hidden", (await page.locator(".banner").count()) === 0);
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".tcard");
check("no banner when nothing else runs", (await page.locator(".banner").count()) === 0);
// An open meeting under a banner fills what is left of the window: one scrollbar, not two.
await page.goto(`${base}/index.html?mock=c2&others=Glaido#meetings`);
await page.getByText("Weekly sync with Sarah").first().click();
await page.waitForSelector(".mdoc__scroll");
const overBanner = await page.evaluate(() => { const s = document.querySelector(".main-scroll"); return [document.querySelectorAll(".banner").length, s.scrollHeight - s.clientHeight]; });
check("an open meeting under a banner does not make the page scroll", overBanner[0] === 1 && overBanner[1] <= 1, JSON.stringify(overBanner));
// Two banners (Accessibility missing and another dictation app) in the smallest window: still one scrollbar.
await page.setViewportSize({ width: 960, height: 640 });
await page.goto(`${base}/index.html?mock=c2&platform=macos&others=Glaido&accessibility=0#meetings`);
await page.getByText("Weekly sync with Sarah").first().click();
await page.waitForSelector(".mdoc__scroll");
const overTwo = await page.evaluate(() => { const s = document.querySelector(".main-scroll"); return [document.querySelectorAll(".banner").length, s.scrollHeight - s.clientHeight]; });
check("an open meeting under two banners at 960x640 does not make the page scroll", overTwo[0] === 2 && overTwo[1] <= 1, JSON.stringify(overTwo));
await page.setViewportSize({ width: 1200, height: 800 });

// UX polish (Task 11): plain engine words; when something is wrong the footer opens Settings at the engine
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".tcard");
check("engine footer says Ready", (await page.locator(".engine__text").textContent()) === "Ready");
check("engine footer names the engine below Ready (C2)", (await page.locator(".engine__model").textContent()) === "Cohere Nano on GPU");
check("a healthy engine footer is not a button", (await page.locator("button.engine").count()) === 0);
await page.goto(`${base}/index.html?engine=failed#home`);
await page.waitForSelector("button.engine");
check("failed engine footer says Speech stopped", (await page.locator(".engine__text").textContent()) === "Speech stopped");
await page.locator("button.engine").click();
await page.waitForSelector("#set-engine");
await wait(900);
check(
  "the footer opens Settings at the speech engine",
  await page.evaluate(() => {
    // at the top of the panel, or as near as the page can scroll (the group is near the end)
    const panel = document.querySelector(".main-scroll");
    const t = document.getElementById("set-engine").getBoundingClientRect().top - panel.getBoundingClientRect().top;
    const atEnd = panel.scrollTop >= panel.scrollHeight - panel.clientHeight - 1;
    return t >= 0 && (t < 120 || (atEnd && t < panel.clientHeight / 2));
  }),
);
// Settings index (C2): it marks the section being read, and a picked one even near the end.
const markedSection = () => page.locator('.settings-index [aria-current="location"]').textContent();
check("the Settings index marks Speech engine after the footer opens it", (await markedSection()) === "Speech engine");
await page.locator(".settings-index").getByRole("button", { name: "History & Updates" }).click();
await wait(900);
check("picking History & Updates in the index marks History & Updates", (await markedSection()) === "History & Updates");
await page.locator(".main-scroll").evaluate((el) => el.scrollTo({ top: 0 }));
await page.mouse.move(700, 400);
await page.mouse.wheel(0, 1);
await wait(300);
check("back at the top, the index marks General", (await markedSection()) === "General");
await page.locator(".main-scroll").evaluate((el) => {
  const top = document.querySelector("section:has(#set-dictation)").getBoundingClientRect().top - el.getBoundingClientRect().top;
  el.scrollBy({ top: top - 40 });
});
await wait(300);
check("scrolled to Dictation, the index marks Dictation", (await markedSection()) === "Dictation");
// Beside the panels the index is one column. Narrower, it's two rows above them, with every section in view.
const indexShape = () =>
  page.evaluate(() => {
    const buttons = [...document.querySelectorAll(".settings-index__item")];
    const items = buttons.map((b) => b.getBoundingClientRect());
    const panel = document.querySelector(".setgroup").getBoundingClientRect();
    const rows = [...new Set(items.map((b) => b.top))].map((top) => items.filter((b) => b.top === top));
    const gaps = rows.flatMap((row) => row.slice(1).map((b, n) => Math.round((b.left - row[n].right) * 10) / 10));
    return {
      rows: rows.map((row) => row.length).join(),
      gaps: [...new Set(gaps)].join(),
      flush: rows.every((row) => Math.abs(row[0].left - panel.left) < 1),
      above: items.every((b) => b.right <= panel.right + 1 && b.bottom <= panel.top),
      labelsFit: buttons.every((b) => b.scrollWidth <= b.clientWidth),
    };
  });
await page.locator(".main-scroll").evaluate((el) => el.scrollTo({ top: 0 }));
for (const width of [960, 1000, 1040, 1080, 1120, 1160, 1200]) {
  await page.setViewportSize({ width, height: 640 });
  await wait(250);
  const shape = await indexShape();
  const twoRows = shape.rows === "4,4" && shape.gaps === "4" && shape.flush && shape.above;
  const column = width > 1000 && shape.rows === "1,1,1,1,1,1,1,1";
  check(`${width}: the Settings index shows all eight sections, in two even rows flush with the panels or one column`, shape.labelsFit && (twoRows || column), JSON.stringify(shape));
}
await page.setViewportSize({ width: 960, height: 640 });
await wait(250);
await page.locator(".settings-index").getByRole("button", { name: "General" }).focus();
const tabbed = ["General"];
for (let i = 0; i < 7; i++) {
  await page.keyboard.press("Tab");
  tabbed.push(await page.evaluate(() => document.activeElement.textContent));
}
await page.keyboard.press("Tab");
check(
  "960: Tab goes through all eight sections in order, then moves on to the Your name input",
  tabbed.join() === "General,Microphone,Dictation,Speech engine,Learning,AI features,Meeting notes,History & Updates" &&
    (await page.evaluate(() => document.activeElement.id)) === "meeting-name",
  tabbed.join(),
);
await page.locator(".settings-index").getByRole("button", { name: "History & Updates" }).click();
await wait(900);
check("960: picking History & Updates marks it", (await markedSection()) === "History & Updates");
await page.locator(".main-scroll").evaluate((el) => el.scrollTo({ top: 0 }));
await page.mouse.move(700, 400);
await page.mouse.wheel(0, 1);
await wait(900);
check("960: back at the top, the index marks General", (await markedSection()) === "General");
await page.setViewportSize({ width: 1200, height: 800 });
await wait(200);
// Window frame (C2, ticket 04): nav counts, the theme switch that never scrolls away, the Mac top strip
const navCounts = () =>
  page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll(".nav-item")].map((b) => [b.dataset.page, b.querySelector(".nav-item__count")?.textContent ?? null])),
  );
await page.goto(`${base}/index.html?mock=c2&platform=windows#home`);
await page.waitForSelector(".nav-item__count");
await wait(300);
check(
  "sidebar counts match the C2 mock-up (Meetings 4, History 12, Dictionary 38; none on Home, Stats, Settings)",
  JSON.stringify(await navCounts()) === JSON.stringify({ home: null, meetings: "4", history: "12", dictionary: "38", stats: null, settings: null }),
  JSON.stringify(await navCounts()),
);
await page.locator(".nav-item", { hasText: "Dictionary" }).click();
await page.getByRole("tab", { name: /Words/ }).click(); // the page remembers the last tab
await page.waitForSelector(".addbar input");
await page.locator(".addbar input").fill("Zettelkasten");
await page.keyboard.press("Enter");
await wait(400);
check("the Dictionary count follows a word added on the page", (await navCounts()).dictionary === "39", (await navCounts()).dictionary ?? "none");
await page.goto(`${base}/index.html?mock=empty&platform=windows#home`);
await page.waitForSelector(".nav-item");
await wait(400);
check("no counts when there is nothing yet", (await page.locator(".nav-item__count").count()) === 0);
await page.goto(`${base}/index.html?platform=windows#settings`);
await page.waitForSelector("#set-engine");
await page.evaluate(() => document.querySelector(".main-scroll").scrollTo(0, 99999));
await wait(250);
check(
  "the theme switch stays on screen at the top right when the page scrolls",
  await page.evaluate(() => {
    const s = document.querySelector(".main-head .theme-switch").getBoundingClientRect();
    const c = document.querySelector(".win-controls").getBoundingClientRect();
    return document.querySelector(".main-scroll").scrollTop > 200 && s.top >= 0 && s.bottom <= 48 && s.right > c.left - 30 && s.right <= c.left - 12;
  }),
);
check("the top strip gets its hairline once the page scrolls", (await page.locator(".main-head.is-scrolled").count()) === 1);
check("the top strip names the page", (await page.locator(".main-head__title").textContent()) === "Settings");
// Windows has no title bar (PR #13): the page draws minimise, maximise and close at the top right, and the top
// strip and the logo row drag the window.
const winFrame = () =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
    };
    const buttons = [...document.querySelectorAll(".win-controls button")];
    return {
      labels: buttons.map((b) => b.getAttribute("aria-label")),
      boxes: buttons.map(box),
      controls: box(document.querySelector(".win-controls")),
      sw: box(document.querySelector(".main-head .theme-switch")),
      // The right edge of the page's content, under the top strip.
      content: (() => {
        const stage = document.querySelector(".stage-inner");
        return Math.round(stage.getBoundingClientRect().right - parseFloat(getComputedStyle(stage).paddingRight));
      })(),
    };
  });
for (const [w, h] of [
  [1200, 800],
  [960, 640],
]) {
  await page.setViewportSize({ width: w, height: h });
  await wait(200);
  const f = await winFrame();
  check(
    `Windows ${w} x ${h}: minimise, maximise and close are 46 x 48 at the window's top right corner`,
    JSON.stringify(f.labels) === JSON.stringify(["Minimise", "Maximise", "Close"]) &&
      f.boxes.every((b, i) => b.t === 0 && b.b === 48 && b.r - b.l === 46 && b.r === w - 46 * (2 - i)),
    JSON.stringify(f.boxes),
  );
  check(
    `Windows ${w} x ${h}: the theme switch sits 12 px left of the window buttons, centred in the same row`,
    f.sw.r === f.controls.l - 12 && f.sw.t + f.sw.b === 48,
    JSON.stringify({ sw: f.sw, controls: f.controls }),
  );
}
await page.setViewportSize({ width: 1200, height: 800 });
check(
  "Windows: the top strip and the logo row drag the window, the logo still sits at the top",
  await page.evaluate(
    () =>
      document.querySelector(".main-head")?.getAttribute("data-tauri-drag-region") === "deep" &&
      document.querySelector(".sidebar__brand")?.getAttribute("data-tauri-drag-region") === "deep" &&
      !document.querySelector(".sidebar__drag") &&
      document.querySelector(".sidebar__brand").getBoundingClientRect().top === 12,
  ),
);
await page.locator(".win-controls button[aria-label='Maximise']").click();
await wait(100);
check(
  "Windows: maximise turns into restore, with the restore glyph, and back",
  (await page.locator(".win-controls button[aria-label='Restore'] svg rect").count()) === 1 &&
    (await page.locator(".win-controls button[aria-label='Restore'] svg path").count()) === 1 &&
    (await page.locator(".win-controls button[aria-label='Restore']").click().then(() => wait(100)).then(() => page.locator(".win-controls button[aria-label='Maximise'] svg path").count())) === 0,
);
const closeColours = await page.evaluate(() => {
  const close = document.querySelector(".win-controls__btn--close");
  return getComputedStyle(close).backgroundColor;
});
await page.locator(".win-controls__btn--close").hover();
await wait(200);
check(
  "Windows: close turns Windows' red with a white cross on hover",
  closeColours !== "rgb(196, 43, 28)" &&
    (await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector(".win-controls__btn--close"));
      return cs.backgroundColor === "rgb(196, 43, 28)" && cs.color === "rgb(255, 255, 255)";
    })),
);
await page.mouse.move(600, 400);
// In the page's order the window buttons come straight after the sidebar, before the top strip.
await page.evaluate(() => [...document.querySelectorAll(".sidebar button")].at(-1).focus());
await page.keyboard.press("Tab");
check(
  "Windows: Tab from the sidebar reaches minimise, with its focus ring inside the button",
  await page.evaluate(() => {
    const el = document.activeElement;
    const cs = getComputedStyle(el);
    return el?.getAttribute("aria-label") === "Minimise" && el.matches(":focus-visible") && cs.outlineStyle === "solid" && cs.outlineOffset === "-2px";
  }),
);
await page.evaluate(() => window.dispatchEvent(new Event("wren-mock-confirm-quit")));
await page.waitForSelector(".modal-scrim");
check(
  "Windows: the window buttons stay on top and take clicks while the quit question is open",
  await page.evaluate(() =>
    [...document.querySelectorAll(".win-controls button")].every((b) => {
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === b;
    }),
  ),
);
await page.goto(`${base}/index.html?platform=windows&maximized=1#home`);
await page.setViewportSize({ width: 1920, height: 1040 });
await page.waitForSelector(".win-controls");
await wait(200);
const wideWin = await winFrame();
check("Windows: a maximised window starts with restore", wideWin.labels[1] === "Restore", JSON.stringify(wideWin.labels));
check(
  "Windows, wider than the page cap: the theme switch stays lined up with the page's right edge",
  wideWin.sw.r === wideWin.content && wideWin.sw.r <= wideWin.controls.l - 12,
  `switch ${wideWin.sw.r}, page ${wideWin.content}, buttons from ${wideWin.controls.l}`,
);
await page.goto(`${base}/index.html?platform=macos#home`);
await page.waitForSelector(".shell--mac");
await wait(200);
check("Mac: no page-drawn window buttons", (await page.locator(".win-controls").count()) === 0);
await page.setViewportSize({ width: 1200, height: 800 });
await page.goto(`${base}/index.html?platform=macos#home`);
await page.waitForSelector(".shell--mac");
check(
  "Mac: the sidebar's top strip and the page's top strip drag the window; the logo sits below the traffic lights",
  await page.evaluate(
    () =>
      document.querySelector(".sidebar__drag")?.getAttribute("data-tauri-drag-region") === "" &&
      document.querySelector(".main-head")?.getAttribute("data-tauri-drag-region") === "deep" &&
      document.querySelector(".sidebar__brand").getBoundingClientRect().top === 48 &&
      document.querySelector(".mock-traffic").getBoundingClientRect().bottom <= 48,
  ),
);

// Starfield (ticket 14): off by default; Settings → Appearance turns it on at once; it stays off the logo,
// the name and the traffic lights, and never takes a click or a window drag.
const starsOnText = () =>
  page.evaluate(() => {
    const keep = [".sidebar__brand > svg", ".sidebar__name", ".mock-traffic"]
      .map((s) => document.querySelector(s)?.getBoundingClientRect())
      .filter((r) => r && r.width);
    return [...document.querySelectorAll(".starfield circle")].filter((c) => {
      const r = c.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return keep.some((k) => x > k.left - 2 && x < k.right + 2 && y > k.top - 2 && y < k.bottom + 2);
    }).length;
  });
await page.goto(`${base}/index.html?platform=windows#home`);
await page.waitForSelector(".tcard");
check("starfield: off by default (no patch in the sidebar)", (await page.locator(".starfield").count()) === 0);
await page.locator(".nav-item", { hasText: "Settings" }).click();
await page.waitForSelector("#set-general");
const starSwitch = page.getByRole("switch", { name: "Starfield" });
check(
  "starfield: Settings → General has the Starfield switch, off",
  (await page.locator("#set-general").locator("..").getByRole("switch", { name: "Starfield" }).count()) === 1 &&
    (await starSwitch.getAttribute("aria-checked")) === "false",
);
await starSwitch.click();
check(
  "starfield: switching it on shows the patch at once",
  await page
    .waitForSelector(".sidebar .starfield svg circle", { timeout: 400 })
    .then(() => true)
    .catch(() => false),
);
check("starfield: the switch reads on", (await starSwitch.getAttribute("aria-checked")) === "true");
{
  const n = await page.locator(".starfield circle").count();
  const onText = await starsOnText();
  check("starfield: stars drawn, none on the logo or the name", n > 30 && onText === 0, `${n} stars, ${onText} on text`);
}
check(
  "starfield: Windows: the patch starts at the window's top edge (no title bar), behind the logo, and takes no clicks",
  await page.evaluate(() => {
    const patch = document.querySelector(".starfield");
    const sidebar = document.querySelector(".sidebar").getBoundingClientRect();
    const home = document.querySelector('.nav-item[data-page="home"]').getBoundingClientRect();
    const logo = document.querySelector(".sidebar__brand > svg").getBoundingClientRect();
    const hit = (r) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return (
      patch.getBoundingClientRect().top - sidebar.top === 0 &&
      getComputedStyle(patch).pointerEvents === "none" &&
      hit(home)?.closest(".nav-item")?.dataset.page === "home" &&
      !!hit(logo)?.closest(".sidebar__brand")
    );
  }),
);
await page.locator(".nav-item", { hasText: "Home" }).click();
await page.waitForSelector(".page--home");
check("starfield: stays on across page switches", (await page.locator(".starfield circle").count()) > 30);
await page.locator(".nav-item", { hasText: "Settings" }).click();
await page.getByRole("switch", { name: "Starfield" }).click();
await wait(300);
check("starfield: switching it off removes the patch", (await page.locator(".starfield").count()) === 0);
// A theme picked in the top strip while Settings is open must survive the next switch flipped there.
await page.locator(".main-head .theme-switch button", { hasText: "Light" }).click();
await page.getByRole("switch", { name: "Starfield" }).click();
await wait(300);
check(
  "a Settings switch flipped after a top-strip theme change keeps that theme",
  (await page.evaluate(() => document.documentElement.dataset.theme)) === "light" &&
    (await page.locator("#set-general").locator("..").getByRole("button", { name: "Light" }).getAttribute("aria-pressed")) === "true",
);
await page.goto(`${base}/index.html?platform=macos&starfield=on#home`);
await page.waitForSelector(".starfield circle");
check(
  "starfield: Mac: the patch fills the traffic lights' strip and the logo row, and the strip still drags the window",
  await page.evaluate(() => {
    const patch = document.querySelector(".starfield").getBoundingClientRect();
    const at = document.elementFromPoint(120, 20);
    return patch.top === 0 && patch.height === 96 && !!at?.closest(".sidebar__drag");
  }),
);
check("starfield: Mac: no star on the traffic lights, the logo or the name", (await starsOnText()) === 0);

// Pages switch at once after the first visit: a revisit paints complete, with no entrance replay
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".tcard");
await wait(1600);
await page.locator(".nav-item", { hasText: "Stats" }).click();
await page.waitForSelector(".stats-foot");
await page.locator(".nav-item", { hasText: "Home" }).click();
check(
  "Home revisit paints stats row D at once (cached)",
  (await page.locator(".home-top .statrow.is-loading").count()) === 0 && (await page.locator(".home-top .statrow__item").count()) === 3,
);
check(
  "no entrance replay on revisit",
  await page.evaluate(() => [...document.querySelectorAll(".home-top, .tcard")].every((el) => getComputedStyle(el).animationName === "none")),
);

// Redesign checks: Light & Dark theme switching, real app icons, Home -> History link, History day filter, Stats 7d/30d toggle
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".tcard");
check("Home's top panel has the dither band and no waveform", (await page.locator(".home-top .dither-band canvas").count()) === 2 && (await page.locator(".hero__canvas").count()) === 0);
check(
  "transcript cards render real app icons",
  await page.evaluate(() => {
    const imgs = [...document.querySelectorAll(".tcard .app-icon img")];
    return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
  }),
);
await page.locator(".main-head .theme-switch button", { hasText: "Dark" }).click();
check("Dark theme switch applies data-theme=dark", (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark");
await page.locator(".main-head .theme-switch button", { hasText: "Light" }).click();
check("Light theme switch applies data-theme=light", (await page.evaluate(() => document.documentElement.dataset.theme)) === "light");
await page.locator(".nav-item", { hasText: "Settings" }).click();
await page.waitForSelector("#set-general");
await page.locator("#set-general").locator("..").getByRole("button", { name: "Dark" }).click();
check("Settings General updates theme to dark", (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark");
await page.locator(".nav-item", { hasText: "Home" }).click();
await page.waitForSelector(".home-top");
await page.getByRole("button", { name: /Open History/ }).click();
await page.waitForSelector(".history-day-select");
await page.waitForSelector(".tcard");
check("Home Open History link opens History", (await page.locator(".main-head__title").textContent()) === "History");
const allHist = await page.locator(".tcard").count();
await page.locator(".history-day-select").selectOption("Today");
await wait(100);
const todayHist = await page.locator(".tcard").count();
check("History day filter narrows to Today", todayHist > 0 && todayHist < allHist, `${allHist} → ${todayHist}`);
const dayTotal = (await page.locator(".page-header .history-results").textContent()) ?? "";
check("History's header counts the picked day, and says which day", dayTotal.startsWith(`${todayHist} dictation`) && dayTotal.endsWith(" today"), dayTotal);
await page.locator(".history-day-select").selectOption("all");
await page.locator(".nav-item", { hasText: "Stats" }).click();
await page.waitForSelector(".stats-dots--daily .dotchart__col");
check("Stats Words per day defaults to 30 dot stacks", (await page.locator(".stats-dots--daily .dotchart__col").count()) === 30);
await page.getByRole("tab", { name: "7 days" }).click();
check("Stats 7 days toggle narrows Words per day to 7 dot stacks", (await page.locator(".stats-dots--daily .dotchart__col").count()) === 7);
await page.getByRole("tab", { name: "30 days" }).click();
check("Stats 30 days toggle restores 30 dot stacks", (await page.locator(".stats-dots--daily .dotchart__col").count()) === 30);
{
  const size = page.viewportSize();
  for (const [width, height] of [[1200, 800], [1025, 800], [960, 640]]) {
    await page.setViewportSize({ width, height });
    await wait(300);
    const at = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const all = (sel) => [...document.querySelectorAll(sel)];
      const edges = all(".stats-lower .dotchart__dots").map((d) => {
        const dots = [...d.querySelectorAll(".dotchart__dot")].map(box);
        return [Math.min(...dots.map((r) => r.top)), Math.max(...dots.map((r) => r.bottom))];
      });
      const plots = edges.map(([top, bottom]) => `${top.toFixed(1)} to ${bottom.toFixed(1)}`);
      const heights = edges.map(([top, bottom]) => (bottom - top).toFixed(1));
      const [hour, speed] = all(".stats-lower .panel").map(box);
      // Two dots across every column: its first dots sit in two places.
      const across = all(".page--stats .dotchart__dots").map((d) => new Set([...d.querySelector(".dotchart__col").children].map((i) => box(i).left.toFixed(1))).size);
      const week = box(all(".stats-week")[0]);
      const bars = all(".stats-week i").map(box).filter((r) => r.left >= week.left - 0.5 && r.right <= week.right + 0.5).length;
      const inner = box(all(".stats-totals")[0]).right - 20;
      const past = all(".stats-total").filter((t) => box(t).right > inner + 0.5).length;
      const stacked = hour.left === speed.left && hour.width === speed.width && speed.top >= hour.bottom;
      // How far the last small total stops short of the panel's 20 px edge, and the divider from the middle of the two lower panels.
      const short = inner - box(all(".stats-total").at(-1)).right;
      const off = box(all(".stats-minor")[0]).left - (hour.left + speed.right) / 2;
      // Each reference label is at least 6 px under the plot's top, inside the plot.
      const labels = all(".page--stats .dotchart__ref-label").map((l) => [box(l), box(l.closest(".dotchart__plot"))]);
      const labelled = labels.length > 0 && labels.every(([l, p]) => l.top >= p.top + 5.5 && l.left >= p.left - 0.5 && l.right <= p.right + 0.5);
      // The baselines of the lead's label and number against the small totals' (an empty inline block stands on its line's).
      const baseline = (sel) => {
        const mark = document.querySelector(sel).appendChild(document.createElement("i"));
        mark.style.display = "inline-block";
        const y = box(mark).bottom;
        mark.remove();
        return y;
      };
      const drop = [
        baseline(".stats-lead .stats-total__label") - baseline(".stats-total .stats-total__label"),
        baseline(".stats-lead__value") - baseline(".stats-total__value"),
      ];
      const line = all(".stats-dots--speed .dotchart__ref").map((r) => `${r.getAttribute("aria-label")}|${r.textContent}`).join();
      return { plots, heights, stacked, across, bars, past, short, off, labelled, drop, line, bottom: speed.bottom, caption: Math.max(...all(".stats-chart__foot").map((f) => box(f).bottom)) };
    });
    // Side by side the two lower charts' dot rows are level; stacked in the small window they're the same height.
    const level = width > 960 ? !at.stacked && at.plots[0] === at.plots[1] : at.stacked && at.heights[0] === at.heights[1];
    check(
      `Stats ${width}: the lower charts are ${width > 960 ? "side by side with level dot rows" : "stacked at one height"}, every column is two dots wide, all 7 days of the week show and the totals fit`,
      level && at.across.join() === "2,2,2" && at.bars === 7 && at.past === 0,
      JSON.stringify(at),
    );
    check(
      `Stats ${width}: the small totals end on the panel's right edge${width > 960 ? ", their divider is over the gap between the lower charts" : ""}, and the reference labels keep clear of the scale's top label`,
      Math.abs(at.short) <= 0.5 && (width === 960 || Math.abs(at.off) <= 1) && at.labelled,
      JSON.stringify(at),
    );
    check(
      `Stats ${width}: the lead's label and number are on the small totals' baselines, and the speed chart's all-time line is named without a label on the plot`,
      at.drop.every((d) => Math.abs(d) < 1) && /^All time \d+ wpm\|$/.test(at.line),
      JSON.stringify([at.drop, at.line]),
    );
    if (width === 1200) check("Stats 1200x800: the lower charts' captions are inside the window, and their panels end a page margin above its edge", at.caption <= height && at.bottom <= height - 20, `${at.caption}, ${at.bottom}`);
  }
  await page.setViewportSize(size);
}

check("no page errors or console errors", errors.length === 0, errors.join("; "));

// App updater: hidden when idle, subtle sidebar button when available, one-click starts update, Settings check works
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".tcard");
check("sidebar update button stays hidden when up to date", (await page.locator(".update-pill").count()) === 0);
await page.goto(`${base}/index.html?update=available#home`);
await page.waitForSelector(".update-pill--available");
check("sidebar shows non-intrusive update button with version", (await page.locator(".update-pill").textContent())?.includes("Update · v0.1.2"));
await page.locator(".update-pill--available").click();
await page.waitForFunction(() => document.querySelector(".update-pill")?.textContent?.includes("Restarting"));
check("clicking sidebar update button downloads and transitions to Restarting", (await page.locator(".update-pill").textContent())?.includes("Restarting"));
await page.goto(`${base}/index.html#settings`);
await page.waitForSelector("#set-updates");
await page.getByRole("button", { name: "Check for updates" }).click();
await page.waitForFunction(() => document.body.textContent?.includes("You're on the latest version."));
check("Settings Check for updates reports Up to date", (await page.locator("section", { hasText: "Updates" }).textContent())?.includes("Up to date"));
await page.goto(`${base}/index.html?update=retry#home`);
await page.waitForSelector(".update-pill--error");
check("failed download offers Retry update pill in sidebar", (await page.locator(".update-pill--error").textContent())?.includes("Retry update"));

// Load failures: a short "Couldn't load · Try again", never a misleading empty page
for (const [hash, what] of [
  ["history", "your history"],
  ["dictionary", "your dictionary"],
  ["stats", "your stats"],
  ["settings", "your settings"],
]) {
  await page.goto(`${base}/index.html?fail=1#${hash}`);
  await page.waitForSelector(".empty--error");
  const text = await page.locator(".empty--error").textContent();
  check(`${hash}: load error state`, text.includes(`Couldn't load ${what}`) && text.includes("Try again"), text.slice(0, 40));
}

// Platform adaptation: macOS uses fn + Control, ⌘F, Start at login, Accessibility banner when untrusted; Windows keeps Ctrl + Win.
await page.goto(`${base}/index.html?platform=macos&accessibility=0#settings`);
await page.waitForSelector("#set-dictation");
check("macOS Accessibility banner appears when permission is missing", (await page.locator(".banner").textContent())?.includes("Accessibility permission needed"));
check("macOS Settings uses Start at login and macOS default", await page.evaluate(() => {
  const t = document.body.textContent ?? "";
  return t.includes("Start at login") && t.includes("macOS default") && t.includes("this Mac");
}));
check("macOS Settings describes the private key file (not Keychain)", await page.evaluate(() => {
  const t = document.body.textContent ?? "";
  return (
    t.includes("The key is kept in a private file in Wren's folder that only your Mac account can open, never in Wren's settings or logs.") &&
    !t.includes("macOS Keychain")
  );
}));
await page.goto(`${base}/index.html?platform=macos#history`);
await page.waitForSelector(".searchbox__kbd");
check("macOS History shows ⌘F shortcut badge", (await page.locator(".searchbox__kbd").textContent())?.trim() === "⌘F");
await page.goto(`${base}/popup.html?state=handsfree&platform=macos&hold=1`);
await page.waitForSelector(".hint");
check("macOS popup hands-free hint says fn + Control", await page.evaluate(() => {
  const t = document.querySelector(".hint")?.textContent ?? "";
  return t.includes("fn") && t.includes("Control");
}));
await page.goto(`${base}/index.html?platform=windows#settings`);
await page.waitForSelector("#set-dictation");
check("Windows Settings preserves Start with Windows and Windows default", await page.evaluate(() => {
  const t = document.body.textContent ?? "";
  return t.includes("Start with Windows") && t.includes("Windows default") && t.includes("this PC");
}));
check("Windows Settings keeps Credential Manager key description", await page.evaluate(() => {
  const t = document.body.textContent ?? "";
  return t.includes("The key is kept in Windows Credential Manager, never in Wren's files.");
}));
await page.goto(`${base}/popup.html?state=handsfree&platform=windows&hold=1`);
await page.waitForSelector(".hint");
check("Windows popup hands-free hint preserves Ctrl + Win", await page.evaluate(() => {
  const t = document.querySelector(".hint")?.textContent ?? "";
  return t.includes("Ctrl") && t.includes("Win");
}));

// ---------------- Meetings (plan Task 11) ----------------
const selectedTab = () => page.locator('[role="tab"][aria-selected="true"]').first().textContent().then((t) => t?.trim());
// Pin Windows: without ?platform the mock follows the browser, so on a Mac this would show the macOS toolbar.
await page.goto(`${base}/index.html?platform=windows#meetings`);
await page.waitForSelector(".meeting-card");
check("Meetings list shows day groups of cards", (await page.locator(".meeting-card").count()) === 3 &&
  (await page.locator(".day__label").allTextContents()).some((t) => /Today|Yesterday/.test(t)));
check("Meetings list shows its total", /^2h \d\d?m$/.test((await page.locator(".meetings-list .panel__total-num").textContent()) ?? "") &&
  (await page.locator(".meetings-list .panel__total-unit").textContent()) === "in 3 meetings");
check("Start button when nothing records", (await page.locator(".meetings-start").textContent())?.includes("Start meeting notes"));
check("Sidebar has Meetings below Home", await page.evaluate(() => {
  const ids = [...document.querySelectorAll(".nav-item")].map((b) => b.getAttribute("data-page"));
  return ids.indexOf("meetings") === ids.indexOf("home") + 1;
}));

// Ended meeting opens on Enhanced, with the footer.
await page.locator(".meeting-card", { hasText: "Weekly sync with Sarah" }).click();
await page.waitForSelector(".meeting-view");
check("ended meeting opens on the Enhanced tab", (await selectedTab())?.startsWith("Enhanced"));
await page.waitForSelector(".md h2");
check("enhanced notes render markdown headings", (await page.locator(".md h2").first().textContent()) === "Summary");
{
  // Drag across the first paragraph with the mouse: the notes must be selectable like a document.
  const para = page.locator(".md p").first();
  const box = await para.boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 2, 220), box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const picked = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  check("enhanced notes text can be drag-selected", picked.trim().length >= 5, JSON.stringify(picked.slice(0, 40)));
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
}
check("notes open with an 'In short' headline box", (await page.locator(".md > blockquote:first-child").textContent())?.includes("In short"));
check("raw HTML in notes is never rendered (no remote loads)", (await page.locator(".md img, .md video, .md [src]").count()) === 0);
check("action items render as a table", (await page.locator(".md table th").allTextContents()).join("|").includes("Owner"));
const urlBefore = page.url();
await page.locator(".md a").first().click();
await wait(200);
check("links in notes don't navigate Wren's window", page.url() === urlBefore);
check("…and go to the browser instead", (await page.evaluate(() => window.__wrenOpenedLink)) === "https://example.com/pricing");
// Export: Copy writes formatted HTML + clean text; Word builds a real .docx; PDF on both; Share on macOS,
// Email (an .eml draft) on Windows.
{
  const lastExport = () => page.evaluate(() => window.__wrenExport);
  const actions = page.locator(".enh-bar .enh-actions");
  // PDF and Word sit in the Export menu, at every window size.
  const saveAs = async (item) => {
    await actions.getByRole("button", { name: "Export" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  check("notes toolbar on Windows: Copy, Email, Export, Regenerate (no Share)",
    (await actions.getByRole("button").allTextContents()).map((t) => t.trim()).join("|") === "Copy|Email|Export|Regenerate");
  await actions.getByRole("button", { name: "Copy" }).click();
  await page.waitForFunction(() => window.__wrenExport?.kind === "copy");
  const copied = await lastExport();
  check("Copy puts formatted HTML on the clipboard (inline-styled table, title)",
    /<table [^>]*style="border-collapse/.test(copied.html) && copied.html.includes(">Weekly sync with Sarah</h1>") && !copied.html.includes("<img"));
  check("Copy's plain text has no Markdown symbols",
    copied.plain.startsWith("Weekly sync with Sarah\n") &&!/\*\*|##|\| |\]\(/.test(copied.plain) && copied.plain.includes("In short:"), copied.plain.slice(0, 120));
  check("Copy confirms with a toast", (await page.locator(".toast").last().textContent())?.includes("Notes copied"));
  await saveAs("Save as Word document");
  await page.waitForFunction(() => window.__wrenExport?.kind === "docx", null, { timeout: 10000 });
  const word = await lastExport();
  check("Word builds a .docx (zip) named after the meeting",
    word.bytes.slice(0, 4).join(",") === "80,75,3,4" && word.bytes.length > 3000 && /^Weekly sync with Sarah – .* \(Medium notes\)$/.test(word.name), `${word.bytes.length} bytes, ${word.name}`);
  await actions.getByRole("button", { name: "Email" }).click();
  await page.waitForFunction(() => window.__wrenExport?.kind === "email");
  const email = await lastExport();
  check("Email drafts the formatted notes with the meeting title as subject",
    email.subject === "Weekly sync with Sarah" && /<table [^>]*style="border-collapse/.test(email.html) && email.plain.startsWith("Weekly sync with Sarah\n"));
  check("Email confirms which mail app opens the draft",
    await page.locator(".toast", { hasText: "Opening a new email in Outlook" }).first().waitFor({ timeout: 3000 }).then(() => true, () => false));
  await saveAs("Save as PDF");
  await page.waitForFunction(() => window.__wrenExport?.kind === "pdf");
  const winPdf = await lastExport();
  check("PDF on Windows gets the same complete printable page, named after the meeting",
    winPdf.html.startsWith("<!doctype html>") && winPdf.html.includes("@page") && winPdf.name === word.name);
  const openSync = async (query) => {
    await page.goto(`${base}/index.html${query}#meetings`);
    await page.locator(".meeting-card", { hasText: "Weekly sync with Sarah" }).click();
    await page.waitForSelector(".enh-bar .enh-actions");
  };
  await openSync("?platform=macos");
  check("notes toolbar on macOS: Copy, Share, Export, Regenerate",
    (await actions.getByRole("button").allTextContents()).map((t) => t.trim()).join("|") === "Copy|Share|Export|Regenerate");
  await saveAs("Save as PDF");
  await page.waitForFunction(() => window.__wrenExport?.kind === "pdf");
  const pdf = await lastExport();
  check("PDF gets a complete printable page", pdf.html.startsWith("<!doctype html>") && pdf.html.includes("@page"));
  await actions.getByRole("button", { name: "Share" }).click();
  await page.waitForFunction(() => window.__wrenExport?.kind === "share");
  const share = await lastExport();
  const box = await actions.getByRole("button", { name: "Share" }).boundingBox();
  check("Share anchors the menu at the Share button and sets the subject",
    share.subject === "Weekly sync with Sarah" && Math.abs(share.rect[0] - box.x) < 1 && Math.abs(share.rect[1] - box.y) < 1, JSON.stringify(share.rect));
  // Both windows: the one labelled Export menu works from the keyboard.
  const size = page.viewportSize();
  const exportBtn = actions.getByRole("button", { name: "Export" });
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  await actions.locator(".enh-export > button:enabled").waitFor(); // Share's export has finished
  for (const [w, h] of [[1200, 800], [960, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    check(`notes toolbar at ${w}: Copy, Share, Export, Regenerate`,
      (await actions.getByRole("button").allTextContents()).map((t) => t.trim()).join("|") === "Copy|Share|Export|Regenerate");
    await exportBtn.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Save as PDF" }).waitFor();
    const first = await focused();
    await page.keyboard.press("ArrowDown");
    const second = await focused();
    await page.keyboard.press("Escape");
    check(`Export menu at ${w}: opens on its first item, arrows move, Escape returns to the button`,
      first === "Save as PDF" && second === "Save as Word document" && (await focused()) === "Export" && (await page.getByRole("menu").count()) === 0,
      JSON.stringify([first, second, await focused()]));
  }
  await page.evaluate(() => (window.__wrenExport = undefined));
  await exportBtn.click();
  await page.getByRole("menuitem", { name: "Save as Word document" }).click();
  await page.waitForFunction(() => window.__wrenExport?.kind === "docx", null, { timeout: 10000 });
  check("Export menu: Word saves the same .docx", (await lastExport()).name === word.name);
  // The meeting's title and every tab's text start at one x, at both sizes.
  const edges = [];
  for (const [w, h] of [[960, 640], [1200, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [tab, sel] of [["My notes", ".notes-editor"], ["Transcript", ".tline__text"], ["Enhanced", ".md h2"]]) {
      await page.getByRole("tab", { name: tab }).click();
      await page.waitForSelector(sel);
      edges.push(await page.evaluate((s) => {
        const x = (q) => document.querySelector(q).getBoundingClientRect().left;
        return Math.abs(x(s) - x(".mh-title-text"));
      }, sel));
    }
  }
  check("the open meeting's title and all three tabs' text share one left edge", edges.every((d) => d < 0.5), JSON.stringify(edges));
// A long title would cross the band's bright part, so the band starts after its last word.
const longNow = () => page.evaluate(() => document.querySelector(".mh").hasAttribute("data-long-title"));
const shortBefore = await longNow();
const oldTitle = await page.locator(".mh-title-text").textContent();
const rename = async (t) => {
  await page.locator(".mh-title-btn").click();
  await page.locator(".mh-title-input").fill(t);
  await page.keyboard.press("Enter");
  await page.waitForFunction((x) => document.querySelector(".mh-title-text")?.textContent === x, t);
};
await rename("Quarterly planning with the whole payments team about the launch and the release checklist");
const longAfter = await longNow();
await wait(300); // the first save's reply sets the title again
await rename(oldTitle);
await wait(300);
check("the dither band starts after a long title's last word, and a short one leaves it alone", !shortBefore && longAfter && !(await longNow()), JSON.stringify([shortBefore, longAfter, await longNow(), oldTitle]));
  // The "In short" box starts and ends where the prose does at any width, and the times sit beside
  // the names; the text keeps its own width.
  for (const [w, h] of [[960, 640], [1200, 800], [1920, 1080]]) {
    await page.setViewportSize({ width: w, height: h });
    const fromRight = (sel) => page.evaluate((s) => {
      const panel = document.querySelector(".mdoc").getBoundingClientRect().right;
      return [...document.querySelectorAll(s)].map((el) => Math.round((panel - el.getBoundingClientRect().right) * 10) / 10);
    }, sel);
    const widest = (sel) => page.evaluate((s) => Math.max(...[...document.querySelectorAll(s)].map((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().width;
    })), sel);
    await page.getByRole("tab", { name: "Transcript" }).click();
    await page.waitForSelector(".trun__time");
    const hint = await fromRight(".mdoc__hint");
    // Each time: how far it starts after its name's last letter, and how far its baseline is from the name's.
    const times = await page.evaluate(() => [...document.querySelectorAll(".trun__head")].map((head) => {
      const name = head.querySelector(".trun__name");
      const time = head.querySelector(".trun__time");
      const letters = document.createRange();
      letters.selectNodeContents(name);
      const baseline = (el) => {
        const mark = document.createElement("span");
        mark.style.cssText = "display:inline-block;width:0;height:0";
        el.append(mark);
        const y = mark.getBoundingClientRect().bottom;
        mark.remove();
        return y;
      };
      return { gap: time.getBoundingClientRect().left - letters.getBoundingClientRect().right, off: Math.abs(baseline(time) - baseline(name)) };
    }));
    const line = page.locator(".tline:has(.tline__play)").first();
    const box = await line.boundingBox();
    await page.mouse.move(box.x + box.width - 60, box.y + box.height / 2); // the empty part of the row, right of the words
    await wait(200);
    const play = await line.locator(".tline__play").evaluate((el) => getComputedStyle(el).opacity);
    const speech = await widest(".tline__text");
    check(`transcript at ${w}: every time is beside its name on one baseline, the words stay within 608 px, and the row's empty part shows Play`,
      times.length > 2 && times.every((t) => t.gap >= 6 && t.gap <= 12 && t.off < 0.6) && Math.abs(hint[0] - 20) < 0.6 && speech <= 608.5 && play === "1", JSON.stringify({ times, hint, speech, play }));
    await page.getByRole("tab", { name: "Enhanced" }).click();
    await page.waitForSelector(".md > blockquote:first-child");
    const short = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const box = rect(".md > blockquote:first-child");
      const text = rect(".md > blockquote:first-child p");
      const prose = rect(".md > p");
      return { right: box.right - prose.right, start: box.left - prose.left, pads: [text.left - box.left, box.right - text.right], left: box.left - rect(".mdoc").left };
    });
    const words = await widest(".md > blockquote:first-child, .md > p");
    const foot = await page.evaluate(() => {
      const el = document.querySelector(".enh-footer");
      return {
        tokens: el.querySelector(".enh-footer__tokens").getBoundingClientRect().width > 20,
        text: el.textContent === el.title && /Opus 5\.5 · [\d.]+k tokens · ~\$[\d.]+ · Generated \d\d:\d\d$/.test(el.title),
        gap: document.querySelector(".enh-actions").getBoundingClientRect().left - el.getBoundingClientRect().right,
        cut: el.scrollWidth - el.clientWidth,
        outlined: [...document.querySelectorAll(".enh-actions .btn--secondary")].map((b) => b.textContent).join("|"),
        regenerate: document.querySelector(".enh-actions > :last-child").getBoundingClientRect().width,
      };
    });
    check(`Enhanced at ${w}: "In short" starts and ends where the prose does, with even sides`,
      Math.abs(short.right) < 0.6 && Math.abs(short.start) < 0.6 && Math.abs(short.pads[0] - short.pads[1]) < 0.6 && short.left >= 19.5 && words <= 680.5, JSON.stringify({ short, words }));
    check(`Enhanced's foot at ${w}: Copy alone is outlined, Regenerate has its label, the cost line fits and keeps its full text`,
      foot.text && foot.tokens === w > 960 && foot.gap >= 12 && foot.cut <= 0 && foot.outlined === "Copy" && foot.regenerate > 90, JSON.stringify(foot));
  }
  await page.setViewportSize(size);
  await openSync("?platform=windows");
}
check("enhanced footer shows model, tokens and cost", /Claude Opus 5\.5 · [\d.]+k tokens · ~\$\d+\.\d\d/.test((await page.locator(".enh-footer").textContent()) ?? ""));
await page.getByRole("button", { name: "Short", exact: true }).click();
await page.waitForSelector(".enh-writing", { timeout: 2000 }).catch(() => {});
await page.waitForFunction(() => !document.querySelector(".enh-writing") && document.querySelector(".enh-footer"), null, { timeout: 5000 });
check("Short streams in and gets its footer", (await page.locator(".md h2").first().textContent()) === "Summary");

// Transcript: muted tag, rename all.
await page.getByRole("tab", { name: "Transcript" }).click();
await page.waitForSelector(".tline");
check("muted lines are tagged", (await page.locator(".tline.is-muted .tline__tag").first().textContent())?.trim() === "muted");
const sarahBefore = await page.locator(".trun__name", { hasText: "Sarah Jones" }).count();
await page.locator(".trun__name", { hasText: "Sarah Jones" }).first().click();
await page.getByRole("button", { name: /Rename all/ }).click();
await page.locator(".rename__input").fill("Sarah J.");
await page.keyboard.press("Enter");
await wait(250);
check("Rename all updates every Sarah Jones run", sarahBefore > 1 &&
  (await page.locator(".trun__name", { hasText: "Sarah J." }).count()) === sarahBefore &&
  (await page.locator(".trun__name", { hasText: "Sarah Jones" }).count()) === 0);
check("an unnamed line shows as Speaker", (await page.locator(".trun__name", { hasText: "Speaker" }).count()) >= 1);

// My notes survive switching tabs (they used to reload the old text and overwrite it).
await page.getByRole("tab", { name: "My notes" }).click();
await page.locator(".notes-editor").click();
await page.keyboard.type("Keep this line");
await wait(900);
await page.getByRole("tab", { name: "Transcript" }).click();
await page.getByRole("tab", { name: "My notes" }).click();
await wait(150);
check("My notes keep what was typed after switching tabs", (await page.locator(".notes-editor").textContent())?.includes("Keep this line"));
await page.locator(".notes-editor").click();
await page.keyboard.press("End");
await page.keyboard.type(" and more");
await wait(900);
await page.getByRole("tab", { name: "Transcript" }).click();
await page.getByRole("tab", { name: "My notes" }).click();
check("…and further edits add to them", (await page.locator(".notes-editor").textContent())?.includes("Keep this line and more"));

// No key: the Enhanced tab sends you to Settings.
await page.goto(`${base}/index.html?claude=nokey#meetings`);
await page.locator(".meeting-card", { hasText: "Supplier call" }).click();
await page.getByRole("tab", { name: "Enhanced" }).click();
await page.waitForSelector(".enh-empty");
check("no key: Enhanced shows an Open Settings action", (await page.locator(".enh-empty").textContent())?.includes("Add your Claude API key") &&
  (await page.getByRole("button", { name: "Open Settings" }).count()) === 1);

// Network error mid-stream: error with Retry, no partial note kept.
await page.goto(`${base}/index.html?claude=error#meetings`);
await page.locator(".meeting-card", { hasText: "Supplier call" }).click();
await page.getByRole("tab", { name: "Enhanced" }).click();
await page.getByRole("button", { name: /Write notes/ }).click();
await page.waitForSelector(".enh-error", { timeout: 3000 });
check("stream error shows Retry and keeps no partial text", (await page.getByRole("button", { name: "Retry" }).count()) === 1 &&
  (await page.locator(".md").count()) === 0);

// Live meeting.
await page.goto(`${base}/index.html?meeting=recording#meetings`);
await page.waitForSelector(".meetings-start");
check("Start becomes Open current meeting while one records", (await page.locator(".meetings-start").textContent())?.includes("Open current meeting"));
await page.waitForSelector('.nav-item[data-page="meetings"] .nav-item__live', { timeout: 2000 }).catch(() => {});
check("sidebar shows the recording dot", (await page.locator('.nav-item[data-page="meetings"] .nav-item__live').count()) === 1);
await page.locator(".meetings-start").click();
await page.waitForSelector(".meeting-view");
check("recording meeting opens on Transcript", (await selectedTab())?.startsWith("Transcript"));
check("capture pill shows Capturing Teams with a one-click All system audio switch",
  (await page.locator(".mh-capture__label").textContent()) === "Capturing Teams" &&
  (await page.getByRole("button", { name: "All system audio" }).count()) === 1);
await page.getByRole("button", { name: "All system audio" }).click();
await page.waitForFunction(() => document.querySelector(".mh-capture__label")?.textContent === "Capturing system audio", null, { timeout: 2000 });
check("clicking All system audio switches live to Capturing system audio with Use Smart",
  (await page.locator(".mh-capture__label").textContent()) === "Capturing system audio" &&
  (await page.getByRole("button", { name: "Use Smart" }).count()) === 1);
await page.getByRole("button", { name: "Use Smart" }).click();
await page.waitForFunction(() => document.querySelector(".mh-capture__label")?.textContent === "Capturing Teams", null, { timeout: 2000 });
check("clicking Use Smart returns to Capturing Teams",
  (await page.locator(".mh-capture__label").textContent()) === "Capturing Teams");
check("pending row shows while someone talks", (await page.locator(".tline--pending").count()) >= 1);
const t1 = await page.locator(".mh-timer").textContent();
await wait(1300);
check("the recording timer ticks", (await page.locator(".mh-timer").textContent()) !== t1);
await page.getByRole("button", { name: "Pause" }).click();
await wait(200);
check("Pause shows Paused and Resume", (await page.locator(".mh-status").textContent())?.includes("Paused") && (await page.getByRole("button", { name: "Resume" }).count()) === 1);
await page.getByRole("button", { name: "Resume" }).click();
await page.getByRole("button", { name: "Stop" }).click();
await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.startsWith("Enhanced"), null, { timeout: 3000 });
check("Stop switches to Enhanced", true);
check("'Writing…' shows straight after Stop (no Write notes button meanwhile)",
  (await page.locator(".enh-writing").count()) === 1 && (await page.getByRole("button", { name: /Write notes/ }).count()) === 0);

// Big transcript: jump to live and smooth scrolling.
await page.goto(`${base}/index.html?meeting=recording&big=1#meetings`);
await page.locator(".meetings-start").click();
await page.waitForSelector(".tline");
await page.evaluate(() => { const el = document.querySelector(".transcript"); if (el) el.scrollTop = 0; });
await wait(250);
check("Jump to live appears when scrolled up", await page.locator(".jump-live").isVisible());
const worst = await page.evaluate(async () => {
  const el = document.querySelector(".transcript");
  let last = performance.now(), worst = 0;
  for (let i = 0; i < 40; i++) {
    el.scrollTop += 600;
    await new Promise((r) => requestAnimationFrame(r));
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }
  return worst;
});
check("2,500-line transcript scrolls without long frames", worst < 60, `${worst.toFixed(1)} ms worst frame`);

// Settings: public cleanup, AI features (optional), Meeting notes, and Dictation shortcut.
await page.goto(`${base}/index.html?claude=nokey#settings`);
await page.waitForSelector("#set-general");
{
  const body = (await page.locator(".page--settings").textContent()) ?? "";
  check(
    "Settings has no personal remnants when no conflicting app runs",
    !body.includes("Willow") && !body.includes("Glaido") && !body.includes("Claude app's text box") && (await page.locator("#set-others").count()) === 0,
  );
  // Picking a Dictation shortcut preset updates the active keycaps.
  await page.locator(".shortcut-preset", { hasText: "Right Alt" }).click();
  await wait(150);
  check(
    "Settings Dictation shortcut preset updates active keycaps",
    (await page.locator(".shortcut-picker__current").textContent())?.includes("Right Alt"),
  );
  // Default Meeting audio source toggles between Smart and All system audio.
  check("Meeting audio source defaults to Smart", (await page.locator('[data-source-opt="smart"]').getAttribute("aria-pressed")) === "true");
  await page.locator('[data-source-opt="allSound"]').click();
  await wait(150);
  check("Meeting audio source switches to All system audio", (await page.locator('[data-source-opt="allSound"]').getAttribute("aria-pressed")) === "true");
}
await page.waitForSelector("#set-meetings");
check("Settings has a Meeting notes section", (await page.locator("#set-meetings").textContent())?.includes("Meeting notes"));
const keyInput = page.locator("#claude-key");
check("API key field is a password field", (await keyInput.getAttribute("type")) === "password");
await keyInput.fill("sk-ant-api03-" + "x".repeat(40));
await page.getByRole("button", { name: "Save key" }).click();
await page.waitForSelector(".key-saved", { timeout: 3000 });
check("saved key: status shown, key not rendered anywhere", !(await page.content()).includes("x".repeat(40)) &&
  (await page.locator(".key-saved").textContent())?.includes("Key saved"));
check("model picker offers Opus 5.5 and Sonnet 5.5", (await page.locator("#claude-model option").allTextContents()).join("|").includes("Opus 5.5") &&
  (await page.locator("#claude-model option").allTextContents()).join("|").includes("Sonnet 5.5"));
const diagSwitch = page.getByRole("switch", { name: "Save call diagnostics" });
check("call diagnostics switch is off by default", (await diagSwitch.getAttribute("aria-checked")) === "false");
await diagSwitch.click();
check("call diagnostics switch turns on", (await diagSwitch.getAttribute("aria-checked")) === "true");
check("call diagnostics help says metadata is deleted with the audio",
  /deleted with the audio after 24 hours/.test((await page.locator(".setrow", { hasText: "Save call diagnostics" }).textContent()) ?? ""));
check("this month's spend is shown under AI features", /~\$\d+\.\d\d across \d+ notes/.test((await page.locator("section:has(#set-ai)").textContent()) ?? ""));
check("clean-up spend has its own counter under AI features", /(~\$\d+\.\d\d|<\$0\.01) across \d+ clean-ups/.test((await page.locator("section:has(#set-ai)").textContent()) ?? ""));

// Settings: AI features (optional) through Claude (a fresh page load, so no key is saved).
await page.goto(`${base}/index.html?claude=nokey&fresh=ai#settings`);
await page.waitForSelector("#set-ai");
const aiCard = page.locator("section:has(#set-ai)");
await aiCard.getByText("Add your Claude API key above to turn this on.").waitFor({ timeout: 3000 }).catch(() => {});
check("AI features card says Tidy text with Claude, no Ollama", (await aiCard.textContent())?.includes("Tidy text with Claude") && !(await page.content()).includes("Ollama"));
check("no key: the switch is off and disabled", (await aiCard.getByRole("switch").getAttribute("aria-checked")) === "false" && (await aiCard.getByRole("switch").isDisabled()));
check("no key: points to the Claude API key above", (await aiCard.textContent())?.includes("Add your Claude API key above to turn this on."));
await aiCard.getByRole("button", { name: "Enter API key" }).click();
await wait(200);
check("Enter API key focuses the key field", await page.evaluate(() => document.activeElement?.id === "claude-key"));
await page.locator("#claude-key").fill("sk-ant-api03-" + "y".repeat(40));
await page.getByRole("button", { name: "Save key" }).click();
await page.waitForSelector(".key-saved", { timeout: 3000 });
await wait(200);
check("saving the key enables the switch", !(await aiCard.getByRole("switch").isDisabled()) && !(await aiCard.textContent())?.includes("Add your Claude API key"));
await aiCard.getByRole("switch").click();
await wait(200);
check("the switch turns on", (await aiCard.getByRole("switch").getAttribute("aria-checked")) === "true");
const aiModels = (await page.locator("#ai-model option").allTextContents()).join("|");
check("model picker offers Haiku 5.5 (default) and Sonnet 5.5", aiModels === "Claude Haiku 5.5|Claude Sonnet 5.5" && (await page.locator("#ai-model").inputValue()) === "claude-haiku-5-5", aiModels);
check("coding apps default to Rewrite", (await page.locator('[data-style-opt="rewrite"]').getAttribute("aria-pressed")) === "true");
await page.locator('[data-style-opt="tidy"]').click();
await wait(200);
check("coding style switches to Tidy", (await page.locator('[data-style-opt="tidy"]').getAttribute("aria-pressed")) === "true" &&
  (await page.locator('[data-style-opt="rewrite"]').getAttribute("aria-pressed")) === "false");
await page.locator("#ai-model").selectOption("claude-sonnet-5-5");
await wait(200);
check("model switches to Sonnet 5.5", (await page.locator("#ai-model").inputValue()) === "claude-sonnet-5-5");

// Quit while recording asks first.
await page.goto(`${base}/index.html?meeting=recording#meetings`);
await page.waitForSelector(".meetings-start");
await page.evaluate(() => window.dispatchEvent(new CustomEvent("wren-mock-confirm-quit")));
await page.waitForSelector(".quit-confirm", { timeout: 2000 }).catch(() => {});
check("quit while recording asks to stop first", (await page.locator(".quit-confirm").textContent())?.includes("Stop meeting notes and quit?"));

for (const [failure, action] of [["fail-once", "Try again"], ["fail", "Quit anyway"]]) {
  await page.goto(`${base}/index.html?meeting=recording&notesSave=${failure}#meetings`);
  await page.locator(".meetings-start").click();
  await page.getByRole("tab", { name: "My notes" }).click();
  await page.locator(".notes-editor").fill("Keep this last edit");
  if (failure === "fail") {
    await page.getByText("Couldn't save", { exact: true }).waitFor();
    await page.getByRole("tab", { name: /Transcript/ }).click();
    await page.getByRole("tab", { name: "My notes" }).click();
    check("a failed draft survives switching tabs", (await page.locator(".notes-editor").textContent())?.includes("Keep this last edit"));
  }
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("wren-mock-confirm-quit")));
  await page.getByRole("button", { name: "Stop and quit" }).click();
  const next = page.getByRole("button", { name: action, exact: true });
  await next.waitFor({ timeout: 1500 }).catch(() => {});
  check(`failed final save offers ${action} and keeps the meeting recording`,
    await next.isVisible() && (await page.locator(".quit-confirm").textContent())?.includes("couldn't be saved") &&
    (await page.locator(".mh-status").textContent())?.includes("Recording"));
  if (await next.isVisible()) {
    await next.click();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden", timeout: 2000 });
    check(`${action} stops the meeting`, !(await page.getByRole("button", { name: "Stop", exact: true }).isVisible()));
    if (action === "Try again") {
      await page.locator(".back-link").click();
      await page.locator(".meeting-card", { hasText: "Design review" }).click();
      await page.getByRole("tab", { name: "My notes" }).click();
      check("Try again saves the same draft",
        (await page.locator(".notes-editor").textContent())?.includes("Keep this last edit"));
    }
  }
}

await page.goto(`${base}/index.html?meeting=recording#meetings`);
await page.locator(".meetings-start").click();
await page.getByRole("tab", { name: "My notes" }).click();
await page.evaluate(() => {
  const set = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay, ...args) => set(callback, delay === 800 ? 60_000 : delay, ...args);
  window.addEventListener("wren-mock-notes-saving", () => {
    document.body.dataset.notesSavedFrom = document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
  }, { once: true });
});
await page.locator(".notes-editor").fill("Saved even with the timer throttled");
await page.evaluate(() => window.dispatchEvent(new CustomEvent("wren-mock-stop-meeting")));
await page.getByRole("tab", { name: /Enhanced/, selected: true }).waitFor();
check("tray stop starts the save before switching tabs",
  (await page.locator("body").getAttribute("data-notes-saved-from"))?.startsWith("My notes"));
await page.locator(".back-link").click();
await page.locator(".meeting-card", { hasText: "Design review" }).click();
await page.getByRole("tab", { name: "My notes" }).click();
check("tray stop flushes My notes with the debounce timer throttled",
  (await page.locator(".notes-editor").textContent())?.includes("Saved even with the timer throttled"));

// No horizontal overflow on the new screens, both themes, both sizes.
for (const theme of ["light", "dark"]) {
  for (const [w, h] of [[1200, 800], [960, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const url of [`?theme=${theme}#meetings`, `?theme=${theme}&meeting=recording#meetings`]) {
      await page.goto(`${base}/index.html${url}`);
      await page.waitForSelector(".meetings-start");
      if (url.includes("recording")) { await page.locator(".meetings-start").click(); await page.waitForSelector(".meeting-view"); }
      else { await page.locator(".meeting-card").first().click(); await page.waitForSelector(".meeting-view"); }
      await wait(200);
      const over = await page.evaluate(() => { const p = document.querySelector(".main-scroll"); return p ? p.scrollWidth - p.clientWidth : 0; });
      check(`no horizontal overflow ${theme} ${w}x${h} ${url.includes("recording") ? "live" : "ended"}`, over <= 0, `${over}px`);
    }
  }
}
await page.setViewportSize({ width: 1200, height: 800 });

// Fresh profile: no owner name in the greeting; a name the user set is used.
await page.goto(`${base}/index.html#home`);
await page.waitForSelector(".page--home");
check("fresh profile greets without a name", /^Good (morning|afternoon|evening)$/.test(await page.locator(".home-top__title").textContent()));
await page.goto(`${base}/index.html?name=Sam#home`);
await page.waitForSelector(".page--home");
check("a saved name is used in the greeting", await page.waitForFunction(() => /^Good (morning|afternoon|evening), Sam$/.test(document.querySelector(".home-top__title")?.textContent ?? ""), null, { timeout: 3000 }).then(() => true, () => false));

// Home in C2 (ticket 06): the mock-up's figures, the two links, a meeting opens, copy, Fix a word, Delete, empty.
// Its own page, on the screenshot tool's clock and time zone (Wed 2 Dec 2026, 09:30, London).
const hctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, timezoneId: "Europe/London", locale: "en-GB" });
const hp = await hctx.newPage();
hp.on("pageerror", (e) => errors.push(e.message));
hp.on("console", (m) => m.type() === "error" && errors.push(`console.error: ${m.text()} ${m.location()?.url ?? ""}`));
await hp.clock.install({ time: Date.UTC(2026, 11, 2, 9, 30) });
await hp.goto(`${base}/index.html?mock=c2&platform=macos#home`);
await hp.waitForSelector(".home-meetings .row");
await hp.waitForSelector(".home-meetings .chip");
await wait(1200); // the load-in (under 1 s) counts the numbers up first
const homeText = (sel) => hp.locator(sel).first().textContent();
check("Home greets Maximilian over the date", (await homeText(".home-top__title")) === "Good morning, Maximilian" && (await homeText(".home-top__date")) === "Wednesday 2 December");
check("Home's line is the mock-up's", (await homeText(".home-top__sub")) === "1,160 words across 23 dictations so far today, about 14 minutes saved.");
check(
  "stats row D: 9h 42m saved, 2h 18m this week, 141 wpm, 9 days, 3 pm",
  (await homeText(".statrow__value")) === "9h42m" &&
    (await homeText(".statrow__ctx")) === "2h 18m this week" &&
    JSON.stringify(await hp.locator(".statrow__item dd").allTextContents()) === JSON.stringify(["141wpm", "9days", "3pm"]),
  JSON.stringify(await hp.locator(".statrow__item dd").allTextContents()),
);
check("Words per day: 30 stacks and the 23,820 total", (await hp.locator(".home-chart .dotchart__col").count()) === 30 && (await homeText(".home-chart .panel__total")) === "23,820words");
await hp.locator('.home-chart .dotchart__col[data-i="19"]').hover();
check("hovering a day shows its words", (await homeText(".home-chart .dotchart__tip")) === "1,580 wordsSun 22 Nov", await homeText(".home-chart .dotchart__tip"));
check(
  "Recent meetings: four, with the mock-up's chips",
  JSON.stringify(await hp.locator(".home-meetings .chip").allTextContents()) ===
    JSON.stringify(["Enhanced notes ready", "Enhanced notes ready", "Transcript only", "Enhanced notes ready"]),
  JSON.stringify(await hp.locator(".home-meetings .chip").allTextContents()),
);
check("Recent dictations: six, under Today and Yesterday", (await hp.locator(".home-dictations .tcard").count()) === 6 && JSON.stringify(await hp.locator(".home-day__label").allTextContents()) === '["Today","Yesterday"]');
await hp.locator(".home-meetings .row", { hasText: "Design review: Wren Home" }).click();
await hp.waitForSelector(".meeting-view [role=tab]", { timeout: 5000 }).catch(() => {});
check(
  "a recent meeting opens that meeting",
  (await hp.locator(".main-head__title").textContent()) === "Meetings" && (await hp.locator(".meeting-view", { hasText: "Design review: Wren Home" }).count()) === 1,
);
await hp.locator(".nav-item", { hasText: "Home" }).click();
await hp.waitForSelector(".home-meetings .row");
await hp.getByRole("button", { name: /All meetings/ }).click();
await wait(400);
check("All meetings opens the Meetings list, not the meeting left open", (await hp.locator(".main-head__title").textContent()) === "Meetings" && (await hp.getByRole("tab").count()) === 0 && (await hp.getByText("Call with the Mac beta testers").count()) > 0);
await hp.locator(".nav-item", { hasText: "Home" }).click();
await hp.waitForSelector(".home-dictations .tcard");
await hctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
const firstCard = hp.locator(".home-dictations .tcard").first();
await firstCard.click();
await wait(150);
check("clicking a dictation copies it and says Copied", (await hp.locator(".home-dictations .tcard.is-copied .tcard__copied").count()) === 1);
const second = hp.locator(".home-dictations .tcard", { hasText: "Rename this function" });
await second.hover();
check("Fix a word and Delete show on hover", (await second.getByRole("button", { name: "Fix a word" }).isVisible()) && (await second.getByRole("button", { name: "Delete" }).isVisible()));
await second.getByRole("button", { name: "Fix a word" }).click();
check("Fix a word opens on the row", (await hp.locator(".home-dictations .tcard.is-fixing").count()) === 1);
await hp.keyboard.press("Escape");
await hp.locator(".home-dictations .tcard.is-fixing").getByRole("button", { name: "Cancel" }).click().catch(() => {});
const doomed = hp.locator(".home-dictations .tcard", { hasText: "Running ten minutes late" });
await doomed.hover();
await doomed.getByRole("button", { name: "Delete" }).click();
check("Delete asks first", (await doomed.getByRole("button", { name: "Delete?" }).count()) === 1);
await doomed.getByRole("button", { name: "Delete?" }).click();
await wait(600);
check("Delete removes the dictation", (await hp.locator(".home-dictations .tcard", { hasText: "Running ten minutes late" }).count()) === 0, await hp.locator(".toast").textContent().catch(() => ""));
for (const theme of ["light", "dark"]) {
  for (const [w, h] of [[1200, 800], [960, 640]]) {
    await hp.setViewportSize({ width: w, height: h });
    await hp.goto(`${base}/index.html?mock=c2&theme=${theme}#home`);
    await hp.waitForSelector(".home-dictations .tcard");
    const over = await hp.evaluate(() => { const p = document.querySelector(".main-scroll"); return p ? p.scrollWidth - p.clientWidth : 0; });
    check(`Home no horizontal overflow ${theme} ${w}x${h}`, over <= 0, `${over}px`);
    // Hill climb pass 1, rounds 5 and 6: where things sit on Home.
    await wait(1200); // the load-in (under 1 s): the numbers widen while they count up
    const at = await hp.evaluate(() => {
      const box = (el) => (typeof el === "string" ? document.querySelector(el) : el).getBoundingClientRect();
      const ink = (el) => {
        const r = document.createRange();
        r.selectNodeContents(typeof el === "string" ? document.querySelector(el) : el);
        return r.getBoundingClientRect();
      };
      const middle = (r) => (r.top + r.bottom) / 2;
      const meetings = box(".home-meetings").right;
      const items = [...document.querySelectorAll(".home-top .statrow__item")].map((el) => {
        const parts = [...el.children].map(ink);
        return { left: Math.min(...parts.map((p) => p.left)), right: Math.max(...parts.map((p) => p.right)) };
      });
      const divider = box(".home-top .statrow__minor").left;
      const dot = box(".home-chart .dotchart__dot").width;
      const plot = box(".home-chart .dotchart__plot");
      const dots = [...document.querySelectorAll(".home-chart .dotchart__dot")].map(box);
      const plain = (el) => {
        const c = getComputedStyle(el);
        return c.boxShadow === "none" && c.backgroundColor === "rgba(0, 0, 0, 0)" && c.padding === "0px" && c.fontWeight === "400" && el.querySelector("svg, img") !== null;
      };
      const apps = [...document.querySelectorAll(".home-dictations .chip--app")];
      const bars = [...document.querySelectorAll(".home-top .spark i")].map(box);
      const rows = [...document.querySelectorAll(".home-meetings .rows__item")];
      const cols = [...document.querySelectorAll(".home-chart .dotchart__col")].map((c) => [...c.querySelectorAll(".dotchart__dot")].map(box));
      return {
        pill: middle(box(".home-hotkey")) - middle(ink(".home-top__title")),
        statuses: [...document.querySelectorAll(".home-meetings .chip, .home-meetings .avatars")].map((el) => Math.round(meetings - box(el).right)),
        plain: [...document.querySelectorAll(".home-meetings .chip")].every(plain),
        apps: apps.filter(plain).map((el) => Math.round(box(el).left - ink(el.closest(".tcard").querySelector(".tcard__text")).left)),
        bars: bars.length,
        barsEven: bars.every((b, i) => b.width === 3 && (i === 0 || Math.abs(b.left - bars[i - 1].right - 3) < 0.01)),
        barsEnd: divider - bars.at(-1).right,
        speed: items[0].left - ink(".home-meetings .panel__title").left,
        busiest: box(".home-top").right - items.at(-1).right,
        weights: ["dd", "dt"].map((t) => getComputedStyle(document.querySelector(`.home-top .statrow__item ${t}`)).fontWeight).join(),
        dayGap: Math.min(...cols.slice(1).map((c, i) => Math.min(...c.map((d) => d.left)) - Math.max(...cols[i].map((d) => d.right)))),
        under: box(".home-chart").bottom - Math.max(...dots.map((d) => d.bottom)),
        subLines: Math.round(box(".home-top__sub").height / (parseFloat(getComputedStyle(document.querySelector(".home-top__sub")).fontSize) * 1.4)),
        third: innerHeight - Math.max(ink(rows[2].querySelector(".row__meta")).bottom, box(rows[2].querySelector(".chip")).bottom),
        fourth: innerHeight - box(rows[3]).top,
        dot,
        rows: dots.length / 60,
        flush: Math.max(Math.abs(Math.min(...dots.map((d) => d.left)) - plot.left), Math.abs(Math.max(...dots.map((d) => d.right)) - plot.right)),
        split: divider - (box(".home-chart").right + box(".home-meetings").left) / 2,
        round: items[0].left - box(".home-top .statrow__viz").right,
        gaps: items.slice(1).map((it, i) => it.left - items[i].right),
      };
    });
    const where = `${theme} ${w}x${h}`;
    check(`Home's hotkey pill is centred on the greeting's line ${where}`, Math.abs(at.pill) <= 2, `${at.pill.toFixed(1)}px`);
    check(
      `every meeting status is plain text with an icon, ending under the avatars on the 20 px edge ${where}`,
      at.plain && at.statuses.length === 8 && at.statuses.every((d) => d === 20),
      JSON.stringify(at.statuses),
    );
    check(
      `every dictation's app is plain text with its icon, on its text's left edge ${where}`,
      at.apps.length === 6 && at.apps.every((d) => d === 0),
      JSON.stringify(at.apps),
    );
    const dot = w === 1200 ? 4 : 5;
    check(
      `Words per day has ${dot} px dots in 15 rows or more, flush with the panel's text, its days at least 6 px apart ${where}`,
      at.dot === dot && at.rows >= 15 && at.flush < 0.6 && at.dayGap >= 6,
      `${at.dot}px × ${at.rows}, off by ${at.flush.toFixed(2)}px, ${at.dayGap.toFixed(2)}px between days`,
    );
    check(
      `the sparkline has 3 px bars 3 px apart, ${w === 1200 ? 30 : 14} of them, ending 27 or 28 px before the divider ${where}`,
      at.barsEven && at.bars === (w === 1200 ? 30 : 14) && at.barsEnd >= 26.5 && at.barsEnd <= 28.5,
      `${at.bars} bars, even ${at.barsEven}, ${at.barsEnd.toFixed(1)}px before the divider`,
    );
    check(`small stats are 550 over 400 labels, and Busiest hour ends on the 20 px edge ${where}`, at.weights === "550,400" && Math.abs(at.busiest - 20) <= 0.5, `${at.weights}, ${at.busiest.toFixed(1)}px`);
    if (w === 1200)
      check(
        `the stats row's divider stands over the panel split, Speed over Recent meetings, and its small stats are evenly spread, about as far apart as the space round the divider ${where}`,
        Math.abs(at.split) <= 2 && Math.abs(at.speed) <= 1 && Math.abs(at.gaps[0] - at.gaps[1]) <= 1 && at.gaps.every((g) => g <= 1.3 * at.round),
        `${at.split.toFixed(1)}px off, Speed ${at.speed.toFixed(1)}px off, gaps ${at.gaps.map((g) => g.toFixed(1))} px, ${at.round.toFixed(0)} px round the divider`,
      );
    else
      check(
        `the summary is one line, the chart ends 14 px above its panel's edge, and the third meeting shows whole, with no part of the fourth ${where}`,
        at.subLines === 1 && Math.abs(at.under - 14) <= 1 && at.third >= 6 && at.fourth <= 0,
        `${at.subLines} line(s), ${at.under.toFixed(1)}px under the dots, ${at.third.toFixed(1)}px under the third row's text, ${at.fourth.toFixed(1)}px of the fourth row`,
      );
  }
}
await hp.setViewportSize({ width: 1200, height: 800 });
await hp.goto(`${base}/index.html?mock=empty#home`);
await hp.waitForSelector(".home-dictations .empty");
await wait(300);
check(
  "a new user's Home: greeting, a welcome line, empty dots, no meetings yet, Hold speak let go",
  (await homeText(".home-top__sub")) === "Your dictations and the time they save show up here." &&
    (await homeText(".statrow__ctx")) === "Starts when you dictate" &&
    (await hp.locator(".home-chart .dotchart.is-empty .dotchart__empty").count()) === 1 &&
    (await homeText(".home-meetings .empty__title")) === "No meetings yet" &&
    (await homeText(".home-dictations .empty__title")) === "Hold, speak, let go",
);
await hctx.close();

// First-run speech setup: opens on its own, shows sizes, runs to Ready only after "starting".
await page.goto(`${base}/index.html?setup=needed#home`);
await page.waitForSelector(".page--setup");
check("missing speech runtime opens the setup screen", (await page.locator(".page--setup .page__title").textContent()) === "Set up speech recognition");
check("setup lists what it downloads with sizes", (await page.locator(".setup-part").count()) === 2 && /GB/.test(await page.locator(".setup-space").textContent()));
const setupWhere = await page.locator(".setup-where").evaluate((el) => {
  getSelection().selectAllChildren(el);
  const picked = getSelection().toString().trim();
  getSelection().removeAllRanges();
  return picked;
});
check("setup's install folder can be selected and copies whole", /^(\/Users\/you\/Library\/Application Support\/Wren|C:\\Users\\you\\AppData\\Local\\Wren)$/.test(setupWhere), setupWhere);
const setupLefts = await page.evaluate(() => [".setup-hero__sub", ".setup-fact", ".setup-parts-panel .panel__title", ".setup-part .row__lead"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)));
check("setup's text, figures and panels share one left edge", new Set(setupLefts).size === 1, setupLefts.join(", "));
check("setup confirms the free space covers the need", (await page.locator(".setup-fact__ok").textContent()) === "Enough space");
await page.waitForFunction(() => performance.getEntriesByName("wren:load-in").length > 0, null, { timeout: 3000 }).catch(() => {}); // it moves the panels
const setupRows = await page.evaluate(async () => {
  const moving = document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime !== Infinity); // the load-in
  await Promise.all(moving.map((a) => a.finished.catch(() => {})));
  const parts = [...document.querySelectorAll(".setup-part, .setup-total")];
  const notes = [...document.querySelectorAll(".setup-note")].slice(0, parts.length);
  return [parts, notes].map((els) => els.map((e) => e.getBoundingClientRect()).map((r) => `${Math.round(r.top)}-${Math.round(r.bottom)}`).join(" "));
});
check("setup's good-to-know points share the install rows' grid", setupRows[0] !== "" && setupRows[0] === setupRows[1], setupRows.join(" | "));
const setupFirstLines = await page.evaluate(() => {
  const titles = [...document.querySelectorAll(".setup-row2 .row__title")];
  const leads = [...document.querySelectorAll(".setup-note__lead")].slice(0, titles.length);
  return [titles, leads].map((els) =>
    els.map((e) => {
      const text = document.createRange();
      text.selectNodeContents(e);
      return Math.round(text.getClientRects()[0].top);
    }).join(" "),
  );
});
check("setup's two lower panels have their rows' first lines level", setupFirstLines[0] !== "" && setupFirstLines[0] === setupFirstLines[1], setupFirstLines.join(" | "));
const setupTotal = await page.evaluate(() => [".setup-total .row__title", ".setup-total__size", ".setup-fact dd"].map((s) => document.querySelector(s).textContent.replace(/\s/g, "")));
check("setup's install list ends in the total, the same as the download above", setupTotal[0] === "Totaldownload" && setupTotal[1] === setupTotal[2], setupTotal.join(" | "));
const settingsTop = () => page.evaluate(() => document.querySelector('[data-page="settings"]').getBoundingClientRect().top);
const settingsOnSetup = await settingsTop();
check("sidebar footer asks to set up speech", (await page.locator(".engine").textContent())?.includes("Set up speech"));
await page.getByRole("button", { name: "Download and set up" }).click();
await page.waitForSelector(".setup-bar");
check("progress shows a step and a bar", (await page.locator(".setup-step__count").textContent())?.startsWith("Step"));
await page.waitForSelector(".setup-ready", { timeout: 8000 });
check("ready state appears after the engine warms up", (await page.locator(".setup-ready__title").textContent()) === "Speech is ready");
check("ready state offers the microphone and try-it checks", (await page.locator(".setup-check").count()) >= 2);
await page.getByRole("button", { name: "Start using Wren" }).click();
await page.waitForSelector(".page--home");
check("finishing setup goes Home", true);
await page.goto(`${base}/index.html#home`); // Ready, with the engine's line under it
await page.waitForSelector(".engine__model");
const settingsOnHome = await settingsTop();
check("the sidebar's Settings stays at one height with a one-line or two-line status", settingsOnSetup === settingsOnHome, `${settingsOnSetup} | ${settingsOnHome}`);

for (const [mode, text] of [["paused", "Continue setup"], ["failed", "Try again"], ["nospace", "Try again"]]) {
  await page.goto(`${base}/index.html?setup=${mode}&platform=windows#home`);
  await page.waitForSelector(".setup-alert");
  check(`setup ${mode} explains itself and offers "${text}"`, (await page.getByRole("button", { name: text }).count()) === 1);
}
await page.goto(`${base}/index.html?setup=nospace&again=1&platform=windows#home`); // Windows sizes: the macOS mock needs less than the 3.4 GB free
await page.waitForSelector(".setup-space");
check("not enough space is flagged", await page.locator(".setup-space.is-bad").count() === 1 && await page.locator(".setup-fact__ok").count() === 0);
await page.goto(`${base}/index.html?setup=nospace&again=2&platform=macos#home`); // the plan has room, but the run said it hasn't
await page.waitForSelector(".setup-space");
check("setup never says enough space after an error", await page.locator(".setup-fact__ok").count() === 0);
await page.goto(`${base}/index.html?setup=paused&again=1#home`);
await page.waitForSelector(".setup-alert");
await page.getByRole("button", { name: "Continue setup" }).click();
await page.waitForSelector(".setup-ready", { timeout: 8000 });
check("a paused setup resumes to Ready", true);
for (const theme of ["light", "dark"]) {
  for (const [w, h] of [[1200, 800], [960, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const mode of ["needed", "running", "failed", "done"]) {
      await page.goto(`${base}/index.html?theme=${theme}&setup=${mode}#setup`);
      await page.waitForSelector(".setup-card");
      const over = await page.evaluate(() => { const p = document.querySelector(".main-scroll"); return p ? p.scrollWidth - p.clientWidth : 0; });
      check(`setup ${mode} no horizontal overflow ${theme} ${w}x${h}`, over <= 0, `${over}px`);
    }
  }
}
await page.setViewportSize({ width: 1200, height: 800 });

// ---------- the load-in and the page fade (ticket 13, src/lib/loadIn.ts) ----------
{
  const lctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const lp = await lctx.newPage();
  lp.on("pageerror", (e) => errors.push(e.message));
  // Did the page ever hide its parts for the load-in, and what did the stats row show while it played?
  await lctx.addInitScript(() => {
    window.__preloadSeen = false;
    window.__wpmSeen = new Set();
    new MutationObserver(() => {
      if (document.documentElement.classList.contains("is-preload")) window.__preloadSeen = true;
      const dd = document.querySelector(".statrow__item dd");
      if (dd) window.__wpmSeen.add(dd.textContent);
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await lp.goto(`${base}/index.html?mock=c2&platform=macos#home`);
  await lp.waitForFunction(() => performance.getEntriesByName("wren:load-in").length > 0, null, { timeout: 5000 }).catch(() => {});
  const first = await lp.evaluate(() => ({
    ms: performance.getEntriesByName("wren:load-in").map((m) => Math.round(m.duration)),
    preloadSeen: window.__preloadSeen,
    preloadNow: document.documentElement.classList.contains("is-preload"),
    wpm: [...window.__wpmSeen],
  }));
  check("load-in: plays when the window first opens, in under 1 s", first.preloadSeen && first.ms.length === 1 && first.ms[0] < 1000, `${first.ms[0]} ms`);
  check("load-in: ends with nothing hidden", !first.preloadNow);
  check("load-in: Speed counts up from 0 to 141", first.wpm.includes("0wpm") && first.wpm.at(-1) === "141wpm" && first.wpm.length > 3, `${first.wpm.length} values`);

  // Shown again (closed to the tray and reopened), and a revisit: no second load-in.
  await lp.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await lp.locator(".nav-item", { hasText: "Stats" }).click();
  await lp.waitForSelector(".stats-foot");
  await lp.locator(".nav-item", { hasText: "Home" }).click();
  await wait(400);
  const again = await lp.evaluate(() => ({
    plays: performance.getEntriesByName("wren:load-in").length,
    moving: [...document.querySelectorAll(".panel, .nav-item, .rows__item")].filter((el) => el.getAnimations().length > 0).length,
  }));
  check("load-in: opening the window again or revisiting Home doesn't replay it", again.plays === 1 && again.moving === 0, JSON.stringify(again));

  // A page switch fades the page in: from transparent to opaque, one animation on the stage.
  const fade = await lp.evaluate(async () => {
    const stage = document.querySelector(".stage-inner");
    [...document.querySelectorAll(".nav-item")].find((b) => b.textContent.includes("History")).click();
    await new Promise((r) => requestAnimationFrame(r));
    const anims = stage.getAnimations();
    const start = { anims: anims.length, from: anims[0]?.effect.getKeyframes()[0]?.opacity };
    await new Promise((r) => setTimeout(r, 400));
    return { start, end: Number(getComputedStyle(stage).opacity), left: stage.getAnimations().length };
  });
  check("page switch: the new page fades in", fade.start.anims === 1 && fade.start.from === "0" && fade.end === 1 && fade.left === 0, JSON.stringify(fade));

  // Rapid switching: never more than one fade, and never back towards empty once it has started.
  const rapid = await lp.evaluate(async () => {
    const stage = document.querySelector(".stage-inner");
    const nav = (name) => [...document.querySelectorAll(".nav-item")].find((b) => b.textContent.includes(name));
    const samples = [];
    let on = true;
    const sample = () => {
      samples.push([Number(getComputedStyle(stage).opacity), stage.getAnimations().length]);
      if (on) requestAnimationFrame(sample);
    };
    const pages = ["Stats", "Dictionary", "Meetings", "History", "Home", "Stats", "Home"];
    nav(pages[0]).click();
    requestAnimationFrame(sample);
    for (const p of pages.slice(1)) {
      await new Promise((r) => setTimeout(r, 35));
      nav(p).click();
    }
    await new Promise((r) => setTimeout(r, 500));
    on = false;
    const drops = samples.slice(1).map(([o], i) => samples[i][0] - o);
    return { frames: samples.length, maxAnims: Math.max(...samples.map((s) => s[1])), maxDrop: Math.max(0, ...drops), end: samples.at(-1)[0] };
  });
  check("page switch: rapid switching runs one fade at a time and never blinks back", rapid.maxAnims <= 1 && rapid.maxDrop <= 0.01 && rapid.end === 1, JSON.stringify(rapid));

  // Opening a meeting (Meetings swaps the list for the meeting) fades too, as it did before.
  await lp.locator(".nav-item", { hasText: "Meetings" }).click();
  await lp.waitForSelector(".page--meetings .row");
  await wait(300);
  const meetingFade = await lp.evaluate(async () => {
    const stage = document.querySelector(".stage-inner");
    document.querySelector(".page--meetings .row").click();
    await new Promise((r) => requestAnimationFrame(r));
    return stage.getAnimations().length;
  });
  check("page switch: opening a meeting fades it in", meetingFade === 1, `${meetingFade}`);
  await lctx.close();

  // Reduced motion: nothing hidden, nothing counted, nothing faded: the final state at once.
  const rctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
  await rctx.addInitScript(() => {
    window.__preloadSeen = false;
    window.__wpmSeen = new Set();
    new MutationObserver(() => {
      if (document.documentElement.classList.contains("is-preload")) window.__preloadSeen = true;
      const dd = document.querySelector(".statrow__item dd");
      if (dd) window.__wpmSeen.add(dd.textContent);
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const rp = await rctx.newPage();
  rp.on("pageerror", (e) => errors.push(e.message));
  await rp.goto(`${base}/index.html?mock=c2&platform=macos#home`);
  await rp.waitForSelector(".statrow__item dd");
  await wait(600);
  const reduced = await rp.evaluate(() => ({
    preloadSeen: window.__preloadSeen,
    wpm: [...window.__wpmSeen],
    moving: document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)).length,
    plays: performance.getEntriesByName("wren:load-in").length,
  }));
  check(
    "reduced motion: no load-in; the numbers show their final values at once",
    !reduced.preloadSeen && reduced.plays === 0 && reduced.moving === 0 && reduced.wpm.every((t) => t === "141wpm" || t === "–"),
    JSON.stringify(reduced),
  );
  const rfade = await rp.evaluate(async () => {
    [...document.querySelectorAll(".nav-item")].find((b) => b.textContent.includes("History")).click();
    await new Promise((r) => requestAnimationFrame(r));
    return document.querySelector(".stage-inner").getAnimations().length;
  });
  check("reduced motion: a page switch doesn't fade", rfade === 0, `${rfade}`);
  await rctx.close();
}

// ---------------- the page name shows once (ticket 15) ----------------
// The top strip leaves the page name out while the page's own title is on screen, and shows it once the
// title scrolls away. Home has no title of its own, so its strip always says "Home"; an open meeting's
// strip says "Meetings" over the meeting's own title.
{
  const strip = () =>
    page.evaluate(() => {
      const t = document.querySelector(".main-head__title");
      const own = document.querySelector(".page-header__title, .setup-hero__title");
      const out = own ? own.getBoundingClientRect().bottom <= document.querySelector(".main-scroll").getBoundingClientRect().top : true;
      return { text: t.textContent, shown: getComputedStyle(t).opacity === "1", hidden: t.getAttribute("aria-hidden") === "true", out };
    });
  const settle = () => wait(400);
  await page.goto(`${base}/index.html?mock=c2&platform=windows#home`);
  await page.waitForSelector(".home-top__title");
  await settle();
  const home = await strip();
  check("page name: Home's strip says Home", home.text === "Home" && home.shown && !home.hidden, JSON.stringify(home));
  // 960 × 640, so every page here is tall enough to scroll its title away.
  await page.setViewportSize({ width: 960, height: 640 });
  const pages = [];
  for (const id of ["stats", "history", "dictionary", "settings", "meetings"]) {
    await page.evaluate((h) => (location.hash = h), id);
    await page.waitForSelector(".page-header__title");
    await settle();
    const top = await strip();
    await page.evaluate(() => document.querySelector(".main-scroll").scrollTo(0, 400));
    await settle();
    const scrolled = await strip();
    await page.evaluate(() => document.querySelector(".main-scroll").scrollTo(0, 0));
    await settle();
    const back = await strip();
    pages.push({ id, top: top.shown, scrolledOut: scrolled.out, scrolled: scrolled.shown, back: back.shown, aria: top.hidden && scrolled.hidden === !scrolled.out });
  }
  check(
    "page name: shown once, in the strip only after the page's own title scrolls away",
    pages.every((p) => !p.top && p.scrolled === p.scrolledOut && !p.back && p.aria) && pages.filter((p) => p.scrolledOut).length >= 3,
    JSON.stringify(pages),
  );
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.evaluate(() => [...document.querySelectorAll(".meeting-card")][0].click());
  await page.waitForSelector(".mh-title");
  await settle();
  const meeting = await strip();
  check("page name: an open meeting's strip says Meetings", meeting.text === "Meetings" && meeting.shown, JSON.stringify(meeting));
  await page.goto(`${base}/index.html?mock=c2&setup=needed#setup`);
  await page.waitForSelector(".setup-hero__title");
  await settle();
  const setup = await strip();
  check("page name: Setup's strip says it, as its heading says something else", setup.shown && !setup.hidden && /^(speech )?setup$/i.test(setup.text), JSON.stringify(setup));
}

// ---------------- Model picker and the Cohere offer (Cohere Transcribe 2, Ticket 05) ----------------
// Mock mode's picker (`?models=`, src/lib/mock.ts) changes as Rust would: Use reloads the engine (Starting,
// then Ready 1.2 s later), a download ticks to done in about 2 s and switches, Setup puts Cohere on disk.
{
  const row = (id) => page.locator(`.model[data-model="${id}"]`);
  const rowState = (id) =>
    row(id).evaluate((el) => ({
      cls: el.className,
      current: el.getAttribute("aria-current"),
      chip: el.querySelector(".chip")?.textContent ?? null,
      buttons: [...el.querySelectorAll(".model__actions button")].map((b) => `${b.textContent.trim()}${b.disabled ? " (off)" : ""}`),
      progress: !!el.querySelector('[role="progressbar"]'),
    }));
  const openPicker = async (query) => {
    await page.goto(`${base}/index.html?platform=windows&${query}#settings`);
    await page.waitForSelector(".model");
  };

  await openPicker("models=");
  const fresh = await Promise.all(["cohere-nano", "parakeet-v2", "whisper-turbo"].map(rowState));
  check(
    "picker: a new install lists three models, Cohere Transcribe 2 Nano active with no Use or Remove, the others to download",
    (await page.locator(".model").count()) === 3 &&
      fresh[0].current === "true" && fresh[0].chip === "Active" && fresh[0].buttons.length === 0 &&
      fresh[1].buttons.join() === "Download (1.3 GB)" && fresh[2].buttons.join() === "Download (1.6 GB)",
    JSON.stringify(fresh),
  );
  check("picker: friendly names in the engine facts", (await page.locator(".spec dd").first().textContent()) === "Cohere Transcribe 2 Nano");
  check("picker: no Cohere offer for a new install", (await page.locator(".banner--offer").count()) === 0);

  // Use: the new row loads (spinner, Loading), then is active; the sidebar and the facts follow
  await openPicker("models=installed");
  check("picker: an installed model has Use and Remove", (await rowState("parakeet-v2")).buttons.join() === "Use,Remove", JSON.stringify(await rowState("parakeet-v2")));
  await row("parakeet-v2").getByRole("button", { name: "Use" }).click();
  await page.waitForSelector('.model[data-model="parakeet-v2"].is-loading');
  const loading = await rowState("parakeet-v2");
  const othersOff = await rowState("cohere-nano");
  check(
    "picker: after Use the new model shows Loading with a spinner, and nothing else can be picked meanwhile",
    loading.chip === "Loading" && loading.current === "true" && (await row("parakeet-v2").locator(".spinner").count()) === 1 && othersOff.buttons.includes("Use (off)"),
    JSON.stringify({ loading, othersOff }),
  );
  await page.waitForSelector('.model[data-model="parakeet-v2"].is-active', { timeout: 5000 });
  await wait(200);
  check(
    "picker: once the engine is ready the new model is Active, and the sidebar and facts name it",
    (await rowState("parakeet-v2")).chip === "Active" &&
      (await page.locator(".engine__model").textContent()) === "Parakeet v2 on GPU" &&
      (await page.locator(".spec dd").first().textContent()) === "Parakeet TDT v2",
    `${await page.locator(".engine__model").textContent()} | ${await page.locator(".spec dd").first().textContent()}`,
  );
  check("picker: the model it left can now be used or removed", (await rowState("cohere-nano")).buttons.join() === "Use,Remove", JSON.stringify(await rowState("cohere-nano")));
  await row("cohere-nano").getByRole("button", { name: "Remove" }).click();
  await page.waitForFunction(() => document.querySelector('.model[data-model="cohere-nano"] .model__actions')?.textContent.includes("Download"));
  check("picker: Remove frees the model, which can be downloaded again", (await rowState("cohere-nano")).buttons.join() === "Download (921 MB)" && /Removed Cohere Transcribe 2 Nano/.test(await toast()), await toast());

  // Download: dot progress and Cancel; other downloads wait; Cancel puts the button back
  await row("whisper-turbo").getByRole("button", { name: /Download/ }).click();
  await page.waitForSelector('.model[data-model="whisper-turbo"] [role="progressbar"]');
  const busy = await rowState("whisper-turbo");
  check(
    "picker: a download shows the dot progress bar, its percentage and Cancel, and other downloads wait",
    busy.progress && busy.buttons.join() === "Cancel" && (await rowState("cohere-nano")).buttons.join() === "Download (921 MB) (off)" &&
      /^\d+% · .+ of 1\.6 GB$/.test(await row("whisper-turbo").locator(".model__progress-text").textContent()),
    JSON.stringify(busy),
  );
  await row("whisper-turbo").getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => document.querySelector('.model[data-model="whisper-turbo"] .model__actions')?.textContent.includes("Download"));
  check("picker: Cancel stops the download and offers it again", !(await rowState("whisper-turbo")).progress);
  await row("whisper-turbo").getByRole("button", { name: /Download/ }).click();
  await page.waitForSelector('.model[data-model="whisper-turbo"].is-active', { timeout: 8000 });
  check(
    "picker: a finished download switches to the model and says so",
    (await page.locator(".models ~ .setrow__foot").textContent()).includes("Switched to Whisper Large v3 Turbo."),
    await page.locator(".models ~ .setrow__foot").textContent(),
  );

  // a meeting recording: Use is off with a note, downloads stay on
  await openPicker("models=meeting");
  const meeting = [await rowState("parakeet-v2"), await rowState("whisper-turbo")];
  check(
    "picker: while a meeting records, Use is off with a note; downloads stay on",
    meeting[0].buttons.join() === "Use (off),Remove" && meeting[1].buttons.join() === "Download (1.6 GB)" &&
      (await page.locator("#set-engine").locator("..").textContent()).includes("Switching models is off while a meeting is recording."),
    JSON.stringify(meeting),
  );

  // a custom model from settings.json: read-only and active, kept as it is
  await openPicker("models=custom");
  const custom = await rowState("custom");
  check(
    "picker: a custom model is a read-only active row; the listed ones aren't active",
    custom.current === "true" && custom.chip === "Active" && custom.buttons.length === 0 && (await page.locator('.model[aria-current="true"]').count()) === 1 &&
      (await page.locator(".spec dd").first().textContent()) === "distil-large-v3",
    JSON.stringify(custom),
  );

  // an old (pre-v0.1.20) speech runtime: a download goes through Setup, then the model is picked
  await openPicker("models=offer-old");
  check(
    "picker: with an old speech runtime the note says Setup runs first",
    (await page.locator("#set-engine").locator("..").textContent()).includes("Cohere Nano and Parakeet v2 need a speech engine update. Downloading one runs Setup first."),
  );
  await row("cohere-nano").getByRole("button", { name: /Download/ }).click();
  await page.waitForFunction(() => location.hash === "#setup");
  check("picker: Download with an old runtime opens Setup and runs it", (await page.locator(".setup-bar, .setup-ready").count()) > 0);
  await page.waitForSelector(".setup-ready", { timeout: 8000 });
  await page.locator(".nav-item", { hasText: "Settings" }).click();
  await page.waitForSelector('.model[data-model="cohere-nano"].is-active', { timeout: 6000 });
  check("picker: once Setup is done, the model that sent the user there is the active one", (await rowState("cohere-nano")).chip !== null);

  // ---- the Cohere offer banner
  const banner = () => page.locator(".banner--offer");
  await page.goto(`${base}/index.html?platform=windows&models=offer#home`);
  await page.waitForSelector(".banner--offer");
  const offerButtons = await banner().locator("button").allTextContents();
  check(
    "offer: an updater on Parakeet sees the banner with Download and switch and Keep Parakeet v2",
    offerButtons.join() === "Download and switch,Keep Parakeet v2" &&
      (await banner().textContent()).includes("Cohere Transcribe 2 Nano is Wren's new default speech model.") &&
      !/\d+\s?%|fewer errors|half the memory/i.test(await banner().textContent()),
    `${offerButtons.join()} | ${await banner().textContent()}`,
  );
  await banner().getByRole("button", { name: "Keep Parakeet v2" }).click();
  await page.waitForFunction(() => !document.querySelector(".banner--offer"));
  check("offer: Keep hides the banner", (await banner().count()) === 0);
  await page.evaluate(() => (location.hash = "settings"));
  await page.waitForSelector(".model");
  check("offer: kept, it stays hidden on other pages too", (await banner().count()) === 0);

  await page.goto(`${base}/index.html?platform=windows&models=offer&again=1#home`);
  await page.waitForSelector(".banner--offer");
  await banner().getByRole("button", { name: "Download and switch" }).click();
  await page.waitForSelector('.banner--offer [role="progressbar"]');
  check(
    "offer: Download and switch shows the dot progress inside the banner, with Cancel",
    (await banner().locator("button").allTextContents()).join() === "Cancel" && /of 921 MB/.test(await banner().textContent()),
    await banner().textContent(),
  );
  await page.waitForFunction(() => !document.querySelector(".banner--offer"), null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector(".engine__model")?.textContent === "Cohere Nano on GPU", null, { timeout: 5000 });
  check("offer: once downloaded and switched the banner goes and the sidebar names Cohere Nano", true);

  await page.goto(`${base}/index.html?platform=windows&models=offer-old#home`);
  await page.waitForSelector(".banner--offer");
  check("offer: with an old runtime the banner says Setup runs first", (await banner().textContent()).includes("Switching runs Setup first"), await banner().textContent());
  await banner().getByRole("button", { name: "Download and switch" }).click();
  await page.waitForFunction(() => location.hash === "#setup");
  check("offer: Download and switch with an old runtime opens Setup, and the banner steps aside", (await banner().count()) === 0);

  // ---- layout: nothing clipped, overlapping or wrapping where it shouldn't, in both themes and window sizes
  const layout = () =>
    page.evaluate(() => {
      const bad = [];
      const r = (el) => el.getBoundingClientRect();
      const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      for (const el of document.querySelectorAll(".model, .model *, .banner--offer, .banner--offer *")) {
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") bad.push(`clipped: ${el.className}`);
      }
      for (const m of document.querySelectorAll(".model")) {
        const text = m.querySelector(".model__text");
        for (const other of m.querySelectorAll(".model__size, .model__actions button")) if (overlap(r(text), r(other))) bad.push(`overlap in ${m.dataset.model}`);
        if (r(m).right > r(m.closest(".models")).right + 0.5) bad.push(`${m.dataset.model} sticks out`);
      }
      for (const b of document.querySelectorAll(".model__actions button, .banner--offer button")) if (r(b).height > 34) bad.push(`button wraps: ${b.textContent}`);
      const sizes = [...document.querySelectorAll(".model__size")].map((e) => Math.round(r(e).right));
      if (new Set(sizes).size > 1) bad.push(`sizes not in one column: ${sizes}`);
      return bad;
    });
  const problems = [];
  for (const theme of ["dark", "light"]) {
    for (const [w, h] of [[1200, 800], [960, 640]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const q of ["models=installed", "models=downloading", "models=meeting", "models=custom", "models=offer-old"]) {
        await page.goto(`${base}/index.html?platform=windows&theme=${theme}&${q}#settings`);
        await page.waitForSelector(".model");
        await wait(150);
        problems.push(...(await layout()).map((p) => `${theme} ${w}x${h} ${q}: ${p}`));
      }
      for (const q of ["models=offer", "models=offer-old"]) {
        await page.goto(`${base}/index.html?platform=windows&theme=${theme}&${q}#home`);
        await page.waitForSelector(".banner--offer");
        await wait(150);
        problems.push(...(await layout()).map((p) => `${theme} ${w}x${h} ${q} home: ${p}`));
      }
    }
  }
  check("picker and offer: nothing clipped, overlapping or wrapping, dark and light, 1200x800 and 960x640", problems.length === 0, problems.slice(0, 6).join(" | "));
  await page.setViewportSize({ width: 1200, height: 800 });
}

// ---------------- Welcome guide (v0.2.0 Ticket 05) ----------------
{
  // Fresh Windows install opens full-window Welcome guide (no sidebar) with 5 steps.
  await page.goto(`${base}/index.html?platform=windows&welcome=welcome&setup=needed#home`);
  await page.waitForSelector(".welcome-shell");
  check("welcome: sidebar is hidden during Welcome guide", (await page.locator(".sidebar").count()) === 0);
  check("welcome: Windows shows 5 steps (no Permissions step)", (await page.locator(".welcome-step").count()) === 5);
  check("welcome: Step 1 shows one-time download notice", (await page.locator(".welcome-notice").textContent())?.includes("One-time local speech download"));

  // Windows CPU tier shows the calm processor notice upfront.
  await page.goto(`${base}/index.html?platform=windows&welcome=welcome&setup=needed&tier=cpu#home`);
  await page.waitForSelector(".welcome-shell");
  check("welcome: Windows CPU tier explains lighter processor mode", (await page.locator(".welcome-notice").textContent())?.includes("Lighter processor mode"));

  // Walking through Steps 1 -> 2 -> 4 -> 5/6 with contextual Willow/Glaido tip on Step 2.
  await page.goto(`${base}/index.html?platform=windows&welcome=welcome&setup=done&others=Glaido#home`);
  await page.waitForSelector(".welcome-shell");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.waitForSelector("#welcome-name");
  await page.locator("#welcome-name").fill("Alex");
  check("welcome: Step 2 previews live Home greeting with entered name", (await page.locator(".welcome-preview-text").textContent())?.includes("Alex"));
  check("welcome: Step 2 shows contextual tip when Glaido is running", (await page.locator(".welcome-notice--warn").textContent())?.includes("Glaido is running"));
  await page.locator(".shortcut-preset", { hasText: "Right Alt" }).click();
  await wait(150);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForSelector("#welcome-mic-select");
  check("welcome: Step 4 renders live 28-dot mic meter", (await page.locator(".mictest__dot").count()) === 28);
  await page.getByRole("button", { name: "Continue" }).click();
  // Since setup=done, Step 5 is auto-skipped straight to Step 6 (Try it).
  await page.waitForSelector("#welcome-try-box");
  check("welcome: auto-skips Step 5 when speech is already ready", (await page.locator("#welcome-try-box").count()) === 1);
  check("welcome: Step 6 shows chosen Right Alt shortcut", (await page.locator(".welcome-hotkey-glass").textContent())?.includes("Right Alt"));
  await page.locator("#welcome-try-box").fill("Hello Wren");
  check("welcome: typing/dictating into try box shows working confirmation", (await page.locator(".welcome-try-ok").textContent())?.includes("Dictation is working"));
  await page.getByRole("button", { name: "Start using Wren" }).click();
  await page.waitForSelector(".page--home");
  check("welcome: finishing opens Home with sidebar and entered name", (await page.locator(".sidebar").count()) === 1 && (await page.locator(".home-top__title").textContent())?.includes("Alex"));

  // macOS shows 6 steps including Permissions, and Step 5 hides technical details behind disclosure.
  await page.goto(`${base}/index.html?platform=macos&welcome=permissions&accessibility=0#home`);
  await page.waitForSelector(".welcome-shell--mac");
  check("welcome: macOS shows 6 steps including Permissions", (await page.locator(".welcome-step").count()) === 6 && (await page.locator(".welcome-perm").count()) === 2);

  await page.goto(`${base}/index.html?platform=windows&welcome=speech&setup=running#home`);
  await page.waitForSelector(".welcome-progress-box");
  check("welcome: Step 5 collapses technical details by default", (await page.locator("details.welcome-details").getAttribute("open")) === null);
  check("welcome: Skip for now opens Home cleanly", await (async () => {
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForSelector(".page--home");
    return (await page.locator(".sidebar").count()) === 1;
  })());

  // Settings -> General -> Run welcome guide replays the Welcome guide and Close returns cleanly.
  await page.goto(`${base}/index.html?platform=windows#settings`);
  await page.waitForSelector("#set-general");
  await page.getByRole("button", { name: "Run welcome guide" }).click();
  await page.waitForSelector(".welcome-shell");
  await page.getByRole("button", { name: "Back to Settings" }).click();
  await page.waitForSelector("#set-general");
  check("welcome: Settings -> General -> Run welcome guide opens and closes cleanly", (await page.locator("#set-general").count()) === 1);

  // Zero horizontal overflow across dark/light at 1200x800 and 960x640 for key Welcome steps.
  const welcomeOverflow = [];
  for (const theme of ["dark", "light"]) {
    for (const [w, h] of [[1200, 800], [960, 640]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const q of ["welcome=welcome&setup=needed", "welcome=profile&setup=running", "welcome=speech&setup=running", "welcome=try&setup=done"]) {
        await page.goto(`${base}/index.html?platform=windows&theme=${theme}&${q}#home`);
        await page.waitForSelector(".welcome-card");
        await wait(120);
        const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (ov > 1) welcomeOverflow.push(`${theme} ${w}x${h} ${q}: ${ov}px`);
      }
    }
  }
  check("welcome: zero horizontal overflow in dark and light at 1200x800 and 960x640", welcomeOverflow.length === 0, welcomeOverflow.join(", "));
  await page.setViewportSize({ width: 1200, height: 800 });
}

await browser.close();
server.close();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
