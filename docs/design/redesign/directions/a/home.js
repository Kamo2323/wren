// Wren Home, direction A "Main". Renders window.WREN_DATA into the panels, draws the 30-day
// dot chart, runs the load-in (on load and on "wren:replay") and the small interactions.
(() => {
  const D = window.WREN_DATA;
  const html = document.documentElement;
  const win = document.querySelector(".wren-window");
  const reduceMQ = matchMedia("(prefers-reduced-motion: reduce)");
  const animOff = () => html.hasAttribute("data-noanim") || reduceMQ.matches;
  const fmt = (n) => n.toLocaleString("en-GB");
  const $ = (id) => document.getElementById(id);

  // Lucide-style icons, 24-unit grid, drawn at 1.5 px stroke by CSS.
  const ICONS = {
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
  };
  const icon = (name, cls = "") =>
    `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---------- Static icon slots ----------
  document.querySelectorAll("[data-icon]").forEach((el) => {
    el.insertAdjacentHTML("beforeend", icon(el.dataset.icon));
    if (el.dataset.icon === "chevron") el.replaceWith(el.firstElementChild);
  });

  // ---------- Starfield patch behind the logo ----------
  // Stars never sit on text or controls: anything visible inside the patch is kept clear.
  function drawSky() {
    const sky = document.querySelector(".sky");
    const box = sky.getBoundingClientRect();
    const W = Math.round(sky.offsetWidth) || 224;
    const H = Math.round(sky.offsetHeight) || 92;
    const sx = box.width ? W / box.width : 1; // undo the review bar's scale
    const keepOut = [...document.querySelectorAll(".brand .logo, .brand-name, .traffic, .titlebar-title")]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width)
      .map((r) => ({
        l: (r.left - box.left) * sx - 6,
        t: (r.top - box.top) * sx - 5,
        r: (r.right - box.left) * sx + 6,
        b: (r.bottom - box.top) * sx + 5,
      }));
    const clear = (x, y) => !keepOut.some((k) => x > k.l && x < k.r && y > k.t && y < k.b);
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let s = "";
    for (let i = 0; i < 60; i++) {
      const x = rnd() * W;
      const y = rnd() * (H - 8);
      const big = rnd() > 0.86;
      const r = big ? 0.85 + rnd() * 0.3 : 0.4 + rnd() * 0.35;
      const o = (big ? 0.7 : 0.3) + rnd() * 0.4;
      if (!clear(x, y)) continue;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" opacity="${o.toFixed(2)}"/>`;
    }
    for (const [fx, fy, a] of [[0.6, 0.2, 3], [0.8, 0.62, 2.4], [0.1, 0.86, 2.2]]) {
      const x = fx * W;
      const y = fy * H;
      if (clear(x, y)) s += `<path d="M${x - a} ${y}h${a * 2}M${x} ${y - a}v${a * 2}" stroke-width=".7" opacity=".75"/>`;
    }
    sky.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${s}</svg>`;
  }

  // ---------- Sidebar ----------
  function renderSidebar() {
    const item = (n, i) =>
      `<a class="nav-item" href="#${n.id}" style="--i:${i}"${n.id === "home" ? ' aria-current="page"' : ""}>` +
      `${icon(n.icon)}<span>${esc(n.label)}</span>` +
      (n.count != null ? `<span class="nav-count">${n.count}</span>` : "") +
      `</a>`;
    $("nav").innerHTML = D.nav.map(item).join("");
    $("nav-foot").innerHTML = D.navFooter.map((n, i) => item(n, D.nav.length + i)).join("");
    $("status").innerHTML =
      `<span class="status-dot" aria-hidden="true"></span><span>${esc(D.app.status)}</span>` +
      `<span class="status-ver">v${esc(D.app.version)}</span>`;
    $("status").title = `Speech engine: ${D.app.engine}`;
    renderHotkey();
  }
  function renderHotkey() {
    const keys = html.dataset.os === "windows" ? D.hotkey.windows : D.hotkey.mac;
    $("hint-keys").innerHTML = keys.map((k) => `<kbd>${esc(k)}</kbd>`).join("<span>+</span>");
  }

  // ---------- Greeting ----------
  function renderGreeting() {
    const t = D.stats.today;
    $("user-name").textContent = D.user.name;
    $("greeting-sub").innerHTML =
      `<b>${t.dictations}</b> dictations and <b>${fmt(t.words)}</b> words today, about ` +
      `<b>${Math.round(t.minutesSaved)} minutes</b> saved.`;
  }

  // ---------- Stat tiles ----------
  function bars(values, { hi = values.length - 1, min = 0, max, tight = false } = {}) {
    const top = max ?? Math.max(...values);
    const out = values
      .map((v, i) => {
        if (!v) return `<i class="zero" style="--h:0;--i:${i}"></i>`;
        const h = Math.max(0.14, Math.min(1, (v - min) / (top - min)));
        return `<i class="${i === hi ? "hi" : ""}" style="--h:${h.toFixed(3)};--i:${i}"></i>`;
      })
      .join("");
    return `<span class="spark${tight ? " tight" : ""}" aria-hidden="true">${out}</span>`;
  }
  function renderStats() {
    const S = D.stats;
    const streakCells = Array.from({ length: S.streak.best }, (_, i) =>
      i < S.streak.days ? `<i class="on" style="--i:${i}"></i>` : "<i></i>",
    ).join("");
    const tiles = [
      {
        label: "Time saved",
        aria: `Time saved: ${S.timeSaved.hours} hours ${S.timeSaved.minutes} minutes, ${S.timeSaved.thisWeek}`,
        viz: bars(D.minutesSaved30.slice(-14)),
        value: `<span class="num" data-to="${S.timeSaved.hours}">${S.timeSaved.hours}</span><span class="u">h</span><span class="num" data-to="${S.timeSaved.minutes}">${S.timeSaved.minutes}</span><span class="u">m</span>`,
        ctx: S.timeSaved.thisWeek.replace(/^(\S+ \S+)/, "<b>$1</b>"),
      },
      {
        label: "Speed",
        aria: `Speed: ${S.speed.wpm} words per minute, ${S.speed.context}, ${S.speed.deltaVsLastWeek}`,
        viz: bars(D.wpm30.slice(-14), { min: 118, max: 148 }),
        value: `<span class="num" data-to="${S.speed.wpm}">${S.speed.wpm}</span><span class="u">wpm</span>`,
        ctx: S.speed.context.replace(/^(\S+)/, "<b>$1</b>"),
        // Narrow tiles: same fact, fewer words.
        short: S.speed.context.replace(/^(\S+) your /, "<b>$1</b> "),
        title: S.speed.deltaVsLastWeek,
      },
      {
        label: "Day streak",
        aria: `Day streak: ${S.streak.days} days. ${S.streak.context}`,
        viz: `<span class="streak" aria-hidden="true">${streakCells}</span>`,
        value: `<span class="num" data-to="${S.streak.days}">${S.streak.days}</span><span class="u">days</span>`,
        ctx: S.streak.context.replace(/(\d+ days)$/, "<b>$1</b>"),
      },
      {
        label: "Busiest hour",
        aria: `Busiest hour: ${S.busiestHour.label}, ${S.busiestHour.context}`,
        // 6 am to 11 pm; nothing happens before 6.
        viz: bars(D.byHour.slice(6), { hi: S.busiestHour.hour - 6, tight: true }),
        value: (() => {
          const [n, u] = S.busiestHour.label.split(" ");
          return `<span>${n}</span><span class="u">${u}</span>`;
        })(),
        ctx: S.busiestHour.context,
      },
    ];
    $("stats").innerHTML = tiles
      .map(
        (t) =>
          `<a class="stat" href="#stats" aria-label="${esc(t.aria)}. Open Stats."${t.title ? ` title="${esc(t.title)}"` : ""}>` +
          `<span class="stat-top"><span class="stat-label">${t.label}</span>${t.viz}</span>` +
          `<span class="stat-value">${t.value}</span>` +
          (t.short
            ? `<span class="stat-ctx"><span class="long">${t.ctx}</span><span class="short">${t.short}</span></span></a>`
            : `<span class="stat-ctx">${t.ctx}</span></a>`),
      )
      .join("");
  }

  // ---------- 30-day dot chart ----------
  const plot = $("plot");
  const words = D.words30;
  const N = words.length;
  const TODAY = N - 1;
  const dates = Array.from({ length: N }, (_, i) => new Date(2026, 10, 3 + i));
  const dayLong = (i) =>
    dates[i].toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  let chartKey = "";
  let sel = -1;

  function niceStep(raw) {
    for (const s of [50, 100, 125, 150, 200, 250, 300, 400, 500]) if (s >= raw) return s;
    return Math.ceil(raw / 500) * 500;
  }

  function buildChart(force = false) {
    const W = plot.clientWidth;
    const H = plot.clientHeight;
    if (!W || !H) return;
    const key = `${W}x${H}`;
    if (key === chartKey && !force) return;
    chartKey = key;

    const pitch = W / N;
    const k = pitch >= 14 ? 2 : 1; // dots per day across
    const g = 2; // gap between dots
    const dayGap = k === 2 ? 4 : 3;
    let s = (pitch - dayGap - (k - 1) * g) / k;
    s = Math.max(3, Math.min(k === 2 ? 7 : 6, Math.floor(s)));
    const rows = Math.max(6, Math.floor((H + g) / (s + g)));
    const max = Math.max(...words);
    const per = niceStep(max / (rows - 1));
    const r = s >= 6 ? 2 : 1.5;

    plot.style.setProperty("--k", k);
    plot.style.setProperty("--s", s + "px");
    plot.style.setProperty("--g", g + "px");
    plot.style.setProperty("--r", r + "px");

    let out = "";
    for (let i = 0; i < N; i++) {
      const filled = words[i] ? Math.max(1, Math.round(words[i] / per)) : 0;
      let col = "";
      for (let row = rows - 1; row >= 0; row--) {
        const on = row < filled;
        const d = on ? Math.round(230 + i * 9 + row * 12) : 0;
        const cell = on ? `<i class="dot on" style="--d:${d}ms"></i>` : '<i class="dot"></i>';
        col += cell.repeat(k);
      }
      out += `<div class="col${i === TODAY ? " today" : ""}${i === sel ? " is-sel" : ""}" data-i="${i}">${col}</div>`;
    }
    plot.innerHTML = out;

    // Right axis: 0, 1k, 2k where they fit.
    const unit = s + g;
    const yLabels = [];
    for (let v = 0; v <= rows * per; v += 1000) {
      const bottom = (v / per) * unit - (v ? g : 0);
      if (bottom > H - 4) break;
      yLabels.push(`<span style="bottom:${bottom.toFixed(1)}px">${v ? v / 1000 + "k" : "0"}</span>`);
    }
    $("yaxis").innerHTML = yLabels.join("");

    // Bottom axis: one label a week, "Today" under the last column.
    const xs = [0, 7, 14, 21];
    $("xaxis").innerHTML =
      xs
        .map((i) => {
          const left = ((i + 0.5) / N) * 100;
          return `<span class="${i === 0 ? "first" : ""}" style="left:${i === 0 ? 0 : left}%">${D.days30[i]}</span>`;
        })
        .join("") + `<span class="today" style="left:${((TODAY + 0.5) / N) * 100}%">Today</span>`;

    $("scale").textContent = `Each dot is ${per} words`;
  }

  function setReadout(i) {
    const el = $("readout");
    const isToday = i === TODAY;
    const label = isToday ? `Today, ${D.days30[i]}` : dayLong(i);
    const val = words[i] ? `<b>${fmt(words[i])}</b> words` : "No dictations";
    el.classList.toggle("is-today", isToday);
    el.innerHTML = `<span class="sw" aria-hidden="true"></span><span>${label}</span><span>${val}</span>`;
  }
  function select(i) {
    sel = i;
    plot.querySelectorAll(".col.is-sel").forEach((c) => c.classList.remove("is-sel"));
    if (i >= 0) plot.querySelector(`.col[data-i="${i}"]`)?.classList.add("is-sel");
    setReadout(i >= 0 ? i : TODAY);
  }
  plot.addEventListener("mouseover", (e) => {
    const c = e.target.closest(".col");
    if (c) setReadout(+c.dataset.i);
  });
  plot.addEventListener("mouseleave", () => setReadout(sel >= 0 ? sel : TODAY));
  plot.addEventListener("keydown", (e) => {
    const cur = sel >= 0 ? sel : TODAY;
    const next = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: TODAY }[e.key];
    if (next == null) return;
    e.preventDefault();
    select(Math.max(0, Math.min(TODAY, next)));
  });
  plot.addEventListener("focus", () => {
    if (plot.matches(":focus-visible")) select(sel >= 0 ? sel : TODAY);
  });
  plot.addEventListener("blur", () => select(-1));

  // ---------- Recent dictations ----------
  function renderDictations() {
    $("dictations").innerHTML = D.recentDictations
      .map(
        (d, i) =>
          `<li style="--i:${i}"><button type="button" class="dict row" aria-label="${esc(`${d.app}, ${d.ago}, ${d.words} words${d.handsFree ? ", Hands-free" : ""}. Copy: ${d.text}`)}">` +
          `<span class="dict-meta"><span class="app-tile" aria-hidden="true">${esc(d.app[0])}</span>` +
          `<span class="app-name">${esc(d.app)}</span><span class="sep">·</span><span>${esc(d.ago)}</span>` +
          `<span class="sep">·</span><span>${d.words} words</span>` +
          (d.handsFree ? `<span class="tag">Hands-free</span>` : "") +
          `<span class="dict-act" aria-hidden="true">${icon("copy", "i-copy")}${icon("check", "i-check")}<span class="act-label">Copy</span></span></span>` +
          `<span class="dict-text">${esc(d.text)}</span></button></li>`,
      )
      .join("");
  }
  $("dictations").addEventListener("click", (e) => {
    const b = e.target.closest(".dict");
    if (!b) return;
    document.querySelectorAll(".dict.is-copied").forEach((x) => {
      if (x !== b) resetCopied(x);
    });
    clearTimeout(b._t);
    b.classList.add("is-copied");
    b.querySelector(".act-label").textContent = "Copied";
    $("live").textContent = "";
    requestAnimationFrame(() => ($("live").textContent = "Copied to clipboard"));
    b._t = setTimeout(() => resetCopied(b), 1800);
  });
  function resetCopied(b) {
    clearTimeout(b._t);
    b.classList.remove("is-copied");
    b.querySelector(".act-label").textContent = "Copy";
  }

  // ---------- Recent meetings ----------
  const initials = (name) => {
    const p = name.trim().split(/\s+/);
    return (p.length > 1 ? p[0][0] + p[p.length - 1][0] : p[0].slice(0, 2)).toUpperCase();
  };
  function renderMeetings() {
    $("meetings").innerHTML = D.recentMeetings
      .map((m, i) => {
        const others = m.people.filter((p) => p !== "Me");
        const enhanced = /enhanced/i.test(m.notes);
        const who = others.join(", ") + (m.people.includes("Me") ? " and you" : "");
        return (
          `<li style="--i:${i}"><a class="meet row" href="#meetings" aria-label="${esc(`${m.title}, ${m.when}, ${m.duration}, with ${who}. ${m.notes}.`)}">` +
          `<span class="meet-line"><span class="meet-title">${esc(m.title)}</span>` +
          `<span class="avatars" title="${esc(who)}">${others.map((p) => `<span class="av">${initials(p)}</span>`).join("")}</span>` +
          `</span><span class="meet-line"><span class="meet-meta">${esc(m.when)} · ${esc(m.duration)}</span>` +
          `<span class="notes${enhanced ? " on" : ""}">${icon(enhanced ? "sparkles" : "file")}${enhanced ? "Enhanced notes" : esc(m.notes)}</span></span>` +
          `<span class="meet-sum">${esc(m.summary)}</span></a></li>`
        );
      })
      .join("");
  }

  // ---------- Theme switch ----------
  let themeT;
  function syncSwitch() {
    const t = html.dataset.theme === "light" ? "light" : "dark";
    document.querySelectorAll("[data-set-theme]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.setTheme === t)));
  }
  document.querySelectorAll("[data-set-theme]").forEach((b) =>
    b.addEventListener("click", () => {
      if (html.dataset.theme === b.dataset.setTheme) return;
      if (!reduceMQ.matches) {
        win.classList.add("theme-anim");
        clearTimeout(themeT);
        themeT = setTimeout(() => win.classList.remove("theme-anim"), 260);
      }
      html.dataset.theme = b.dataset.setTheme;
    }),
  );
  new MutationObserver((list) => {
    syncSwitch();
    if (list.some((m) => m.attributeName === "data-os")) {
      renderHotkey();
      drawSky();
    }
  }).observe(html, { attributes: true, attributeFilter: ["data-theme", "data-os"] });

  // ---------- Load-in ----------
  let loadT;
  let countRaf;
  function countUp(dur) {
    const els = [...document.querySelectorAll(".num[data-to]")];
    cancelAnimationFrame(countRaf);
    if (!dur) {
      els.forEach((el) => (el.textContent = fmt(+el.dataset.to)));
      return;
    }
    const start = performance.now() + 170;
    els.forEach((el) => (el.textContent = "0"));
    const tick = (now) => {
      const p = Math.max(0, Math.min(1, (now - start) / dur));
      const e = 1 - Math.pow(1 - p, 3);
      els.forEach((el) => (el.textContent = fmt(Math.round(+el.dataset.to * e))));
      if (p < 1) countRaf = requestAnimationFrame(tick);
    };
    countRaf = requestAnimationFrame(tick);
  }
  function play() {
    clearTimeout(loadT);
    win.classList.remove("is-loading");
    if (animOff()) {
      countUp(0);
      return;
    }
    void win.offsetWidth;
    win.classList.add("is-loading");
    countUp(620);
    loadT = setTimeout(() => win.classList.remove("is-loading"), 1000);
  }
  window.addEventListener("wren:replay", play);

  // ---------- Scroll edge ----------
  const scroller = $("scroll");
  scroller.addEventListener("scroll", () => $("page").classList.toggle("is-scrolled", scroller.scrollTop > 2), {
    passive: true,
  });

  // ---------- Mock: no navigation ----------
  win.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (a) e.preventDefault();
  });

  // ---------- Boot ----------
  function boot() {
    $("total-words").dataset.to = D.stats.totalWords30;
    drawSky();
    renderSidebar();
    renderGreeting();
    renderStats();
    renderDictations();
    renderMeetings();
    syncSwitch();
    buildChart(true);
    setReadout(TODAY);
    new ResizeObserver(() => buildChart()).observe(plot);
    let skyW = 0;
    new ResizeObserver(() => {
      const w = document.querySelector(".sky").offsetWidth;
      if (w !== skyW) (skyW = w), drawSky();
    }).observe(document.querySelector(".sky"));
    document.fonts.ready.then(drawSky);
    play();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
