// What the Meetings page shows when it opens: the meeting left open when the user switched pages (reopened on
// return), a meeting that Home's Recent meetings opened, or the list (null; Home's "All meetings"). Kept here
// rather than in the Meetings page, so Home doesn't reach into another page's file.

let open: string | null = null;

/** The meeting Meetings opens on, or null for the list. */
export function meetingOnOpen(): string | null {
  return open;
}

/** What Meetings shows next time it opens: this meeting, or the list for null. */
export function showOnMeetings(id: string | null): void {
  open = id;
}
