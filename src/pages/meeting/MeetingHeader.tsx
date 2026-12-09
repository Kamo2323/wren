// Meeting header: back, editable title, recording status + timer, capture note, Pause/Stop or Delete, people.
// C2 look (ticket 07): the open meeting's top panel, with the purple dither band behind it as on Home's
// greeting. People carry the same initials avatars as the transcript, so a name reads the same everywhere.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  errorText,
  meetingDelete,
  meetingPause,
  meetingResume,
  meetingSetAudioSource,
  meetingStop,
  meetingUpdate,
  type ActiveMeeting,
  type MeetingAudioSource,
  type MeetingRow,
} from "../../lib/meetings";
import { dayAndClock } from "../../lib/format";
import { captureHint, captureNote, durationLabel, formatElapsed } from "../../lib/meetingText";
import { Button, IconButton } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { DitherBand } from "../../components/DitherBand";
import { useToast } from "../../components/Toast";
import { meetingGlow } from "../../lib/dither";
import { ChevronLeft, PenLine, Pause, Play, Square, Trash2 } from "../../components/Icon";
import { meetingPeople } from "./speakers";

/** Past this many people the header shows the first few and "+N". */
const PEOPLE_SHOWN = 5;

/** Where the title's last word ends, as --title-end and data-long-title on the header, once it passes the band's dark part.
 *  (Not a class: React would drop it when the header's own classes change.) */
function useTitleEnd(title: string, editing: boolean) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header) return;
    const measure = () => {
      const text = header.querySelector(".mh-title-text");
      const box = header.getBoundingClientRect();
      let end = 0;
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        for (const r of range.getClientRects()) end = Math.max(end, r.right - box.left);
      }
      header.style.setProperty("--title-end", `${Math.round(end)}px`);
      header.toggleAttribute("data-long-title", end > box.width * 0.45);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [title, editing]);
  return ref;
}

/** Elapsed time that keeps ticking between the once-a-second status events. */
function useLiveElapsed(active: ActiveMeeting | null): number {
  const base = useRef({ ms: 0, at: 0 });
  const [, tick] = useState(0);
  useEffect(() => {
    if (active) base.current = { ms: active.elapsedMs, at: performance.now() };
  }, [active]);
  useEffect(() => {
    if (!active || active.status !== "recording") return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [active]);
  if (!active) return 0;
  return active.status === "recording" ? base.current.ms + (performance.now() - base.current.at) : base.current.ms;
}

/** Back to the list: a round button at the start of the header (`.back-link`, as the page checks expect). */
export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <IconButton label="Back to Meetings" className="back-link" onClick={onBack}>
      <ChevronLeft size={17} strokeWidth={1.75} aria-hidden="true" />
    </IconButton>
  );
}

function People({ participants, meName }: { participants: string[]; meName: string }) {
  const people = meetingPeople(participants, meName);
  const cut = people.length > PEOPLE_SHOWN ? PEOPLE_SHOWN - 1 : people.length;
  const rest = people.slice(cut);
  return (
    <ul className="mh-people" aria-label="People">
      {people.slice(0, cut).map((p) => (
        <li key={p.name} className={`mh-person ${p.me ? "mh-person--me" : ""}`}>
          <span className="mh-avatar" aria-hidden="true">
            {p.initials}
          </span>
          {p.name}
        </li>
      ))}
      {rest.length > 0 && (
        <li className="mh-person mh-person--more" title={rest.map((p) => p.name).join(", ")}>
          <span className="sr-only">and {rest.map((p) => p.name).join(", ")}</span>
          <span aria-hidden="true">+{rest.length}</span>
        </li>
      )}
    </ul>
  );
}

