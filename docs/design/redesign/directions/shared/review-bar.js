// Review bar for the Home mock-ups. Not part of any design: it sits under the mock window and
// lets Maximilian switch direction, OS frame, window size and fonts, and replay the load-in.
//
// Contract with each direction's home.html (see ../BRIEF.md):
//   - Load this in <head> without defer, after setting <html data-direction="A" data-direction-name="Main">.
//   - Put the whole design inside one <div class="wren-window">. Don't style <body>.
//   - Read --font-display (headings, big numbers) and --font-body (everything else) from CSS.
//     Give both a default on :root in the direction's own CSS; this bar overrides them inline.
//   - Draw the frame from html[data-os="mac"|"windows"] and the theme from html[data-theme].
//   - Play the load-in on page load and again on the window event "wren:replay".
//     Skip it (render the final state) when html[data-noanim] is set or reduced motion is on.
//
// URL parameters, handy for screenshots: ?os=windows&size=960&theme=light&noanim=1&bar=0
//   &display=Geist%20Serif&body=Geist
(() => {
  const html = document.documentElement;
  const params = new URLSearchParams(location.search);
  const store = {
    get(k) {
      try {
        return localStorage.getItem("wren-review:" + k);
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        if (v == null) localStorage.removeItem("wren-review:" + k);
        else localStorage.setItem("wren-review:" + k, v);
      } catch {}
    },
  };

  const FONTS = [
    "Inter",
    "Geist",
    "Instrument Sans",
    "Manrope",
    "Hedvig Letters Sans",
    "Geist Serif",
    "Hedvig Letters Serif",
    "Sentient",
    "Halant",
  ];
  const SIZES = { 1200: [1200, 800], 960: [960, 640] };
  const DIRECTIONS = [
    ["A", "Main", "../a/home.html"],
    ["B", "Quiet", "../b/home.html"],
    ["C", "Dither", "../c/home.html"],
    ["C2", "Purple", "../c2/home.html"],
    ["D", "Warm frame", "../d/home.html"],
  ];

  // Early attributes, before the page paints.
  const os = params.get("os") || store.get("os") || "mac";
  const size = params.get("size") || store.get("size") || "1200";
  html.dataset.os = os === "windows" ? "windows" : "mac";
  html.dataset.size = SIZES[size] ? size : "1200";
  if (params.get("theme")) html.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
  if (params.get("noanim") === "1") html.dataset.noanim = "";

  // Optional per-direction switches. A page opts in with
  // <html data-review-switches="starfield,dither,tiles">. Each sets html[data-<key>] and fires
  // window event "wren:review-change" (detail: { key, value }) when changed.
  // URL parameters work too: ?starfield=off&dither=off&tiles=c&stats=b
  const SWITCHES = {
    starfield: { label: "Starfield", values: [["on", "On"], ["off", "Off"]], def: "off" },
    dither: { label: "Dither band", values: [["on", "On"], ["off", "Off"]], def: "on" },
    tiles: { label: "Tiles", values: [["a", "A dots"], ["c", "C strips"]], def: "a" },
    stats: { label: "Stats row", values: [["a", "A"], ["b", "B"], ["c", "C"], ["d", "D"]], def: "a" },
  };
  const switchKeys = (html.dataset.reviewSwitches || "")
    .split(",")
    .map((k) => k.trim())
    .filter((k) => SWITCHES[k]);
  for (const k of switchKeys) {
    const allowed = SWITCHES[k].values.map((v) => v[0]);
    const v = params.get(k) || store.get("switch-" + k);
    html.dataset[k] = allowed.includes(v) ? v : SWITCHES[k].def;
  }
  const fontParam = (k) => params.get(k) || store.get("font-" + k);
  const applyFont = (k, name) => {
    if (name && FONTS.includes(name)) html.style.setProperty("--font-" + k, `"${name}", system-ui, sans-serif`);
    else html.style.removeProperty("--font-" + k);
  };
  applyFont("display", fontParam("display"));
  applyFont("body", fontParam("body"));

  const css = `
    body { margin: 0; min-height: 100vh; background: #56575c; display: grid; place-items: center;
      padding: 24px 24px 88px; box-sizing: border-box; overflow: auto; }
    body[data-bar="0"] { padding: 0; background: transparent; }
    .rb-stage { position: relative; flex: none; }
    .rb-stage > .wren-window { position: absolute; left: 0; top: 0; transform-origin: 0 0;
      box-shadow: 0 30px 80px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35); }
    body[data-bar="0"] .rb-stage > .wren-window { box-shadow: none; }
    .rb { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); z-index: 2147483647;
      display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 12px;
      background: rgba(20,20,22,.92); color: #e8e8ea; border: 1px solid rgba(255,255,255,.12);
      font: 500 12px/1 -apple-system, "Segoe UI", system-ui, sans-serif; letter-spacing: 0;
      backdrop-filter: blur(8px); box-shadow: 0 10px 30px rgba(0,0,0,.35); white-space: nowrap;
      flex-wrap: wrap; justify-content: center; max-width: calc(100vw - 24px); box-sizing: border-box; }
    .rb * { font: inherit; color: inherit; }
    .rb-group { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: rgba(255,255,255,.06); }
    .rb button, .rb a, .rb select { border: 0; background: transparent; padding: 6px 9px; border-radius: 6px;
      cursor: pointer; text-decoration: none; }
    .rb select { background: rgba(255,255,255,.06); padding-right: 4px; max-width: 150px; }
    .rb select option { color: #111; }
    .rb [aria-pressed="true"], .rb a[aria-current="page"] { background: rgba(255,255,255,.16); color: #fff; }
    .rb button:hover, .rb a:hover { background: rgba(255,255,255,.1); }
    .rb-label { opacity: .55; padding: 0 2px 0 6px; }
    .rb-sep { width: 1px; align-self: stretch; background: rgba(255,255,255,.1); margin: 2px 2px; }
  `;

  function layout() {
    const win = document.querySelector(".wren-window");
    if (!win) return;
    let stage = win.parentElement;
    if (!stage.classList.contains("rb-stage")) {
      stage = document.createElement("div");
      stage.className = "rb-stage";
      win.replaceWith(stage);
      stage.appendChild(win);
    }
    const [w, h] = SIZES[html.dataset.size];
    const bar = document.body.dataset.bar !== "0";
    const barEl = document.querySelector(".rb");
    const barH = barEl ? barEl.offsetHeight + 28 : 0;
    document.body.style.paddingBottom = bar ? barH + 24 + "px" : "";
    const s = bar ? Math.min(1, (innerWidth - 48) / w, (innerHeight - 48 - barH) / h) : 1;
    win.style.width = w + "px";
    win.style.height = h + "px";
    win.style.transform = s < 1 ? `scale(${s})` : "";
    stage.style.width = w * s + "px";
    stage.style.height = h * s + "px";
  }

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "on") for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else n.setAttribute(k, v);
    }
    for (const k of kids) n.append(k);
    return n;
  }

  function toggleGroup(values, current, onPick) {
    const g = el("div", { class: "rb-group" });
    for (const [value, label] of values) {
      const b = el("button", { type: "button", "aria-pressed": String(value === current) }, label);
      b.addEventListener("click", () => {
        for (const x of g.children) x.setAttribute("aria-pressed", "false");
        b.setAttribute("aria-pressed", "true");
        onPick(value);
      });
      g.append(b);
    }
    return g;
  }

  function fontSelect(kind, label) {
    const cur = fontParam(kind) || "";
    const sel = el("select", { "aria-label": label, title: label });
    sel.append(el("option", { value: "" }, "Direction default"));
    for (const f of FONTS) {
      const o = el("option", { value: f }, f);
      if (f === cur) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener("change", () => {
      applyFont(kind, sel.value);
      store.set("font-" + kind, sel.value || null);
    });
    return sel;
  }

  function buildBar() {
    const here = (html.dataset.direction || "").toUpperCase();
    const dirs = el("div", { class: "rb-group" });
    for (const [letter, name, href] of DIRECTIONS) {
      const a = el("a", { href: href + location.search, title: `Direction ${letter}: ${name}` }, `${letter} ${name}`);
      if (letter === here) a.setAttribute("aria-current", "page");
      dirs.append(a);
    }
    const bar = el(
      "div",
      { class: "rb", role: "toolbar", "aria-label": "Mock-up review controls" },
      dirs,
      el("span", { class: "rb-sep" }),
      toggleGroup(
        [
          ["mac", "Mac"],
          ["windows", "Windows"],
        ],
        html.dataset.os,
        (v) => {
          html.dataset.os = v;
          store.set("os", v);
        },
      ),
      toggleGroup(
        [
          ["1200", "1200×800"],
          ["960", "960×640"],
        ],
        html.dataset.size,
        (v) => {
          html.dataset.size = v;
          store.set("size", v);
          layout();
        },
      ),
      el("span", { class: "rb-sep" }),
      el("span", { class: "rb-label" }, "Headings"),
      fontSelect("display", "Font for headings and big numbers"),
      el("span", { class: "rb-label" }, "Body"),
      fontSelect("body", "Font for body text"),
      ...switchKeys.flatMap((k) => [
        el("span", { class: "rb-sep" }),
        el("span", { class: "rb-label" }, SWITCHES[k].label),
        toggleGroup(SWITCHES[k].values, html.dataset[k], (v) => {
          html.dataset[k] = v;
          store.set("switch-" + k, v);
          window.dispatchEvent(new CustomEvent("wren:review-change", { detail: { key: k, value: v } }));
        }),
      ]),
      el("span", { class: "rb-sep" }),
      el(
        "button",
        {
          type: "button",
          on: {
            click: () => {
              delete html.dataset.noanim;
              window.dispatchEvent(new Event("wren:replay"));
            },
          },
        },
        "Replay load-in",
      ),
    );
    document.body.append(bar);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    if (params.get("bar") === "0") document.body.dataset.bar = "0";
    else buildBar();
    layout();
    addEventListener("resize", layout);
  });
})();
