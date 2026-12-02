// History's pure helpers: the day filter's choices and the rows on one day.
import type { TranscriptionRow } from "./types";
// The extension lets scripts/unit-tests.mjs load this file in Node as it is.
import { dayLabel, plural } from "./format.ts";

/** History's "everything" request: the most dictations it lists (the sidebar's count stops here too). */
export const HISTORY_ALL = 5000;

/** The days the rows fall on ("Today", "Yesterday", "Mon 30 Nov"), newest first, each once. */
export function historyDays(rows: readonly TranscriptionRow[] | null, now: number): string[] {
  const ref = new Date(now);
  const days: string[] = [];
  for (const r of rows ?? []) {
    const day = dayLabel(r.createdAtUtc, ref);
    if (!days.includes(day)) days.push(day);
  }
  return days;
}

/** The day filter's value for every day. */
export const ALL_DAYS = "all";

/** The rows on one day (a label from historyDays), or all of them for ALL_DAYS. */
export function rowsOnDay(rows: readonly TranscriptionRow[], day: string, now: number): TranscriptionRow[] {
  if (day === ALL_DAYS) return [...rows];
  const ref = new Date(now);
  return rows.filter((r) => dayLabel(r.createdAtUtc, ref) === day);
}

/** The time History's header total covers: "in 3 days", or the picked day's "today" or "on Mon 30 Nov".
 *  `kept` is the retention window from retentionLabel. */
export function historySpan(day: string, kept: string): string {
  if (day === ALL_DAYS) return `in ${kept}`;
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`;
}

/** A day panel's note: "5 dictations · 147 words", or "2 matches" while searching. */
export function daySummary(rows: readonly TranscriptionRow[], searching: boolean): string {
  if (searching) return plural(rows.length, "match", "matches");
  const words = rows.reduce((sum, r) => sum + r.words, 0);
  return `${plural(rows.length, "dictation", "dictations")} · ${plural(words, "word", "words")}`;
}
