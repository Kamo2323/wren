// The Meetings list's pure helpers: how long each meeting shows, and the list's total.
import type { ActiveMeeting, MeetingRow } from "./meetingTypes";
// The extension lets scripts/unit-tests.mjs load this file in Node as it is.
import { plural } from "./format.ts";
import { durationLabel } from "./meetingText.ts";

type Timed = Pick<MeetingRow, "id" | "status" | "durationMs">;
type Live = Pick<ActiveMeeting, "id" | "elapsedMs"> | null;

/** How long a meeting ran. The live one counts its time so far: its stored length is only written when it
 *  stops. Null when that isn't known (its row still says "recording" but nothing records). */
export function meetingMs(m: Timed, active: Live): number | null {
  if (active?.id === m.id) return active.elapsedMs;
  return m.status === "recording" || m.status === "paused" ? null : m.durationMs;
}

/** "4 meetings · 2 h 41 min", from the same lengths the rows show. Just "4 meetings" when none has one. */
export function meetingsTotal(rows: readonly Timed[], active: Live): string {
  const ms = rows.reduce((sum, m) => sum + (meetingMs(m, active) ?? 0), 0);
  const count = plural(rows.length, "meeting", "meetings");
  return ms > 0 ? `${count} · ${durationLabel(ms)}` : count;
}
