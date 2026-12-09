// What the Stats page reads off the stats (ticket 10): this week's days, today's time saved, the speaking
// speed trend and the busiest hour's share. Pure; scripts/unit-tests.mjs loads it straight into Node.
import type { DayPoint } from "./types";
import { computeTimeSavedMs, displayLocale, formatNumber, hourLabel, localDay, plural } from "./format.ts";
import { dayWpm } from "./chart.ts";

/**
 * This week, Monday first, as Rust's store/stats.rs counts "this week": the words of each day so far, 0
 * for the days still to come. `today` is today's place in the week (the last of `daily` is today).
 */
export function weekDays(daily: DayPoint[]): { values: number[]; today: number } {
  if (!daily.length) return { values: Array(7).fill(0), today: -1 };
  const today = (localDay(daily[daily.length - 1].date).getDay() + 6) % 7;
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
 * to 5. The chart labels that starting value and its top one, and its label shows each day's real wpm. `floor` is the
 * starting point, so a reference such as the typing speed goes on the same scale (`typingWpm - floor`).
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

/**
 * The dashed line across the speaking-speed chart: the typing speed when it falls inside the chart, otherwise the
 * all-time average when that does. Its value counts from the trend's floor, like the dots. The all-time line is `bare`:
 * the panel's head has that number and its caption says what the line is, so the plot needs no label.
 */
export function speedReference(
  { dots, floor }: { dots: number[]; floor: number },
  typingWpm: number,
  wpmAll: number | null,
): { value: number; label: string; bare?: boolean } | null {
  const top = Math.max(0, ...dots);
  const inside = (wpm: number) => wpm > floor && wpm - floor <= top;
  if (inside(typingWpm)) return { value: typingWpm - floor, label: `Typing ${typingWpm}` };
  if (wpmAll !== null && inside(wpmAll)) return { value: wpmAll - floor, label: `All time ${Math.round(wpmAll)} wpm`, bare: true };
  return null;
}

/** The labels under a chart of days ending today: every weekday up to a week, else the first, middle and last day. */
export function dayTicks(daily: DayPoint[]): { index: number; text: string }[] {
  const last = daily.length - 1;
  if (last < 0) return [];
  const week = last < 7;
  const indexes = week ? daily.map((_, i) => i) : [0, Math.floor(last / 2), last];
  return indexes.map((index) => ({
    index,
    text:
      index === last
        ? "Today"
        : localDay(daily[index].date).toLocaleDateString(displayLocale(), week ? { weekday: "short" } : { day: "numeric", month: "short" }),
  }));
}

/** The labels under the time-of-day chart, midnight to midnight: the last hour's column ends at the day's other 12 am. */
export const HOUR_TICKS = [...[0, 6, 12, 18].map((index) => ({ index, text: hourLabel(index) })), { index: 23, text: hourLabel(0) }];

/** Words a day over the range, days off included, for the panel's head: "794", "0", or "Under 1" for a word or two a month. */
export function dailyAverage(total: number, days: number): string {
  const avg = days > 0 ? Math.round(total / days) : 0;
  return avg === 0 && total > 0 ? "Under 1" : formatNumber(avg);
}

/** The note beside Words per day: "Last 30 days · 23,820 words on 26 days". `used` is the days with any words. */
export function dailyNote(range: string, total: number, used: number): string {
  return `Last ${range} days · ${total > 0 ? `${plural(total, "word", "words")} on ${plural(used, "day", "days")}` : "no words"}`;
}

/** Keeps the top label's line when a chart has nothing to show, so that two charts side by side stay level. */
const NO_TOP = "\u00a0";

/** A words chart's scale labels: its best value, and 0. */
export function wordsScale(values: number[]): { top: string; base: string } {
  const top = Math.max(0, ...values);
  return { top: top > 0 ? plural(top, "word", "words") : NO_TOP, base: "0" };
}

/** The speaking-speed chart's scale labels: the fastest day, and the floor the dots count from. */
export function speedScale({ wpm, floor }: { wpm: Array<number | null>; floor: number }): { top: string; base: string } {
  const top = Math.max(0, ...wpm.map((v) => v ?? 0));
  return { top: top > 0 ? `${Math.round(top)} wpm` : NO_TOP, base: `${floor} wpm` };
}

/** The busiest hour's share of all the words by hour, in whole percent; 0 with no hour or no words. */
export function hourShare(hourly: number[], hour: number | null): number {
  const total = hourly.reduce((n, v) => n + v, 0);
  return hour === null || total <= 0 ? 0 : Math.round((100 * (hourly[hour] ?? 0)) / total);
}

/** One hour of the day in a chart label: "3 pm to 4 pm". */
export function hourSpan(h: number): string {
  return `${hourLabel(h)} to ${hourLabel((h + 1) % 24)}`;
}
