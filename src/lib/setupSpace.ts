// The Setup page's sums: whether the drive has room ("Free now"), and the install list's total.
import type { SetupPart, SetupPlan } from "./types";

/** 3_617_000_000 → "3.6 GB"; 486_000_000 → "486 MB" (decimal units, like the OS shows disk space). Setup and
 *  the Model picker both use it. */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (!(bytes > 0)) return "0 MB";
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * "enough" or "short" when both the free space and what installing needs are known, otherwise null. The needed figure
 * is the one the run checks itself (`runtime_setup::space_needed`), spare room included. 0 means nothing new to
 * install, which a repair may still find wrong, so that says nothing either.
 */
export function spaceVerdict({ neededBytes, freeBytes }: Pick<SetupPlan, "neededBytes" | "freeBytes">): "enough" | "short" | null {
  if (freeBytes == null || !(neededBytes > 0)) return null;
  return freeBytes >= neededBytes ? "enough" : "short";
}

/**
 * The install list's last row: the sizes of the parts that aren't installed yet, added up. Once something is installed,
 * or a run has stopped part way, that's what is still to download. A run's plan is the one it started with, so while it
 * runs the sum is what this run downloads. With nothing to download it then has no row: it may still find a damaged file.
 */
export function downloadTotal(
  parts: Pick<SetupPart, "bytes" | "done">[],
  phase: "idle" | "running" | "stopped",
): { label: string; bytes: number } | null {
  const bytes = parts.reduce((sum, p) => (p.done ? sum : sum + p.bytes), 0);
  const partial = parts.some((p) => p.done);
  if (phase === "running") return bytes > 0 ? { label: partial ? "Download this time" : "Total download", bytes } : null;
  return { label: partial || phase === "stopped" ? "Still to download" : "Total download", bytes };
}
