// Small helpers the scripts share (shots, check-pages, screens, live-walk, cdp-eval), so each lives once.

/** Resolves after `ms`. */
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The value after `name` on the command line (`--out dir` → "dir"), or `fallback` when it isn't there. */
export const argValue = (argv, name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);

/**
 * Waits until fonts are in, the page has gone `quietMs` without a DOM change or a running finite animation
 * (CSS or Web Animations), and at least `minMs` have passed; gives up after `maxMs` and returns false.
 * Timed by Node's clock, since the screenshot tool freezes the page's Date. Infinite animations (spinners,
 * pulses) don't count. DOM changes are counted by a MutationObserver in the page: shots.mjs installs it
 * before the app starts; otherwise the first call installs it.
 */
export async function settle(page, { minMs = 0, quietMs = 400, maxMs = 12_000 } = {}) {
  await page.evaluate(() => {
    if (window.__settleMutations === undefined) {
      window.__settleMutations = 0;
      new MutationObserver(() => window.__settleMutations++).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }
    return document.fonts.ready.then(() => undefined);
  });
  const t0 = Date.now();
  let quietSince = t0;
  let last = -1;
  for (;;) {
    const { mutations, running } = await page.evaluate(() => ({
      mutations: window.__settleMutations,
      running: document
        .getAnimations()
        .filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)).length,
    }));
    const now = Date.now();
    if (mutations !== last || running > 0) {
      last = mutations;
      quietSince = now;
    }
    if (now - t0 >= minMs && now - quietSince >= quietMs) return true;
    if (now - t0 > maxMs) return false;
    await wait(100);
  }
}
