// Stats in C2 (ticket 10), built from Home's shared parts: the page header, the totals (all time as the lead, then
// this week, today and the day streak small beside it, like Home's stats row D), the Words per day dot chart (last 7
// or 30 days), then the time-of-day and speaking-speed dot charts, side by side or stacked in a small window. Every chart
// is the shared DotChart or Sparkline / DotRow: Home's dots, the scale's two ends, a few quiet labels under them, and a
// label with the value on hover or keyboard focus. The pure parts are in src/lib/statsView.ts.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Stats as StatsData } from "../lib/types";
import { onHistoryChanged, statsGet, subscribe } from "../lib/api";
import { chartDay, formatNumber, formatSavedShort, hourLabel, plural } from "../lib/format";
import {
  dailyAverage,
  dailyNote,
  dayTicks,
  HOUR_TICKS,
  hourShare,
  hourSpan,
  speedReference,
  speedScale,
  speedTrend,
  todaySavedMs,
  weekDays,
  wordsScale,
} from "../lib/statsView";
import { useConstants } from "../lib/useConstants";
import { LoadError } from "../components/Empty";
import { PageHeader } from "../components/PageHeader";
import { Panel, PanelBody, PanelTotal } from "../components/Panel";
import { DotChart } from "../components/DotChart";
import { DotRow, Sparkline } from "../components/Sparkline";
import { Tabs } from "../components/Tabs";

type Range = "7" | "30";

/** The most values either lower chart has (30 days, 24 hours): side by side they share a dot size, so their rows are level. */
const LOWER_VALUES = 30;

const wordsUnit = (n: number) => (n === 1 ? "word" : "words");

/** One small total: its label, its number, and a line under them with its dots or bars and a few words. */
function Total({ label, value, unit, context }: { label: ReactNode; value: number; unit: string; context: ReactNode }) {
  return (
    <div className="stats-total">
      <span className="stats-total__label">{label}</span>
      <span className="stats-total__value num">
        {formatNumber(value)} <span className="stats-total__unit">{unit}</span>
      </span>
      <span className="stats-total__ctx">{context}</span>
    </div>
  );
}

function Totals({ s, typingWpm }: { s: StatsData; typingWpm: number }) {
  const week = weekDays(s.daily);
  // The streak as round dots, a week to a line: 9 days lights 9 of 14. Three lines at most (all lit from 21 days).
  const streakDots = Math.min(21, Math.max(7, Math.ceil(s.streakDays / 7) * 7));

  return (
    <Panel label="Totals">
      <div className="stats-totals" role="group" aria-label="Words dictated">
        <div className={`stats-lead ${s.wordsAll >= 1_000_000 ? "is-long" : ""}`}>
          <span className="stats-lead__value num">{formatNumber(s.wordsAll)}</span>
          <span className="stats-lead__text">
            <span className="stats-total__label">All-time {wordsUnit(s.wordsAll)}</span>
            {s.dictationsAll > 0 ? (
              <span className="stats-lead__ctx">
                <span>{plural(s.dictationsAll, "dictation", "dictations")}</span> <span>{formatSavedShort(s.timeSavedMsAll)} saved</span>
              </span>
            ) : (
              <span className="stats-lead__ctx">
                <span>Starts with your first dictation</span>
              </span>
            )}
          </span>
        </div>
        <div className="stats-minor">
          <Total
            label={
              <>
                This week <span className="stats-total__since">since Monday</span>
              </>
            }
            value={s.wordsWeek}
            unit={wordsUnit(s.wordsWeek)}
            context={
              <>
                <Sparkline values={week.values} hi={week.today} todo={6 - week.today} size="lg" className="stats-week" label="Words per day this week, Monday to Sunday" />
                {s.wordsWeek > 0 ? `${formatSavedShort(s.timeSavedMsWeek)} saved` : "Nothing yet"}
              </>
            }
          />
          <Total
            label="Today"
            value={s.wordsToday}
            unit={wordsUnit(s.wordsToday)}
            context={s.wordsToday > 0 ? `${formatSavedShort(todaySavedMs(s.daily, typingWpm))} saved` : "Nothing yet"}
          />
          <Total
            label="Day streak"
            value={s.streakDays}
            unit={s.streakDays === 1 ? "day" : "days"}
            context={
              <>
                <DotRow
                  total={streakDots}
                  on={s.streakDays}
                  label={`Day streak: ${s.streakDays} ${s.streakDays === 1 ? "day" : "days"}`}
                  className={s.wordsToday === 0 ? "stats-streak--idle" : ""}
                />
                {s.wordsToday === 0 && (s.streakDays > 0 ? "Keep it going" : "Start one today")}
              </>
            }
          />
        </div>
      </div>
    </Panel>
  );
}

