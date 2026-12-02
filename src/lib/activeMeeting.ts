// Rust sends a meeting status event every second while a meeting records (src-tauri meetings/session.rs,
// STATUS_EVERY), carrying the running time. Pages that list meetings only need to hear when a meeting starts,
// pauses, resumes or ends. Pure, unit-tested in scripts/unit-tests.mjs.
import type { ActiveMeeting, MeetingEvent } from "./meetingTypes";

const keyOf = (active: ActiveMeeting | null): string => (active ? `${active.id}|${active.status}` : "");

/** A meeting-event handler that calls `fn` only when the active meeting or its status changes: not on the
 *  once-a-second tick, and not for other events. It assumes no meeting is active until told otherwise. */
export function whenActiveMeetingChanges(fn: () => void): (e: MeetingEvent) => void {
  let last = keyOf(null);
  return (e) => {
    if (e.kind !== "status") return;
    const key = keyOf(e.active);
    if (key === last) return;
    last = key;
    fn();
  };
}
