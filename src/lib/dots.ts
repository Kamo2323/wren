// Pure maths for the round-dot chart and the thin-bar sparkline (shared parts, C2).
// The rules come from the locked mock-up (docs/design/redesign/directions/c2/home.js, renderChart and bars),
// generalised so any number of values fits any width; the dots are true circles, two per value where they
// fit, with clearly more room between values than inside a pair. Unit-tested by scripts/unit-tests.mjs.

export interface DotLayout {
  /** First value drawn. Older values are left out when there are more values than 2 px columns. */
  start: number;
  /** Dots across in one column (one value's stack). */
  k: number;
  /** Dot diameter in px. */
  size: number;
  /** Gap between the two dots of one value's pair, in px (0 with one dot across). */
  pairGap: number;
  /** Gap between dots up a stack, in px. */
  gap: number;
  /** Always half of `size`: a true circle. */
  radius: number;
  /** Dots in a full-height stack. */
  rows: number;
  /** How far the columns reach past the plot's left and right edges, in px, so that the first and last stacks
   *  sit flush with the panel's text. Only the pointer area reaches out there, never a dot. */
  bleed: number;
}

/**
 * Lit dots per value in stacks of `rows`. There's no axis, so the scale needn't be round: the best value
 * stops one row below the top. Any positive value lights at least one dot; zero, negative or missing none.
 */
export function dotFill(values: number[], rows: number): number[] {
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const max = Math.max(0, ...clean);
  if (max === 0) return clean.map(() => 0);
  const per = max / Math.max(1, rows - 1);
  return clean.map((v) => (v > 0 ? Math.min(rows, Math.max(1, Math.round(v / per))) : 0));
}

/**
 * The rows a reference value (an average, the typing speed) fills on the same scale as dotFill, for a line
 * drawn across the chart at that height. Null when there's no line to draw: no stacks yet, or the value is
 * at or below zero or above the best value (the chart has no room above its tallest stack).
 */
export function dotReference(values: number[], rows: number, value: number): number | null {
  const max = Math.max(0, ...values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)));
  if (max === 0 || !Number.isFinite(value) || value <= 0 || value > max) return null;
  return dotFill([max, value], rows)[1];
}

/**
 * Sparkline bar heights, 0 to 1 of the box. Bars scale from `min` (default 0) to `max` (default the top
 * value); a small value keeps a 14 % stub so it still reads as a bar, and an empty day (zero, negative or
 * missing) is 0, drawn as a flat stub in a lighter grey.
 */
export function sparkHeights(values: number[], { min = 0, max }: { min?: number; max?: number } = {}): number[] {
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const top = max ?? Math.max(0, ...clean);
  return clean.map((v) => {
    if (!v) return 0;
    if (top <= min) return 1;
    return Math.max(0.14, Math.min(1, (v - min) / (top - min)));
  });
}

/** How many bars, each `bar` px wide and `gap` px apart, fit whole in `width` px: `count` at most. */
export function sparkFit(width: number, count: number, bar: number, gap: number): number {
  return Math.max(0, Math.min(count, Math.floor((width + gap) / (bar + gap))));
}

/** Most dots across one value, when there are so few that pairs would look lost: a week, not a month. */
const HOME_MAX_ACROSS = 4;
/** The room between two values at which another dot goes across each. */
const HOME_FAR = 48;
/** How far the columns may reach past the plot: its panel has 20 px of padding. */
const HOME_BLEED = 16;

/**
 * Home's Words per day dots in a plot of any width: pairs of `size` px dots 2 px apart both ways, as on Home. A wider
 * plot only gets wider gaps between two values, and a very few values (a week) more dots across each. A narrower one
 * gets smaller dots, so that the pairs stay pairs with at least twice a dot gap between two values. More values than
 * pairs have room for get dotLayout's single dots.
 * `peers` is how many values a chart beside this one has, when that's more: the dots are then no larger than its dots,
 * so that the two charts' rows are level.
 */
export function homeDotLayout(width: number, height: number, count: number, size: number, peers = 0): DotLayout {
  if (peers > count) size = Math.min(size, homeDotLayout(width, height, peers, size).size);
  const n = Math.max(1, count);
  const betweenWith = (k: number, s: number, gap: number) => (n > 1 ? (width - n * (k * s + (k - 1) * gap)) / (n - 1) : width - k * s - (k - 1) * gap);
  // 3 px pairs may close up to 1 px before the dots go down to 2 px. Their rows stay 2 px apart, level with a chart beside.
  const tries = [...Array.from({ length: Math.max(0, size - 2) }, (_, i) => [size - i, 2]), [3, 1], [2, 1]].filter(([s]) => s <= Math.max(2, size));
  const fit = tries.find(([s, gap]) => betweenWith(2, s, gap) >= 2 * gap);
  if (!fit) return dotLayout(width, height, count, size);
  const [s, pairGap] = fit;
  const gap = s >= 3 ? 2 : 1;
  let k = 2;
  while (k < HOME_MAX_ACROSS && betweenWith(k, s, pairGap) > HOME_FAR) k++;
  return {
    start: 0,
    k,
    size: s,
    pairGap,
    gap,
    radius: s / 2,
    rows: Math.max(1, Math.floor((height + gap) / (s + gap))),
    bleed: n > 1 ? Math.min(HOME_BLEED, betweenWith(k, s, pairGap) / 2) : 0,
  };
}

