// First-run speech setup: what will be downloaded (and how big), progress while it installs, a clear
// error with a safe retry, and — only once the real engine has warmed up — a short "try it" check
// (microphone level, the keyboard shortcut, a box to dictate into).
//
// C2 layout (ticket 12): one top panel whose dither band carries the title, as Home's greeting does, with a
// strip under the band that changes with the state (sizes and the main button, progress, the error and its
// retry). The details sit in panels below it. Class names that scripts/check-pages.mjs looks for are kept:
// .page__title, .setup-card, .setup-part, .setup-space (.is-bad), .setup-bar, .setup-step__count,
// .setup-alert, .setup-ready, .setup-ready__title and .setup-check.
//
// The heading says something other than the page's name, so the window's top strip always shows the name, as it
// does over Home's greeting (no usePageTitleRef here).
import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { DictationShortcut, EngineStatus, SetupPlan, SetupStatus } from "../lib/types";
import { accessibilityStatus, openAccessibilitySettings, popupOpenMicSettings } from "../lib/api";
import { shortcutProse } from "../lib/shortcut";
import { useDictationShortcut } from "../lib/useDictationShortcut";
import { FixPermissionsButton, FIX_PERMISSIONS_HINT } from "../components/FixPermissions";
import { homeGlow, setupGlow } from "../lib/dither";
import { downloadTotal, sizeLabel, spaceVerdict } from "../lib/setupSpace";
import { modelName, setupPartLabel } from "../lib/speechModels";
import { useMicLevel } from "../lib/useMicLevel";
import { Button } from "../components/Button";
import { DotProgress } from "../components/DotProgress";
import { Chip, KeyChord, dictationKeys } from "../components/Chip";
import { ChordKeys } from "../components/Empty";
import { DitherBand } from "../components/DitherBand";
import { ListRow, RowList } from "../components/ListRow";
import { Panel, PanelBody } from "../components/Panel";
import {
  AudioLines,
  Check,
  CircleAlert,
  Cpu,
  Download,
  Folder,
  Gauge,
  Info,
  Keyboard,
  Mic,
  Monitor,
  Pause,
  Play,
  RotateCw,
  ShieldCheck,
} from "../components/Icon";

const METER_SEGMENTS = 20;

/** A size as the stats row draws it: the number, then a smaller unit ("1.3" "GB"). */
function Size({ bytes }: { bytes: number }) {
  const [n, unit] = sizeLabel(bytes).split(" ");
  return (
    <>
      {n}
      <span className="setup-fact__unit">{unit}</span>
    </>
  );
}

