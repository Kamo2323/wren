// Home's wording and figures (the C2 top panel, stats row D, Words per day, Recent meetings and Recent
// dictations), kept pure so scripts/unit-tests.mjs can check them against the C2 mock-up's own data.
// The `.ts` import is on purpose: Node loads this file straight from the unit tests.
import type { Stats } from "./types";
import { computeTimeSavedMs, dayLabel, formatClock, formatNumber, formatSavedShort, hourLabel, type Part } from "./format.ts";

/** A run of text in a line; `strong` ones are the figures, set in bold. */
export interface Phrase {
  text: string;
  strong?: boolean;
}

/** One number and its unit in a stat ("9" "h"). A stat with no value yet has no unit. */
export type StatValue = Pick<Part, "value"> & Partial<Pick<Part, "unit">>;

const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** "Good morning, Maximilian": morning from 5 am, afternoon from noon, evening from 6 pm. No name, no comma. */
export function greeting(hour: number, name: string): string {
  const part = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening";
  const who = name.trim();
  return who ? `Good ${part}, ${who}` : `Good ${part}`;
}

/** "Wednesday 2 December". */
export function longDate(now: Date): string {
  return now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
}

/** Minutes saved against typing on each of the last `days` days, oldest first (the lead sparkline). */
export function savedPerDay(stats: Stats, typingWpm: number, days = 14): number[] {
  return stats.daily.slice(-days).map((d) => computeTimeSavedMs(d.words, d.speakingMs, typingWpm) / 60_000);
}

/** Today's line under the greeting: "1,160 words across 23 dictations so far today, about 14 minutes saved." */
export function todayLine(stats: Stats | null, typingWpm: number): Phrase[] {
  if (!stats) return [];
  if (stats.dictationsAll === 0) return [{ text: "Your dictations and the time they save show up here." }];
  if (stats.wordsToday === 0) return [{ text: "Nothing dictated yet today." }];
  const out: Phrase[] = [{ text: plural(stats.wordsToday, "word", "words"), strong: true }];
  if (stats.dictationsToday > 0) out.push({ text: " across " }, { text: plural(stats.dictationsToday, "dictation", "dictations"), strong: true });
  const today = stats.daily[stats.daily.length - 1];
  const minutes = today ? Math.round(computeTimeSavedMs(today.words, today.speakingMs, typingWpm) / 60_000) : 0;
  out.push({ text: minutes > 0 ? ` so far today, about ${plural(minutes, "minute", "minutes")} saved.` : " so far today." });
  return out;
}

/** Time saved in stats row D's short units: 9h 42m, 18m, 40s, 2h. */
export function savedParts(ms: number): StatValue[] {
  const totalMin = Math.floor(ms / 60_000);
  if (ms <= 0) return [{ value: "0", unit: "m" }];
  if (totalMin < 1) return [{ value: String(Math.round(ms / 1000)), unit: "s" }];
  if (totalMin < 60) return [{ value: String(totalMin), unit: "m" }];
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const hours = { value: formatNumber(h), unit: "h" };
  return m ? [hours, { value: String(m), unit: "m" }] : [hours];
}

/** A number counted up from 0 to `to`, shown as parts that each format the running count. */
export interface CountParts {
  to: number;
  parts: Array<{ unit?: string; format: (n: number) => string }>;
}

/**
 * Time saved for the load-in's count-up: one count (minutes, or hours or seconds) drawn in the final
 * value's parts, so 9h 42m counts 0h 0m → 4h 51m → 9h 42m without a part coming or going (as in the
 * mock-up). At `to` each part reads exactly as savedParts() does.
 */
export function savedCountParts(ms: number): CountParts {
  const totalMin = Math.floor(ms / 60_000);
  if (ms <= 0) return { to: 0, parts: [{ unit: "m", format: () => "0" }] };
  if (totalMin < 1) return { to: Math.round(ms / 1000), parts: [{ unit: "s", format: String }] };
  if (totalMin < 60) return { to: totalMin, parts: [{ unit: "m", format: String }] };
  if (totalMin % 60 === 0) return { to: totalMin / 60, parts: [{ unit: "h", format: formatNumber }] };
  return {
    to: totalMin,
    parts: [
      { unit: "h", format: (n) => formatNumber(Math.floor(n / 60)) },
      { unit: "m", format: (n) => String(n % 60) },
    ],
  };
}

/** The line under "Time saved": "2h 18m this week" (Monday to today, as Rust counts the week). */
export function savedContext(stats: Stats): string {
  if (stats.dictationsAll === 0) return "Starts when you dictate";
  if (stats.timeSavedMsWeek <= 0) return "None this week yet";
  return `${formatSavedShort(stats.timeSavedMsWeek)} this week`;
}

/** The busiest hour as a number and its unit: 15 → 3 pm. A dash before there is one. */
export function hourParts(hour: number | null): StatValue[] {
  if (hour === null) return [{ value: "–" }];
  const [value, unit] = hourLabel(hour).split(" ");
  return [{ value, unit }];
}

/** One day of the Words per day chart, for its hover label: "Mon 23 Nov", or "Today, 2 Dec". */
export function chartDay(isoDate: string, today: boolean): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (today) return `Today, ${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** When a meeting started: "Today, 09:30", "Yesterday, 16:00", "Mon 30 Nov, 19:15". */
export function meetingWhen(iso: string, now: number): string {
  return `${dayLabel(iso, new Date(now))}, ${formatClock(iso)}`;
}

/** The people in a meeting other than the user (by their meeting name), for the faces on the row. */
export function otherPeople(participants: string[], me: string): string[] {
  const self = me.trim().toLowerCase();
  return participants.filter((p) => !self || p.trim().toLowerCase() !== self);
}