/** The room kept between a reference label and the stacks on either side of it, when it sits between two. */
const LABEL_ROOM = 8;

/**
 * Where a reference line's label starts, in px from the plot's left edge: between the first two stacks far enough apart
 * for it (a week), so that it covers no dots. Otherwise over the stacks from the left end on, at the first place where
 * it covers no lit dot, or else the fewest: level with a stack, or just past one when that covers fewer. It keeps off
 * the accent stack `hi` wherever it can. `band` is the label's bottom and top edge, in px up from the plot's bottom,
 * and `lit` the lit rows of each stack drawn.
 */
export function refLabelLeft(width: number, layout: DotLayout, lit: number[], label: number, band: [number, number], hi = -1): number {
  const n = lit.length;
  const stack = layout.k * layout.size + (layout.k - 1) * layout.pairGap;
  const lefts = lit.map((_, i) => ((i + 0.5) * (width + 2 * layout.bleed)) / n - layout.bleed - stack / 2);
  const between = n > 1 ? lefts[1] - lefts[0] - stack : 0;
  if (between >= label + 2 * LABEL_ROOM) return lefts[0] + stack + LABEL_ROOM;
  const pitch = layout.size + layout.gap;
  let best = 0;
  let least = Infinity;
  for (const left of [...lefts, ...lefts.map((x) => x + stack + LABEL_ROOM / 2)]) {
    if (left + label > width) continue;
    let covered = 0;
    lefts.forEach((x, i) => {
      if (x >= left + label || x + stack <= left) return;
      for (let row = 0; row < layout.rows; row++) {
        const under = row * pitch < band[1] && row * pitch + layout.size > band[0];
        if (under && (row < lit[i] || i === hi)) covered += i === hi ? 1000 : 1;
      }
    });
    if (covered < least) [best, least] = [left, covered];
  }
  return Math.max(0, best);
}

/** Narrowest column a value gets: a 1 px dot and a 1 px gap. */
const MIN_PITCH = 2;
/** The columns reach at most this far past the plot (its panel has 20 px of padding). */
const MAX_BLEED = 4;

/**
 * Dot size, dots across and rows for `count` values in a `width` × `height` plot. Columns from 14 px get a pair
 * of dots 2 px apart, 4 to 7 px each, with at least twice that gap (4.5 px from 14.5 px columns) between two
 * values; columns from 6 px get one dot of 3 to 6 px. The rows fill the height, 2 px apart like the two dots of a
 * pair, so a stack is an even grid. Narrower columns get smaller dots and 1 px gaps, and below 2 px the oldest values
 * are left out. `maxDot` caps the dots below that: wide columns then open up between the values, not inside the dots.
 * `dayGap` is the least room to leave between two values' pairs: the dots shrink for it, though never below 4 px.
 */
export function dotLayout(width: number, height: number, count: number, maxDot = 7, dayGap = 0): DotLayout {
  const n = Math.max(1, Math.min(count, Math.floor(width / MIN_PITCH)));
  const start = Math.max(0, count - n);
  const pitch = width / n;
  let k = 1;
  let pairGap = 0;
  let size: number;
  if (pitch >= 14) {
    k = 2;
    pairGap = 2;
    size = Math.min(7, Math.max(4, Math.floor((pitch - 6.5) / 2)));
  } else if (pitch >= 6) {
    size = Math.max(3, Math.min(6, Math.floor(pitch - 3)));
  } else {
    // 3 px at 6 px columns, as above, down to 1 px at 2 px; always at least 1 px left between columns
    size = Math.max(1, Math.min(3, Math.ceil(pitch) - 2));
  }
  size = Math.min(size, Math.max(1, maxDot));
  /** The gap between two values, edge to edge, with dots of `s` px. */
  const betweenWith = (s: number) => (n > 1 ? (width - n * (k * s + (k - 1) * pairGap)) / (n - 1) : 0);
  if (k === 2 && n > 1) while (size > 4 && betweenWith(size) < dayGap) size--;
  const gap = size >= 3 ? 2 : 1;
  const rows = Math.max(1, Math.floor((height + gap) / (size + gap)));
  const between = betweenWith(size);
  // Capped dots leave that much more room between two values, so the columns may reach that much further.
  const bleed = Math.min(MAX_BLEED + Math.max(0, 7 - maxDot), between / 2);
  return { start, k, size, pairGap, gap, radius: size / 2, rows, bleed };
}
