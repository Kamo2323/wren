// Pure maths for the round-dot chart and the thin-bar sparkline (shared parts, C2).
// The rules are the locked mock-up's (docs/design/redesign/directions/c2/home.js, renderChart and bars),
// generalised so any number of values fits any width. Unit-tested by scripts/unit-tests.mjs.

export interface DotLayout {
  /** First value drawn. Older values are left out when there are more values than 2 px columns. */
  start: number;
  /** Dots across in one column (one value's stack). */
  k: number;
  /** Dot size in px (square, rounded by `radius`). */
  size: number;
  /** Gap between dots in a stack, across and up, in px. */
  gap: number;
  radius: number;
  /** Dots in a full-height stack. */
  rows: number;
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
 * missing) is 0, drawn as a flat stub in the off colour.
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

/** Narrowest column a value gets: a 1 px dot and a 1 px gap. */
const MIN_PITCH = 2;

/**
 * Dot size, dots across and rows for `count` values in a `width` × `height` plot. From 6 px columns up
 * this is the mock-up's rule (2 dots across from 14 px, dots 3 to 7 px, 2 px gaps, the rows fill the
 * height). Narrower columns get smaller dots and 1 px gaps, and below 2 px the oldest values are left out.
 */
export function dotLayout(width: number, height: number, count: number): DotLayout {
  const n = Math.max(1, Math.min(count, Math.floor(width / MIN_PITCH)));
  const start = Math.max(0, count - n);
  const pitch = width / n;
  let k = 1;
  let size: number;
  if (pitch >= 6) {
    k = pitch >= 14 ? 2 : 1;
    const dayGap = k === 2 ? 4 : 3;
    size = Math.max(3, Math.min(k === 2 ? 7 : 6, Math.floor((pitch - dayGap - (k - 1) * 2) / k)));
  } else {
    // 3 px at 6 px columns, as above, down to 1 px at 2 px; always at least 1 px left between columns
    size = Math.max(1, Math.min(3, Math.ceil(pitch) - 2));
  }
  const gap = size >= 3 ? 2 : 1;
  const rows = Math.max(1, Math.floor((height + gap) / (size + gap)));
  const radius = Math.min(size >= 6 ? 2 : 1.5, size / 2);
  return { start, k, size, gap, radius, rows };
}
