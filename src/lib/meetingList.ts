// The Meetings list's pure helpers: how long each meeting shows, and the list's total.
import type { ActiveMeeting, MeetingRow } from "./meetingTypes";
// The extension lets scripts/unit-tests.mjs load this file in Node as it is.
import { formatNumber, formatSavedShort, plural } from "./format.ts";

type Timed = Pick<MeetingRow, "id" | "status" | "durationMs">;
type Live = Pick<ActiveMeeting, "id" | "elapsedMs"> | null;

/** How long a meeting ran. The live one counts its time so far: its stored length is only written when it
 *  stops. Null when that isn't known (its row still says "recording" but nothing records). */
export function meetingMs(m: Timed, active: Live): number | null {
  if (active?.id === m.id) return active.elapsedMs;
  return m.status === "recording" || m.status === "paused" ? null : m.durationMs;
}

/** The panel head's total: "2h 41m" "in 4 meetings", written like Home's time saved. Just "4" "meetings" when no
 *  meeting has a length. Rounded to the minute like a row's length, so one meeting's total matches its row. */
export function meetingsTotal(rows: readonly Timed[], active: Live): { value: string; unit: string } {
  const ms = rows.reduce((sum, m) => sum + (meetingMs(m, active) ?? 0), 0);
  if (ms <= 0) return { value: formatNumber(rows.length), unit: rows.length === 1 ? "meeting" : "meetings" };
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return { value: formatSavedShort(minutes * 60_000), unit: `in ${plural(rows.length, "meeting", "meetings")}` };
}
