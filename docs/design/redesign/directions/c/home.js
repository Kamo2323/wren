// Wren Home, direction C: Dither. Renders the shared WREN_DATA, draws the ordered-dither band,
// the 30-day dot chart and the tile dot strips, and plays the load-in.
(() => {
  const D = window.WREN_DATA;
  const html = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const fmt = (n) => Math.round(n).toLocaleString("en-GB");
  const reduceMQ = matchMedia("(prefers-reduced-motion: reduce)");
  const animOK = () => !html.hasAttribute("data-noanim") && !reduceMQ.matches;
  const SVGNS = "http://www.w3.org/2000/svg";
  const EASE = "cubic-bezier(0.22, 0.72, 0.2, 1)";
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

  // ---------- Icons (lucide, 24-unit grid, drawn at 1.5 px stroke by CSS) ----------
  const ICONS = {
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings:
      '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    timer: '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    flame:
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    sparkles:
      '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
    fileText:
      '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    asterisk: '<path d="M12 6v12"/><path d="M17.196 9 6.804 15"/><path d="m6.804 9 10.392 6"/>',
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    notebook:
      '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M16 2v20"/>',
    app: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/>',
  };
  const icon = (name, cls = "") => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  const APP_ICON = { Claude: "asterisk", "VS Code": "code", Slack: "hash", Outlook: "mail", Notion: "notebook" };
  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---------- Logo: Wren's bird on the accent tile ----------
  const LOGO = `
    <rect class="logo-tile" x="32" y="32" width="960" height="960" rx="236"/>
    <g transform="translate(112 112) scale(12.5)">
      <g class="logo-bird">
        <circle cx="30" cy="38" r="15.5"/>
        <circle cx="42.5" cy="27" r="9.8"/>
        <path d="M33 26 L42 17.5 L45 37 Z"/>
        <path d="M51.2 23.4 Q 56 24.6 60 27.6 Q 55.6 28.2 51.2 29.4 Z"/>
        <path class="logo-tail" d="M16.5 36 L7.8 15.2 A 3.9 3.9 0 0 1 14.6 11.8 L 27 29 Z"/>
      </g>
      <path class="logo-wing" d="M18.5 38.5 Q 27 30.5 40.5 34.5 Q 33.5 46 18.5 38.5 Z"/>
      <circle class="logo-eye" cx="45.6" cy="24.8" r="2.4"/>
      <path class="logo-legs" d="M26.5 52 L25 57.5 M34.5 52.5 L34.5 57.5" fill="none" stroke-width="3" stroke-linecap="round"/>
    </g>`;
  $$("[data-logo]").forEach((s) => (s.innerHTML = LOGO));

  // ---------- Sidebar ----------
  const navItem = (n, active) => `
    <button type="button" class="nav-item${active ? " is-active" : ""}" ${active ? 'aria-current="page"' : ""}>
      ${icon(n.icon)}<span>${esc(n.label)}</span>
      ${n.count != null ? `<span class="nav-item__count">${n.count}</span>` : ""}
    </button>`;
  $("[data-nav]").innerHTML = D.nav.map((n) => navItem(n, n.id === "home")).join("");
  $("[data-nav-foot]").innerHTML = D.navFooter.map((n) => navItem(n, false)).join("");
  $("[data-status]").textContent = D.app.status;
  $("[data-engine]").textContent = D.app.engine;
  $(".engine").title = `Wren ${D.app.version}`;

  // ---------- Hero ----------
  const S = D.stats;
  const today = new Date(2026, 11, 2);
  $("[data-date]").textContent = today.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("[data-name]").textContent = D.user.name;
  $("[data-sub]").innerHTML =
    `<b>${fmt(S.today.words)} words</b> across <b>${S.today.dictations} dictations</b> so far today, ` +
    `about ${Math.round(S.today.minutesSaved)} minutes saved.`;

  function renderHotkey() {
    const keys = html.dataset.os === "windows" ? D.hotkey.windows : D.hotkey.mac;
    $("[data-hotkey]").innerHTML =
      `<span>Hold</span><span class="hotkey__keys">` +
      keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('<span class="hotkey__plus">+</span>') +
      `</span><span>to dictate</span>`;
  }
  renderHotkey();

  // Tile dot strips: 15 columns × 6 rows of 3 px pixels on a 4 px pitch (60 × 24).
  function vizMatrix(values, nowIndex) {
    const max = Math.max(...values);
    let out = "";
    values.forEach((v, i) => {
      const lit = v > 0 ? Math.max(1, Math.round((v / max) * 6)) : 0;
      for (let r = 0; r < 6; r++) {
        const cls = r < lit ? (i === nowIndex ? "viz-now" : "viz-on") : "viz-off";
        out += `<rect class="${cls}" x="${i * 4}" y="${21 - r * 4}" width="3" height="3"/>`;
      }
    });
    return out;
  }
  // Speed: one lit pixel per day at its height, a dotted line.
  function vizLine(values, lo, hi) {
    let out = "";
    values.forEach((v, i) => {
      for (let r = 0; r < 6; r++) out += `<rect class="viz-off" x="${i * 4}" y="${21 - r * 4}" width="3" height="3"/>`;
      if (v > 0) {
        const r = Math.max(0, Math.min(5, Math.round(((v - lo) / (hi - lo)) * 5)));
        out += `<rect class="${i === values.length - 1 ? "viz-now" : "viz-on"}" x="${i * 4}" y="${21 - r * 4}" width="3" height="3"/>`;
      }
    });
    return out;
  }
  // Streak: 14 day slots (best streak), current streak lit, today in the accent.
  function vizStreak(days, best) {
    let out = "";
    for (let d = 0; d < best; d++) {
      // two weeks as 2 rows × 7, right-aligned in the 60 × 24 box (40 px wide, fits the narrow tile)
      const col = d % 7;
      const row = Math.floor(d / 7);
      const cls = d < days - 1 ? "viz-on" : d === days - 1 ? "viz-now" : "viz-off";
      out += `<rect class="${cls}" x="${20 + col * 6}" y="${14 + row * 6}" width="4" height="4"/>`;
    }
    return out;
  }

  const hourSlice = D.byHour.slice(8, 23); // 8:00 to 22:00
  const [hourNum, hourUnit] = S.busiestHour.label.split(" ");
  const tiles = [
    {
      icon: "timer",
      label: "Time saved",
      value: `<span class="tile__n" data-count="h">${S.timeSaved.hours}</span><span class="tile__unit">h</span><span class="tile__n" data-count="m">${S.timeSaved.minutes}</span><span class="tile__unit">m</span>`,
      ctx: S.timeSaved.thisWeek,
      viz: vizMatrix(D.minutesSaved30.slice(-15), 14),
      vizLabel: "Minutes saved per day, last 15 days",
    },
    {
      icon: "gauge",
      label: "Speed",
      delta: S.speed.deltaVsLastWeek,
      value: `<span class="tile__n" data-count="wpm">${S.speed.wpm}</span><span class="tile__unit">wpm</span>`,
      ctx: S.speed.context,
      viz: vizLine(D.wpm30.slice(-15), 128, 148),
      vizLabel: "Words per minute, last 15 days",
    },
    {
      icon: "flame",
      label: "Day streak",
      value: `<span class="tile__n" data-count="streak">${S.streak.days}</span><span class="tile__unit">days</span>`,
      ctx: S.streak.context,
      viz: vizStreak(S.streak.days, S.streak.best),
      vizLabel: `${S.streak.days} of your best ${S.streak.best} days`,
    },
    {
      icon: "clock",
      label: "Busiest hour",
      value: `<span class="tile__n">${hourNum}</span><span class="tile__unit">${hourUnit}</span>`,
      ctx: S.busiestHour.context,
      viz: vizMatrix(hourSlice, S.busiestHour.hour - 8),
      vizLabel: "Dictations by hour, 8 am to 10 pm",
    },
  ];
  $("[data-stats]").innerHTML = tiles
    .map(
      (t) => `
      <div class="tile">
        <div class="tile__label">${icon(t.icon)}<span>${t.label}</span>${
          t.delta ? `<span class="tile__delta" title="${esc(t.delta)}">${esc(t.delta.split(" vs ")[0])}</span>` : ""
        }</div>
        <div class="tile__row">
          <div class="tile__value">${t.value}</div>
          <svg class="tile__viz" viewBox="0 0 60 24" preserveAspectRatio="xMaxYMax slice" shape-rendering="crispEdges" role="img" aria-label="${esc(t.vizLabel)}">${t.viz}</svg>
        </div>
        <div class="tile__ctx">${esc(t.ctx)}</div>
      </div>`,
    )
    .join("");

  // ---------- Count-ups ----------
  const COUNTS = {
    h: null, // handled with m (time saved counts in minutes)
    m: S.timeSaved.hours * 60 + S.timeSaved.minutes,
    wpm: S.speed.wpm,
    streak: S.streak.days,
    total: S.totalWords30,
  };
  function setCounts(p) {
    const e = easeOut(p);
    const mins = Math.round(COUNTS.m * e);
    const h = $('[data-count="h"]');
    const m = $('[data-count="m"]');
    if (h) h.textContent = Math.floor(mins / 60);
    if (m) m.textContent = mins % 60;
    for (const k of ["wpm", "streak"]) {
      const el = $(`[data-count="${k}"]`);
      if (el) el.textContent = Math.round(COUNTS[k] * e);
    }
    $("[data-total]").textContent = fmt(COUNTS.total * e);
  }
  setCounts(1);

  // ---------- 30-day dot chart ----------
  const words = D.words30;
  const ROWS = 12;
  const PER = 2000 / ROWS; // words per cell (scale tops out at 2,000)
  const BAYER2 = [0, 2, 3, 1];
  const dayLong = (i) =>
    new Date(2026, 10, 3 + i).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  let chartCols = []; // per column: { lit: [elements bottom-up], g, x, top }
  let chartW = 0;

  function renderChart() {
    const plot = $("[data-plot]");
    const svg = $("[data-chart]");
    const W = Math.round(plot.clientWidth);
    if (!W || W === chartW) return;
    chartW = W;
    const labW = 26;
    const pitchX = (W - labW) / 30;
    const s = pitchX >= 15 ? 10 : 8;
    const gapY = 4;
    const pitchY = s + gapY;
    const H = ROWS * pitchY - gapY;
    const sub = 2; // dither sub-pixel
    const n = s / sub;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.height = H + "px";
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute(
      "aria-label",
      `Words per day, last 30 days. Today ${fmt(words[29])} words. Total ${fmt(S.totalWords30)} words.`,
    );
    let out = "";
    chartCols = [];
    words.forEach((v, i) => {
      const x = Math.round(i * pitchX + (pitchX - s) / 2);
      const isToday = i === 29;
      const litCls = isToday ? "c-today" : "c-on";
      const full = Math.floor(v / PER);
      const frac = (v % PER) / PER;
      let g = `<g class="c-col" data-col="${i}">`;
      let top = H; // y of the highest lit pixel
      for (let r = 0; r < ROWS; r++) {
        const y = H - (r + 1) * pitchY + gapY;
        if (r < full) {
          g += `<rect class="${litCls} c-lit" data-r="${r}" x="${x}" y="${y}" width="${s}" height="${s}" rx="1.5"/>`;
          top = y;
        } else if (r === full && frac >= 0.06) {
          // the remainder, drawn as an ordered dither inside the cell
          g += `<rect class="c-off" x="${x}" y="${y}" width="${s}" height="${s}" rx="1.5"/><g class="c-lit" data-r="${r}">`;
          // classic 2×2 ordered levels (25 / 50 / 75 %) so the pattern stays regular, not speckled
          const level = Math.max(1, Math.min(3, Math.round(frac * 4))) / 4;
          for (let sy = 0; sy < n; sy++)
            for (let sx = 0; sx < n; sx++) {
              const t = (BAYER2[(sy % 2) * 2 + (sx % 2)] + 0.5) / 4;
              if (t < level)
                g += `<rect class="${litCls}" x="${x + sx * sub}" y="${y + sy * sub}" width="${sub}" height="${sub}"/>`;
            }
          g += `</g>`;
          top = y;
        } else {
          g += `<rect class="c-off" x="${x}" y="${y}" width="${s}" height="${s}" rx="1.5"/>`;
        }
      }
      g += `<rect class="c-hit" x="${Math.round(i * pitchX)}" y="0" width="${Math.ceil(pitchX)}" height="${H}"/></g>`;
      out += g;
      chartCols.push({ x: x + s / 2, left: x, right: x + s, top });
    });
    // y labels on the right: 2k at the top edge, 1k at the middle, 0 at the base
    const ly = (val) => H - (val / PER) * pitchY + gapY / 2;
    out += `<text class="c-ylab" x="${W}" y="${ly(2000) + 4}" text-anchor="end">2k</text>`;
    out += `<text class="c-ylab" x="${W}" y="${ly(1000) + 4}" text-anchor="end">1k</text>`;
    out += `<text class="c-ylab" x="${W}" y="${H}" text-anchor="end">0</text>`;
    svg.innerHTML = out;
    $$(".c-col", svg).forEach((g, i) => (chartCols[i].lit = $$(".c-lit", g)));

    // x labels
    const xl = $("[data-xlabels]");
    const marks = [0, 7, 14, 21, 29];
    xl.innerHTML = marks
      .map((i, k) => {
        const c = chartCols[i];
        const cls = k === 0 ? "is-first" : k === marks.length - 1 ? "is-last" : "";
        const left = k === 0 ? c.left : k === marks.length - 1 ? c.right : c.x;
        return `<span class="${cls}" style="left:${left}px">${i === 29 ? "Today" : D.days30[i]}</span>`;
      })
      .join("");
  }

  // Tooltip
  (function chartHover() {
    const plot = $("[data-plot]");
    const tip = $("[data-tip]");
    let cur = -1;
    plot.addEventListener("pointermove", (e) => {
      const g = e.target.closest && e.target.closest(".c-col");
      if (!g) return;
      const i = +g.dataset.col;
      if (i === cur) return;
      $$(".c-col.is-hover", plot).forEach((x) => x.classList.remove("is-hover"));
      g.classList.add("is-hover");
      cur = i;
      const c = chartCols[i];
      tip.innerHTML = `<b>${fmt(words[i])} words</b><span>${i === 29 ? "Today" : dayLong(i)}</span>`;
      const tw = tip.offsetWidth;
      const left = Math.max(tw / 2, Math.min(plot.clientWidth - tw / 2, c.x));
      tip.style.left = left + "px";
      tip.style.top = Math.min(c.top, plot.clientHeight - 8) + "px";
      tip.classList.add("is-on");
    });
    plot.addEventListener("pointerleave", () => {
      cur = -1;
      tip.classList.remove("is-on");
      $$(".c-col.is-hover", plot).forEach((x) => x.classList.remove("is-hover"));
    });
  })();

  // Facts under the chart
  const avg = S.totalWords30 / words.length;
  const bestI = words.indexOf(Math.max(...words));
  $("[data-facts]").innerHTML = `
    <div class="chart__fact"><dt>Today</dt><dd>${fmt(words[29])} <small>words</small></dd></div>
    <div class="chart__fact"><dt>Daily average</dt><dd>${fmt(avg)} <small>words</small></dd></div>
    <div class="chart__fact"><dt>Best day</dt><dd>${fmt(words[bestI])} <small>on ${D.days30[bestI]}</small></dd></div>`;

  // ---------- Recent meetings ----------
  const initials = (name) =>
    name
      .split(/\s+/)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  $("[data-meetings]").innerHTML = D.recentMeetings
    .map((m) => {
      const others = m.people.filter((p) => p !== "Me");
      const enhanced = /enhanced/i.test(m.notes);
      return `
      <li>
        <button type="button" class="meet" title="${esc(m.summary)}">
          <span class="meet__top">
            <span class="meet__title">${esc(m.title)}</span>
            <span class="avatars" aria-label="With ${esc(others.join(", "))}">${others
              .slice(0, 3)
              .map((p) => `<span class="avatar" title="${esc(p)}">${initials(p)}</span>`)
              .join("")}</span>
          </span>
          <span class="meet__meta">
            <span class="meet__when">${esc(m.when)}</span><span class="meet__dot" aria-hidden="true">·</span><span class="meet__when">${esc(m.duration)}</span>
            <span class="pill${enhanced ? " pill--green" : ""}">${icon(enhanced ? "sparkles" : "fileText")}${esc(m.notes)}</span>
          </span>
        </button>
      </li>`;
    })
    .join("");

  // ---------- Recent dictations ----------
  const groups = [];
  for (const d of D.recentDictations) {
    let g = groups.find((x) => x.day === d.day);
    if (!g) groups.push((g = { day: d.day, items: [] }));
    g.items.push(d);
  }
  $("[data-dictations]").innerHTML = groups
    .map(
      (g) => `
      <div class="dict-group">
        <div class="dict-day">${esc(g.day)}</div>
        <ul class="dict-list">${g.items
          .map(
            (d) => `
          <li>
            <button type="button" class="dict" aria-label="Copy dictation from ${esc(d.app)}, ${esc(d.ago)}">
              <span class="dict__meta">
                <span class="pill pill--app">${icon(APP_ICON[d.app] || "app")}${esc(d.app)}</span>
                <span class="num">${esc(d.ago)}</span><span class="dict__dot" aria-hidden="true">·</span><span class="num">${d.words} words</span>
                ${d.handsFree ? `<span class="pill pill--green">${icon("mic")}Hands-free</span>` : ""}
              </span>
              <span class="dict__text">${esc(d.text)}</span>
              <span class="dict__copy" aria-hidden="true"><span class="is-idle">${icon("copy")}</span><span class="is-done">${icon("check")}</span><span class="is-idle">Copy</span><span class="is-done">Copied</span></span>
            </button>
          </li>`,
          )
          .join("")}</ul>
      </div>`,
    )
    .join("");

  const live = $("[data-live]");
  $$(".dict").forEach((btn) => {
    let t = 0;
    btn.addEventListener("click", () => {
      const li = btn.parentElement;
      $$(".dict-list li.is-copied").forEach((x) => x !== li && x.classList.remove("is-copied"));
      li.classList.add("is-copied");
      live.textContent = "";
      requestAnimationFrame(() => (live.textContent = "Copied"));
      clearTimeout(t);
      t = setTimeout(() => li.classList.remove("is-copied"), 1600);
    });
  });

  // ---------- Dither band ----------
  // Ordered (Bayer 8×8) dither of a soft light field, quantised to a short green ramp.
  // Level 0 is transparent so the band always melts into the panel colour.
  const BAYER8 = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
    22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
    53, 21,
  ];
  const PAL = {
    dark: [null, "#102010", "#16301a", "#1f4a1c", "#33691d", "#5f951f", "#93bd24", "#b7d82a"],
    light: [null, "#eef4dc", "#e3eebe", "#d5e698", "#c3dc68", "#b0d03e", "#a0c628", "#8db716"],
  };
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const PAL_RGB = Object.fromEntries(Object.entries(PAL).map(([k, v]) => [k, v.map((c) => (c ? hex(c) : null))]));
  const PX = 3; // css px per dither pixel
  const band = $(".hero__band");
  const canvases = $$("[data-dither]");
  let active = 0;
  let field = null;
  let fw = 0;
  let fh = 0;
  let ditherK = 1;

  const smooth = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  function buildField() {
    const W = band.clientWidth;
    const H = band.clientHeight;
    if (!W || !H) return false;
    const nw = Math.ceil(W / PX);
    const nh = Math.ceil(H / PX);
    if (nw === fw && nh === fh && field) return false;
    fw = nw;
    fh = nh;
    field = new Float32Array(fw * fh);
    const th = 0.42; // streak angle, rising to the right
    const sin = Math.sin(th);
    const cos = Math.cos(th);
    for (let j = 0; j < fh; j++) {
      for (let i = 0; i < fw; i++) {
        const x = i * PX;
        const y = j * PX;
        const u = x / W;
        const v = y / H;
        const dx = (x - W * 0.9) / (W * 0.5);
        const dy = (y + H * 0.3) / (H * 1.5);
        let g = Math.exp(-(dx * dx + dy * dy) * 1.3);
        const q = x * sin + y * cos; // across the streaks
        const p = x * cos - y * sin; // along the streaks
        const streak = 0.5 + 0.5 * Math.sin(q / 8 + 2.4 * Math.sin(q / 33) + 0.9 * Math.sin(p / 150 + q / 57));
        g *= 0.6 + 0.58 * streak;
        g *= smooth(0.26, 0.96, u);
        g *= Math.pow(1 - v, 1.15);
        field[j * fw + i] = clamp01(g);
      }
    }
    for (const c of canvases) {
      c.width = fw;
      c.height = fh;
      c.style.width = fw * PX + "px";
      c.style.height = fh * PX + "px";
    }
    return true;
  }
  function drawDither(canvas, theme, k) {
    if (!field) return;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(fw, fh);
    const pal = PAL_RGB[theme] || PAL_RGB.dark;
    const N = pal.length - 1;
    const d = img.data;
    for (let j = 0; j < fh; j++) {
      for (let i = 0; i < fw; i++) {
        const L = field[j * fw + i] * k * N;
        const base = Math.floor(L);
        const t = (BAYER8[(j & 7) * 8 + (i & 7)] + 0.5) / 64;
        const idx = Math.min(N, base + (L - base > t ? 1 : 0));
        const o = (j * fw + i) * 4;
        if (idx === 0) {
          d[o + 3] = 0;
        } else {
          const c = pal[idx];
          d[o] = c[0];
          d[o + 1] = c[1];
          d[o + 2] = c[2];
          d[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const theme = () => (html.dataset.theme === "light" ? "light" : "dark");
  function paintDither() {
    drawDither(canvases[active], theme(), ditherK);
    canvases.forEach((c, i) => c.classList.toggle("is-hidden", i !== active));
  }
  function crossfadeDither() {
    const next = 1 - active;
    drawDither(canvases[next], theme(), ditherK);
    active = next;
    canvases.forEach((c, i) => c.classList.toggle("is-hidden", i !== active));
  }

  // ---------- Theme switch ----------
  let themeTimer = 0;
  $$("[data-theme-set]").forEach((b) =>
    b.addEventListener("click", () => {
      const v = b.dataset.themeSet;
      if (html.dataset.theme === v) return;
      if (!reduceMQ.matches) {
        html.classList.add("theme-anim");
        clearTimeout(themeTimer);
        themeTimer = setTimeout(() => html.classList.remove("theme-anim"), 260);
      }
      html.dataset.theme = v;
    }),
  );
  function syncTheme() {
    $$("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === theme())));
  }
  syncTheme();
  if (reduceMQ.matches) canvases.forEach((c) => (c.style.transition = "none"));

  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.attributeName === "data-theme") {
        syncTheme();
        crossfadeDither();
      }
      if (m.attributeName === "data-os") renderHotkey();
    }
  }).observe(html, { attributes: true, attributeFilter: ["data-theme", "data-os"] });

  // ---------- Scroll hairline under the page header ----------
  const scroller = $("[data-scroll]");
  const head = $("[data-head]");
  scroller.addEventListener("scroll", () => head.classList.toggle("is-scrolled", scroller.scrollTop > 2), {
    passive: true,
  });

  // ---------- Load-in ----------
  let anims = [];
  let raf = 0;
  const fade = (el, delay, dur, from) => {
    const a = el.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }], {
      duration: dur,
      delay,
      easing: EASE,
      fill: "backwards",
    });
    anims.push(a);
  };
  function stopLoadIn() {
    anims.forEach((a) => a.cancel());
    anims = [];
    cancelAnimationFrame(raf);
  }
  function finalState() {
    stopLoadIn();
    html.classList.remove("c-preload");
    setCounts(1);
    ditherK = 1;
    paintDither();
  }
  function playLoadIn() {
    stopLoadIn();
    if (!animOK()) return finalState();

    // Sidebar
    fade($(".brand"), 0, 360, "translateX(-6px)");
    $$(".sidebar .nav-item").forEach((el, i) => fade(el, 50 + i * 34, 340, "translateX(-6px)"));
    fade($(".engine"), 280, 360, "none");
    // Header + panels
    fade(head, 0, 360, "none");
    fade($(".hero"), 30, 480, "translateY(10px)");
    $$(".tile").forEach((el, i) => fade(el, 150 + i * 50, 380, "translateY(4px)"));
    fade($(".chart"), 130, 480, "translateY(10px)");
    fade($(".meetings"), 190, 480, "translateY(10px)");
    $$(".meet-list li").forEach((el, i) => fade(el, 290 + i * 45, 360, "translateY(6px)"));
    fade($(".dictations"), 250, 480, "translateY(10px)");
    $$(".dict-list li").forEach((el, i) => fade(el, 350 + i * 40, 360, "translateY(6px)"));
    // Dot chart fills column by column, bottom to top
    chartCols.forEach((c, i) =>
      (c.lit || []).forEach((el, r) => {
        const a = el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 110,
          delay: 230 + i * 13 + r * 17,
          easing: "linear",
          fill: "backwards",
        });
        anims.push(a);
      }),
    );

    html.classList.remove("c-preload");

    // Count-ups and the dither resolving in, on one clock
    const t0 = performance.now();
    setCounts(0);
    ditherK = 0;
    paintDither();
    const step = (now) => {
      const t = now - t0;
      setCounts(clamp01((t - 170) / 620));
      const k = easeOut(clamp01((t - 60) / 720));
      if (k !== ditherK) {
        ditherK = k;
        drawDither(canvases[active], theme(), ditherK);
      }
      if (t < 900) raf = requestAnimationFrame(step);
      else {
        setCounts(1);
        ditherK = 1;
        drawDither(canvases[active], theme(), 1);
      }
    };
    raf = requestAnimationFrame(step);
  }

  window.addEventListener("wren:replay", () => {
    renderChart();
    playLoadIn();
  });

  // Keep the chart and band sized to their boxes (fluid in both window sizes).
  const ro = new ResizeObserver(() => {
    const before = chartW;
    renderChart();
    if (buildField()) paintDither();
    if (chartW !== before && anims.length === 0) {
      /* resized after the load-in: nothing to animate */
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    const start = () => {
      renderChart();
      buildField();
      paintDither();
      ro.observe($("[data-plot]"));
      ro.observe(band);
      requestAnimationFrame(playLoadIn);
    };
    let started = false;
    const once = () => {
      if (!started) {
        started = true;
        start();
      }
    };
    fontsReady.then(once);
    setTimeout(once, 350);
  });
})();
