// Pure maths for the starfield (GLOSSARY "Starfield"): where the stars go in the small patch behind the
// sidebar's logo. Copied from the locked mock-up (docs/design/redesign/directions/c2/home.js, drawSky):
// the same seeded starfield every time, squeezed to the patch's width, with nothing on the logo, the name or the
// Mac's traffic lights. The Starfield component draws it. Unit-tested by scripts/unit-tests.mjs.

/** A box in the patch's coordinates (CSS px from its top left). */
export interface StarfieldBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Star {
  x: number;
  y: number;
  r: number;
  /** The mock-up's value, which can run a little over 1 (drawn as 1). */
  opacity: number;
}

/** A four-point twinkle: two strokes `arm` px each side of its centre. */
export interface Cross {
  x: number;
  y: number;
  arm: number;
}

/** Where the real Mac's traffic lights sit, in the sidebar's coordinates (= the patch's on the Mac). The
 *  native buttons aren't in the page, so they can't be measured. tauri.conf.json puts them 18 px in; ticket
 *  04 reasons their centre lands 19 to 24 px down. This box holds both, inside the 48 px top strip. */
export const MAC_LIGHTS: StarfieldBox = { left: 16, top: 10, right: 74, bottom: 34 };

/** Space kept clear around each box: 6 px left and right, 5 px above and below (the mock-up's). */
const PAD_X = 6;
const PAD_Y = 5;
/** Candidate stars; the ones that would land on a kept-clear box are dropped. */
const CANDIDATES = 60;
/** The three twinkles, as fractions of the patch, and their arm lengths. */
const CROSSES: Array<[number, number, number]> = [
  [0.6, 0.2, 3],
  [0.8, 0.62, 2.4],
  [0.1, 0.86, 2.2],
];

/** Stars and twinkles for a patch `width` × `height` px, none on `keepOut` (boxes in the patch's coordinates). */
export function starfieldStars(width: number, height: number, keepOut: StarfieldBox[]): { stars: Star[]; crosses: Cross[] } {
  if (!(width > 0 && height > 0)) return { stars: [], crosses: [] };
  const clear = (x: number, y: number) =>
    !keepOut.some((k) => x > k.left - PAD_X && x < k.right + PAD_X && y > k.top - PAD_Y && y < k.bottom + PAD_Y);
  // The mock-up's generator (Park–Miller), seed 11, so the starfield is the same on every launch.
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars: Star[] = [];
  for (let i = 0; i < CANDIDATES; i++) {
    // Every candidate draws its four numbers, kept or not, so the rest of the starfield doesn't shift.
    const x = rnd() * width;
    const y = rnd() * (height - 8);
    const big = rnd() > 0.86;
    const r = big ? 0.85 + rnd() * 0.3 : 0.4 + rnd() * 0.35;
    const opacity = (big ? 0.7 : 0.3) + rnd() * 0.4;
    if (clear(x, y)) stars.push({ x, y, r, opacity });
  }
  const crosses: Cross[] = [];
  for (const [fx, fy, arm] of CROSSES) {
    const x = fx * width;
    const y = fy * height;
    if (clear(x, y)) crosses.push({ x, y, arm });
  }
  return { stars, crosses };
}
