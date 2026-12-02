// Wren Home, direction B: Quiet. Builds the page from window.WREN_DATA and runs the load-in.
(() => {
  const D = window.WREN_DATA;
  const html = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const fmt = (n) => n.toLocaleString("en-GB");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Lucide icons, 1.5 px stroke.
  const ICON = {
    house:
      '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings:
      '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    sparkles:
      '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
  };
  const icon = (name, size = 16) =>
    `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

  // ---------- Sidebar ----------
  const navIcon = { home: "house", users: "users", history: "history", book: "book", chart: "chart", settings: "settings" };
  const navItem = (n, active) =>
    `<button type="button" class="nav-item${active ? " is-active" : ""}"${active ? ' aria-current="page"' : ""}>` +
    `${icon(navIcon[n.icon])}<span>${esc(n.label)}</span>` +
    (n.count != null ? `<span class="nav-item__count">${n.count}</span>` : "") +
    `</button>`;
  $("#nav").innerHTML = D.nav.map((n) => navItem(n, n.id === "home")).join("");
  $("#navFoot").innerHTML = D.navFooter.map((n) => navItem(n, false)).join("");
  $("#engine").title = `Speech engine ready: ${D.app.engine}`;
  $(".engine__ver").textContent = "v" + D.app.version;

  // ---------- Theme switch ----------
  const sw = $(".theme-switch");
  sw.querySelector('[data-set-theme="dark"]').innerHTML = `${icon("moon", 13)}Dark`;
  sw.querySelector('[data-set-theme="light"]').innerHTML = `${icon("sun", 13)}Light`;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let fadeTimer = 0;
  const syncSwitch = () => {
    for (const b of $$("[data-set-theme]", sw)) b.setAttribute("aria-pressed", String(b.dataset.setTheme === html.dataset.theme));
  };
  sw.addEventListener("click", (e) => {
    const b = e.target.closest("[data-set-theme]");
    if (!b || html.dataset.theme === b.dataset.setTheme) return;
    if (!reduced()) {
      html.classList.add("theme-fade");
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => html.classList.remove("theme-fade"), 260);
    }
    html.dataset.theme = b.dataset.setTheme;
    syncSwitch();
  });
  if (html.dataset.theme !== "light") html.dataset.theme = "dark";
  syncSwitch();

  // ---------- Greeting ----------
  const S = D.stats;
  const today = new Date(2026, 11, 2);
  const dateLine = today.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("#greetTitle").textContent = `Good morning, ${D.user.name}`;
  $("#greetSub").innerHTML =
    `${esc(dateLine)}. <span class="num">${S.today.dictations}</span> dictations and ` +
    `<span class="num">${fmt(S.today.words)}</span> words so far today.`;

  // ---------- Hero: time saved ----------
  const heroTotal = S.timeSaved.hours * 60 + S.timeSaved.minutes;
  const heroNum = $("#heroNum");
  const renderHero = (mins) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    heroNum.innerHTML = `${h}<span class="u">h</span><span class="gap"></span>${String(m).padStart(2, "0")}<span class="u">m</span>`;
  };
  $("#heroLine").innerHTML =
    `<span class="sr-only">${S.timeSaved.hours} hours ${S.timeSaved.minutes} minutes. </span>` +
    `Time saved by speaking instead of typing<span class="sep">·</span><strong class="num">${esc(S.timeSaved.thisWeek.replace(" this week", ""))}</strong> this week`;

  // ---------- Three quiet figures ----------
  const busiest = S.busiestHour.label.split(" ");
  const figs = [
    { label: "Speed", value: S.speed.wpm, unit: "wpm", context: S.speed.context, count: true },
    { label: "Day streak", value: S.streak.days, unit: "days", context: S.streak.context, count: true },
    { label: "Busiest hour", value: busiest[0], unit: busiest[1] || "", context: S.busiestHour.context },
  ];
  $("#figures").innerHTML = figs
    .map(
      (f, i) =>
        `<div class="fig" data-in>` +
        `<p class="fig__label">${esc(f.label)}</p>` +
        `<p class="fig__value"><span class="num" data-fig="${i}">${f.value}</span><span class="fig__unit">${esc(f.unit)}</span></p>` +
        `<p class="fig__context">${esc(f.context)}</p>` +
        `</div>`,
    )
    .join("");

  // ---------- Dot chart ----------
  const ROWS = 10;
  const words = D.words30;
  const max = Math.max(...words);
  const levels = words.map((w) => (w === 0 ? 0 : Math.max(1, Math.round((w / max) * ROWS))));
  const last = words.length - 1;
  const DOTS_START = 380;
  $("#dots").innerHTML = words
    .map((w, i) => {
      let s = "";
      for (let r = ROWS - 1; r >= 0; r--) {
        const on = r < levels[i];
        const dd = DOTS_START + i * 10 + r * 10;
        for (let c = 0; c < 2; c++) s += on ? `<i class="d on" style="--dd:${dd}ms"></i>` : `<i class="d"></i>`;
      }
      return `<div class="day${i === last ? " is-today" : ""}" data-i="${i}">${s}</div>`;
    })
    .join("");
  $("#dots").setAttribute(
    "aria-label",
    `Words dictated per day, ${D.days30[0]} to today. ${fmt(S.totalWords30)} words in total, ${fmt(words[last])} today, most on ${D.days30[words.indexOf(max)]} with ${fmt(max)}.`,
  );
  $("#chartTotal").innerHTML = `<span class="num">${fmt(S.totalWords30)}</span> words in the last 30 days`;
  const ticks = [0, 7, 14, 21, last];
  $("#axis").innerHTML = ticks
    .map((i) => {
      const cls = i === 0 ? "first" : i === last ? "last" : "";
      return `<span class="${cls}" style="--x:${i}">${i === last ? "Today" : esc(D.days30[i])}</span>`;
    })
    .join("");

  // Hover readout: the corner total turns into that day's figure (no popover, keeps it quiet).
  const chart = $("#chart");
  const totalEl = $("#chartTotal");
  const totalHtml = totalEl.innerHTML;
  chart.addEventListener("pointerover", (e) => {
    const day = e.target.closest(".day");
    if (!day) return;
    const i = Number(day.dataset.i);
    const when = i === last ? "today" : "on " + esc(D.days30[i]);
    totalEl.innerHTML = words[i]
      ? `<span class="num">${fmt(words[i])}</span> words ${when}`
      : `No dictation ${when}`;
    totalEl.classList.add("is-reading");
  });
  chart.addEventListener("pointerleave", () => {
    totalEl.innerHTML = totalHtml;
    totalEl.classList.remove("is-reading");
  });

  // ---------- Recent meetings ----------
  const initials = (name) =>
    name
      .split(/\s+/)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  $("#meetings").innerHTML = D.recentMeetings
    .map((m) => {
      const others = m.people.filter((p) => p !== "Me");
      const enhanced = /enhanced/i.test(m.notes);
      const notes = enhanced
        ? `${icon("sparkles", 14)}<span>Enhanced notes<span class="long"> ready</span></span>`
        : `${icon("file", 14)}<span>Transcript only</span>`;
      return (
        `<button type="button" class="mrow" title="${esc(m.summary)}">` +
        `<span class="mrow__title">${esc(m.title)}</span>` +
        `<span class="people" title="With ${esc(others.join(", "))}">${others.map((p) => `<span class="avatar">${esc(initials(p))}</span>`).join("")}</span>` +
        `<span class="mrow__when">${esc(m.when)}</span>` +
        `<span class="mrow__dur">${esc(m.duration)}</span>` +
        `<span class="mrow__notes${enhanced ? "" : " is-plain"}">${notes}</span>` +
        `</button>`
      );
    })
    .join("");

  // ---------- Recent dictations ----------
  let lastDay = null;
  let dl = "";
  for (const d of D.recentDictations) {
    if (d.day !== lastDay) {
      dl += `<div class="dgroup">${esc(d.day)}</div>`;
      lastDay = d.day;
    }
    const ago = d.day === "Yesterday" ? d.ago.replace(/^Yesterday,\s*/, "") : d.ago;
    dl +=
      `<button type="button" class="ditem" aria-label="Copy dictation from ${esc(d.app)}, ${esc(d.ago)}">` +
      `<span class="ditem__meta">` +
      `<span class="ditem__app">${esc(d.app)}</span><span class="ditem__dot">·</span>` +
      `<span>${esc(ago)}</span><span class="ditem__dot">·</span>` +
      `<span class="num">${d.words} words</span>` +
      (d.handsFree ? `<span class="tag">Hands-free</span>` : "") +
      `<span class="ditem__copy"><span class="when-idle">${icon("copy", 13)}Copy</span><span class="when-copied">${icon("check", 13)}Copied</span></span>` +
      `</span>` +
      `<span class="ditem__text">${esc(d.text)}</span>` +
      `</button>`;
  }
  $("#dictations").innerHTML = dl;
  const histCount = (D.nav.find((n) => n.id === "history") || {}).count;
  $("#dfoot").textContent = `Showing ${D.recentDictations.length} of ${histCount} recent dictations. The rest are in History.`;

  const live = $("#live");
  $("#dictations").addEventListener("click", (e) => {
    const item = e.target.closest(".ditem");
    if (!item) return;
    item.classList.add("is-copied");
    live.textContent = "";
    live.textContent = "Copied";
    clearTimeout(item._t);
    item._t = setTimeout(() => item.classList.remove("is-copied"), 1600);
  });

  // Hairline under the top bar once the page scrolls.
  const main = $("#main");
  $("#scroller").addEventListener("scroll", (e) => main.classList.toggle("is-scrolled", e.target.scrollTop > 2), { passive: true });

  // ---------- Load-in ----------
  const win = $(".wren-window");
  const setDelay = (el, ms) => el && el.style.setProperty("--d", ms + "ms");
  setDelay($(".brand"), 30);
  $$(".nav-item", $("#nav")).forEach((el, i) => setDelay(el, 70 + i * 35));
  setDelay($(".hotkey"), 250);
  $$(".nav-item", $("#navFoot")).forEach((el) => setDelay(el, 280));
  setDelay($("#engine"), 310);
  setDelay($(".theme-switch"), 140);
  setDelay($(".greet"), 60);
  setDelay($(".hero"), 130);
  $$(".fig").forEach((el, i) => setDelay(el, 250 + i * 40));
  setDelay($("#chartBlock"), 330);
  setDelay($("#axis"), 600);
  setDelay($("#chartTotal"), 520);
  setDelay($("#meetBlock"), 440);
  setDelay($("#dictBlock"), 520);

  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  let raf = 0;
  let endTimer = 0;
  const counters = [
    { start: 150, dur: 720, to: heroTotal, set: (v) => renderHero(v) },
    ...figs
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.count)
      .map(({ f, i }) => {
        const el = $(`[data-fig="${i}"]`);
        return { start: 290 + i * 40, dur: 560, to: f.value, set: (v) => (el.textContent = v) };
      }),
  ];
  const finalState = () => counters.forEach((c) => c.set(c.to));

  function play() {
    cancelAnimationFrame(raf);
    clearTimeout(endTimer);
    win.classList.remove("is-playing");
    if (html.hasAttribute("data-noanim") || reduced()) {
      finalState();
      return;
    }
    void win.offsetWidth; // restart the CSS animations
    counters.forEach((c) => c.set(0));
    win.classList.add("is-playing");
    const t0 = performance.now();
    const tick = (now) => {
      let busy = false;
      for (const c of counters) {
        const t = Math.min(1, Math.max(0, (now - t0 - c.start) / c.dur));
        c.set(Math.round(easeOut(t) * c.to));
        if (t < 1) busy = true;
      }
      if (busy) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    endTimer = setTimeout(() => {
      win.classList.remove("is-playing");
      finalState();
    }, 1150);
  }

  play();
  addEventListener("wren:replay", play);
})();