/** A folder or file path, selectable and shown whole. A long one wraps after a slash, not inside a name that fits. */
function Path({ path }: { path: string }) {
  return (
    <span className="setup-path">
      {(path.match(/[^\\/]+[\\/]?|[\\/]/g) ?? []).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span className={part.length <= 40 ? "setup-path__part" : undefined}>{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- top panel

/** The dither band's text before setup is done: the page title and why setup is needed. */
function Heading({ where }: { where: string }) {
  return (
    <div className="setup-hero__text">
      <h1 className="page__title setup-hero__title">Set up speech recognition</h1>
      <p className="setup-hero__sub">
        Wren turns your voice into text on this {where}. Before your first dictation it needs its speech engine and models.
        It's a one-time download.
      </p>
    </div>
  );
}

function ReadyHeading({ status }: { status: Extract<SetupStatus, { state: "done" }> }) {
  const where =
    status.device === "cpu" ? "on the processor (slower than a graphics card)" : status.device === "mlx" ? "on Apple Silicon" : "on your graphics card";
  return (
    <div className="setup-hero__text setup-ready">
      <p className="setup-ready__title">
        <Check size={14} strokeWidth={2.4} aria-hidden="true" />
        Speech is ready
      </p>
      <h1 className="page__title setup-hero__title">You're all set</h1>
      <p className="setup-hero__sub">
        The speech engine ({modelName(status.model)}) started {where} and passed its test clip.
      </p>
    </div>
  );
}

/** Home's hotkey hint, on the band's glass (the mock-up's `.hotkey`). */
function HotkeyHint({ isMac, shortcut }: { isMac: boolean; shortcut: DictationShortcut }) {
  return (
    <div className="setup-hotkey">
      <span>Hold</span>
      <KeyChord keys={dictationKeys(isMac, shortcut)} />
      <span>to dictate</span>
    </div>
  );
}

type AlertTone = "soft" | "warn" | "danger";

function Alert({ tone, icon, alert, children }: { tone: AlertTone; icon: ReactNode; alert?: boolean; children: ReactNode }) {
  return (
    <div className={`setup-alert setup-alert--${tone}`} role={alert ? "alert" : "status"}>
      {icon}
      <p>{children}</p>
    </div>
  );
}

/**
 * Download size, the space installing needs and what's free now, as the stats row's label / value pairs. After an error
 * nothing says "Enough space": the run may have found more to download than the plan knew, and say the opposite.
 */
function Facts({ plan, afterError }: { plan: SetupPlan; afterError?: boolean }) {
  const space = spaceVerdict(plan);
  const short = space === "short";
  return (
    <dl className={`setup-facts setup-space ${short ? "is-bad" : ""}`}>
      <div className="setup-fact">
        <dt>Download</dt>
        {plan.downloadBytes > 0 ? (
          <dd className="num">
            <Size bytes={plan.downloadBytes} />
          </dd>
        ) : (
          <dd className="setup-fact__words">Nothing new, unless Wren finds a damaged file</dd>
        )}
      </div>
      {plan.neededBytes > 0 && (
        <div className="setup-fact">
          <dt>Needed while installing</dt>
          <dd className="num">
            <Size bytes={plan.neededBytes} />
          </dd>
        </div>
      )}
      {plan.freeBytes != null && (
        <div className={`setup-fact ${short ? "is-short" : ""}`}>
          <dt>{short ? "Free now, not enough" : "Free now"}</dt>
          <dd className="num">
            <Size bytes={plan.freeBytes} />
            {space === "enough" && !afterError && (
              <>
                {" "}
                <span className="setup-fact__ok">
                  <Check size={13} strokeWidth={2} aria-hidden="true" />
                  Enough space
                </span>
              </>
            )}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Setup's progress bar: the shared dot bar, still findable as .setup-bar (scripts/check-pages.mjs). */
function ProgressBar({ fraction, label, live }: { fraction: number; label: string; live?: boolean }) {
  return <DotProgress fraction={fraction} label={label} live={live} className="setup-bar" />;
}

function IntroStrip({ plan, reason, onStart }: { plan: SetupPlan; reason: string; onStart: () => void }) {
  // Not the first run: say why setup is open again (an unfinished download or repair).
  const resuming = plan.parts.some((p) => p.done);
  const label = plan.downloadBytes === 0 ? "Check and repair" : resuming ? "Continue setup" : "Download and set up";
  if (!plan.supported) {
    return (
      <div className="setup-section">
        <Alert tone="warn" icon={<CircleAlert size={16} strokeWidth={2} aria-hidden="true" />}>
          Automatic speech setup isn't available on this computer. Wren's speech engine needs Windows on an x64 PC, or a Mac with
          Apple Silicon.
        </Alert>
      </div>
    );
  }
  return (
    <>
      {resuming && reason && (
        <div className="setup-section setup-section--alert">
          <Alert tone="soft" icon={<Info size={16} strokeWidth={2} aria-hidden="true" />}>
            {reason}
          </Alert>
        </div>
      )}
      <div className="setup-section setup-action">
        <Facts plan={plan} />
        <Button variant="primary" icon={<Download size={15} strokeWidth={2} />} onClick={onStart}>
          {label}
        </Button>
      </div>
    </>
  );
}

function RunningStrip({ status, onPause }: { status: Extract<SetupStatus, { state: "running" }>; onPause: () => void }) {
  const pct = Math.round(status.fraction * 100);
  return (
    <div aria-live="polite">
      <div className="setup-section setup-progress">
        <div className="setup-step">
          <div className="setup-step__text">
            <span className="setup-step__count">
              Step {status.stepIndex} of {status.stepCount}
            </span>
            <span className="setup-step__label">{status.stepLabel}</span>
          </div>
          <span className="setup-step__pct num">
            {pct}
            <span className="setup-fact__unit">%</span> <span className="setup-step__overall">overall</span>
          </span>
        </div>
        <ProgressBar fraction={status.fraction} label="Speech setup progress" live />
        <p className="setup-detail">{status.detail || " "}</p>
      </div>
      <div className="setup-section setup-action">
        <span className="setup-hint">You can close this window: setup carries on in the background.</span>
        <Button variant="secondary" icon={<Pause size={14} strokeWidth={2} />} onClick={onPause}>
          Pause
        </Button>
      </div>
    </div>
  );
}

function StoppedStrip({ status, onRetry }: { status: Extract<SetupStatus, { state: "failed" }>; onRetry: () => void }) {
  const button = (
    <Button
      variant="primary"
      icon={status.paused ? <Play size={14} strokeWidth={2} /> : <RotateCw size={14} strokeWidth={2} />}
      onClick={onRetry}
    >
      {status.paused ? "Continue setup" : "Try again"}
    </Button>
  );
  const hint = (
    <span className="setup-hint">
      {status.paused ? "Finished parts are kept." : "It carries on from where it stopped."} Details:{" "}
      <Path path={status.plan.logPath} />
    </span>
  );
  return (
    <>
      <div className="setup-section setup-section--alert">
        {status.paused ? (
          <Alert tone="soft" icon={<Pause size={16} strokeWidth={2} aria-hidden="true" />}>
            {status.message}
          </Alert>
        ) : (
          <Alert tone="danger" alert icon={<CircleAlert size={16} strokeWidth={2} aria-hidden="true" />}>
            {status.message}
          </Alert>
        )}
      </div>
      {status.step !== "engine" ? (
        <div className="setup-section setup-action setup-action--stacked">
          <div className="setup-action__row">
            <Facts plan={status.plan} afterError={!status.paused} />
            {button}
          </div>
          {hint}
        </div>
      ) : (
        <div className="setup-section setup-action">
          {hint}
          {button}
        </div>
      )}
    </>
  );
}

function WarmingStrip({ engine }: { engine: EngineStatus }) {
  const label = engine.state === "warming" ? "Loading the model and transcribing a short test clip" : "Starting the speech engine";
  return (
    <div className="setup-section setup-progress" aria-live="polite">
      <div className="setup-step">
        <div className="setup-step__text">
          <span className="setup-step__label">{label}…</span>
        </div>
      </div>
      <ProgressBar fraction={0.985} label="Speech setup progress" live />
      <p className="setup-detail">Everything is downloaded. The first start takes a little longer.</p>
    </div>
  );
}

// ---------------------------------------------------------------- panels under the top panel

/** The backup model (any after the first) has its own icon, so the two models are told apart. */
function partIcon(plan: SetupPlan, id: string) {
  if (id === "runtime") return <Cpu size={16} strokeWidth={1.5} />;
  const main = plan.parts.find((p) => p.id !== "runtime");
  return main?.id === id ? <AudioLines size={16} strokeWidth={1.5} /> : <Gauge size={16} strokeWidth={1.5} />;
}

/** "Speech model (Cohere Transcribe 2 Nano)": what it is, then the bracketed detail in the quieter colour. Beside "Good to know" the
 *  detail is the row's second line, without the brackets (setup.css). */
function PartName({ label }: { label: string }) {
  const at = label.endsWith(")") ? label.indexOf(" (") : -1;
  if (at < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, at)}
      <span className="setup-part__detail">
        <span className="setup-part__bracket"> (</span>
        {label.slice(at + 2, -1)}
        <span className="setup-part__bracket">)</span>
      </span>
    </>
  );
}

/** The install list, its total, and the install folder when "Good to know" isn't there to say it (`alone`). */
function PartsPanel({ plan, phase, alone }: { plan: SetupPlan; phase: "idle" | "running" | "stopped"; alone?: boolean }) {
  const total = downloadTotal(plan.parts, phase);
  return (
    <Panel title="What setup installs" className="setup-parts-panel">
      <PanelBody flush>
        <RowList className="setup-parts">
          {plan.parts.map((p) => (
            <ListRow
              key={p.id}
              className={`setup-part ${p.done ? "is-done" : ""}`}
              leading={partIcon(plan, p.id)}
              title={<PartName label={setupPartLabel(p.id, p.label)} />}
              trailing={
                p.done ? (
                  <Chip tone="accent" icon={<Check size={13} strokeWidth={2.2} aria-hidden="true" />}>
                    Installed
                  </Chip>
                ) : (
                  <span className="setup-part__size num">{sizeLabel(p.bytes)}</span>
                )
              }
            />
          ))}
          {total && (
            <ListRow
              className="setup-total"
              leading={<Download size={16} strokeWidth={1.5} />}
              title={total.label}
              trailing={<span className="setup-total__size num">{total.bytes > 0 ? sizeLabel(total.bytes) : "Nothing new"}</span>}
            />
          )}
          {alone && (
            <ListRow
              className="setup-where"
              leading={<Folder size={16} strokeWidth={1.5} />}
              title={
                <>
                  Installs into <Path path={plan.location} />
                </>
              }
            />
          )}
        </RowList>
      </PanelBody>
    </Panel>
  );
}

function Note({ icon, lead, className = "", children }: { icon: ReactNode; lead: string; className?: string; children: ReactNode }) {
  return (
    <li className={`setup-note ${className}`}>
      {icon}
      <span className="setup-note__text">
        <strong className="setup-note__lead">{lead}</strong>
        {children}
      </span>
    </li>
  );
}

function NotesPanel({ plan }: { plan: SetupPlan }) {
  const mac = plan.platform === "macos";
  const where = mac ? "Mac" : "PC";
  return (
    <Panel title="Good to know" className="setup-notes-panel">
      <PanelBody>
        <ul className="setup-notes">
          <Note icon={<Monitor size={16} strokeWidth={1.5} aria-hidden="true" />} lead={`Runs entirely on this ${where}`}>
            {mac ? ", using its Apple Silicon graphics." : ", on its NVIDIA card or, without one, the processor (slower)."}
          </Note>
          <Note icon={<ShieldCheck size={16} strokeWidth={1.5} aria-hidden="true" />} lead="Goes online for speech only once">
            , for this download. Your voice never leaves this {where}.
          </Note>
          <Note icon={<Info size={16} strokeWidth={1.5} aria-hidden="true" />} lead="No admin rights needed">
            , and setup can be paused at any time.
          </Note>
          <Note icon={<Folder size={16} strokeWidth={1.5} aria-hidden="true" />} lead="Installs into" className="setup-where">
            {" "}
            <Path path={plan.location} />
          </Note>
        </ul>
      </PanelBody>
    </Panel>
  );
}

function ReadyChecks({
  isMac,
  micDevice,
  shortcut,
  onFinish,
}: {
  isMac: boolean;
  micDevice: string | null;
  shortcut: DictationShortcut;
  onFinish: () => void;
}) {
  const mic = useMicLevel(true, micDevice);
  const { hold } = shortcutProse(isMac, shortcut);
  const [axOk, setAxOk] = useState<boolean | null>(isMac ? null : true);
  const [tried, setTried] = useState("");

  useEffect(() => {
    if (!isMac) return;
    const check = () => void accessibilityStatus().then(setAxOk).catch(() => setAxOk(true));
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [isMac]);

  const lit = mic.state === "on" ? Math.round(mic.level * METER_SEGMENTS) : 0;
  return (
    <Panel title="Check it works" className="setup-checks-panel">
      <ol className="setup-checks">
        <li className="setup-check">
          <span className="setup-icon" aria-hidden="true">
            <Mic size={16} strokeWidth={1.5} />
          </span>
          <div className="setup-check__body">
            <div className="setup-check__title">Microphone</div>
            {mic.state === "error" ? (
              <div className="setup-check__row">
                <span className="is-bad setup-check__note">{mic.message}</span>
                <Button size="sm" variant="secondary" onClick={() => void popupOpenMicSettings()}>
                  Open microphone settings
                </Button>
              </div>
            ) : (
              <div className="setup-check__row">
                <div className="meter" aria-hidden="true">
                  {Array.from({ length: METER_SEGMENTS }, (_, i) => (
                    <span key={i} className={`meter__seg ${i < lit ? "is-lit" : ""} ${i >= METER_SEGMENTS - 3 ? "is-hot" : ""}`} />
                  ))}
                </div>
                <span className="setup-check__note">
                  {mic.state === "on" ? `Say something: the bars should move. (${mic.device ?? "default microphone"})` : "Opening the microphone…"}
                </span>
              </div>
            )}
          </div>
        </li>
        {isMac && (
          <li className="setup-check">
            <span className="setup-icon" aria-hidden="true">
              <ShieldCheck size={16} strokeWidth={1.5} />
            </span>
            <div className="setup-check__body">
              <div className="setup-check__title">Keyboard shortcut permission</div>
              <div className="setup-check__row">
                {axOk ? (
                  <span className="setup-check__note">Allowed in Privacy & Security → Accessibility.</span>
                ) : (
                  <>
                    <span className="setup-check__note">
                      Wren needs Accessibility access to see the shortcut and paste. {FIX_PERMISSIONS_HINT}
                    </span>
                    <Button size="sm" variant="secondary" onClick={() => void openAccessibilitySettings().then(() => accessibilityStatus().then(setAxOk))}>
                      Allow in System Settings
                    </Button>
                    <FixPermissionsButton variant="ghost" onDone={() => void accessibilityStatus().then(setAxOk).catch(() => {})} />
                  </>
                )}
              </div>
            </div>
          </li>
        )}
        <li className="setup-check">
          <span className="setup-icon" aria-hidden="true">
            <Keyboard size={16} strokeWidth={1.5} />
          </span>
          <div className="setup-check__body">
            <div className="setup-check__title">Try it</div>
            <div className="setup-try">
              <ChordKeys shortcut={shortcut} />
              <p className="setup-check__note">
                Click in the box, then hold {hold} while you say a sentence. Let go and Wren types it here.
              </p>
            </div>
            <textarea
              className="input setup-try__box"
              rows={2}
              value={tried}
              onChange={(e) => setTried(e.target.value)}
              placeholder="Your words appear here"
              aria-label="Try dictating here"
            />
          </div>
        </li>
      </ol>
      <div className="setup-finish">
        <Button variant="primary" onClick={onFinish}>
          Start using Wren
        </Button>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- page

export default function Setup({
  setup,
  engine,
  isMac,
  micDevice,
  dictationShortcut,
  onStart,
  onPause,
  onFinish,
}: {
  setup: SetupStatus;
  engine: EngineStatus;
  isMac: boolean;
  micDevice: string | null;
  dictationShortcut?: DictationShortcut;
  onStart: () => void;
  onPause: () => void;
  onFinish: () => void;
}) {
  const shortcut = useDictationShortcut(dictationShortcut);
  const where = isMac ? "Mac" : "PC";
  // Content that changes with the state fades in, but not on the page's first paint (the page fades already).
  const [firstState] = useState(setup.state);
  const [changed, setChanged] = useState(false);
  if (!changed && setup.state !== firstState) setChanged(true);
  const swap = changed ? "setup-swap" : "";

  let strip: ReactNode = null;
  let below: ReactNode = null;
  switch (setup.state) {
    case "needed":
      strip = <IntroStrip plan={setup.plan} reason={setup.reason} onStart={onStart} />;
      if (setup.plan.supported)
        below = (
          <div className="setup-row2" style={{ "--rows": Math.max(4, setup.plan.parts.length + 1) } as CSSProperties}>
            <PartsPanel plan={setup.plan} phase="idle" />
            <NotesPanel plan={setup.plan} />
          </div>
        );
      break;
    case "running":
      strip = <RunningStrip status={setup} onPause={onPause} />;
      below = <PartsPanel plan={setup.plan} phase="running" alone />;
      break;
    case "failed":
      strip = <StoppedStrip status={setup} onRetry={onStart} />;
      below = <PartsPanel plan={setup.plan} phase="stopped" alone />;
      break;
    case "starting":
      strip = <WarmingStrip engine={engine} />;
      break;
    case "done":
      below = <ReadyChecks isMac={isMac} micDevice={micDevice} shortcut={shortcut} onFinish={onFinish} />;
      break;
    case "notNeeded":
      strip = (
        <div className="setup-section setup-action">
          <p className="setup-detail">Speech recognition is already set up on this {where}.</p>
          <Button variant="primary" onClick={onFinish}>
            Go to Home
          </Button>
        </div>
      );
      break;
  }

  return (
    <div className="page page--setup">
      <Panel className="setup-hero setup-card" label="Speech setup">
        {/* Home's glow leaves room for the hotkey pill. Without the pill the light sits further right. */}
        <DitherBand className={`setup-hero__band ${setup.state === "done" ? "is-ready" : ""}`} glow={setup.state === "done" ? homeGlow : setupGlow}>
          {setup.state === "done" ? <ReadyHeading status={setup} /> : <Heading where={where} />}
          {setup.state === "done" && <HotkeyHint isMac={isMac} shortcut={shortcut} />}
        </DitherBand>
        {strip && (
          <div key={setup.state} className={`setup-hero__strip ${swap}`}>
            {strip}
          </div>
        )}
      </Panel>
      {below && (
        <div key={setup.state} className={`setup-below ${swap}`}>
          {below}
        </div>
      )}
    </div>
  );
}