function DailyChart({ s, range, onRange }: { s: StatsData; range: Range; onRange: (r: Range) => void }) {
  const days = s.daily.slice(-Number(range));
  const values = days.map((d) => d.words);
  const last = days.length - 1;
  const total = values.reduce((a, b) => a + b, 0);
  const active = values.filter((v) => v > 0).length;
  const avg = days.length ? Math.round(total / days.length) : 0;
  const today = last >= 0 ? `Today ${plural(values[last], "word", "words")}.` : "";

  return (
    <Panel
      title="Words per day"
      note={dailyNote(range, total, active)}
      className="stats-chart stats-chart--daily"
      aside={
        <div className="stats-head-aside">
          <Tabs<Range>
            items={[
              { id: "7", label: "7 days" },
              { id: "30", label: "30 days" },
            ]}
            value={range}
            onChange={onRange}
            label="Date range"
            idPrefix="stats-range"
          />
          <PanelTotal value={dailyAverage(total, days.length)} unit="a day" />
        </div>
      }
    >
      <PanelBody className="stats-chart__body">
        <div className="stats-plot stats-plot--daily" role="tabpanel" id={`stats-range-panel-${range}`} aria-labelledby={`stats-range-tab-${range}`}>
          <DotChart
            values={values}
            label={(i) => chartDay(days[i].date, i === last)}
            ariaLabel={
              total > 0
                ? `Words per day, last ${range} days: ${formatNumber(total)} in total, ${dailyAverage(total, days.length)} a day on average, ${active} of ${days.length} days used. ${today}`
                : `Words per day, last ${range} days: none yet.`
            }
            emptyText={s.wordsAll > 0 ? `Nothing dictated in the last ${range} days.` : "Your words per day show here after your first dictation."}
            reference={avg > 0 ? { value: avg, label: `Average ${dailyAverage(total, days.length)}` } : null}
            homeDots
            scale={wordsScale(values)}
            ticks={dayTicks(days)}
            className="stats-dots--daily"
          />
        </div>
      </PanelBody>
    </Panel>
  );
}

function HourChart({ s }: { s: StatsData }) {
  const busiest = s.busiestHour;
  const share = hourShare(s.hourly, busiest);

  return (
    <Panel
      title="Time of day"
      note="Last 30 days"
      className="stats-chart stats-chart--hour"
      aside={busiest != null ? <PanelTotal value={hourLabel(busiest)} unit="busiest" /> : undefined}
    >
      <PanelBody className="stats-chart__body">
        <div className="stats-plot">
          <DotChart
            values={s.hourly}
            highlight={busiest}
            label={hourSpan}
            step="hour"
            homeDots
            peers={LOWER_VALUES}
            scale={wordsScale(s.hourly)}
            ticks={HOUR_TICKS}
            ariaLabel={busiest != null ? `Words by hour of day, last 30 days. Busiest from ${hourSpan(busiest)}, ${share}% of your words.` : "Words by hour of day: none yet."}
            emptyText="Your busiest hour shows here."
            className="stats-dots--hour"
          />
        </div>
        {busiest != null && share > 0 && (
          <p className="stats-chart__foot">
            <span className="num">{share}%</span> of your words come between {hourSpan(busiest).replace(" to ", " and ")}.
          </p>
        )}
      </PanelBody>
    </Panel>
  );
}

