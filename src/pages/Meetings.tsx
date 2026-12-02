// Meetings: the button that starts one, then every past meeting in one panel, grouped by day; opening a row
// shows the meeting view (My notes / Transcript / Enhanced). Spec: docs/superpowers/specs/2026-11-24-meetings-design.md §6.
// C2 look (ticket 07): the shared page header, panel and list rows; each row reads like an agenda line
// (time and length on the left, the title and Claude's one-line summary, then who was there).
import { useCallback, useEffect, useMemo, useState } from "react";
import { subscribe } from "../lib/api";
import { dayLabel } from "../lib/format";
import { useConstants } from "../lib/useConstants";
import {
  errorText,
  meetingActive,
  meetingList,
  meetingStart,
  onMeetingEvent,
  openSystemAudioSettings,
  systemAudioPermission,
  type ActiveMeeting,
  type MeetingRow,
} from "../lib/meetings";
import { durationLabel } from "../lib/meetingText";
import { otherPeople } from "../lib/people";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { EmptyState, LoadError } from "../components/Empty";
import { Avatars, RowList } from "../components/ListRow";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { useToast } from "../components/Toast";
import { FIX_PERMISSIONS_HINT, FixPermissionsButton } from "../components/FixPermissions";
import { AudioLines, CircleAlert, NotebookPen, Sparkles, Users } from "../components/Icon";
import MeetingView from "./meeting/MeetingView";

/** The meeting left open when the user switched pages: reopened on return. */
let lastOpen: string | null = null;

/** What Meetings shows next time it opens: this meeting, or the list for null (Home's Recent meetings). */
export function showOnMeetings(id: string | null): void {
  lastOpen = id;
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function StatusChip({ m, active }: { m: MeetingRow; active: ActiveMeeting | null }) {
  if (active?.id === m.id) {
    return active.status === "paused" ? (
      <Chip tone="soft" className="meeting-chip">
        Paused
      </Chip>
    ) : (
      <Chip tone="danger" className="meeting-chip meeting-chip--rec" icon={<span className="rec-dot" aria-hidden="true" />}>
        Recording
      </Chip>
    );
  }
  if (m.status === "interrupted") {
    return (
      <Chip tone="warn" className="meeting-chip" title="Wren stopped before the meeting ended. What was transcribed is kept.">
        Interrupted
      </Chip>
    );
  }
  return null;
}

function MeetingItem({ m, me, active, onOpen }: { m: MeetingRow; me: string; active: ActiveMeeting | null; onOpen: () => void }) {
  const live = active?.id === m.id;
  const people = otherPeople(m.participants, me);
  // Live: how long so far ("12 min"), never a clock-like "12:02" that could pass for a second start time.
  const length = live ? durationLabel(active.elapsedMs) : m.status !== "recording" && m.status !== "paused" ? durationLabel(m.durationMs) : "";
  return (
    <button type="button" className={`row meeting-card ${live ? "is-live" : ""}`} onClick={onOpen}>
      <span className="meeting-card__when num">
        <span className="meeting-card__time">{timeOf(m.startedAtUtc)}</span>
        {length && <span className="meeting-card__length">{length}</span>}
      </span>
      <span className="row__body">
        <span className="row__top">
          <span className="row__title">{m.title}</span>
          <StatusChip m={m} active={active} />
        </span>
        {m.preview && <span className="meeting-card__preview">{m.preview}</span>}
      </span>
      {people.length > 0 && (
        <span className="row__trail">
          <Avatars names={people} />
        </span>
      )}
    </button>
  );
}

function SystemAudioCard({ onFixed }: { onFixed: () => void }) {
  return (
    <div className="perm-card" role="status">
      <span className="perm-card__icon" aria-hidden="true">
        <CircleAlert size={16} strokeWidth={2} />
      </span>
      <p className="perm-card__text">
        <strong>Allow Wren to hear your meetings.</strong> macOS needs the System Audio Recording permission so Wren can transcribe
        what others say in Teams. {FIX_PERMISSIONS_HINT}
      </p>
      <div className="perm-card__actions">
        <Button size="sm" variant="primary" onClick={() => void openSystemAudioSettings()}>
          Open System Settings
        </Button>
        <FixPermissionsButton onDone={onFixed} />
      </div>
    </div>
  );
}

/** Shown only if the list takes a moment (it fades in after a short delay, so a quick load never flashes it). */
function ListSkeleton() {
  return (
    <div className="meetings-skeleton" aria-busy="true" aria-label="Loading meetings">
      <Panel label="Loading meetings" className="meetings-list">
        <div className="meetings-skeleton__day" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="meetings-skeleton__row" aria-hidden="true">
            <span className="sk sk--time" />
            <span className="meetings-skeleton__lines">
              <span className="sk sk--title" />
              <span className="sk sk--text" />
            </span>
          </div>
        ))}
      </Panel>
    </div>
  );
}

