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

/** Home's Words per day keeps its days at least this far apart, edge to edge (Home.tsx, dayGap). */
const HOME_DAY_GAP = 6;
/** Most dots across one value: a week in a wide plot stays seven stacks, not seven blocks. */
const HOME_MAX_ACROSS = 5;

/**
 * Home's Words per day dots in a plot of any width: `size` px dots 2 px apart both ways, as on Home. A wider plot gets
 * more dots across each value instead of bigger dots or wider gaps, as many as leave Home's 6 px between two values.
 * A narrower one keeps pairs while 4 px are left between two of them, then has one dot across (smaller if it must be).
 */
export function homeDotLayout(width: number, height: number, count: number, size: number): DotLayout {
  const n = Math.max(1, Math.min(count, Math.floor(width / MIN_PITCH)));
  if (width / n < size + 2) return dotLayout(width, height, count, size);
  const gap = 2;
  const across = (k: number) => k * size + (k - 1) * gap;
  const betweenWith = (k: number) => (n > 1 ? (width - n * across(k)) / (n - 1) : 0);
  const fits = (k: number, room: number) => (n > 1 ? betweenWith(k) >= room : across(k) <= width);
  let k = 1;
  while (k < HOME_MAX_ACROSS && fits(k + 1, HOME_DAY_GAP)) k++;
  if (k === 1 && fits(2, 2 * gap)) k = 2;
  return {
    start: count > n ? count - n : 0,
    k,
    size,
    pairGap: k > 1 ? gap : 0,
    gap,
    radius: size / 2,
    rows: Math.max(1, Math.floor((height + gap) / (size + gap))),
    bleed: Math.min(MAX_BLEED + Math.max(0, 7 - size), betweenWith(k) / 2),
  };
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
