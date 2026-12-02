// Home in C2 (the locked mock-up, docs/design/redesign/directions/c2/home.html, stats row D): the top panel
// with the date, the greeting, today's line and the hotkey over the dither band, and stats row D under it;
// then Words per day (header and dots only) beside Recent meetings; then Recent dictations, grouped by day.
// Click a dictation to copy it; Fix a word and Delete show on hover. Wording and figures: src/lib/home.ts.
import { useCallback, useEffect, useId, useState } from "react";
import type { Stats, TranscriptionRow } from "../lib/types";
import type { MeetingRow } from "../lib/meetingTypes";
import { historyRecent, mainReady, onHistoryChanged, statsGet, subscribe } from "../lib/api";
import { meetingList, onMeetingEvent, onNoteEvent } from "../lib/meetings";
import { whenActiveMeetingChanges } from "../lib/activeMeeting";
import { durationLabel } from "../lib/meetingText";
import { chartDay, formatNumber, retentionLabel } from "../lib/format";
import { greeting, hourParts, longDate, meetingWhen, savedContext, savedCountParts, savedPerDay, todayLine } from "../lib/home";
import { otherPeople } from "../lib/people";
import { useDayGroups, useNewIds, useTranscriptActions } from "../lib/useTranscriptActions";
import { useConstants } from "../lib/useConstants";
import { Panel, PanelBody, PanelTotal } from "../components/Panel";
import { StatsRow, type StatPart } from "../components/StatsRow";
import { CountUp } from "../components/CountUp";
import { FitSparkline } from "../components/Sparkline";
import { DotChart } from "../components/DotChart";
import { DitherBand } from "../components/DitherBand";
import { homeGlow } from "../lib/dither";
import { Avatars, ListRow, RowList } from "../components/ListRow";
import { LinkButton } from "../components/Button";
import { Chip, KeyChord, dictationKeys } from "../components/Chip";
import { ChordKeys, EmptyState } from "../components/Empty";
import { TranscriptCard } from "../components/TranscriptCard";
import { CircleAlert, FileText, Mic, Pause, Sparkles, Users } from "../components/Icon";
import { showOnMeetings } from "../lib/meetingNav";

/** The mock-up shows six dictations and four meetings. */
const RECENT_DICTATIONS = 6;
const RECENT_MEETINGS = 4;

// Kept across visits (this app session), so a revisit paints at once.
let lastStats: Stats | null = null;
let lastRows: TranscriptionRow[] | null = null;
let lastMeetings: MeetingRow[] | null = null;

/** Time saved as the stats row's parts ("9h 42m"), counting up during the load-in. */
function savedCounting(ms: number): StatPart[] {
  const count = savedCountParts(ms);
  return count.parts.map((p) => ({ unit: p.unit, value: <CountUp to={count.to} format={p.format} /> }));
}

function EmptyRecent({ kept, isMac }: { kept: string; isMac: boolean }) {
  return (
    <EmptyState
      plain
      art={<ChordKeys />}
      title="Hold, speak, let go"
      note={`Your dictations show up here for ${kept}. Click one to copy it again.`}
    >
      {isMac
        ? "Hold the fn and Control keys while you talk. When you let go, Wren types it where your cursor is. Double-tap them for hands-free."
        : "Hold the left Ctrl and Windows keys while you talk. When you let go, Wren types it where your cursor is. Double-tap them for hands-free."}
    </EmptyState>
  );
}

function MeetingState({ m }: { m: MeetingRow }) {
  if (m.status === "recording")
    return (
      <Chip tone="danger" icon={<Mic size={13} strokeWidth={1.5} aria-hidden="true" />}>
        Recording
      </Chip>
    );
  if (m.status === "paused")
    return (
      <Chip tone="soft" icon={<Pause size={13} strokeWidth={1.5} aria-hidden="true" />}>
        Paused
      </Chip>
    );
  if (m.status === "interrupted")
    return (
      <Chip tone="warn" icon={<CircleAlert size={13} strokeWidth={1.5} aria-hidden="true" />}>
        Interrupted
      </Chip>
    );
  return m.hasNotes ? (
    <Chip className="home-notes" icon={<Sparkles size={13} strokeWidth={1.5} aria-hidden="true" />}>
      Enhanced notes ready
    </Chip>
  ) : (
    <Chip icon={<FileText size={13} strokeWidth={1.5} aria-hidden="true" />}>Transcript only</Chip>
  );
}

