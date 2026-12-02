// Pure helpers for the Settings page (ticket 11), so scripts/unit-tests.mjs checks them directly.
import type { EngineStatus } from "./types";

/** The section the index marks as the one being read. `top` is each section's top in px from the top of
 *  the visible page, in page order; `line` is the reading line in the same units. `picked` is a section
 *  chosen in the index: it stays current until the person scrolls by hand, because a section near the end
 *  can't be scrolled up to the line. */
export function currentSection(
  sections: Array<{ id: string; top: number }>,
  view: { line: number; atEnd: boolean; picked?: string | null },
): string | null {
  if (view.picked && sections.some((s) => s.id === view.picked)) return view.picked;
  if (view.atEnd && sections.length) return sections[sections.length - 1].id;
  let current = sections[0]?.id ?? null;
  for (const s of sections) if (s.top <= view.line) current = s.id;
  return current;
}

/** A row that scrolls sideways, in px: how far it's scrolled, the width on screen and the width of everything in it. */
export interface RowView {
  left: number;
  width: number;
  total: number;
}

/** Whether more of the row lies before or after the part on screen. A leftover of 1 px is rounding. */
export function rowMore({ left, width, total }: RowView): { before: boolean; after: boolean } {
  return { before: left > 1, after: total - width - left > 1 };
}

/** Where to scroll the row so an item (its left edge measured from the row's start) is in view with `peek` px beside
 *  it: enough to clear the edge fade and show that a neighbour follows. An item that already has that stays put. */
export function rowReveal(item: { left: number; width: number }, view: RowView, peek: number): number {
  const max = Math.max(0, view.total - view.width);
  const first = item.left - peek; // scrolled any further, the item's start is too close to the edge
  const last = item.left + item.width + peek - view.width; // scrolled any less, its end is
  return Math.min(max, Math.max(0, Math.min(first, Math.max(last, view.left))));
}

export interface EngineSpec {
  label: string;
  value: string;
}

/** The speech engine's facts under its status: the model, where it runs and how much memory it holds.
 *  Before the engine is ready, the model falls back to the one in settings and the rest is a dash. */
export function engineSpecs(engine: EngineStatus, settingsModel: string, isMac: boolean): EngineSpec[] {
  const ready = engine.state === "ready" ? engine : null;
  const runsOn = ready ? (ready.device === "cpu" ? "Processor (slower)" : ready.device === "mlx" ? "Apple Silicon (MLX)" : "Graphics card") : "–";
  const memory = ready && ready.vramMb > 0 ? (ready.vramMb < 1024 ? `${ready.vramMb} MB` : `${(ready.vramMb / 1024).toFixed(1)} GB`) : "–";
  return [
    { label: "Model", value: ready?.model || settingsModel },
    { label: "Runs on", value: runsOn },
    { label: ready?.device === "mlx" || isMac ? "Unified memory" : "Graphics memory", value: memory },
  ];
}
