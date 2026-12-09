// Words for the sidebar (the window frame): the engine status in the footer and the counts beside the
// nav items. Pure, so scripts/unit-tests.mjs checks them directly.
import type { EngineStatus, SetupStatus } from "./types";
import { modelShortName } from "./speechModels.ts";
import { displayLocale } from "./format.ts";

/** Speech engine status in plain words, for the footer dot and the Settings row. */
export function engineWords(s: EngineStatus): { tone: "ok" | "busy" | "setup" | "warn" | "bad"; text: string; detail?: string } {
  switch (s.state) {
    case "ready":
      if (s.device === "cpu") {
        return { tone: "warn", text: "Ready · slower", detail: "Running on processor, so speech runs slower" };
      }
      if (s.device === "mlx") {
        return { tone: "ok", text: "Ready", detail: "Running on Apple Silicon" };
      }
      return { tone: "ok", text: "Ready", detail: "Running on your graphics card" };
    case "warming":
      return { tone: "busy", text: "Warming up" };
    case "starting":
      return { tone: "busy", text: "Starting" };
    case "failed":
      return { tone: "bad", text: "Speech stopped", detail: s.reason || "The speech engine stopped" };
    case "needsSetup":
      return { tone: "setup", text: "Set up speech", detail: s.reason || "Speech recognition isn't set up yet" };
    default:
      return { tone: "busy", text: "Connecting" };
  }
}

/** The footer's second line, under "Ready": the model's short name and where it runs, as in the C2 mock-up
 *  ("Cohere Nano on GPU"). Apple Silicon (MLX) runs on the GPU too. Nothing until the engine is ready.
 *  The short name, because the full one doesn't fit the line. Settings shows the full name. */
export function engineLine(s: EngineStatus): string | null {
  if (s.state !== "ready" || !s.model) return null;
  return `${modelShortName(s.model)} on ${s.device === "cpu" ? "CPU" : "GPU"}`;
}

/** The count beside a nav item (Meetings, History, Dictionary). None for zero or before it has loaded,
 *  so a new install's sidebar stays clean. */
export function navCountLabel(n: number | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return Math.round(n).toLocaleString(displayLocale());
}

/** Setup states that need the user (or are in progress). */
export function setupActive(s: SetupStatus): boolean {
  return s.state === "needed" || s.state === "running" || s.state === "failed" || s.state === "starting";
}