/** What a meeting gives you, for someone who hasn't recorded one yet. */
function NoMeetings() {
  return (
    <EmptyState
      icon={<Users size={20} strokeWidth={1.75} />}
      title="No meetings yet"
      note="The audio is kept for 24 hours after a meeting ends. Transcripts and notes stay until you delete them."
      action={
        <ul className="meetings-empty__what" aria-label="Each meeting gives you">
          <li className="meetings-empty__item">
            <AudioLines size={14} strokeWidth={1.75} aria-hidden="true" /> Transcript with who said what
          </li>
          <li className="meetings-empty__item">
            <NotebookPen size={14} strokeWidth={1.75} aria-hidden="true" /> Your own notes
          </li>
          <li className="meetings-empty__item">
            <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /> Clear notes from Claude
          </li>
        </ul>
      }
    >
      Join your Teams call, then press <strong>Start meeting notes</strong>. Wren transcribes both sides live and writes up the notes
      when you stop.
    </EmptyState>
  );
}

function MeetingList({ userName, onOpen }: { userName: string; onOpen: (id: string) => void }) {
  const toast = useToast();
  const constants = useConstants();
  const [rows, setRows] = useState<MeetingRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<ActiveMeeting | null>(null);
  const [starting, setStarting] = useState(false);
  const [perm, setPerm] = useState<string>("granted");
  const [ready, setReady] = useState(false);

  const load = useCallback(() => {
    void Promise.all([
      meetingList().then(
        (r) => {
          setFailed(false);
          setRows(r);
        },
        // A failed read says so (never a misleading "No meetings yet"); rows already shown stay.
        () => setFailed(true),
      ),
      meetingActive().then(setActive).catch(() => {}),
    ]).then(() => setReady(true));
  }, []);

  useEffect(() => {
    load();
    // Re-check the macOS permission when Wren comes back to the front (after System Settings).
    const checkPerm = () => {
      if (constants.platform === "macos") void systemAudioPermission().then(setPerm).catch(() => {});
    };
    checkPerm();
    window.addEventListener("focus", checkPerm);
    const off = subscribe(
      onMeetingEvent((e) => {
        if (e.kind === "status") {
          setActive(e.active);
          if (!e.active) load();
        } else if (e.kind === "title" || e.kind === "participants") load();
      }),
    );
    return () => {
      off();
      window.removeEventListener("focus", checkPerm);
    };
  }, [load, constants.platform]);

  const groups = useMemo(() => {
    const out: Array<{ label: string; rows: MeetingRow[] }> = [];
    const now = new Date();
    for (const r of rows ?? []) {
      const label = dayLabel(r.startedAtUtc, now);
      const g = out[out.length - 1];
      if (g && g.label === label) g.rows.push(r);
      else out.push({ label, rows: [r] });
    }
    return out;
  }, [rows]);

  async function start() {
    if (active) return onOpen(active.id);
    setStarting(true);
    try {
      const m = await meetingStart();
      onOpen(m.id);
    } catch (e) {
      toast.show(errorText(e), { tone: "danger" });
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="page page--meetings">
      <PageHeader
        title="Meetings"
        description="Live transcripts of your Teams calls with who said what, your own notes, and clear notes written by Claude when the meeting ends."
        actions={
          ready && (
            <Button
              variant="primary"
              className={`meetings-start ${active ? "is-live" : ""}`}
              icon={active ? <AudioLines size={15} strokeWidth={2} /> : <span className="rec-dot" aria-hidden="true" />}
              onClick={() => void start()}
              disabled={starting}
            >
              {active ? "Open current meeting" : starting ? "Starting…" : "Start meeting notes"}
            </Button>
          )
        }
      />
      {constants.platform === "macos" && perm !== "granted" && (
        <SystemAudioCard onFixed={() => void systemAudioPermission().then(setPerm).catch(() => {})} />
      )}
      {rows === null && !failed && <ListSkeleton />}
      {failed && rows === null && <LoadError what="your meetings" onRetry={load} />}
      {rows && rows.length === 0 && <NoMeetings />}
      {groups.length > 0 && (
        <Panel label="All meetings" className="meetings-list">
          {groups.map((g) => (
            <section className="day meetings-day" key={g.label} aria-label={g.label}>
              <h2 className="day__label">{g.label}</h2>
              <RowList>
                {g.rows.map((m) => (
                  <MeetingItem key={m.id} m={m} me={userName} active={active} onOpen={() => onOpen(m.id)} />
                ))}
              </RowList>
            </section>
          ))}
        </Panel>
      )}
    </div>
  );
}

/** `userName` is the meeting name from Settings: the user's own face is left off the list's rows. */
export default function Meetings({ userName = "", onOpenSettings }: { userName?: string; onOpenSettings: () => void }) {
  const [openId, setOpenId] = useState<string | null>(lastOpen);
  const open = useCallback((id: string | null) => {
    lastOpen = id;
    setOpenId(id);
  }, []);
  if (openId) {
    return <MeetingView key={openId} id={openId} onBack={() => open(null)} onOpenSettings={onOpenSettings} />;
  }
  return <MeetingList userName={userName} onOpen={open} />;
}