function SpeedChart({ s, range, typingWpm }: { s: StatsData; range: Range; typingWpm: number }) {
  const days = s.daily.slice(-Number(range));
  const trend = speedTrend(days);
  const { wpm, dots } = trend;
  const last = days.length - 1;
  const spoken = wpm.filter((v): v is number => v != null).map(Math.round);
  const avg = s.wpmAll != null ? Math.round(s.wpmAll) : null;
  const factor = avg != null && typingWpm > 0 ? avg / typingWpm : null;
  const compare =
    factor == null
      ? null
      : factor > 1.05
        ? `${factor.toFixed(1)}× your typing speed of ${typingWpm}`
        : factor < 0.95
          ? `slower than your typing speed of ${typingWpm}`
          : `about your typing speed of ${typingWpm}`;
  const low = Math.min(...spoken);
  const high = Math.max(...spoken);
  const reference = speedReference(trend, typingWpm, s.wpmAll);

  return (
    <Panel
      title="Speaking speed"
      note={`Last ${range} days`}
      className="stats-chart stats-chart--speed"
      aside={avg != null ? <PanelTotal value={avg} unit="wpm all time" /> : undefined}
    >
      <PanelBody className="stats-chart__body">
        <div className="stats-plot">
          <DotChart
            values={dots}
            highlight={wpm[last] != null ? last : null}
            label={(i) => chartDay(days[i].date, i === last)}
            valueText={(i) => (wpm[i] != null ? `${Math.round(wpm[i]!)} wpm` : "Nothing spoken")}
            ariaLabel={
              spoken.length
                ? `Speaking speed per day, last ${range} days, from ${low} to ${high} words a minute. Your typing speed is ${typingWpm}.`
                : "Speaking speed per day: none yet."
            }
            emptyText="Your speaking speed shows here."
            reference={reference}
            homeDots
            peers={LOWER_VALUES}
            scale={speedScale(trend)}
            ticks={dayTicks(days)}
            className="stats-dots--speed"
          />
        </div>
        {spoken.length > 0 && (
          <p className="stats-chart__foot">
            {low === high ? low : `${low} to ${high}`} wpm.{compare && ` ${reference?.bare ? "The line is all time" : "All time"}, ${compare}.`}
          </p>
        )}
      </PanelBody>
    </Panel>
  );
}

let lastStats: StatsData | null = null;

export default function Stats({ typingWpm: typingWpmSetting }: { typingWpm?: number }) {
  const constants = useConstants();
  const typingWpm = typingWpmSetting ?? constants.typingWpmDefault;
  const [s, setS] = useState<StatsData | null>(lastStats);
  const [range, setRange] = useState<Range>("30");
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await statsGet();
      lastStats = next;
      setS(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const unlisten = subscribe(onHistoryChanged(() => void load()));
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      unlisten();
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  return (
    <div className="page page--stats">
      <PageHeader title="Stats" description="Your activity totals stay here after individual dictations are deleted." />

      {!s && failed && <LoadError what="your stats" onRetry={() => void load()} />}
      {s && (
        <>
          <Totals s={s} typingWpm={typingWpm} />
          <DailyChart s={s} range={range} onRange={setRange} />
          <div className="stats-lower">
            <HourChart s={s} />
            <SpeedChart s={s} range={range} typingWpm={typingWpm} />
          </div>
          <p className="stats-foot">
            Time saved = words ÷ your typing speed ({typingWpm} wpm, set in Settings), minus the time spent speaking. Speed =
            words ÷ minutes spoken.
          </p>
        </>
      )}
    </div>
  );
}
