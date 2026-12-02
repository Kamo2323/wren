// Stats in C2 (ticket 10), built from Home's shared parts: the page header, the totals (all time, this week,
// today) as A-style stat tiles, the Words per day dot chart (last 7 or 30 days), then the time-of-day and
// speaking-speed dot charts side by side. Every chart is the shared DotChart or Sparkline / DotRow: no axes,
// a label on hover or keyboard focus. The pure parts are in src/lib/statsView.ts.
import { useCallback, useEffect, useState } from "react";
import type { Stats as StatsData } from "../lib/types";
import { onHistoryChanged, statsGet, subscribe } from "../lib/api";
import { formatNumber, formatSavedShort, hourLabel } from "../lib/format";
import { chartDay, hourShare, hourSpan, speedTrend, todaySavedMs, weekDays } from "../lib/statsView";
import { useConstants } from "../lib/useConstants";
import { LoadError } from "../components/Empty";
import { PageHeader } from "../components/PageHeader";
import { Panel, PanelBody, PanelTotal } from "../components/Panel";
import { StatTile, StatTiles } from "../components/StatsRow";
import { DotChart } from "../components/DotChart";
import { DotRow, Sparkline } from "../components/Sparkline";
import { Tabs } from "../components/Tabs";

type Range = "7" | "30";

const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const words = (n: number) => [{ value: formatNumber(n), unit: n === 1 ? "word" : "words" }];

function Totals({ s, typingWpm }: { s: StatsData; typingWpm: number }) {
  const week = weekDays(s.daily);
  const savedToday = todaySavedMs(s.daily, typingWpm);
  // The streak as round dots, a week to a line: 9 days lights 9 of 14. Three lines at most (all lit from
  // 21 days), so the dots stay inside the tile's 24 px.
  const streakDots = Math.min(21, Math.max(7, Math.ceil(s.streakDays / 7) * 7));
  const streak = `${formatNumber(s.streakDays)}-day streak`;

  return (
    <Panel label="Totals" className="stats-totals">
      <StatTiles label="Words dictated">
        <StatTile
          label="All time"
          value={words(s.wordsAll)}
          context={
            s.dictationsAll > 0
              ? `${plural(s.dictationsAll, "dictation", "dictations")} · ${formatSavedShort(s.timeSavedMsAll)} saved`
              : "Starts with your first dictation"
          }
        />
        <StatTile
          label="This week"
          value={words(s.wordsWeek)}
          viz={<Sparkline values={week.values} hi={week.today} className="stats-week" label="Words per day this week, Monday to Sunday" />}
          context={s.wordsWeek > 0 ? `Since Monday · ${formatSavedShort(s.timeSavedMsWeek)} saved` : "Since Monday"}
        />
        <StatTile
          label="Today"
          value={words(s.wordsToday)}
          viz={<DotRow total={streakDots} on={s.streakDays} label={`Day streak: ${s.streakDays} ${s.streakDays === 1 ? "day" : "days"}`} />}
          context={
            s.wordsToday > 0
              ? `${formatSavedShort(savedToday)} saved · ${streak}`
              : s.streakDays > 0
                ? `${streak}, keep it going`
                : "Start a streak today"
          }
        />
      </StatTiles>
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
      note={`Last ${range} days`}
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
          <PanelTotal value={formatNumber(total)} unit={total === 1 ? "word" : "words"} />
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
                ? `Words per day, last ${range} days: ${formatNumber(total)} in total, ${formatNumber(avg)} a day on average, ${active} of ${days.length} days used. ${today}`
                : `Words per day, last ${range} days: none yet.`
            }
            emptyText="Your words per day show here after your first dictation."
            reference={avg > 0 ? { value: avg, label: "Average" } : null}
            className="stats-dots--daily"
          />
        </div>
        {avg > 0 && (
          <p className="stats-chart__foot">
            <span className="num">{formatNumber(avg)}</span> words a day on average. You dictated on{" "}
            <span className="num">{active}</span> of the last {days.length} days.
          </p>
        )}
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
  const { wpm, dots, floor } = speedTrend(days);
  const last = days.length - 1;
  const spoken = wpm.filter((v): v is number => v != null).map(Math.round);
  const avg = s.wpmAll != null ? Math.round(s.wpmAll) : null;
  const factor = avg != null && typingWpm > 0 ? avg / typingWpm : null;
  const compare =
    factor == null
      ? null
      : factor > 1.05
        ? `On average ${factor.toFixed(1)}× your typing speed of ${typingWpm} wpm.`
        : factor < 0.95
          ? `On average slower than your typing speed of ${typingWpm} wpm.`
          : `On average about your typing speed of ${typingWpm} wpm.`;

  return (
    <Panel
      title="Speaking speed"
      note={`Last ${range} days`}
      className="stats-chart stats-chart--speed"
      aside={avg != null ? <PanelTotal value={avg} unit="wpm" /> : undefined}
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
                ? `Speaking speed per day, last ${range} days, from ${Math.min(...spoken)} to ${Math.max(...spoken)} words a minute. Your typing speed is ${typingWpm}.`
                : "Speaking speed per day: none yet."
            }
            emptyText="Your speaking speed shows here."
            // The dots count from a floor (speedTrend), so typing speed goes on the same scale. It's drawn only
            // when it falls inside the chart; the line under the chart always says how the two compare.
            reference={spoken.length ? { value: typingWpm - floor, label: `Typing ${typingWpm}` } : null}
            className="stats-dots--speed"
          />
        </div>
        {compare && spoken.length > 0 && <p className="stats-chart__foot">{compare}</p>}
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