export default function Home({
  typingWpm: typingWpmSetting,
  userName = "",
  onOpenHistory,
  onOpenMeetings,
}: {
  typingWpm?: number;
  /** The name the user set in Settings ("" on a fresh profile: no name is assumed). */
  userName?: string;
  onOpenHistory: () => void;
  onOpenMeetings: () => void;
}) {
  const constants = useConstants();
  const isMac = constants.platform === "macos";
  const typingWpm = typingWpmSetting ?? constants.typingWpmDefault;
  const kept = retentionLabel(constants.retentionHours);
  const [stats, setStats] = useState<Stats | null>(lastStats);
  const [rows, setRows] = useState<TranscriptionRow[] | null>(lastRows);
  const [meetings, setMeetings] = useState<MeetingRow[] | null>(lastMeetings);
  const [now, setNow] = useState(() => Date.now());
  const { onCopy, onDelete, onFix } = useTranscriptActions(setRows);
  const greetingId = useId();

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([statsGet().catch(() => null), historyRecent(RECENT_DICTATIONS).catch(() => [])]);
    if (s) setStats(s);
    setRows(r);
    setNow(Date.now());
  }, []);

  const loadMeetings = useCallback(async () => {
    // One list read: each row says whether it has Enhanced notes (`hasNotes`), so the window never waits
    // on a full read of every recent meeting before it shows.
    const list = await meetingList().catch(() => null);
    if (list) setMeetings(list.slice(0, RECENT_MEETINGS));
  }, []);

  useEffect(() => {
    if (stats) lastStats = stats;
  }, [stats]);
  useEffect(() => {
    if (rows) lastRows = rows;
  }, [rows]);
  useEffect(() => {
    if (meetings) lastMeetings = meetings;
  }, [meetings]);

  useEffect(() => {
    // Painted with the stats, the dictations and the meetings: the window can show and the load-in play.
    void Promise.all([load(), loadMeetings()]).finally(() => requestAnimationFrame(() => requestAnimationFrame(mainReady)));
    const unlisten = subscribe([
      onHistoryChanged(() => void load()),
      // Status ticks every second while recording: reload only when a meeting starts, pauses, resumes or ends.
      onMeetingEvent(whenActiveMeetingChanges(() => void loadMeetings())),
      onMeetingEvent((e) => {
        if (e.kind === "title" || e.kind === "participants") void loadMeetings();
      }),
      onNoteEvent((e) => {
        if (e.event === "done") void loadMeetings();
      }),
    ]);
    const onFocus = () => {
      void load();
      void loadMeetings();
    };
    window.addEventListener("focus", onFocus);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      unlisten();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(tick);
    };
  }, [load, loadMeetings]);

  const newIds = useNewIds(rows, "home");
  const groups = useDayGroups(rows, now);

  const openMeeting = (id: string | null) => {
    showOnMeetings(id);
    onOpenMeetings();
  };

  const today = new Date(now);
  const daily = stats?.daily ?? [];
  const words = daily.map((d) => d.words);
  const total30 = words.reduce((n, w) => n + w, 0);
  const lastDay = words.length - 1;
  const fresh = stats !== null && stats.dictationsAll === 0;

  return (
    <div className="page page--home">
      <section className="panel home-top" aria-labelledby={greetingId}>
        <DitherBand className="home-top__band" glow={homeGlow}>
          <div className="home-top__text">
            <p className="home-top__date">{longDate(today)}</p>
            <h1 className="home-top__title" id={greetingId}>
              {greeting(today.getHours(), userName)}
            </h1>
            <p className="home-top__sub">
              {todayLine(stats, typingWpm).map((p, i) =>
                p.strong ? (
                  <b key={i}>{p.text}</b>
                ) : (
                  <span key={i} className={p.keep ? "home-top__keep" : undefined}>
                    {p.text}
                  </span>
                ),
              )}
            </p>
          </div>
          <div className="home-hotkey">
            <span>Hold</span>
            <KeyChord keys={dictationKeys(isMac)} />
            <span>to dictate</span>
          </div>
        </DitherBand>
        <StatsRow
          className={stats ? "" : "is-loading"}
          lead={{
            label: "Time saved",
            value: stats ? savedCounting(stats.timeSavedMsAll) : [{ value: "–" }],
            context: stats ? savedContext(stats) : "",
            viz: stats && !fresh ? <FitSparkline values={savedPerDay(stats, typingWpm, 30)} label={(days) => `Minutes saved per day, last ${days} days`} /> : undefined,
          }}
          items={[
            { label: "Speed", value: stats?.wpmAll != null ? [{ value: <CountUp to={Math.round(stats.wpmAll)} />, unit: "wpm" }] : [{ value: "–" }] },
            { label: "Day streak", value: stats ? [{ value: <CountUp to={stats.streakDays} />, unit: stats.streakDays === 1 ? "day" : "days" }] : [{ value: "–" }] },
            { label: "Busiest hour", value: hourParts(stats?.busiestHour ?? null) },
          ]}
        />
      </section>

      <div className="home-row">
        <Panel
          className="home-chart"
          title="Words per day"
          note="Last 30 days"
          aside={stats ? <PanelTotal value={<CountUp to={total30} format={formatNumber} />} unit={total30 === 1 ? "word" : "words"} /> : undefined}
        >
          <PanelBody className="home-chart__body">
            {stats ? (
              <DotChart
                values={words}
                maxDot={5}
                dayGap={6}
                label={(i) => chartDay(daily[i].date, i === lastDay)}
                ariaLabel={`Words per day, last 30 days. Today ${formatNumber(words[lastDay] ?? 0)} words, ${formatNumber(total30)} in total.`}
                emptyText="Your words per day show here after your first dictation."
              />
            ) : (
              <div className="home-chart__wait" aria-hidden="true" />
            )}
          </PanelBody>
        </Panel>

        <Panel className="home-meetings" title="Recent meetings" aside={<LinkButton onClick={() => openMeeting(null)}>All meetings</LinkButton>}>
          {meetings && meetings.length === 0 ? (
            <EmptyState plain icon={<Users size={20} strokeWidth={1.6} />} title="No meetings yet">
              Join a Teams call, then start meeting notes in Meetings. Wren writes down who said what.
            </EmptyState>
          ) : (
            <PanelBody flush>
              <RowList label="Recent meetings">
                {(meetings ?? []).map((m) => (
                  <ListRow
                    key={m.id}
                    title={m.title}
                    titleAside={<Avatars names={otherPeople(m.participants, userName)} />}
                    meta={
                      m.status === "recording" || m.status === "paused"
                        ? [meetingWhen(m.startedAtUtc, now)]
                        : [meetingWhen(m.startedAtUtc, now), durationLabel(m.durationMs)]
                    }
                    metaAside={<MeetingState m={m} />}
                    hint={m.preview ?? undefined}
                    onClick={() => openMeeting(m.id)}
                  />
                ))}
              </RowList>
            </PanelBody>
          )}
        </Panel>
      </div>

      <Panel
        className="home-dictations"
        title="Recent dictations"
        note={rows && rows.length > 0 ? "Click one to copy it" : undefined}
        aside={<LinkButton onClick={onOpenHistory}>Open History</LinkButton>}
      >
        {rows === null ? null : rows.length === 0 ? (
          <EmptyRecent kept={kept} isMac={isMac} />
        ) : (
          <PanelBody flush>
            {groups.map((g) => (
              <div className="home-day" key={g.label}>
                <p className="day__label home-day__label">{g.label}</p>
                <RowList>
                  {g.rows.map((r) => (
                    <TranscriptCard key={r.id} row={r} now={now} onCopy={onCopy} onDelete={onDelete} onFix={onFix} isNew={newIds.has(r.id)} />
                  ))}
                </RowList>
              </div>
            ))}
          </PanelBody>
        )}
      </Panel>
    </div>
  );
}
