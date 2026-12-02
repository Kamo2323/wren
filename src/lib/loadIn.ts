// The load-in (GLOSSARY "Load-in") and the fade between pages. Copied from the locked mock-up's playLoadIn()
// (docs/design/redesign/directions/c2/home.js, "Load-in").
//
// When the main window first opens after Wren starts, the page plays the load-in: the sidebar's items stagger
// in, the page's panels fade up in turn, list rows follow, the stats row's numbers count up, sparkline bars
// grow, the dot chart fills and the dither band's light comes up. All of it ends within 1 s. The window is
// only hidden when closed, never destroyed, so this module's state lasts the launch: opening the window again
// doesn't replay it. Switching pages (or opening a meeting) fades the new page in. With reduced motion on,
// nothing moves: everything shows its final state at once.
//
// How it starts: main.tsx arms it before the first render, which hides what it will bring in
// (`html.is-preload`, styles/load-in.css). It plays once the page has painted its first screen (`mainReady`)
// and the window is on screen (at once in a browser; in Wren, when Rust shows the window: `main_ready`'s
// answer, or the `main://shown` event when Wren started hidden). Components draw the count-up and the dither
// band from loadInElapsed(); everything else is Web Animations started here, timed by LOAD_IN.
//
// The pure parts (timings, curves, the play-once gate) are unit-tested by scripts/unit-tests.mjs; nothing here
// touches the DOM until a function is called.

/** One step: when it starts and how long it runs, in ms from the start of the load-in. */
export interface LoadInStep {
  delay: number;
  duration: number;
}

/** Every step has ended by then, however long the page: the load-in stays under 1 s (with a frame or two to
 *  spare for a slow machine). */
export const LOAD_IN_MAX_MS = 900;
/** Numbers count up from 0 on this clock (eased out). */
export const LOAD_IN_COUNT: LoadInStep = { delay: 170, duration: 620 };
/** The dither band's light comes up on this clock (eased out). */
export const LOAD_IN_BAND: LoadInStep = { delay: 60, duration: 720 };
/** The fade when the page changes. */
export const PAGE_FADE_MS = 160;

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const along = ({ delay, duration }: LoadInStep, elapsed: number) =>
  easeOut(Math.max(0, Math.min(1, (elapsed - delay) / duration)));

/** How far numbers have counted up, 0 to 1, `elapsed` ms into the load-in (Infinity: none playing, so 1). */
export const countProgress = (elapsed: number): number => along(LOAD_IN_COUNT, elapsed);

/** The dither band's light, 0 to 1, `elapsed` ms into the load-in (Infinity: none playing, so 1). */
export const bandLevel = (elapsed: number): number => along(LOAD_IN_BAND, elapsed);

/** A step that would end late (a long page's later parts) starts sooner instead, with the last ones. */
const step = (delay: number, duration: number): LoadInStep => ({
  delay: Math.round(Math.min(delay, LOAD_IN_MAX_MS - duration)),
  duration,
});

/**
 * The timings, from the mock-up's playLoadIn(). Blocks are the page's panels (and anything else at the top
 * level of the page) in order; rows, stats, sparkline bars and dots are timed from their block's start.
 */
export const LOAD_IN = {
  /** The logo and name, sliding in from the left. */
  brand: () => step(0, 360),
  /** Decorative parts of the sidebar's top (the starfield): a plain fade. */
  starfield: () => step(0, 420),
  /** Sidebar page buttons in order, Settings last. */
  nav: (i: number) => step(50 + i * 34, 340),
  /** The sidebar's footer: the engine line and the update button. */
  foot: () => step(280, 360),
  /** The top strip with the page name and the theme switch. */
  head: () => step(0, 360),
  block: (i: number) => step(i === 0 ? 30 : 70 + i * 60, 480),
  /** List rows (meetings, dictations) inside a block that starts at `block`. */
  row: (block: number, j: number) => step(block + 100 + j * 42, 360),
  /** The stats row's lead, then its small stats (or stat tiles). */
  stat: (block: number, i: number) => step(block + 120 + i * 50, 380),
  /** A sparkline's bars growing, left to right. */
  spark: (block: number, i: number) => step(block + 300 + i * 14, 260),
  /** A dot chart filling column by column, bottom to top; each dot pops in (styles/load-in.css). */
  dot: (block: number, col: number, cols: number, row: number, rows: number) =>
    step(block + 100 + col * Math.min(9, 270 / Math.max(1, cols)) + (row / Math.max(1, rows)) * 240, 150),
};

/** Starts the load-in once the page has painted (`ready`) and the window is on screen (`shown`), in either
 *  order, and never again: the window is only hidden when closed, so this lives as long as the launch. */
