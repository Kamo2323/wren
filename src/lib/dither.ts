// Pure maths for the dither band: an ordered (Bayer 8×8) dither of a soft light field, quantised to a
// short purple ramp. Copied from the locked mock-up (docs/design/redesign/directions/c2/home.js,
// "Dither band"); the DitherBand component draws the pixels. Unit-tested by scripts/unit-tests.mjs.
import type { ResolvedTheme } from "./theme";

/** CSS px per dither pixel. */
export const DITHER_PX = 3;

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
  22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
  53, 21,
];

/** The mock-up's ramps, dimmest first. Level 0 is clear, so the band melts into the panel colour. */
const RAMP: Record<ResolvedTheme, string[]> = {
  dark: ["#1b182c", "#282541", "#3e356a", "#584c99", "#8170d9", "#a89bfe", "#bcb3ff"],
  light: ["#f0eefc", "#e5e1fa", "#d7d0f8", "#c4baf4", "#ae9ff1", "#9886ee", "#7f6aea"],
};
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const RAMP_RGB = { dark: RAMP.dark.map(rgb), light: RAMP.light.map(rgb) };

export interface DitherField {
  /** Dither pixels across and down (the box in CSS px over DITHER_PX, rounded up). */
  cols: number;
  rows: number;
  /** Light level per pixel, 0 to 1, row by row. */
  data: Float32Array;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Where the glow sits along the top edge: its centre, as a fraction of the box's width, and how far the streaks
 *  move with it, in px. The streaks pick where the brightest pixels land, so a moved glow needs its own offset to
 *  stay as strong as the mock-up's (Maximilian locked the strength; scripts/unit-tests.mjs measures it). */
export interface DitherGlow {
  centre: number;
  streaks: number;
}
/** The mock-up's glow, in the top right. */
export const DITHER_GLOW: DitherGlow = { centre: 0.9, streaks: 0 };
/** Home's: between the greeting and the hotkey pill, so the brightest part isn't behind the pill. */
export const HOME_GLOW: DitherGlow = { centre: 0.52, streaks: -170 };

/**
 * The light field for a `width` × `height` box: a glow from the top edge (the top right by default) with diagonal
 * streaks, fading out towards the left and the bottom. The left quarter stays clear wherever the glow is.
 */
export function ditherField(width: number, height: number, glow: DitherGlow = DITHER_GLOW): DitherField {
  const cols = Math.max(1, Math.ceil(width / DITHER_PX));
  const rows = Math.max(1, Math.ceil(height / DITHER_PX));
  const data = new Float32Array(cols * rows);
  const W = Math.max(1, width);
  const H = Math.max(1, height);
  const th = 0.42; // streak angle, rising to the right
  const sin = Math.sin(th);
  const cos = Math.cos(th);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * DITHER_PX;
      const y = j * DITHER_PX;
      const u = x / W;
      const v = y / H;
      const dx = (x - W * glow.centre) / (W * 0.5);
      const dy = (y + H * 0.3) / (H * 1.5);
      let g = Math.exp(-(dx * dx + dy * dy) * 1.3);
      const sx = x + glow.streaks;
      const q = sx * sin + y * cos; // across the streaks
      const p = sx * cos - y * sin; // along the streaks
      const streak = 0.5 + 0.5 * Math.sin(q / 8 + 2.4 * Math.sin(q / 33) + 0.9 * Math.sin(p / 150 + q / 57));
      g *= 0.6 + 0.58 * streak;
      g *= smooth(0.26, glow.centre + 0.06, u);
      g *= Math.pow(Math.max(0, 1 - v), 1.15);
      data[j * cols + i] = clamp01(g);
    }
  }
  return { cols, rows, data };
}

/** RGBA pixels (ImageData order) for `field` in the theme's ramp. `strength` scales the light (the load-in). */
export function ditherPixels(field: DitherField, theme: ResolvedTheme, strength = 1): Uint8ClampedArray {
  const { cols, rows, data } = field;
  const ramp = RAMP_RGB[theme] ?? RAMP_RGB.dark;
  const levels = ramp.length; // level 0 is clear, 1..levels are the ramp
  const out = new Uint8ClampedArray(cols * rows * 4);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const L = data[j * cols + i] * strength * levels;
      const base = Math.floor(L);
      const t = (BAYER8[(j & 7) * 8 + (i & 7)] + 0.5) / 64;
      const level = Math.min(levels, base + (L - base > t ? 1 : 0));
      if (level === 0) continue;
      const c = ramp[level - 1];
      const o = (j * cols + i) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}
