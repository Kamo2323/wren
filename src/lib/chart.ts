// Pure chart maths (no imports; unit-tested by scripts/unit-tests.mjs).

/** Words per minute for one day, or null when nothing was spoken (drawn as a gap, not a zero). */
export function dayWpm(words: number, speakingMs: number | undefined): number | null {
  if (!speakingMs || speakingMs <= 0 || words <= 0) return null;
  return (words * 60_000) / speakingMs;
}
