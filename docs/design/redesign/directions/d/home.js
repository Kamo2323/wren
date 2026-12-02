// Wren Home, direction D: Warm frame. Renders window.WREN_DATA and plays the load-in.
(() => {
  const D = window.WREN_DATA;
  const html = document.documentElement;
  const win = document.querySelector(".wren-window");
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString("en-GB");
  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Lucide-style icons, 24 px grid, drawn with the .i class (1.5 px stroke).
  const ICONS = {
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    history:
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings:
      '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    timer: '<path d="M10 2h4"/><path d="m12 14 3-3"/><circle cx="12" cy="14" r="8"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    flame:
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    copy: '<rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    sparkles:
      '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="m16 3-2 18"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    notebook:
      '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M16 2v20"/>',
    app: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/>',
  };
  const icon = (name, size = 16) =>
    `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.app}</svg>`;
  const APP_ICON = { Claude: "message", "VS Code": "code", Slack: "hash", Outlook: "mail", Notion: "notebook" };

  const S = D.stats;
  const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"}`;

  /* ---------- Sidebar ---------- */
  const navItem = (n, i) =>
    `<button type="button" class="nav-item li" style="--d:${80 + i * 30}ms" data-page="${n.id}"${
      n.id === "home" ? ' aria-current="page"' : ""
    }>${icon(n.icon, 17)}<span>${esc(n.label)}</span>${
      n.count != null ? `<span class="nav-item__count">${n.count}</span>` : ""
    }</button>`;
  $("nav").innerHTML = D.nav.map(navItem).join("");
  $("navFoot").innerHTML = D.navFooter.map((n) => navItem(n, 7)).join("");
  for (const b of document.querySelectorAll(".nav-item")) {
    b.addEventListener("click", () => {
      for (const x of document.querySelectorAll(".nav-item")) x.removeAttribute("aria-current");
      b.setAttribute("aria-current", "page");
    });
  }
  $("status").innerHTML = `<span class="status__dot" aria-hidden="true"></span>
    <span class="status__text"><span class="status__label">${esc(D.app.status)}</span>
    <span class="status__engine">${esc(D.app.engine)}</span></span>`;
  $("status").title = `Speech engine ready. Wren ${D.app.version}`;

  /* ---------- Frame bar ---------- */
  $("today").textContent = new Date(2026, 11, 2).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const keys = (arr) => `<span class="hk-keys">${arr.map((k) => `<span class="kbd">${esc(k)}</span>`).join("")}</span>`;
  $("hotkey").innerHTML = `Hold <span class="hk-mac">${keys(D.hotkey.mac)}</span><span class="hk-win">${keys(
    D.hotkey.windows,
  )}</span> to dictate`;

  /* ---------- Greeting ---------- */
  $("greeting").textContent = `Good morning, ${D.user.name}`;
  $("greetingSub").innerHTML = `<b>${fmt(S.today.words)}</b> words across <b>${S.today.dictations}</b> dictations today. That's about <b>${Math.round(
    S.today.minutesSaved,
  )} minutes</b> you didn't spend typing.`;

  /* ---------- Stat tiles ---------- */
  const last = (arr, n) => arr.slice(arr.length - n);
  const miniBars = (vals, { hi = vals.length - 1, base = 0, cls = "", delay = 220, step = 14 } = {}) => {
    const max = Math.max(...vals);
    return `<span class="mini-bars ${cls}" aria-hidden="true">${vals
      .map((v) => {
        const h = v <= 0 ? 2 : Math.max(3, Math.round(((v - base) / (max - base)) * 20));
        return h;
      })
      .map(
        (h, i) =>
          `<span class="${i === hi ? "is-hi" : ""}" style="height:${h}px;--d:${delay + i * step}ms"></span>`,
      )
      .join("")}</span>`;
  };
  const miniDots = (on, total, delay = 260) =>
    `<span class="mini-dots" aria-hidden="true">${Array.from(
      { length: total },
      (_, i) => `<span class="${i < on - 1 ? "is-on" : i === on - 1 ? "is-hi" : ""}" style="--d:${delay + i * 18}ms"></span>`,
    ).join("")}</span>`;

  const streakStart = D.days30[D.days30.length - S.streak.days];
  const tiles = [
    {
      icon: "timer",
      label: "Time saved",
      num: `<span data-count="${S.timeSaved.hours}">${S.timeSaved.hours}</span><span class="u">h</span><span data-count="${S.timeSaved.minutes}">${S.timeSaved.minutes}</span><span class="u">m</span>`,
      ctx: S.timeSaved.thisWeek.replace(/^(\S+ \S+)/, "<b>$1</b>"),
      sub: `${S.today.minutesSaved} min saved today`,
      viz: miniBars(last(D.minutesSaved30, 14)),
      title: "Minutes saved per day, last 14 days",
    },
    {
      icon: "gauge",
      label: "Speed",
      num: `<span data-count="${S.speed.wpm}">${S.speed.wpm}</span><span class="u">wpm</span>`,
      ctx: S.speed.context.replace(/^(\S+)/, "<b>$1</b>"),
      sub: S.speed.deltaVsLastWeek,
      viz: miniBars(
        last(D.wpm30, 14).map((v) => v || 0),
        { base: 118 },
      ),
      title: "Words per minute per day, last 14 days",
    },
    {
      icon: "flame",
      label: "Day streak",
      num: `<span data-count="${S.streak.days}">${S.streak.days}</span><span class="u">days</span>`,
      ctx: S.streak.context.replace(/(\d+ days)$/, "<b>$1</b>"),
      sub: `Every day since ${streakStart}`,
      viz: miniDots(S.streak.days, S.streak.best),
      title: `${S.streak.days} of your best ${S.streak.best} days`,
    },
    {
      icon: "clock",
      label: "Busiest hour",
      num: (() => {
        const [n, u] = S.busiestHour.label.split(" ");
        return `<span>${n}</span><span class="u">${u}</span>`;
      })(),
      ctx: esc(S.busiestHour.context),
      sub: `${D.byHour[S.busiestHour.hour]} dictations in that hour`,
      viz: miniBars(D.byHour, { hi: S.busiestHour.hour, cls: "mini-bars--hours", step: 8 }),
      title: "Dictations by hour of day",
    },
  ];
  $("tiles").innerHTML = tiles
    .map(
      (t, i) => `<article class="tile li" style="--d:${140 + i * 40}ms">
      <div class="tile__head">${icon(t.icon, 16)}<span>${t.label}</span><span class="tile__viz" title="${esc(
        t.title,
      )}">${t.viz}</span></div>
      <div class="tile__num">${t.num}</div>
      <p class="tile__ctx">${t.ctx}</p>
      <p class="tile__sub">${esc(t.sub)}</p>
    </article>`,
    )
    .join("");

  /* ---------- 30-day dot chart ---------- */
  const ROWS = 12;
  const PER_DOT = 2000 / ROWS;
  const words = D.words30;
  const todayIdx = words.length - 1;
  $("chartY").innerHTML = [
    [0, "0"],
    [6, "1k"],
    [12, "2k"],
  ]
    .map(([r, t]) => {
      // place the label on the centre of row r (row 0 = baseline dot)
      const rr = Math.max(0, r - 1);
      return `<span style="bottom:calc(${rr} * (var(--dot) + var(--vgap)) + var(--dot) / 2)">${t}</span>`;
    })
    .join("");
  $("chartCols").innerHTML = words
    .map((w, c) => {
      const on = w > 0 ? Math.max(1, Math.round(w / PER_DOT)) : 0;
      let dots = "";
      for (let r = 0; r < ROWS; r++) {
        const isOn = r < on;
        dots += `<span class="dot${isOn ? " on" : ""}"${
          isOn ? ` style="--dd:${250 + c * 11 + r * 13}ms"` : ""
        }></span>`;
      }
      return `<div class="col${c === todayIdx ? " is-today" : ""}" data-i="${c}">${dots}</div>`;
    })
    .join("");
  $("chartCols").setAttribute(
    "aria-label",
    `Words per day for the last 30 days. Today ${fmt(words[todayIdx])} words. Highest ${fmt(Math.max(...words))}.`,
  );
  $("chartX").innerHTML = [0, 7, 14, 21, 29]
    .map((i) =>
      i === todayIdx
        ? `<span class="is-today" style="grid-column:${i - 1} / span 3">Today</span>`
        : `<span style="grid-column:${i + 1}">${D.days30[i]}</span>`,
    )
    .join("");
  $("chartTotal").dataset.count = S.totalWords30;
  $("chartTotal").dataset.format = "comma";

  const tip = $("chartTip");
  const chartEl = $("chart");
  $("chartCols").addEventListener("mouseover", (e) => {
    const col = e.target.closest(".col");
    if (!col) return;
    const i = +col.dataset.i;
    const cr = chartEl.getBoundingClientRect();
    const r = col.getBoundingClientRect();
    const filled = col.querySelectorAll(".dot.on");
    const topDot = filled.length ? filled[filled.length - 1] : col.firstElementChild;
    const tr = topDot.getBoundingClientRect();
    const scale = cr.width / chartEl.offsetWidth || 1;
    tip.innerHTML = `<b>${i === todayIdx ? "Today" : D.days30[i]}</b>${fmt(words[i])} words`;
    tip.style.left = (r.left + r.width / 2 - cr.left) / scale + "px";
    tip.style.top = (tr.top - cr.top) / scale + "px";
    tip.classList.add("is-on");
  });
  $("chartCols").addEventListener("mouseleave", () => tip.classList.remove("is-on"));

  /* ---------- Busiest hours (ranked) ---------- */
  const ranked = D.byHour
    .map((count, hour) => ({ hour, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const top = ranked[0].count;
  $("rank").innerHTML = ranked
    .map(
      (r, i) => `<li>
      <span class="rank__label">${hourLabel(r.hour)}</span>
      <span class="rank__track"><span class="rank__fill" style="width:${((r.count / top) * 100).toFixed(
        1,
      )}%;--d:${340 + i * 40}ms"></span></span>
      <span class="rank__count">${r.count}</span>
    </li>`,
    )
    .join("");
  const share = Math.round((ranked.reduce((a, r) => a + r.count, 0) / S.dictations30) * 100);
  $("rankShare").innerHTML = `<span data-count="${share}">${share}</span>%`;
  $("rankSubNarrow").textContent = `Top five: ${share}% of dictations`;

  /* ---------- Recent dictations ---------- */
  const live = $("live");
  $("dictations").innerHTML = D.recentDictations
    .map(
      (d, i) => `<li class="dictation">
      <button type="button" class="dictation__btn" data-i="${i}">
        <span class="app-icon" aria-hidden="true">${icon(APP_ICON[d.app], 15)}</span>
        <span class="dictation__meta">
          <span class="dictation__app">${esc(d.app)}</span><span class="sep">·</span><span>${esc(
            d.ago,
          )}</span><span class="sep">·</span><span class="num">${d.words} words</span>${
            d.handsFree ? '<span class="tag">Hands-free</span>' : ""
          }
          <span class="dictation__act dictation__act--copy">${icon("copy", 13)}Copy</span>
          <span class="dictation__act dictation__act--done">${icon("check", 13)}Copied</span>
        </span>
        <span class="dictation__text">${esc(d.text)}</span>
      </button>
    </li>`,
    )
    .join("");
  const timers = new WeakMap();
  $("dictations").addEventListener("click", (e) => {
    const btn = e.target.closest(".dictation__btn");
    if (!btn) return;
    const li = btn.parentElement;
    for (const other of document.querySelectorAll(".dictation.is-copied")) if (other !== li) other.classList.remove("is-copied");
    li.classList.add("is-copied");
    live.textContent = "";
    requestAnimationFrame(() => (live.textContent = "Copied to clipboard"));
    clearTimeout(timers.get(li));
    timers.set(
      li,
      setTimeout(() => li.classList.remove("is-copied"), 1800),
    );
  });

  /* ---------- Recent meetings ---------- */
  const peopleText = (people) => {
    const others = people.filter((p) => p !== "Me");
    const names = others.map((p) => p.split(" ")[0]);
    if (names.length === 0) return "Just you";
    return `${names.join(", ")} and you`;
  };
  $("meetSub").textContent = `${D.recentMeetings.length} in the last week`;
  $("meetings").innerHTML = D.recentMeetings
    .map((m) => {
      const enhanced = /enhanced/i.test(m.notes);
      return `<li class="meeting">
      <button type="button" class="meeting__btn">
        <span class="meeting__title">${esc(m.title)}</span>
        <span class="meeting__dur">${esc(m.duration)}</span>
        <span class="meeting__when">${esc(m.when)} <span class="sep">·</span> ${esc(peopleText(m.people))}</span>
        <span class="meeting__summary">${esc(m.summary)}</span>
        <span class="meeting__foot">
          <span class="notes ${enhanced ? "notes--enhanced" : "notes--plain"}">${icon(
            enhanced ? "sparkles" : "file",
            13,
          )}${esc(m.notes)}</span>
        </span>
      </button>
    </li>`;
    })
    .join("");

  /* ---------- Frame bar alignment with the scrolling page ---------- */
  const pageEl = $("page");
  const syncGutter = () =>
    document.querySelector(".frame").style.setProperty("--gutter", pageEl.offsetWidth - pageEl.clientWidth + "px");
  new ResizeObserver(syncGutter).observe(pageEl);

  /* ---------- Theme switch ---------- */
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const syncSwitch = () => {
    const t = html.dataset.theme === "light" ? "light" : "dark";
    for (const b of document.querySelectorAll("[data-set-theme]"))
      b.setAttribute("aria-pressed", String(b.dataset.setTheme === t));
  };
  syncSwitch();
  let themeTimer;
  $("themeSwitch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-set-theme]");
    if (!b || html.dataset.theme === b.dataset.setTheme) return;
    if (!reduce.matches) {
      win.classList.add("is-theming");
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => win.classList.remove("is-theming"), 260);
    }
    html.dataset.theme = b.dataset.setTheme;
    syncSwitch();
  });
  new MutationObserver(syncSwitch).observe(html, { attributes: true, attributeFilter: ["data-theme"] });

  /* ---------- Load-in ---------- */
  const counters = [...document.querySelectorAll("[data-count]")].map((el) => ({
    el,
    to: +el.dataset.count,
    comma: el.dataset.format === "comma",
  }));
  const show = (c, v) => (c.el.textContent = c.comma ? fmt(v) : String(v));
  const setFinal = () => counters.forEach((c) => show(c, c.to));

  let raf = 0;
  let doneTimer = 0;
  const animOff = () => html.hasAttribute("data-noanim") || reduce.matches;

  function play() {
    cancelAnimationFrame(raf);
    clearTimeout(doneTimer);
    if (animOff()) {
      win.dataset.load = "done";
      setFinal();
      return;
    }
    win.dataset.load = "pre";
    counters.forEach((c) => show(c, 0));
    void win.offsetWidth; // restart the CSS animations
    win.dataset.load = "run";
    const start = performance.now() + 180;
    const dur = 640;
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / dur));
      const k = 1 - Math.pow(1 - t, 3);
      counters.forEach((c) => show(c, Math.round(c.to * k)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    doneTimer = setTimeout(() => (win.dataset.load = "done"), 960);
  }

  // Start after the review bar has moved the window into its stage (moving a node restarts
  // CSS animations), and after the fonts are in, so the first frames don't reflow.
  const begin = () => {
    if (animOff()) return play();
    const fontsIn = document.fonts ? document.fonts.ready : Promise.resolve();
    Promise.race([fontsIn, new Promise((r) => setTimeout(r, 600))]).then(() => requestAnimationFrame(play));
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
  window.addEventListener("wren:replay", play);
})();
