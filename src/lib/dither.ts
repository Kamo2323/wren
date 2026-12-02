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

/** Where the glow sits along the top edge and how wide it is, all in fractions of the box's width but `streaks`. */
export interface DitherGlow {
  centre: number;
  /** How far the light spreads to each side: half of it over `core`, half over `tail`. */
  core: number;
  tail: number;
  /** Clear up to the first, full from the second, along the top edge. */
  fadeIn: [number, number];
  /** Full up to the first, clear from the second, straight down (no fade by default): what's right of it stays calm. */
  fadeOut?: [number, number];
  /** The fade-in's edge runs along the streaks, so further left the lower it is, instead of straight down. */
  along?: boolean;
  /** The light eases in over this many px from the top edge (0 by default), so a panel's border doesn't cut it hard. */
  easeTop?: number;
  /** The part of the streak pattern under the centre, in px, so a glow has the same streaks at every width. They
   *  pick where the brightest pixels land. Null: the pattern starts at the box's left edge. */
  streaks: number | null;
  /** Makes up for the light the fades take away (1 by default). The peak stays capped. */
  gain?: number;
}
/** The mock-up's glow, in the top right. */
export const DITHER_GLOW: DitherGlow = { centre: 0.9, core: 0.5, tail: 0.5, fadeIn: [0.26, 0.96], streaks: null };
/**
 * Home's, for a band `width` px wide: a long, soft fade-in along the beams, past the end of the greeting, so the pixels
 * thin out instead of starting at an edge, then the bright part, clear of the hotkey pill on the greeting's line, with
 * about the mock-up's light in all and its exact peak (scripts/unit-tests.mjs measures it). The narrow window's band
 * (home.css, 820 px main area) has no room for it beside the pill, so there the light arches over the pill.
 */
export function homeGlow(width: number): DitherGlow {
  const shape = { along: true, easeTop: 6 };
  return width < 776
    ? { ...shape, centre: 0.785, core: 0.231, tail: 0.252, fadeIn: [0.454, 0.755], streaks: 318, gain: 1.048 }
    : { ...shape, centre: 0.696, core: 0.228, tail: 0.212, fadeIn: [430 / width, 0.733], streaks: -181, gain: 1.213 }; // the greeting ends at 355 px
}
/**
 * The open meeting's header, `width` px wide and about 100 high: Home's glow, leaning in from the right like there,
 * its bright part between the people chips and Delete. Only the weaker streaks pass behind Delete, which is on frosted
 * glass like Home's hotkey pill. A smaller bright part under 900 px, where there's less room between the two.
 */
export function meetingGlow(width: number): DitherGlow {
  const shape = { along: true, easeTop: 6 };
  return width < 900
    ? { ...shape, centre: 0.7715, core: 0.233, tail: 0.267, fadeIn: [0.54, 0.842], streaks: -181, gain: 1.1 }
    : { ...shape, centre: 0.736, core: 0.228, tail: 0.212, fadeIn: [0.503, 0.773], streaks: -181, gain: 1.213 };
}
/**
 * Setup's top panel, 130 px high (124 in the narrow window): Home's glow further right, since the two lines under the
 * heading reach further across than Home's one, and gone before the panel's right edge. For the states without the
 * hotkey pill: with the pill, use homeGlow.
 */
export function setupGlow(width: number): DitherGlow {
  const shape = { along: true, easeTop: 6 };
  return width < 776
    ? { ...shape, centre: 0.898, core: 0.206, tail: 0.244, fadeIn: [0.615, 0.826], fadeOut: [0.913, 1], streaks: 330, gain: 1.174 }
    : { ...shape, centre: 0.861, core: 0.188, tail: 0.187, fadeIn: [0.682, 0.843], fadeOut: [0.897, 1], streaks: 329, gain: 1.279 };
}

/**
 * The light field for a `width` × `height` box: a glow from the top edge (the top right by default) with diagonal
 * streaks, fading out towards the left and the bottom. A moved glow is capped at the peak the mock-up's has in the same
 * box, since Maximilian locked the band's strength.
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
  const shift = glow.streaks === null ? 0 : glow.streaks - W * glow.centre;
  const gain = glow.gain ?? 1;
  const lean = glow.along ? cos / sin : 0; // px the fade-in's edge moves left per px down
  const ease = glow.easeTop ?? 0;
  const peak = glow === DITHER_GLOW ? 1 : ditherField(width, height).data.reduce((a, b) => Math.max(a, b), 0);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * DITHER_PX;
      const y = j * DITHER_PX;
      const v = y / H;
      const dx = x - W * glow.centre;
      const core = dx / (W * glow.core);
      const tail = dx / (W * glow.tail);
      const dy = (y + H * 0.3) / (H * 1.5);
      let g = 0.5 * Math.exp(-(core * core + dy * dy) * 1.3) + 0.5 * Math.exp(-(tail * tail + dy * dy) * 1.3);
      const sx = x + shift;
      const q = sx * sin + y * cos; // across the streaks
      const p = sx * cos - y * sin; // along the streaks
      const streak = 0.5 + 0.5 * Math.sin(q / 8 + 2.4 * Math.sin(q / 33) + 0.9 * Math.sin(p / 150 + q / 57));
      g *= gain * (0.6 + 0.58 * streak);
      g *= smooth(glow.fadeIn[0], glow.fadeIn[1], (x + lean * y) / W);
      if (glow.fadeOut) g *= 1 - smooth(glow.fadeOut[0], glow.fadeOut[1], x / W);
      g *= Math.pow(Math.max(0, 1 - v), 1.15);
      // After the cap, so the core eases in too. The first row keeps about a quarter: a soft edge, not a gap.
      data[j * cols + i] = Math.min(peak, clamp01(g)) * (ease ? smooth(-ease / 2, ease, y) : 1);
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