export function createLoadInGate(start: () => void) {
  let isReady = false;
  let isShown = false;
  let started = false;
  const check = () => {
    if (isReady && isShown && !started) {
      started = true;
      start();
    }
  };
  return {
    ready() {
      isReady = true;
      check();
    },
    shown() {
      isShown = true;
      check();
    },
  };
}

// ---------- in the page ----------

/** The class that hides what the load-in brings in until it starts (styles/load-in.css). */
const PRELOAD = "is-preload";
/** The mock-up's easing for the fades. */
const EASE = "cubic-bezier(0.22, 0.72, 0.2, 1)";
/** The count-up and the band are done by then (the dots may keep the clock going a little longer). */
const CLOCK_END = Math.max(LOAD_IN_COUNT.delay + LOAD_IN_COUNT.duration, LOAD_IN_BAND.delay + LOAD_IN_BAND.duration);
/** If the page never says it has painted (an error), the load-in may start anyway after this. */
const READY_FALLBACK_MS = 1500;
/** Once the window is on screen, the page has gone this long without a change (its data is in)... */
const QUIET_MS = 50;
/** ...or this long has passed: then the load-in starts. */
const QUIET_MAX_MS = 400;
/** The dot charts filling (styles/load-in.css): the class on the plot, its clock, a dot's start, its length. */
const DOTS_CLASS = "is-loading-in";
const DOTS_T = "--load-in-t";
const DOT_D = "--load-in-d";
const DOTS_DUR = "--load-in-dur";
/** Input means the window is on screen, whatever else said so or didn't. */
const SHOWN_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "focus"] as const;

type Phase = "off" | "armed" | "playing" | "done";
let phase: Phase = "off";
/** ms since the load-in started: 0 while armed (counts at 0, band dark, all hidden), Infinity when none plays. */
let elapsed = Infinity;
let start = 0;
let raf = 0;
let safety = 0;
let anims: Animation[] = [];
/** Dot charts filling, each with its lit dots, and when the last dot is in. */
let plots: Array<{ plot: HTMLElement; dots: HTMLElement[] }> = [];
let clockEnd = CLOCK_END;
let gate: ReturnType<typeof createLoadInGate> | null = null;
/** The reduced-motion query watched while the load-in plays (turning it on ends the load-in). */
let watchedMq: MediaQueryList | null = null;
/** Watches the page for changes before the start (play). */
let quiet: MutationObserver | null = null;
let animsDone = false;
let clockDone = false;
const listeners = new Set<() => void>();

const motionMq = () => (typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);
const reducedMotion = () => motionMq()?.matches ?? false;
/** The animations' own clock, so the count-up stays in step with the fades. */
const now = () => {
  const t = document.timeline?.currentTime;
  return typeof t === "number" ? t : performance.now();
};
/** One listener failing mustn't stop the clock (the numbers would stay half counted). */
const notify = () =>
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn("load-in listener failed", e);
    }
  });

/** ms into the load-in, for components that draw it themselves (the count-up, the dither band). */
export const loadInElapsed = (): number => elapsed;