export function MeetingHeader({
  meeting,
  active,
  meName,
  onBack,
  onChanged,
  beforeStop,
}: {
  meeting: MeetingRow;
  active: ActiveMeeting | null;
  meName: string;
  onBack: () => void;
  onChanged: (m: MeetingRow) => void;
  /** Saves pending My notes so the automatic notes include them. */
  beforeStop: () => Promise<void>;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(meeting.title);
  const [busy, setBusy] = useState(false);
  const [switchingSource, setSwitchingSource] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const confirmId = useId();
  const elapsed = useLiveElapsed(active);
  const headerRef = useTitleEnd(title, editing);
  useEffect(() => setTitle(meeting.title), [meeting.title]);

  // The delete question closes on Escape (back to the Delete button) or a click anywhere else.
  useEffect(() => {
    if (!confirmDelete) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!confirmRef.current?.contains(t) && !deleteRef.current?.contains(t)) setConfirmDelete(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setConfirmDelete(false);
      deleteRef.current?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [confirmDelete]);

  async function saveTitle() {
    setEditing(false);
    const t = title.trim();
    if (!t || t === meeting.title) return setTitle(meeting.title);
    try {
      await meetingUpdate(meeting.id, { title: t });
      onChanged({ ...meeting, title: t, titleEdited: true });
    } catch (e) {
      setTitle(meeting.title);
      toast.show(errorText(e), { tone: "danger" });
    }
  }

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.show(errorText(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  async function switchAudioSource(source: MeetingAudioSource) {
    setSwitchingSource(true);
    try {
      await meetingSetAudioSource(source);
    } catch (e) {
      toast.show(errorText(e), { tone: "danger" });
    } finally {
      setSwitchingSource(false);
    }
  }

  const paused = active?.status === "paused";
  const when = dayAndClock(meeting.startedAtUtc);

  return (
    <header ref={headerRef} className={`panel mh ${active ? "mh--live" : ""}`}>
      <DitherBand className="mh__band" glow={meetingGlow} />
      <BackButton onBack={onBack} />
      <div className="mh-title-wrap">
        {editing ? (
          <input
            className="mh-title-input"
            value={title}
            autoFocus
            aria-label="Meeting title"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => void saveTitle()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveTitle();
              if (e.key === "Escape") {
                setTitle(meeting.title);
                setEditing(false);
              }
            }}
          />
        ) : (
          <h1 className="mh-title">
            <button type="button" className="mh-title-btn" onClick={() => setEditing(true)} title="Rename this meeting">
              {/* The edited value: a new title shows at once, not after the save returns (a failed save resets it). */}
              <span className="mh-title-text">{title}</span>
              <PenLine size={15} strokeWidth={1.75} aria-hidden="true" className="mh-title-pen" />
            </button>
          </h1>
        )}
      </div>
      <div className="mh-actions">
        {active ? (
          <>
            <Button
              variant="secondary"
              icon={paused ? <Play size={14} strokeWidth={2} /> : <Pause size={14} strokeWidth={2} />}
              disabled={busy}
              onClick={() => void act(paused ? meetingResume : meetingPause)}
            >
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button
              variant="danger"
              icon={<Square size={12} strokeWidth={2.4} />}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await beforeStop().catch(() => {});
                  await meetingStop();
                })
              }
            >
              Stop
            </Button>
          </>
        ) : (
          <>
            <Button
              ref={deleteRef}
              variant="secondary"
              className="mh-delete"
              icon={<Trash2 size={14} strokeWidth={1.75} />}
              aria-expanded={confirmDelete}
              aria-haspopup="dialog"
              onClick={() => setConfirmDelete((v) => !v)}
            >
              Delete
            </Button>
            {confirmDelete && (
              <div className="mh-confirm" ref={confirmRef} role="alertdialog" aria-labelledby={confirmId}>
                <p className="mh-confirm__text" id={confirmId}>
                  Delete this meeting, its transcript and notes?
                </p>
                <div className="mh-confirm__actions">
                  <Button size="sm" variant="quiet" autoFocus onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await meetingDelete(meeting.id);
                        onBack();
                      })
                    }
                  >
                    Delete
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="mh-sub num">
        {active ? (
          <>
            <span className={`mh-status ${paused ? "is-paused" : "is-rec"}`}>
              <span className="rec-dot" aria-hidden="true" />
              {paused ? "Paused" : "Recording"} <span className="mh-timer">{formatElapsed(elapsed)}</span>
            </span>
            <span
              className={`mh-capture ${active.captureMode === "mic_only" ? "mh-capture--warn" : ""}`}
              title={captureHint(active.captureMode)}
            >
              <span className="mh-capture__label">{captureNote(active.captureMode)}</span>
              {active.captureMode === "teams_only" && (
                <button
                  type="button"
                  className="mh-capture__switch"
                  disabled={busy || switchingSource}
                  title="Capture all system audio for this meeting (Zoom, Meet, Slack, Discord, browser calls, and more)"
                  onClick={() => void switchAudioSource("allSound")}
                >
                  All system audio
                </button>
              )}
              {active.captureMode === "all_sound" && active.audioSource === "allSound" && (
                <button
                  type="button"
                  className="mh-capture__switch"
                  disabled={busy || switchingSource}
                  title="Return to Smart mode (isolates Microsoft Teams automatically when active)"
                  onClick={() => void switchAudioSource("smart")}
                >
                  Use Smart
                </button>
              )}
            </span>
            {active.catchingUp && <span className="mh-note mh-note--warn">Catching up…</span>}
          </>
        ) : (
          <span className="mh-when">
            <span>{when}</span>
            {meeting.durationMs > 0 && (
              <>
                <span className="mh-sep" aria-hidden="true">
                  ·
                </span>
                <span>{durationLabel(meeting.durationMs)}</span>
              </>
            )}
            {meeting.status === "interrupted" && <Chip tone="warn">Interrupted</Chip>}
          </span>
        )}
        <People participants={meeting.participants} meName={meName} />
      </div>
    </header>
  );
}
