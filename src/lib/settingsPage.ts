// Pure helpers for the Settings page (ticket 11), so scripts/unit-tests.mjs checks them directly.
import type { EngineStatus, SettingsData } from "./types";
import { modelName } from "./speechModels.ts";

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

export interface EngineSpec {
  label: string;
  value: string;
}

/** The speech engine's facts under its status: the model's friendly name, where it runs and how much memory
 *  it holds. Before the engine is ready, the model falls back to the one in settings and the rest is a dash. */
export function engineSpecs(engine: EngineStatus, settingsModel: string, isMac: boolean): EngineSpec[] {
  const ready = engine.state === "ready" ? engine : null;
  const runsOn = ready ? (ready.device === "cpu" ? "Processor (slower)" : ready.device === "mlx" ? "Apple Silicon (MLX)" : "Graphics card") : "–";
  const memory = ready && ready.vramMb > 0 ? (ready.vramMb < 1024 ? `${ready.vramMb} MB` : `${(ready.vramMb / 1024).toFixed(1)} GB`) : "–";
  return [
    { label: "Model", value: modelName(ready?.model || settingsModel) },
    { label: "Runs on", value: runsOn },
    { label: ready?.device === "mlx" || isMac ? "Unified memory" : "Graphics memory", value: memory },
  ];
}

/** The page's settings after Rust changed them itself (a model switch). Rust's picker commands own the
 *  engine model, its compute type and the Cohere offer flag, so only those come from `saved`; every other
 *  field keeps the page's copy, which may hold a change whose save is still in flight (finding 13). */
export function withPickerState(mine: SettingsData | null, saved: SettingsData): SettingsData {
  if (!mine) return saved;
  return {
    ...mine,
    engine: { ...mine.engine, model: saved.engine.model, computeType: saved.engine.computeType },
    cohereOfferResolved: saved.cohereOfferResolved,
  };
}
