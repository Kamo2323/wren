// Settings in C2: a page header, a section index (sticky beside the panels at full width, two
// even rows of four above them in the 960 window) and 8 logical sections: General, Microphone,
// Dictation, Speech engine, Learning, AI features (optional), Meeting notes, and History & Updates.
// Other dictation apps appears only when a conflicting app is actually running.
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { DictationShortcut, EngineStatus, MeetingAudioSource, Settings as SettingsData, UpdateStatus, WatcherStatus } from "../lib/types";
import { toSettingsTheme, type ThemeChoice } from "../lib/theme";
import {
  appVersion,
  audioDevices,
  engineRestart,
  getSettings,
  historyDeleteAll,
  saveSettings,
  setAudioDevice,
  watcherStatus,
} from "../lib/api";
import {
  CLAUDE_KEY_EVENT,
  claudeKeyRemove,
  claudeKeySave,
  claudeKeyStatus,
  claudeSpendMonth,
  errorText,
  openSystemAudioSettings,
  systemAudioPermission,
} from "../lib/meetings";
import { formatBytes, formatNumber, joinNames, retentionLabel, whenLabel } from "../lib/format";
import { spendLine, type ClaudeSpend } from "../lib/meetingText";
import { currentSection, engineSpecs, withPickerState } from "../lib/settingsPage";
import { defaultDictationShortcut } from "../lib/shortcut";
import { downloadNote, pickerNote, pickerRows, type PickerRow } from "../lib/speechModels";
import type { SpeechModelsState } from "../lib/useSpeechModels";
import { DotProgress } from "../components/DotProgress";
import { useConstants } from "../lib/useConstants";
import { useMicLevel } from "../lib/useMicLevel";
import { LoadError } from "../components/Empty";
import { engineWords } from "../components/Sidebar";
import { Toggle } from "../components/Toggle";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { PageHeader } from "../components/PageHeader";
import { ShortcutPicker } from "../components/ShortcutPicker";
import { useToast } from "../components/Toast";
import { FIX_PERMISSIONS_HINT, FixPermissionsButton } from "../components/FixPermissions";
import {
  Check,
  CircleAlert,
  Download,
  Info,
  Mic,
  Monitor,
  Moon,
  Play,
  RotateCw,
  Sun,
  Trash2,
  TriangleAlert,
  Wrench,
  WrenTile,
  Zap,
} from "../components/Icon";

const SECTIONS: Array<{ id: string; label: string }> = [
  { id: "general", label: "General" },
  { id: "mic", label: "Microphone" },
  { id: "dictation", label: "Dictation" },
  { id: "engine", label: "Speech engine" },
  { id: "learning", label: "Learning" },
  { id: "ai", label: "AI features" },
  { id: "meetings", label: "Meeting notes" },
  { id: "history", label: "History & Updates" },
];

/** Where the index's "you are here" line sits, in px below the top of the page area. */
const READING_LINE = 96;
/** Keys that scroll the page by hand, which hands the index back to the scroll position. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

// ---------------------------------------------------------------- layout pieces

/** One section: a C2 panel whose heading is the section's jump target (`#set-<id>`). */
function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="panel setgroup" aria-labelledby={`set-${id}`}>
      <h2 className="panel__title setgroup__title" id={`set-${id}`} tabIndex={-1}>
        {title}
      </h2>
      <div className="setcard">{children}</div>
    </section>
  );
}

function SetRow({
  id,
  title,
  desc,
  control,
  children,
  htmlFor,
  lead,
}: {
  id?: string;
  title: string;
  desc?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  htmlFor?: string;
  /** A status dot before the title. */
  lead?: ReactNode;
}) {
  return (
    <div className="setrow" id={id} tabIndex={id ? -1 : undefined}>
      <div className="setrow__main">
        <div className="setrow__text">
          {htmlFor ? (
            <label className="setrow__title" htmlFor={htmlFor}>
              {title}
            </label>
          ) : (
            <div className="setrow__title">
              {lead}
              {title}
            </div>
          )}
          {desc && <div className="setrow__desc">{desc}</div>}
        </div>
        {control && <div className="setrow__control">{control}</div>}
      </div>
      {children}
    </div>
  );
}

/** A line of status under a row: quiet for good news and facts, a soft box for problems. */
function Status({ tone, children }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const icon =
    tone === "ok" ? <Check size={14} strokeWidth={2.2} /> : tone === "info" ? <Info size={14} strokeWidth={1.8} /> : <CircleAlert size={14} strokeWidth={1.8} />;
  return (
    <div className={`status status--${tone}`}>
      <span className="status__icon" aria-hidden="true">
        {icon}
      </span>
      <span>{children}</span>
    </div>
  );
}

/** A small dot before a row title. Lavender for good news, amber and red for problems. */
function Dot({ tone }: { tone: string }) {
  return <span className={`dot dot--${tone}`} aria-hidden="true" />;
}