/** Calls `onChange` on every frame of the load-in and when it ends. Returns the unsubscribe. */
export function subscribeLoadIn(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** Before the first render: hide what the load-in brings in and wait for the page and the window. Not with
 *  reduced motion. `shown`: the window is on screen already (a browser tab). */
export function armLoadIn({ shown }: { shown: boolean }): void {
  if (phase !== "off" || reducedMotion()) return;
  phase = "armed";
  elapsed = 0;
  document.documentElement.classList.add(PRELOAD);
  gate = createLoadInGate(play);
  // Safety nets: a page that never reports itself painted, and a show nobody reported.
  window.setTimeout(markLoadInReady, READY_FALLBACK_MS);
  for (const type of SHOWN_EVENTS) window.addEventListener(type, markWindowShown, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  if (shown && !document.hidden) markWindowShown();
}

/** The page has painted its first screen (with its data). */
export function markLoadInReady(): void {
  gate?.ready();
}

/** The main window is on screen. */
export function markWindowShown(): void {
  gate?.shown();
}

function onVisibility() {
  if (!document.hidden) markWindowShown();
}

function dropNets() {
  for (const type of SHOWN_EVENTS) window.removeEventListener(type, markWindowShown, { capture: true });
  document.removeEventListener("visibilitychange", onVisibility);
}

/** The page is ready and the window on screen: wait for the page to stop changing, then play. The page that
 *  painted may not be the one on screen (Wren started hidden, then the tray opened Settings): its data may
 *  still be on the way, and what arrives after the start would pop in instead of joining the load-in. */
function play() {
  if (phase !== "armed") return;
  dropNets();
  if (reducedMotion()) return finishLoadIn();
  const root = document.querySelector(".main-scroll");
  if (!root) return begin();
  const t0 = now();
  let last = t0;
  quiet = new MutationObserver(() => {
    last = now();
  });
  quiet.observe(root, { childList: true, subtree: true, characterData: true });
  const check = () => {
    const t = now();
    if (t - last < QUIET_MS && t - t0 < QUIET_MAX_MS) {
      raf = requestAnimationFrame(check);
      return;
    }
    quiet?.disconnect();
    quiet = null;
    begin();
  };
  raf = requestAnimationFrame(check);
}

function begin() {
  if (phase !== "armed") return;
  phase = "playing";
  document.documentElement.classList.remove(PRELOAD);
  // Same task as removing the class, so no frame shows the page before its parts take their start state.
  const plan = choreograph();
  anims = plan.anims;
  plots = plan.plots;
  clockEnd = Math.max(CLOCK_END, plan.dotsEnd);
  start = now();
  watchedMq = motionMq();
  watchedMq?.addEventListener("change", finishLoadIn);
  tick();
  safety = window.setTimeout(overdue, LOAD_IN_MAX_MS + 1000);
  void Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => {
    if (phase !== "playing") return;
    animsDone = true;
    maybeDone();
  });
}

/** A safety net: the load-in should be over by now, on its own clock (which DevTools can slow down). */
function overdue() {
  if (now() - start < LOAD_IN_MAX_MS + 1000) safety = window.setTimeout(overdue, 500);
  else finishLoadIn();
}

function tick() {
  const t = now() - start;
  if (t >= clockEnd) {
    clockDone = true;
    elapsed = Infinity;
    notify();
    maybeDone();
    return;
  }
  elapsed = t;
  for (const { plot } of plots) plot.style.setProperty(DOTS_T, String(Math.round(t)));
  notify();
  raf = requestAnimationFrame(tick);
}

/** It played to the end: note how long it took (DevTools: Performance → Timings, "wren:load-in"). */
function maybeDone() {
  if (phase !== "playing" || !animsDone || !clockDone) return;
  const end = now();
  finishLoadIn();
  try {
    performance.measure("wren:load-in", { start, duration: end - start });
  } catch {
    // no User Timing (old WebKit): the measure is only for checking
  }
}

/** Ends the load-in at once, everything in its final state: the user switched page, or reduced motion came
 *  on. Safe to call at any time. */
export function finishLoadIn(): void {
  if (phase === "off" || phase === "done") return;
  phase = "done";
  dropNets();
  quiet?.disconnect();
  quiet = null;
  cancelAnimationFrame(raf);
  window.clearTimeout(safety);
  watchedMq?.removeEventListener("change", finishLoadIn);
  watchedMq = null;
  for (const a of anims) {
    try {
      a.finish();
    } catch {
      // already gone with its element
    }
  }
  anims = [];
  for (const { plot, dots } of plots) {
    plot.classList.remove(DOTS_CLASS);
    plot.style.removeProperty(DOTS_T);
    plot.style.removeProperty(DOTS_DUR);
    for (const dot of dots) {
      dot.style.removeProperty(DOT_D);
      if (!dot.style.length) dot.removeAttribute("style"); // React never styles a dot
    }
  }
  plots = [];
  document.documentElement.classList.remove(PRELOAD);
  elapsed = Infinity;
  notify();
}

/** Fades from `from` (a transform) and transparent to the element's own look. */
type Entry = { el: Element; at: LoadInStep; from: string };

/**
 * The page's parts in load-in order, each with its step, started. Dot charts don't get an animation per dot
 * (a chart has a thousand or more, too many layers for a smooth first second): each lit dot gets its start
 * time and the plot a clock that tick() moves on, and styles/load-in.css draws the pop from those.
 */
function choreograph(): { anims: Animation[]; plots: typeof plots; dotsEnd: number } {
  const entries: Entry[] = [];
  const bars: Entry[] = [];
  const dotPlots: typeof plots = [];
  let dotsEnd = 0;
  const add = (el: Element, at: LoadInStep, from = "none") => entries.push({ el, at, from });

  const sidebar = document.querySelector(".sidebar");
  if (sidebar) {
    for (const el of Array.from(sidebar.children)) {
      if (el.matches(".sidebar__drag, .mock-traffic, .sidebar__nav, .sidebar__foot")) continue;
      // The logo slides in; a decorative layer behind it (the starfield) only fades.
      if (el.getAttribute("aria-hidden") === "true") add(el, LOAD_IN.starfield());
      else add(el, LOAD_IN.brand(), "translateX(-6px)");
    }
    sidebar.querySelectorAll(".nav-item").forEach((el, i) => add(el, LOAD_IN.nav(i), "translateX(-6px)"));
    sidebar.querySelectorAll(".sidebar__foot > :not(.nav-item)").forEach((el) => add(el, LOAD_IN.foot()));
  }
  const head = document.querySelector(".main-head__inner");
  if (head) add(head, LOAD_IN.head());

  const scroller = document.querySelector(".main-scroll");
  const bottom = window.innerHeight;
  // Only what's on screen moves; the rest is in place when it's scrolled to.
  const onScreen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && r.top < bottom && r.bottom > 0;
  };
  const blocks = scroller ? topBlocks(scroller).filter(onScreen) : [];
  // All layout reads before the first style write below.
  const rowsOf = blocks.map((block) => Array.from(block.querySelectorAll(".rows__item")).filter(onScreen));
  blocks.forEach((block, i) => {
    const at = LOAD_IN.block(i);
    add(block, at, "translateY(10px)");
    rowsOf[i].forEach((row, j) => add(row, LOAD_IN.row(at.delay, j), "translateY(6px)"));
    block.querySelectorAll(".statrow__lead, .statrow__item, .stat-tile, .stats-lead, .stats-total").forEach((s, k) => add(s, LOAD_IN.stat(at.delay, k), "translateY(4px)"));
    block.querySelectorAll(".statrow .spark, .stat-tile .spark, .stats-total .spark").forEach((spark) =>
      spark.querySelectorAll("i").forEach((bar, k) => bars.push({ el: bar, at: LOAD_IN.spark(at.delay, k), from: "scaleY(0)" })),
    );
    block.querySelectorAll<HTMLElement>(".dotchart__dots").forEach((plot) => {
      const k = Number(plot.style.getPropertyValue("--k")) || 1;
      const cols = Array.from(plot.children);
      const dots: HTMLElement[] = [];
      let duration = 0;
      cols.forEach((col, c) => {
        const rows = col.children.length / k;
        const lit = Array.from(col.querySelectorAll<HTMLElement>(".dotchart__dot.is-on"));
        // The column lists its top row first; the lit dots are its bottom rows.
        lit.forEach((dot, d) => {
          const row = lit.length / k - 1 - Math.floor(d / k);
          const s = LOAD_IN.dot(at.delay, c, cols.length, row, rows);
          dot.style.setProperty(DOT_D, String(s.delay));
          dots.push(dot);
          duration = s.duration;
          dotsEnd = Math.max(dotsEnd, s.delay + s.duration);
        });
      });
      plot.style.setProperty(DOTS_DUR, String(duration));
      plot.style.setProperty(DOTS_T, "0");
      plot.classList.add(DOTS_CLASS);
      dotPlots.push({ plot, dots });
    });
  });

  // Read every part's own look before any animation starts (one style pass), then start them all.
  const looks = entries.map(({ el }) => {
    const cs = getComputedStyle(el);
    return { opacity: cs.opacity, transform: cs.transform };
  });
  const timing = (at: LoadInStep): KeyframeAnimationOptions => ({
    delay: at.delay,
    duration: at.duration,
    easing: EASE,
    fill: "backwards",
  });
  const anims = [
    ...entries.map(({ el, at, from }, i) =>
      el.animate([{ opacity: 0, transform: from === "none" ? looks[i].transform : from }, looks[i]], timing(at)),
    ),
    ...bars.map(({ el, at, from }) => el.animate([{ transform: from }, { transform: "none" }], timing(at))),
  ];
  return { anims, plots: dotPlots, dotsEnd };
}

/** The page's blocks in order: each panel, and each part outside a panel (a page header, an index rail).
 *  Wrappers that only hold panels (a row of two) are looked inside. */
function topBlocks(root: Element): Element[] {
  const out: Element[] = [];
  for (const el of Array.from(root.children)) {
    if (el.matches(".panel") || !el.querySelector(".panel")) out.push(el);
    else out.push(...topBlocks(el));
  }
  return out;
}

let pageFade: Animation | null = null;

/**
 * A new page (or a meeting opened from the list) in `stage`: a short fade. Switching again mid-fade carries on
 * from where the fade had got to, so rapid switching never stacks fades or blinks back to empty. Before the
 * load-in has played the page isn't on screen yet (the load-in brings it in); during it, the switch ends it.
 */
export function fadePage(stage: HTMLElement): void {
  if (phase === "armed") return;
  finishLoadIn();
  let from = 0;
  if (pageFade && pageFade.playState === "running") from = Number(getComputedStyle(stage).opacity) || 0;
  pageFade?.cancel();
  pageFade = null;
  if (reducedMotion()) return;
  pageFade = stage.animate([{ opacity: from }, { opacity: 1 }], { duration: PAGE_FADE_MS, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
}
