// What the Stats page reads off the stats (ticket 10): this week's days, today's time saved, the speaking
// speed trend and the busiest hour's share. Pure; scripts/unit-tests.mjs loads it straight into Node.
import type { DayPoint } from "./types";
import { computeTimeSavedMs, hourLabel } from "./format.ts";
import { dayWpm } from "./chart.ts";

function parseDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * This week, Monday first, as Rust's store/stats.rs counts "this week": the words of each day so far, 0
 * for the days still to come. `today` is today's place in the week (the last of `daily` is today).
 */
export function weekDays(daily: DayPoint[]): { values: number[]; today: number } {
  if (!daily.length) return { values: Array(7).fill(0), today: -1 };
  const today = (parseDate(daily[daily.length - 1].date).getDay() + 6) % 7;
  const sofar = daily.slice(-(today + 1)).map((d) => d.words);
  const values = [...Array(today + 1 - sofar.length).fill(0), ...sofar, ...Array(6 - today).fill(0)];
  return { values, today };
}

/** Time saved today (the last of `daily`), counted the way Rust counts the all-time and weekly totals. */
export function todaySavedMs(daily: DayPoint[], typingWpm: number): number {
  const today = daily[daily.length - 1];
  return today && today.words > 0 ? computeTimeSavedMs(today.words, today.speakingMs, typingWpm) : 0;
}

/**
 * Speaking speed per day (null when nothing was spoken) and the dot chart's values for its trend. Speeds
 * sit in a narrow band (about 125 to 150 wpm), so stacks counted from zero would all look full. The dots
 * count from a floor below the slowest day instead, half the spread lower (at least 5 wpm), rounded down
 * to 5. The chart has no axis, and its label shows each day's real wpm. `floor` is that starting point, so a
 * reference such as the typing speed goes on the same scale (`typingWpm - floor`).
 */
export function speedTrend(daily: DayPoint[]): { wpm: Array<number | null>; dots: number[]; floor: number } {
  const wpm = daily.map((d) => dayWpm(d.words, d.speakingMs));
  const spoken = wpm.filter((v): v is number => v !== null);
  if (!spoken.length) return { wpm, dots: wpm.map(() => 0), floor: 0 };
  const lo = Math.min(...spoken);
  const hi = Math.max(...spoken);
  const floor = Math.max(0, Math.floor((lo - Math.max(5, (hi - lo) / 2)) / 5) * 5);
  return { wpm, dots: wpm.map((v) => (v === null ? 0 : v - floor)), floor };
}

/** The busiest hour's share of all the words by hour, in whole percent; 0 with no hour or no words. */
export function hourShare(hourly: number[], hour: number | null): number {
  const total = hourly.reduce((n, v) => n + v, 0);
  return hour === null || total <= 0 ? 0 : Math.round((100 * (hourly[hour] ?? 0)) / total);
}

/** A day in a chart label: "Mon 23 Nov", or "Today, 2 Dec" for today. */
export function chartDay(date: string, isToday: boolean): string {
  const d = parseDate(date);
  if (isToday) return `Today, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** One hour of the day in a chart label: "3 pm to 4 pm". */
export function hourSpan(h: number): string {
  return `${hourLabel(h)} to ${hourLabel((h + 1) % 24)}`;
}