/** Two or three choices in the pill track the theme switch and tabs use. Buttons with aria-pressed, not
 *  tabs: picking one changes a setting, it doesn't show a panel. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  attr,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string; icon?: ReactNode }>;
  onChange: (id: T) => void;
  /** Name of the data attribute each button carries with its id (kept for the page checks). */
  attr: "data-theme-opt" | "data-style-opt" | "data-source-opt";
}) {
  return (
    <div className={`tabs choice ${options.length > 2 ? "choice--wide" : ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`tabs__tab ${value === o.id ? "is-active" : ""}`}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          {...{ [attr]: o.id }}
        >
          {o.icon && <span className="tabs__icon">{o.icon}</span>}
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- section index

/** The section being read, for the index. A section picked in the index stays marked until the page is
 *  scrolled by hand (wheel, touch, scroll keys or the scroll bar). */
function useCurrentSection(rootRef: RefObject<HTMLElement | null>, ready: boolean) {
  const [current, setCurrent] = useState<string>(SECTIONS[0].id);
  const picked = useRef<string | null>(null);
  const measureRef = useRef<() => void>(() => {});

  useEffect(() => {
    const scroller = rootRef.current?.closest<HTMLElement>(".main-scroll");
    if (!ready || !scroller) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top;
      const sections = SECTIONS.map((s) => ({
        id: s.id,
        top: (document.getElementById(`set-${s.id}`)?.closest("section")?.getBoundingClientRect().top ?? Infinity) - top,
      }));
      // Scrolled to the bottom; a page that fits without scrolling is read from the top.
      const atEnd = scroller.scrollTop > 0 && scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 2;
      setCurrent(currentSection(sections, { line: READING_LINE, atEnd, picked: picked.current }) ?? SECTIONS[0].id);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const release = () => {
      if (!picked.current) return;
      picked.current = null;
      schedule();
    };
    const onKey = (e: KeyboardEvent) => SCROLL_KEYS.has(e.key) && release();
    const onDown = (e: MouseEvent) => e.target === scroller && release(); // the scroll bar
    measureRef.current = schedule;
    scroller.addEventListener("scroll", schedule, { passive: true });
    scroller.addEventListener("wheel", release, { passive: true });
    scroller.addEventListener("touchmove", release, { passive: true });
    scroller.addEventListener("keydown", onKey);
    scroller.addEventListener("mousedown", onDown);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      scroller.removeEventListener("wheel", release);
      scroller.removeEventListener("touchmove", release);
      scroller.removeEventListener("keydown", onKey);
      scroller.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", schedule);
    };
  }, [rootRef, ready]);

  const pick = useCallback((id: string) => {
    const indexId = id === "updates" ? "history" : id;
    picked.current = SECTIONS.some((s) => s.id === indexId) ? indexId : null;
    measureRef.current();
  }, []);

  return { current, pick };
}

/** The index's two even rows in a narrow window (four and four). At full width they read as one column. */
const INDEX_ROWS = [SECTIONS.slice(0, 4), SECTIONS.slice(4)];

/** The section index: a column beside the panels, or two rows above them in a narrow window. */
function SectionIndex({ current, onPick }: { current: string; onPick: (id: string) => void }) {
  return (
    <nav className="settings-index" aria-label="Settings sections">
      {INDEX_ROWS.map((row) => (
        <div key={row[0].id} className="settings-index__row">
          {row.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`settings-index__item ${current === s.id ? "is-current" : ""}`}
              aria-current={current === s.id ? "location" : undefined}
              onClick={() => onPick(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- general

function GeneralSection({
  settings,
  update,
  choice,
  onSelectTheme,
  isMac,
  onOpenWelcome,
}: {
  settings: SettingsData;
  update: (patch: Partial<SettingsData>) => Promise<void>;
  choice: ThemeChoice;
  onSelectTheme: (next: ThemeChoice) => void;
  isMac: boolean;
  onOpenWelcome?: () => void;
}) {
  const [name, setName] = useState(settings.meetingName ?? "");
  useEffect(() => setName(settings.meetingName ?? ""), [settings.meetingName]);
  const icon = { size: 14, strokeWidth: 1.5, "aria-hidden": true } as const;

  return (
    <Group id="general" title="General">
      <SetRow
        title="Your name"
        desc="Used to greet you on Home, shown on your own lines in meeting transcripts, and used in meeting notes. Left empty, your lines say “Me”."
        htmlFor="meeting-name"
        control={
          <input
            id="meeting-name"
            className="input setrow__field"
            value={name}
            maxLength={60}
            placeholder="Your name"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              const n = name.trim();
              setName(n);
              if (n !== settings.meetingName) void update({ meetingName: n });
            }}
          />
        }
      />
      <SetRow
        title="Colour theme"
        desc={`Choose Dark, Light, or follow your ${isMac ? "macOS" : "Windows"} theme automatically.`}
        control={
          <Choice<ThemeChoice>
            label="Colour theme"
            value={choice}
            attr="data-theme-opt"
            onChange={onSelectTheme}
            options={[
              { id: "dark", label: "Dark", icon: <Moon {...icon} /> },
              { id: "light", label: "Light", icon: <Sun {...icon} /> },
              { id: "system", label: "System", icon: <Monitor {...icon} /> },
            ]}
          />
        }
      />
      <SetRow
        title="Starfield"
        desc="A small patch of stars behind the Wren logo, at the top of the sidebar."
        control={<Toggle checked={settings.starfield} onChange={(on) => void update({ starfield: on })} label="Starfield" />}
      />
      <SetRow
        title={isMac ? "Start at login" : "Start with Windows"}
        desc={
          isMac
            ? "Open Wren quietly in the menu bar when you sign in to your Mac."
            : "Open Wren quietly in the system tray when you sign in to Windows."
        }
        control={
          <Toggle
            checked={settings.startWithWindows}
            onChange={(v) => void update({ startWithWindows: v })}
            label={isMac ? "Start at login" : "Start with Windows"}
          />
        }
      />
      {onOpenWelcome && (
        <SetRow
          title="Welcome guide"
          desc="Walk through your name, dictation shortcut, microphone, and local speech setup again."
          control={
            <Button size="sm" variant="secondary" icon={<Play size={14} strokeWidth={1.8} />} onClick={onOpenWelcome}>
              Run welcome guide
            </Button>
          }
        />
      )}
    </Group>
  );
}

// ---------------------------------------------------------------- microphone

const METER_DOTS = 28;
const TEST_MS = 15_000;

function MicSection({
  settings,
  update,
  isMac,
}: {
  settings: SettingsData;
  update: (patch: Partial<SettingsData>) => Promise<void>;
  isMac: boolean;
}) {
  const osName = isMac ? "macOS" : "Windows";
  const [devices, setDevices] = useState<string[] | null>(null);
  const [testing, setTesting] = useState(false);
  const toast = useToast();
  const mic = useMicLevel(testing, settings.micDevice);

  useEffect(() => {
    void audioDevices()
      .then(setDevices)
      .catch(() => setDevices([]));
  }, []);

  useEffect(() => {
    if (!testing) return;
    const t = window.setTimeout(() => setTesting(false), TEST_MS);
    return () => window.clearTimeout(t);
  }, [testing]);

  async function pick(value: string) {
    const name = value === "" ? null : value;
    try {
      await setAudioDevice(name);
      await update({ micDevice: name });
    } catch {
      toast.show("Couldn't switch microphone.", { tone: "danger" });
    }
  }

  const list = devices ?? [];
  const missing = settings.micDevice != null && devices != null && !list.includes(settings.micDevice);
  const lit = mic.state === "on" ? Math.round(mic.level * METER_DOTS) : 0;

  return (
    <Group id="mic" title="Microphone">
      <SetRow
        title="Which microphone"
        htmlFor="mic-select"
        desc={missing ? `That microphone isn't plugged in. Wren is using the ${osName} default for now.` : `Wren follows the ${osName} default unless you pick one here.`}
        control={
          <select id="mic-select" className="select" value={settings.micDevice ?? ""} onChange={(e) => void pick(e.target.value)}>
            <option value="">{osName} default</option>
            {missing && <option value={settings.micDevice ?? ""}>{settings.micDevice} (not found)</option>}
            {list.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        }
      >
        <div className="mictest">
          <Button
            size="sm"
            variant={testing ? "primary" : "secondary"}
            icon={<Mic size={14} strokeWidth={1.8} />}
            onClick={() => setTesting((t) => !t)}
            aria-pressed={testing}
          >
            {testing ? "Stop test" : "Test microphone"}
          </Button>
          <div className="mictest__scale">
            <span className="mictest__end" aria-hidden="true">
              Quiet
            </span>
            <div
              className="mictest__meter"
              role="meter"
              aria-label="Microphone level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={mic.state === "on" ? Math.round(mic.level * 100) : 0}
            >
              {Array.from({ length: METER_DOTS }, (_, i) => (
                <span key={i} className={`mictest__dot ${i < lit ? "is-lit" : ""} ${i >= METER_DOTS - 4 ? "is-hot" : ""}`} />
              ))}
            </div>
            <span className="mictest__end" aria-hidden="true">
              Loud
            </span>
          </div>
          <span className="mictest__note">
            <span>
              {mic.state === "error" ? (
                <span className="is-bad">{mic.message}</span>
              ) : mic.state === "on" && mic.fellBack ? (
                <span className="is-bad">
                  Couldn't open “{settings.micDevice}”. Testing “{mic.device ?? `the ${osName} default`}” instead.
                </span>
              ) : mic.state === "on" ? (
                <>
                  Listening to <strong className="mictest__device">{mic.device ?? `the ${osName} default`}</strong>. Say something; the dots should fill.
                </>
              ) : testing ? (
                "Opening the microphone…"
              ) : (
                "Ready to test how loud you are."
              )}
            </span>
          </span>
        </div>
      </SetRow>
      <SetRow
        title="Keep the microphone open"
        desc={`Catches your first word if it gets cut off. ${osName} will show the microphone as in use all the time.`}
        control={<Toggle checked={settings.alwaysOpenMic} onChange={(v) => void update({ alwaysOpenMic: v })} label="Keep the microphone open" />}
      />
    </Group>
  );
}

// ---------------------------------------------------------------- dictation basics

const WPM_MIN = 10;
const WPM_MAX = 200;

function TypingSpeed({ value, fallback, onSave }: { value: number; fallback: number; onSave: (wpm: number) => Promise<void> }) {
  const [text, setText] = useState(String(value));
  const [rejected, setRejected] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setText(String(value)), [value]);

  function commit() {
    const n = Number(text);
    if (!(text !== "" && Number.isInteger(n) && n >= WPM_MIN && n <= WPM_MAX)) {
      if (text !== String(value)) setRejected(true);
      setText(String(value));
      return;
    }
    setRejected(false);
    if (n !== value) void onSave(n);
  }

  return (
    <div className="wpm">
      {rejected && (
        <span id="typing-wpm-error" className="wpm__error" role="alert">
          Use {WPM_MIN} to {WPM_MAX}
        </span>
      )}
      {value !== fallback && (
        <button type="button" className="bare" onClick={() => void onSave(fallback)}>
          Reset to {fallback}
        </button>
      )}
      <div
        className={`wpm__box ${rejected ? "is-invalid" : ""}`}
        onMouseDown={(e) => {
          if (e.target === inputRef.current) return;
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <input
          ref={inputRef}
          id="typing-wpm"
          className="wpm__input num"
          inputMode="numeric"
          value={text}
          maxLength={3}
          onChange={(e) => {
            setText(e.target.value.replace(/[^0-9]/g, ""));
            setRejected(false);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setText(String(value));
              setRejected(false);
            }
          }}
          aria-invalid={rejected}
          aria-describedby={rejected ? "typing-wpm-desc typing-wpm-error" : "typing-wpm-desc"}
        />
        <span className="wpm__unit">wpm</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- learning (correction watcher)

function verdictTone(verdict: string | null): "ok" | "warn" | "info" {
  if (!verdict) return "info";
  return /^(readable|ok|pass|passed|fast|good)$/i.test(verdict.trim()) ? "ok" : "warn";
}

function WatcherSection({
  settings,
  update,
  isMac,
}: {
  settings: SettingsData;
  update: (patch: Partial<SettingsData>) => Promise<void>;
  isMac: boolean;
}) {
  const [status, setStatus] = useState<WatcherStatus | null>(null);
  useEffect(() => {
    void watcherStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, [settings.watcherEnabled]);

  const automatic = settings.watcherEnabled === null;
  const on = settings.watcherEnabled ?? status?.enabled ?? false;
  const fallbackOn = isMac
    ? "Wren watches pasted text via macOS Accessibility to learn words you fix."
    : "Wren reads pasted text via Windows UI Automation to learn words you fix.";

  return (
    <Group id="learning" title="Learning">
      <SetRow
        title="Learn from my corrections"
        desc="After Wren pastes, it reads the text box for a little while. If you change a word it got wrong, Wren learns it. It never reads terminals."
        control={<Toggle checked={on} onChange={(v) => void update({ watcherEnabled: v })} label="Learn from my corrections" />}
      >
        <div className="setrow__foot">
          {status === null ? (
            <Status tone="info">Correction learning is ready when you dictate.</Status>
          ) : (
            <Status tone={verdictTone(status.verdict)}>
              {status.reason ?? (status.enabled ? fallbackOn : "Off: correction learning is paused.")}
            </Status>
          )}
          {automatic ? (
            <span className="setrow__aside">Automatic</span>
          ) : (
            <button type="button" className="bare" onClick={() => void update({ watcherEnabled: null })}>
              Go back to automatic
            </button>
          )}
        </div>
      </SetRow>
    </Group>
  );
}

// ---------------------------------------------------------------- AI features (optional, shared Claude key)

const AI_MODELS: Array<{ id: string; label: string }> = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
];

function AiFeaturesSection({
  settings,
  update,
  isMac,
}: {
  settings: SettingsData;
  update: (patch: Partial<SettingsData>) => Promise<void>;
  isMac: boolean;
}) {
  const toast = useToast();
  const [keySaved, setKeySaved] = useState<boolean | null>(null);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [spend, setSpend] = useState<ClaudeSpend | null>(null);

  useEffect(() => {
    const check = () => {
      void claudeKeyStatus()
        .then((k) => setKeySaved(k.saved))
        .catch(() => setKeySaved(false));
      void claudeSpendMonth().then(setSpend).catch(() => {});
    };
    check();
    window.addEventListener(CLAUDE_KEY_EVENT, check);
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener(CLAUDE_KEY_EVENT, check);
      window.removeEventListener("focus", check);
    };
  }, []);

  async function saveKey() {
    setSaving(true);
    setKeyError(null);
    try {
      await claudeKeySave(key.trim());
      setKey("");
      setKeySaved(true);
      window.dispatchEvent(new CustomEvent(CLAUDE_KEY_EVENT));
      toast.show("Claude API key saved");
    } catch (e) {
      setKeyError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function forgetKey() {
    try {
      await claudeKeyRemove();
      setKeySaved(false);
      window.dispatchEvent(new CustomEvent(CLAUDE_KEY_EVENT));
    } catch (e) {
      toast.show(errorText(e));
    }
  }

  const ai = settings.aiCleanup;
  const setAi = (patch: Partial<SettingsData["aiCleanup"]>) => void update({ aiCleanup: { ...ai, ...patch } });
  const model = AI_MODELS.some((m) => m.id === ai.model) ? ai.model : AI_MODELS[0].id;
  const style = ai.codingStyle === "tidy" ? "tidy" : "rewrite";
  const noKey = keySaved === false;

  return (
    <Group id="ai" title="AI features (optional)">
      <SetRow
        title="Claude API key"
        desc={
          <>
            Optional. Powers AI clean-up (if switched on below) and Enhanced meeting notes, billed to your own Anthropic API credits. Dictation and local transcription work without a key.{" "}
            {isMac
              ? "The key is kept in a private file in Wren's folder that only your Mac account can open, never in Wren's settings or logs."
              : "The key is kept in Windows Credential Manager, never in Wren's files."}
          </>
        }
      >
        <div className="setrow__foot">
          {keySaved ? (
            <div className="key-row">
              <span className="key-saved">
                <Chip tone="accent" icon={<Check size={13} strokeWidth={2.2} aria-hidden="true" />}>
                  Key saved
                </Chip>
              </span>
              <Button size="sm" variant="quiet" icon={<Trash2 size={14} strokeWidth={1.8} />} onClick={() => void forgetKey()}>
                Forget key
              </Button>
            </div>
          ) : (
            <form
              className="key-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (key.trim()) void saveKey();
              }}
            >
              <input
                id="claude-key"
                className="input key-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-ant-…"
                aria-label="Claude API key"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button type="submit" size="sm" variant="primary" disabled={saving || !key.trim()}>
                {saving ? "Checking…" : "Save key"}
              </Button>
            </form>
          )}
          {keyError && <Status tone="bad">{keyError}</Status>}
        </div>
      </SetRow>
      <SetRow title="This month" desc={spend ? spendLine(spend) : "Checking…"} />
      <SetRow
        title="Tidy text with Claude"
        desc={
          <>
            Claude fixes punctuation, capitals and mis-heard words, and shapes the text for the app you're typing in: email-ready paragraphs,
            casual chat messages, or a clear prompt for coding agents. Only the text is sent to Anthropic, billed to your Claude API key; your
            voice never leaves {isMac ? "this Mac" : "this PC"}. If Claude is slow, Wren pastes the plain text.
          </>
        }
        control={<Toggle checked={ai.enabled && !noKey} disabled={noKey} onChange={(v) => setAi({ enabled: v })} label="Tidy text with Claude" />}
      >
        {noKey && (
          <div className="setrow__foot">
            <Status tone={ai.enabled ? "bad" : "warn"}>Add your Claude API key above to turn this on.</Status>
            <div className="setrow__foot-actions">
              <Button size="sm" variant="secondary" onClick={() => document.getElementById("claude-key")?.focus()}>
                Enter API key
              </Button>
            </div>
          </div>
        )}
      </SetRow>
      <SetRow
        title="Clean-up model"
        desc="Haiku is quick and costs a fraction of a cent a dictation. Sonnet can phrase things a little better and costs about 20 times as much."
        htmlFor="ai-model"
        control={
          <select id="ai-model" className="select" value={model} onChange={(e) => setAi({ model: e.target.value })}>
            {AI_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        }
      />
      <SetRow
        title="In coding apps"
        desc={
          <>
            For Claude, Codex, T3 Code, VS Code, Cursor and terminals. <b>Rewrite</b> turns rambling speech into a clear prompt (ums, repeats
            and false starts go, steps become a list). <b>Tidy</b> keeps your words and only adds punctuation, <code>backticks</code> and lists.
            Saying “slash compact” types <code>/compact</code>.
          </>
        }
        control={
          <Choice<"rewrite" | "tidy">
            label="Clean-up style in coding apps"
            value={style}
            attr="data-style-opt"
            onChange={(id) => setAi({ codingStyle: id })}
            options={[
              { id: "rewrite", label: "Rewrite" },
              { id: "tidy", label: "Tidy" },
            ]}
          />
        }
      />
    </Group>
  );
}

// ---------------------------------------------------------------- meeting notes

function MeetingNotesSection({
  settings,
  update,
  isMac,
}: {
  settings: SettingsData;
  update: (patch: Partial<SettingsData>) => Promise<void>;
  isMac: boolean;
}) {
  const [perm, setPerm] = useState<string | null>(null);

  useEffect(() => {
    if (!isMac) return;
    const checkPerm = () => void systemAudioPermission().then(setPerm).catch(() => {});
    checkPerm();
    window.addEventListener("focus", checkPerm);
    return () => window.removeEventListener("focus", checkPerm);
  }, [isMac]);

  const model = settings.claudeModel === "claude-sonnet-5-5" ? "claude-sonnet-5-5" : "claude-opus-5-5";
  const audioSource: MeetingAudioSource = settings.meetingAudioSource === "allSound" ? "allSound" : "smart";

  return (
    <Group id="meetings" title="Meeting notes">
      <SetRow
        title="Default audio source"
        desc="Smart isolates Microsoft Teams (with automatic speaker names) when Teams is active, and captures all system audio for Zoom, Google Meet, Slack, Discord, and browser calls."
        control={
          <Choice<MeetingAudioSource>
            label="Default meeting audio source"
            value={audioSource}
            attr="data-source-opt"
            onChange={(id) => void update({ meetingAudioSource: id })}
            options={[
              { id: "smart", label: "Smart" },
              { id: "allSound", label: "All system audio" },
            ]}
          />
        }
      />
      <SetRow
        title="Enhanced notes model"
        desc="Opus writes the best meeting notes. Sonnet costs about half as much. Uses your Claude API key under AI features."
        htmlFor="claude-model"
        control={
          <select id="claude-model" className="select" value={model} onChange={(e) => void update({ claudeModel: e.target.value })}>
            <option value="claude-opus-5-5">Claude Opus 5.5</option>
            <option value="claude-sonnet-5-5">Claude Sonnet 5.5</option>
          </select>
        }
      />
      {isMac && (
        <SetRow
          title="System audio recording"
          desc={
            perm === "granted"
              ? "macOS needs this permission so Wren can hear the other people in your calls."
              : `macOS needs this permission so Wren can hear the other people in your calls. ${FIX_PERMISSIONS_HINT}`
          }
          control={
            perm === "granted" ? (
              <Chip tone="accent" icon={<Check size={13} strokeWidth={2.2} aria-hidden="true" />}>
                Allowed
              </Chip>
            ) : (
              <span className="set-actions">
                <Button size="sm" variant="primary" onClick={() => void openSystemAudioSettings()}>
                  Open System Settings
                </Button>
                <FixPermissionsButton onDone={() => void systemAudioPermission().then(setPerm).catch(() => {})} />
              </span>
            )
          }
        />
      )}
      <SetRow
        title="Save call diagnostics"
        desc="For debugging speaker attribution on Teams calls. Saves call speaker metadata and transcript lines next to the meeting’s audio. Stays on this computer and is deleted with the audio after 24 hours, or when you delete the meeting."
        control={
          <Toggle checked={settings.saveCallDiagnostics ?? false} onChange={(v) => void update({ saveCallDiagnostics: v })} label="Save call diagnostics" />
        }
      />
    </Group>
  );
}

// ---------------------------------------------------------------- engine

function ModelRow({ row, models }: { row: PickerRow; models: SpeechModelsState }) {
  const onDisk = row.state === "active" || row.state === "loading" || row.state === "installed" || row.state === "custom";
  return (
    <li className={`model is-${row.state} ${row.selected ? "is-selected" : ""}`} data-model={row.id} aria-current={row.selected ? "true" : undefined}>
      <span className="model__mark" aria-hidden="true">
        {row.state === "loading" && <span className="spinner spinner--indigo" />}
      </span>
      <div className="model__text">
        <div className="model__name">
          {row.name}
          {row.chip && <Chip tone={row.chip.tone}>{row.chip.label}</Chip>}
        </div>
        {row.description && <div className="model__desc">{row.description}</div>}
        {row.progress && (
          <div className="model__progress">
            <div className="model__track">
              <DotProgress fraction={row.progress.fraction} label={`${row.name} download`} live />
            </div>
            <span className="model__progress-text num">{row.progress.text}</span>
          </div>
        )}
      </div>
      {onDisk && row.size && <span className="model__size num">{row.size}</span>}
      <div className="model__actions">
        {row.use && (
          <Button size="sm" variant="secondary" disabled={row.use.disabled} onClick={() => void models.select(row.id)}>
            Use
          </Button>
        )}
        {row.remove && (
          <Button
            size="sm"
            variant="quiet"
            icon={<Trash2 size={14} strokeWidth={1.8} />}
            disabled={row.remove.disabled}
            onClick={() => void models.remove(row.id)}
          >
            Remove
          </Button>
        )}
        {row.download && (
          <Button
            size="sm"
            variant="secondary"
            icon={<Download size={14} strokeWidth={1.8} />}
            disabled={row.download.disabled}
            title={row.download.setupFirst ? "Setup updates the speech engine first" : undefined}
            onClick={() => void models.startDownload(row.id)}
          >
            {row.download.label}
          </Button>
        )}
        {row.cancel && (
          <Button size="sm" variant="quiet" onClick={() => void models.cancel()}>
            Cancel
          </Button>
        )}
      </div>
    </li>
  );
}

function ModelPicker({ models, engine, isMac }: { models: SpeechModelsState; engine: EngineStatus; isMac: boolean }) {
  const list = models.list;
  if (!list) return null;
  const rows = pickerRows(list, { download: models.download, engine, switching: models.switching });
  if (!rows.length) return null;
  const note = pickerNote(list);
  const finished = downloadNote(models.download, list);
  return (
    <SetRow title="Speech model" desc={`Choose which model turns your voice into text. Each one runs on ${isMac ? "this Mac" : "this PC"}.`}>
      {note && (
        <div className="setrow__foot">
          <Status tone={note.tone}>{note.text}</Status>
        </div>
      )}
      <ul className="models" aria-label="Speech models">
        {rows.map((r) => (
          <ModelRow key={r.id} row={r} models={models} />
        ))}
      </ul>
      {finished && (
        <div className="setrow__foot" aria-live="polite">
          <Status tone={finished.tone}>{finished.text}</Status>
        </div>
      )}
    </SetRow>
  );
}

function EngineSection({
  engine,
  settings,
  isMac,
  onRepair,
  onInstallBackupModel,
  onUpgradeToGpu,
  models,
}: {
  engine: EngineStatus;
  settings: SettingsData;
  isMac: boolean;
  onRepair?: () => void;
  onInstallBackupModel?: () => void;
  onUpgradeToGpu?: () => void;
  models?: SpeechModelsState;
}) {
  const [restarting, setRestarting] = useState(false);
  const toast = useToast();
  const words = engineWords(engine);
  const broken = engine.state === "failed" || engine.state === "needsSetup";
  const needsBackup = engine.state === "failed" && !!engine.backupModelMissing;

  async function restart() {
    setRestarting(true);
    try {
      await engineRestart();
      toast.show("Restarting the engine…");
    } catch {
      toast.show("Couldn't restart the engine.", { tone: "danger" });
    } finally {
      window.setTimeout(() => setRestarting(false), 1500);
    }
  }

  return (
    <Group id="engine" title="Speech engine">
      <SetRow
        title={words.text}
        lead={
          <span className={`setdot engine--${words.tone}`} aria-hidden="true">
            <span className="engine__dot" />
          </span>
        }
        desc={broken ? <span className="is-bad">{engine.reason || "The engine stopped."}</span> : `Turns your voice into text, on ${isMac ? "this Mac" : "this PC"}.`}
        control={
          <div className="setrow__buttons">
            {onInstallBackupModel && needsBackup && (
              <Button size="sm" variant="primary" icon={<Download size={14} strokeWidth={1.8} />} onClick={onInstallBackupModel}>
                Download backup model
              </Button>
            )}
            {onRepair && broken && !needsBackup && (
              <Button size="sm" variant="primary" icon={<Wrench size={14} strokeWidth={1.8} />} onClick={onRepair}>
                {engine.state === "needsSetup" ? "Set up speech" : "Repair speech setup"}
              </Button>
            )}
            <Button size="sm" variant="secondary" icon={<RotateCw size={14} strokeWidth={1.8} />} disabled={restarting} onClick={() => void restart()}>
              Restart engine
            </Button>
          </div>
        }
      >
        <dl className="specs">
          {engineSpecs(engine, settings.engine.model, isMac).map((s) => (
            <div className="spec" key={s.label}>
              <dt>{s.label}</dt>
              <dd className="num">{s.value}</dd>
            </div>
          ))}
        </dl>
        {models?.list?.runtimeTier === "windowsCpu" && models.list.runtimeTierNote && (
          <div className="setrow__foot">
            <Status tone="info">{models.list.runtimeTierNote}</Status>
          </div>
        )}
      </SetRow>
      {models?.list?.gpuUpgradeAvailable && onUpgradeToGpu && (
        <SetRow
          title="NVIDIA graphics card detected"
          desc="Switch from the lighter processor runtime to the GPU speech engine and Cohere Transcribe 2 Nano for faster dictation."
          control={
            <Button size="sm" variant="primary" icon={<Zap size={14} strokeWidth={1.8} />} onClick={onUpgradeToGpu}>
              Switch to NVIDIA GPU
            </Button>
          }
        />
      )}
      {models && <ModelPicker models={models} engine={engine} isMac={isMac} />}
      {onRepair && !broken && (
        <SetRow
          title="Speech runtime files"
          desc="Re-check the local speech engine and models and repair any missing or damaged files."
          control={
            <Button size="sm" variant="secondary" icon={<Wrench size={14} strokeWidth={1.8} />} onClick={onRepair}>
              Repair speech setup
            </Button>
          }
        />
      )}
    </Group>
  );
}

// ---------------------------------------------------------------- history & updates

function HistoryAndUpdatesSection({
  version,
  update,
  onCheck,
  onInstall,
}: {
  version: string;
  update: UpdateStatus;
  onCheck: () => Promise<void>;
  onInstall: () => Promise<void>;
}) {
  const constants = useConstants();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  async function deleteAll() {
    setBusy(true);
    try {
      const n = await historyDeleteAll();
      toast.show(n === 0 ? "History was already empty" : `Deleted ${formatNumber(n)} ${n === 1 ? "dictation" : "dictations"}`, {
        tone: "success",
        icon: <Check size={15} strokeWidth={2.5} />,
      });
      setConfirming(false);
    } catch {
      toast.show("Couldn't delete history.", { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  const titleAndDot = (): { title: string; dot?: string } => {
    switch (update.state) {
      case "available":
        return { title: `Version ${update.version} is available`, dot: "accent" };
      case "downloading":
        return { title: `Downloading v${update.version}…`, dot: "busy" };
      case "installing":
        return { title: `Installing v${update.version}…`, dot: "busy" };
      case "checking":
        return { title: "Checking for updates…", dot: "busy" };
      case "upToDate":
        return { title: "Up to date", dot: "ok" };
      case "error":
        return { title: update.version ? "Update didn't finish" : "Couldn't check for updates", dot: "warn" };
      default:
        return { title: version ? `Wren v${version}` : "Wren updates" };
    }
  };

  const { title, dot } = titleAndDot();
  const pct = update.state === "downloading" ? (update.percent ?? null) : null;

  const updateControl = (() => {
    if (update.state === "available") {
      return (
        <Button size="sm" variant="primary" icon={<Download size={14} strokeWidth={1.8} />} onClick={() => void onInstall()}>
          Update to v{update.version}
        </Button>
      );
    }
    if (update.state === "downloading") {
      return (
        <Button size="sm" variant="primary" icon={<span className="spinner" aria-hidden="true" />} className="is-busy" disabled>
          {pct != null ? `${pct}%` : "Downloading…"}
        </Button>
      );
    }
    if (update.state === "installing") {
      return (
        <Button size="sm" variant="primary" icon={<span className="spinner" aria-hidden="true" />} className="is-busy" disabled>
          Restarting…
        </Button>
      );
    }
    if (update.state === "checking") {
      return (
        <Button size="sm" variant="secondary" icon={<span className="spinner spinner--dark" aria-hidden="true" />} className="is-busy" disabled>
          Checking…
        </Button>
      );
    }
    if (update.state === "error" && update.version) {
      return (
        <div className="setrow__buttons">
          <Button size="sm" variant="quiet" icon={<RotateCw size={14} strokeWidth={1.8} />} onClick={() => void onCheck()}>
            Check again
          </Button>
          <Button size="sm" variant="primary" icon={<Download size={14} strokeWidth={1.8} />} onClick={() => void onInstall()}>
            Retry update
          </Button>
        </div>
      );
    }
    return (
      <Button size="sm" variant="secondary" icon={<RotateCw size={14} strokeWidth={1.8} />} onClick={() => void onCheck()}>
        Check for updates
      </Button>
    );
  })();

  return (
    <Group id="history" title="History & Updates">
      <SetRow
        title="Delete all history now"
        desc={`Wren deletes dictations and their recordings after ${retentionLabel(constants.retentionHours)} anyway. This does it now. Your stats and dictionary stay.`}
        control={
          !confirming && (
            <Button size="sm" variant="secondary" className="btn--danger-outline" icon={<Trash2 size={14} strokeWidth={1.8} />} onClick={() => setConfirming(true)}>
              Delete all…
            </Button>
          )
        }
      >
        {confirming && (
          <div className="confirm" role="alertdialog" aria-label="Delete all history?">
            <span className="confirm__text">
              <TriangleAlert size={15} strokeWidth={1.8} aria-hidden="true" /> Delete every dictation and recording? This can't be undone.
            </span>
            <div className="confirm__actions">
              <Button ref={cancelRef} size="sm" variant="quiet" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void deleteAll()}>
                Delete all
              </Button>
            </div>
          </div>
        )}
      </SetRow>
      <SetRow
        id="set-updates"
        title={title}
        lead={dot && <Dot tone={dot} />}
        desc={`You're running ${version ? `v${version}` : "this build"}. Updates come from GitHub and keep your history, dictionary and settings.`}
        control={updateControl}
      >
        {update.state === "available" && update.notes && (
          <div className="update-notes" aria-label="What changed in this update">
            <div className="update-notes__label">What's new</div>
            <pre className="update-notes__body">{update.notes}</pre>
          </div>
        )}
        {update.state === "downloading" && (
          <div className="update-progress">
            <div
              className="update-progress__track"
              role="progressbar"
              aria-label="Download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
            >
              <div className={`update-progress__fill ${pct == null ? "is-indeterminate" : ""}`} style={pct != null ? { width: `${pct}%` } : undefined} />
            </div>
            <div className="update-progress__meta num">
              {update.totalBytes ? `${formatBytes(update.downloadedBytes)} of ${formatBytes(update.totalBytes)}` : formatBytes(update.downloadedBytes)}
              {" · Wren will restart once the download is verified."}
            </div>
          </div>
        )}
        {update.state === "installing" && <p className="setrow__note">Wren is closing to install the update and will open again in a moment.</p>}
        {update.state === "upToDate" && (
          <div className="setrow__foot">
            <Status tone="ok">You're on the latest version.</Status>
            <span className="setrow__aside">Checked {whenLabel(update.checkedAt).toLowerCase()}</span>
          </div>
        )}
        {update.state === "error" && (
          <div className="setrow__foot">
            <Status tone="warn">{update.message}</Status>
          </div>
        )}
      </SetRow>
    </Group>
  );
}

// ---------------------------------------------------------------- page

export default function Settings({
  engine,
  others,
  onSaved,
  focus,
  update: appUpdate,
  onCheckUpdate,
  onInstallUpdate,
  themeChoice,
  onThemeChange,
  onRepairSpeech,
  onInstallBackupModel,
  onUpgradeToGpu,
  onOpenWelcome,
  models,
  reloadKey = 0,
}: {
  engine: EngineStatus;
  others: string[];
  onSaved: (s: SettingsData) => void;
  focus?: { group: "engine" | "updates" | "meetings" | "ai"; at: number } | null;
  update: UpdateStatus;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  themeChoice: ThemeChoice;
  onThemeChange: (next: ThemeChoice) => Promise<void>;
  /** Re-check the speech runtime and models and fix what is broken (opens the setup screen). */
  onRepairSpeech?: () => void;
  /** Download the small.en backup model on demand after a CUDA failure. */
  onInstallBackupModel?: () => void;
  /** Upgrade a Windows CPU install to the NVIDIA GPU runtime. */
  onUpgradeToGpu?: () => void;
  /** Re-run the Welcome guide from Settings -> General. */
  onOpenWelcome?: () => void;
  /** The Model picker's state and actions (App owns it, so the Cohere banner shares it). */
  models?: SpeechModelsState;
  /** Goes up when Rust changed settings itself (a model switch): the page reads them again. */
  reloadKey?: number;
}) {
  const constants = useConstants();
  const isMac = constants.platform === "macos";
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [version, setVersion] = useState("");
  const toast = useToast();
  const latest = useRef<SettingsData | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    void getSettings()
      .then((s) => {
        latest.current = s;
        setSettings(s);
      })
      .catch(() => setFailed(true));
  }, []);

  const firstReload = useRef(true);
  useEffect(() => {
    if (firstReload.current) {
      firstReload.current = false;
      return;
    }
    void getSettings()
      .then((s) => {
        latest.current = withPickerState(latest.current, s);
        setSettings(latest.current);
      })
      .catch(() => {});
  }, [reloadKey]);

  useEffect(() => {
    load();
    void appVersion()
      .then(setVersion)
      .catch(() => {});
  }, [load]);

  const loaded = settings != null;
  const { current, pick } = useCurrentSection(pageRef, loaded);

  const scrollToGroup = useCallback(
    (id: string) => {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const target = document.getElementById(`set-${id}`);
      pick(id);
      target?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
      target?.focus({ preventScroll: true });
    },
    [pick],
  );

  useEffect(() => {
    if (!loaded || !focus) return;
    const id = requestAnimationFrame(() => scrollToGroup(focus.group));
    return () => cancelAnimationFrame(id);
  }, [loaded, focus, scrollToGroup]);

  useEffect(() => {
    if (latest.current) latest.current = { ...latest.current, theme: toSettingsTheme(themeChoice) };
  }, [themeChoice]);

  const update = useCallback(
    async (patch: Partial<SettingsData>) => {
      const before = latest.current;
      if (!before) return;
      const next = { ...before, ...patch };
      latest.current = next;
      setSettings(next);
      try {
        await saveSettings(next);
        onSaved(next);
      } catch {
        latest.current = before;
        setSettings(before);
        toast.show("Couldn't save that setting.", { tone: "danger" });
      }
    },
    [onSaved, toast],
  );

  const onShortcutSaved = useCallback(
    (nextShortcut: DictationShortcut) => {
      if (!latest.current) return;
      const next = { ...latest.current, dictationShortcut: nextShortcut };
      latest.current = next;
      setSettings(next);
      onSaved(next);
      toast.show("Dictation shortcut updated", { tone: "success", icon: <Check size={15} strokeWidth={2.5} /> });
    },
    [onSaved, toast],
  );

  const activeShortcut = settings?.dictationShortcut?.keys?.length ? settings.dictationShortcut : defaultDictationShortcut(isMac);

  return (
    <div className="page page--settings" ref={pageRef}>
      <PageHeader title="Settings" description="Changes save as you make them." />

      {!settings && failed && <LoadError what="your settings" onRetry={load} />}
      {settings && (
        <div className="settings">
          <SectionIndex current={current} onPick={scrollToGroup} />

          <div className="setgroups">
            <GeneralSection
              settings={settings}
              update={update}
              choice={themeChoice}
              isMac={isMac}
              onOpenWelcome={onOpenWelcome}
              onSelectTheme={(next) => {
                if (latest.current) {
                  latest.current = { ...latest.current, theme: toSettingsTheme(next) };
                  setSettings(latest.current);
                }
                void onThemeChange(next);
              }}
            />

            <MicSection settings={settings} update={update} isMac={isMac} />

            <Group id="dictation" title="Dictation">
              <SetRow
                title="Dictation shortcut"
                desc="Pick a preset or record any single right-hand modifier or two-modifier combination. Wren never swallows regular typing keys."
              >
                <ShortcutPicker isMac={isMac} value={activeShortcut} onChange={onShortcutSaved} />
              </SetRow>
              <SetRow
                title="Your typing speed"
                htmlFor="typing-wpm"
                desc={<span id="typing-wpm-desc">Used to work out time saved. {constants.typingWpmDefault} wpm is a typical typing speed.</span>}
                control={<TypingSpeed value={settings.typingWpm} fallback={constants.typingWpmDefault} onSave={(wpm) => update({ typingWpm: wpm })} />}
              />
              <SetRow
                title="Sounds"
                desc="A soft click when Wren starts and stops listening."
                control={<Toggle checked={settings.sounds} onChange={(v) => void update({ sounds: v })} label="Sounds" />}
              />
            </Group>

            <EngineSection
              engine={engine}
              settings={settings}
              isMac={isMac}
              onRepair={onRepairSpeech}
              onInstallBackupModel={onInstallBackupModel}
              onUpgradeToGpu={onUpgradeToGpu}
              models={models}
            />

            <WatcherSection settings={settings} update={update} isMac={isMac} />
            <AiFeaturesSection settings={settings} update={update} isMac={isMac} />
            <MeetingNotesSection settings={settings} update={update} isMac={isMac} />
            <HistoryAndUpdatesSection version={version} update={appUpdate} onCheck={onCheckUpdate} onInstall={onInstallUpdate} />

            {others.length > 0 && (
              <Group id="others" title="Other dictation apps">
                <SetRow
                  title={`${joinNames(others)} ${others.length === 1 ? "is" : "are"} running`}
                  lead={<Dot tone="warn" />}
                  desc="If they use the same shortcut, you'll get two pastes. Close them, or change either app's shortcut. Wren never closes or changes other apps."
                >
                  <div className="setrow__foot">
                    <Status tone="warn">Double pastes are likely until {others.length === 1 ? "it's" : "they're"} closed or given a different shortcut.</Status>
                  </div>
                </SetRow>
              </Group>
            )}

            <footer className="about">
              <WrenTile size={30} />
              <div>
                <div className="about__name">
                  Wren <span className="about__version num">{version ? `v${version}` : ""}</span>
                </div>
                <div className="about__line">Free and local. Your voice never leaves {isMac ? "this Mac" : "this PC"}.</div>
              </div>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
