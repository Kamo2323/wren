// Whether the drive has room for speech setup (the Setup page's "Free now").
import type { SetupPlan } from "./types";

/**
 * "enough" or "short" when both the free space and what installing needs are known, otherwise null. The needed figure
 * is the one the run checks itself (`runtime_setup::space_needed`), spare room included. 0 means nothing new to
 * install, which a repair may still find wrong, so that says nothing either.
 */
export function spaceVerdict({ neededBytes, freeBytes }: Pick<SetupPlan, "neededBytes" | "freeBytes">): "enough" | "short" | null {
  if (freeBytes == null || !(neededBytes > 0)) return null;
  return freeBytes >= neededBytes ? "enough" : "short";
}
