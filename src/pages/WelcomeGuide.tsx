// Full-window C2 Welcome guide: takes a brand-new user from first launch to their first
// dictation while hardware-matched local speech setup downloads quietly in the background.
// 6 steps on macOS (Welcome, Name & shortcut, Permissions, Microphone, Finishing setup, Try it),
// 5 steps on Windows (Permissions omitted). Step 5 auto-skips if speech setup already finished.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DictationShortcut, EngineStatus, Settings as SettingsData, SetupPlan, SetupStatus } from "../lib/types";
import type { ResolvedTheme, ThemeChoice } from "../lib/theme";
import {
  accessibilityStatus,
  audioDevices,
  inTauri,
  mainReady,
  openAccessibilitySettings,
  popupOpenMicSettings,
  setAudioDevice,
} from "../lib/api";
import { greeting } from "../lib/home";
import { sizeLabel, spaceVerdict } from "../lib/setupSpace";
import { defaultDictationShortcut, dictationKeysFor, shortcutProse } from "../lib/shortcut";
import { setupPartLabel } from "../lib/speechModels";
import { homeGlow, setupGlow } from "../lib/dither";
import { useMicLevel } from "../lib/useMicLevel";
import { joinNames } from "../lib/format";
import { Button } from "../components/Button";
import { Chip, KeyChord } from "../components/Chip";
import { DitherBand } from "../components/DitherBand";
import { DotProgress } from "../components/DotProgress";
import { FixPermissionsButton, FIX_PERMISSIONS_HINT } from "../components/FixPermissions";
import { ShortcutPicker } from "../components/ShortcutPicker";
import { Toggle } from "../components/Toggle";
import { WindowControls } from "../components/WindowControls";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  CircleAlert,
  Cpu,
  Download,
  Info,
  Keyboard,
  Mic,
  Moon,
  Pause,
  Play,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Sun,
  TriangleAlert,
  WrenMark,
  WrenTile,
} from "../components/Icon";

export type WelcomeStepId = "welcome" | "profile" | "permissions" | "microphone" | "speech" | "try";

interface StepDef {
  id: WelcomeStepId;
  label: string;
}

const METER_DOTS = 28;

export function welcomeSteps(isMac: boolean): StepDef[] {
  const steps: StepDef[] = [
    { id: "welcome", label: "Welcome" },
    { id: "profile", label: "Name & shortcut" },
  ];
  if (isMac) steps.push({ id: "permissions", label: "Permissions" });
  steps.push(
    { id: "microphone", label: "Microphone" },
    { id: "speech", label: "Speech" },
    { id: "try", label: "Try it" },
  );
  return steps;
}

function parseInitialStep(isMac: boolean, raw?: string | null): WelcomeStepId {
  const valid = welcomeSteps(isMac).map((s) => s.id);
  if (raw && valid.includes(raw as WelcomeStepId)) return raw as WelcomeStepId;
  return "welcome";
}

function speechReady(setup: SetupStatus, engine: EngineStatus): boolean {
  return setup.state === "done" || setup.state === "notNeeded" || engine.state === "ready";
}

function setupPlanOf(setup: SetupStatus): SetupPlan | null {
  if (setup.state === "needed" || setup.state === "running" || setup.state === "failed" || setup.state === "starting") {
    return setup.plan;
  }
  return null;
}

/** Plain stage label for Step 5 (hides uv / Python / wheel jargon by default). */
function plainSetupStage(setup: SetupStatus, engine: EngineStatus): { title: string; subtitle: string; stage: string } {
  if (setup.state === "starting") {
    return {
      title: "Starting speech engine",
      subtitle: "Everything is downloaded. Wren is loading the model and checking a short test clip.",
      stage: engine.state === "warming" ? "Warming up local speech model…" : "Starting local speech engine…",
    };
  }
  if (setup.state === "failed") {
    if (setup.paused) {
      return {
        title: "Setup paused",
        subtitle: "Everything downloaded so far is kept. Continue whenever you're ready.",
        stage: "Download paused",
      };
    }
    return {
      title: "Couldn't finish speech setup",
      subtitle: "Check your internet connection and try again. Wren picks up from where it stopped.",
      stage: "Download interrupted",
    };
  }
  if (setup.state === "running") {
    const label = /model/i.test(setup.stepLabel)
      ? "Downloading local speech model…"
      : /verify|check/i.test(setup.stepLabel)
        ? "Checking downloaded files…"
        : "Installing local speech runtime…";
    return {
      title: "Preparing local speech",
      subtitle: "This one-time download stays on your computer so dictation works offline.",
      stage: label,
    };
  }
  if (setup.state === "done" || setup.state === "notNeeded") {
    return {
      title: "Local speech is ready",
      subtitle: "The speech engine started and passed its self-check.",
      stage: "Ready",
    };
  }
  return {
    title: "Preparing local speech",
    subtitle: "Wren needs a one-time download to transcribe speech on this computer.",
    stage: "Waiting to start…",
  };
}

export default function WelcomeGuide({
  isMac,
  settings,
  setup,
  engine,
  others,
  resolvedTheme,
  onSwitchTheme,
  onSaveSettings,
  onShortcutChange,
  onStartSetup,
  onPauseSetup,
  onComplete,
  onSkip,
  replay = false,
  initialStep,
}: {
  isMac: boolean;
  settings: SettingsData;
  setup: SetupStatus;
  engine: EngineStatus;
  others: string[];
  resolvedTheme: ResolvedTheme;
  onSwitchTheme: (next: ThemeChoice) => Promise<void>;
  onSaveSettings: (patch: Partial<SettingsData>) => Promise<void>;
  onShortcutChange: (next: DictationShortcut) => void;
  onStartSetup: () => Promise<void>;
  onPauseSetup: () => Promise<void>;
  onComplete: () => Promise<void>;
  onSkip: () => Promise<void>;
  /** Opened from Settings -> General -> Run welcome guide. */
  replay?: boolean;
  /** Optional mock URL step override (`?welcome=profile`, etc.). */
  initialStep?: string | null;
}) {
  const steps = useMemo(() => welcomeSteps(isMac), [isMac]);
  const [step, setStep] = useState<WelcomeStepId>(() => parseInitialStep(isMac, initialStep));
  const [name, setName] = useState(settings.meetingName ?? "");
  const [devices, setDevices] = useState<string[] | null>(null);
  const [axOk, setAxOk] = useState<boolean | null>(isMac ? null : true);
  const [micProbeTick, setMicProbeTick] = useState(0);
  const [tried, setTried] = useState("");
  const [finishing, setFinishing] = useState(false);
  const startedBackgroundRef = useRef(false);

  // Reveal the native Tauri window as soon as the Welcome guide paints.
  useEffect(() => {
    requestAnimationFrame(() => requestAnimationFrame(mainReady));
  }, []);

  useEffect(() => {
    setName(settings.meetingName ?? "");
  }, [settings.meetingName]);

  // Load audio devices for Step 4 (and pre-load so Step 4 opens instantly).
  useEffect(() => {
    void audioDevices()
      .then(setDevices)
      .catch(() => setDevices([]));
  }, []);

  // Poll macOS Accessibility and Microphone permissions whenever the user returns from System Settings.
  useEffect(() => {
    if (!isMac) return;
    const check = () => {
      void accessibilityStatus().then(setAxOk).catch(() => setAxOk(true));
      if (step === "permissions") {
        setMicProbeTick((n) => n + 1);
      }
    };
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [isMac, step]);

  const micActive = step === "microphone" || (isMac && step === "permissions");
  const mic = useMicLevel(micActive, settings.micDevice, micProbeTick);
  const isReady = speechReady(setup, engine);
  const plan = setupPlanOf(setup);
  const where = isMac ? "Mac" : "PC";
  const osName = isMac ? "macOS" : "Windows";

  // Auto-advance past Step 5 ("Finishing setup") when the background setup finishes!
  // Never auto-advance when an explicit URL `?welcome=speech` preview asked to inspect Step 5.
  useEffect(() => {
    if (step === "speech" && isReady && initialStep !== "speech") {
      const t = window.setTimeout(() => setStep("try"), 450);
      return () => window.clearTimeout(t);
    }
  }, [step, isReady, initialStep]);

  const stepIndex = steps.findIndex((s) => s.id === step);

  const commitNameIfChanged = useCallback(async () => {
    const trimmed = name.trim();
    setName(trimmed);
    if (trimmed !== (settings.meetingName ?? "")) {
      await onSaveSettings({ meetingName: trimmed });
    }
  }, [name, settings.meetingName, onSaveSettings]);

  const goNext = useCallback(async () => {
    if (step === "welcome") {
      // Kick off the hardware-matched download in the background as soon as the user clicks Get started.
      if (!startedBackgroundRef.current && (setup.state === "needed" || (setup.state === "failed" && setup.paused)) && setup.plan.supported) {
        const space = spaceVerdict(setup.plan);
        if (space !== "short") {
          startedBackgroundRef.current = true;
          void onStartSetup();
        }
      }
      setStep("profile");
      return;
    }
    if (step === "profile") {
      await commitNameIfChanged();
      setStep(isMac ? "permissions" : "microphone");
      return;
    }
    if (step === "permissions") {
      setStep("microphone");
      return;
    }
    if (step === "microphone") {
      // Skip Step 5 automatically when speech is already ready (or replay mode with installed runtime).
      setStep(isReady ? "try" : "speech");
      return;
    }
    if (step === "speech") {
      setStep("try");
      return;
    }
    if (step === "try") {
      setFinishing(true);
      try {
        await onComplete();
      } finally {
        setFinishing(false);
      }
    }
  }, [step, setup, isMac, isReady, commitNameIfChanged, onStartSetup, onComplete]);

  const goBack = useCallback(async () => {
    if (step === "profile") {
      await commitNameIfChanged();
      setStep("welcome");
    } else if (step === "permissions") {
      setStep("profile");
    } else if (step === "microphone") {
      setStep(isMac ? "permissions" : "profile");
    } else if (step === "speech") {
      setStep("microphone");
    } else if (step === "try") {
      setStep(isReady ? "microphone" : "speech");
    }
  }, [step, isMac, isReady, commitNameIfChanged]);

  const pickMic = async (value: string) => {
    const next = value === "" ? null : value;
    try {
      await setAudioDevice(next);
      await onSaveSettings({ micDevice: next });
    } catch {
      // Keep current selection if audio device switch fails.
    }
  };

  const activeShortcut: DictationShortcut = settings.dictationShortcut?.keys?.length
    ? settings.dictationShortcut
    : defaultDictationShortcut(isMac);
  const prose = shortcutProse(isMac, activeShortcut);
  const greetingPreview = greeting(new Date().getHours(), name);
  const litDots = mic.state === "on" ? Math.round(mic.level * METER_DOTS) : 0;

  // Background download chip in top bar during Steps 2-4 so the user sees calm progress.
  const bgStatusChip: ReactNode = (() => {
    if (step === "welcome" || step === "speech") return null;
    if (setup.state === "running") {
      const pct = Math.round(setup.fraction * 100);
      return (
        <button type="button" className="welcome-bg-chip" onClick={() => setStep("speech")}>
          <span className="welcome-bg-chip__dot is-busy" aria-hidden="true" />
          <span>Setting up speech · {pct}%</span>
        </button>
      );
    }
    if (setup.state === "starting") {
      return (
        <button type="button" className="welcome-bg-chip" onClick={() => setStep("speech")}>
          <span className="welcome-bg-chip__dot is-busy" aria-hidden="true" />
          <span>Warming up speech…</span>
        </button>
      );
    }
    if (setup.state === "failed") {
      return (
        <button type="button" className="welcome-bg-chip is-warn" onClick={() => setStep("speech")}>
          <span className="welcome-bg-chip__dot is-warn" aria-hidden="true" />
          <span>{setup.paused ? "Speech paused" : "Speech setup needs attention"}</span>
        </button>
      );
    }
    if (isReady && !replay) {
      return (
        <span className="welcome-bg-chip is-ok">
          <Check size={12} strokeWidth={2.5} aria-hidden="true" />
          <span>Speech ready</span>
        </span>
      );
    }
    return null;
  })();

  const themeBtn = (value: ResolvedTheme, label: string, icon: ReactNode) => (
    <button
      type="button"
      className="theme-switch__btn"
      data-theme-opt={value}
      aria-pressed={resolvedTheme === value}
      onClick={() => void onSwitchTheme(value)}
    >
      {icon}
      {label}
    </button>
  );

  const stageInfo = plainSetupStage(setup, engine);
  const downloadSizeText = plan && plan.downloadBytes > 0 ? sizeLabel(plan.downloadBytes) : null;
  const diskShort = plan ? spaceVerdict(plan) === "short" : false;

  return (
    <div className={`welcome-shell ${isMac ? "welcome-shell--mac" : "welcome-shell--win"}`}>
      {!isMac && <WindowControls />}
      <header className="welcome-bar" data-tauri-drag-region="deep">
        {!inTauri && isMac && (
          <div className="mock-traffic" aria-hidden="true">
            <span className="mock-traffic__l mock-traffic__l--close" />
            <span className="mock-traffic__l mock-traffic__l--min" />
            <span className="mock-traffic__l mock-traffic__l--zoom" />
          </div>
        )}
        <div className="welcome-bar__brand">
          <WrenMark size={20} />
          <span className="welcome-bar__name">Wren</span>
        </div>

        <nav className="welcome-steps" aria-label="Welcome guide steps">
          {steps.map((s, idx) => {
            const active = s.id === step;
            const done = idx < stepIndex || (s.id === "speech" && isReady && stepIndex > idx);
            return (
              <button
                key={s.id}
                type="button"
                className={`welcome-step${active ? " is-active" : ""}${done ? " is-done" : ""}`}
                aria-current={active ? "step" : undefined}
                onClick={() => {
                  if (step === "profile") void commitNameIfChanged();
                  setStep(s.id);
                }}
              >
                <span className="welcome-step__dot" aria-hidden="true">
                  {done ? <Check size={10} strokeWidth={3} /> : idx + 1}
                </span>
                <span className="welcome-step__label">{s.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="welcome-bar__right">
          {bgStatusChip}
          <div className="theme-switch" role="group" aria-label="Appearance">
            {themeBtn("dark", "Dark", <Moon size={14} strokeWidth={1.5} aria-hidden="true" />)}
            {themeBtn("light", "Light", <Sun size={14} strokeWidth={1.5} aria-hidden="true" />)}
          </div>
        </div>
      </header>

      <div className="welcome-scroll">
        <div className="welcome-stage" key={step}>
          <section className="panel welcome-card" aria-label={steps[stepIndex]?.label ?? "Welcome"}>
            {/* ---------------- Step 1: Welcome ---------------- */}
            {step === "welcome" && (
              <>
                <DitherBand className="welcome-band welcome-band--hero" glow={setupGlow}>
                  <div className="welcome-hero">
                    <WrenTile size={44} />
                    <div className="welcome-hero__copy">
                      <p className="welcome-eyebrow">Welcome to Wren</p>
                      <h1 className="welcome-title">Free, local dictation on your {where}</h1>
                      <p className="welcome-sub">
                        Hold a shortcut, speak, let go, and Wren types where your cursor is. Your voice never leaves this {where}.
                      </p>
                    </div>
                  </div>
                </DitherBand>

                <div className="welcome-body">
                  <ul className="welcome-pillars" aria-label="How Wren works">
                    <li className="welcome-pillar">
                      <ShieldCheck size={16} strokeWidth={1.7} aria-hidden="true" />
                      <div>
                        <strong>100% local speech</strong>
                        <span>No account, no subscription, no audio sent to the cloud.</span>
                      </div>
                    </li>
                    <li className="welcome-pillar">
                      <Keyboard size={16} strokeWidth={1.7} aria-hidden="true" />
                      <div>
                        <strong>Works in every app</strong>
                        <span>Dictate into email, chat, docs, browsers, and coding tools.</span>
                      </div>
                    </li>
                    <li className="welcome-pillar">
                      <Sparkles size={16} strokeWidth={1.7} aria-hidden="true" />
                      <div>
                        <strong>Learns your words</strong>
                        <span>Fix a spelling once and Wren remembers it next time.</span>
                      </div>
                    </li>
                  </ul>

                  {plan && !plan.supported ? (
                    <div className="welcome-notice welcome-notice--warn" role="status">
                      <CircleAlert size={16} strokeWidth={1.9} aria-hidden="true" />
                      <div>
                        <strong>Automatic speech setup isn't available on this computer.</strong> Wren's local speech engine needs Windows on an x64 PC or a Mac with Apple Silicon.
                      </div>
                    </div>
                  ) : (
                    <>
                      {plan && plan.runtimeTier === "windowsCpu" && (
                        <div className="welcome-notice welcome-notice--info" role="status">
                          <Cpu size={16} strokeWidth={1.8} aria-hidden="true" />
                          <div>
                            <strong>Lighter processor mode{downloadSizeText ? ` (${downloadSizeText})` : ""}.</strong>{" "}
                            {plan.runtimeTierNote || "No NVIDIA graphics card detected. Wren will install a lighter model that runs on your processor. Dictation stays local, though slower than on a graphics card."}
                          </div>
                        </div>
                      )}
                      {diskShort && plan ? (
                        <div className="welcome-notice welcome-notice--danger" role="alert">
                          <TriangleAlert size={16} strokeWidth={1.9} aria-hidden="true" />
                          <div>
                            <strong>Low disk space.</strong> Local speech setup needs {sizeLabel(plan.neededBytes)} free while installing
                            {plan.freeBytes != null ? ` (${sizeLabel(plan.freeBytes)} free now)` : ""}. Free up some space before downloading.
                          </div>
                        </div>
                      ) : plan && plan.runtimeTier === "windowsCpu" ? null : !isReady && downloadSizeText ? (
                        <div className="welcome-notice welcome-notice--soft" role="status">
                          <Download size={16} strokeWidth={1.8} aria-hidden="true" />
                          <div>
                            <strong>One-time local speech download ({downloadSizeText}).</strong> It runs in the background while you finish these quick steps.
                          </div>
                        </div>
                      ) : (
                        <div className="welcome-notice welcome-notice--ok" role="status">
                          <Check size={16} strokeWidth={2.2} aria-hidden="true" />
                          <div>
                            <strong>Local speech is already installed on this {where}.</strong> Let's check your name, shortcut, and microphone.
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <footer className="welcome-foot">
                  <button type="button" className="welcome-skip" onClick={() => void onSkip()}>
                    {replay ? "Back to Settings" : "Skip for now"}
                  </button>
                  <Button variant="primary" icon={<ArrowRight size={15} strokeWidth={2} />} onClick={() => void goNext()}>
                    Get started
                  </Button>
                </footer>
              </>
            )}

            {/* ---------------- Step 2: Name & shortcut ---------------- */}
            {step === "profile" && (
              <>
                <DitherBand className="welcome-band" glow={setupGlow}>
                  <div className="welcome-head">
                    <p className="welcome-eyebrow">Step 2 of {steps.length}</p>
                    <h1 className="welcome-title">Make Wren yours</h1>
                    <p className="welcome-sub">
                      Home greeting preview: <strong className="welcome-preview-text">{greetingPreview}</strong>
                    </p>
                  </div>
                </DitherBand>

                <div className="welcome-body welcome-stack">
                  <div className="welcome-field">
                    <label className="welcome-label" htmlFor="welcome-name">
                      What should Wren call you? <span className="welcome-opt">(optional)</span>
                    </label>
                    <input
                      id="welcome-name"
                      className="input welcome-name-input"
                      value={name}
                      maxLength={60}
                      placeholder="First name or nickname"
                      onChange={(e) => setName(e.target.value)}
                      onBlur={() => void commitNameIfChanged()}
                    />
                    <p className="welcome-help">Used on Home and to label your own lines in meeting transcripts.</p>
                  </div>

                  <div className="welcome-divider" />

                  <div className="welcome-field">
                    <div className="welcome-label">Dictation shortcut</div>
                    <p className="welcome-help">
                      Keep the default or pick another right-hand modifier or two-modifier combination. You can change this anytime in Settings.
                    </p>
                    <ShortcutPicker
                      isMac={isMac}
                      value={activeShortcut}
                      compact
                      onChange={onShortcutChange}
                    />
                  </div>

                  {others.length > 0 && (
                    <div className="welcome-notice welcome-notice--warn" role="status">
                      <TriangleAlert size={16} strokeWidth={1.9} aria-hidden="true" />
                      <div>
                        <strong>{joinNames(others)} {others.length === 1 ? "is" : "are"} running.</strong> If {others.length === 1 ? "it uses" : "they use"} the same shortcut, both apps will paste. Pick a different shortcut above or close {others.length === 1 ? "it" : "them"}.
                      </div>
                    </div>
                  )}
                </div>

                <footer className="welcome-foot">
                  <Button variant="quiet" icon={<ChevronLeft size={15} strokeWidth={2} />} onClick={() => void goBack()}>
                    Back
                  </Button>
                  <div className="welcome-foot__right">
                    <button type="button" className="welcome-skip" onClick={() => void onSkip()}>
                      {replay ? "Close" : "Skip for now"}
                    </button>
                    <Button variant="primary" icon={<ArrowRight size={15} strokeWidth={2} />} onClick={() => void goNext()}>
                      Continue
                    </Button>
                  </div>
                </footer>
              </>
            )}

            {/* ---------------- Step 3: Permissions (macOS only) ---------------- */}
            {step === "permissions" && isMac && (
              <>
                <DitherBand className="welcome-band" glow={setupGlow}>
                  <div className="welcome-head">
                    <p className="welcome-eyebrow">Step 3 of {steps.length}</p>
                    <h1 className="welcome-title">Two macOS permissions</h1>
                    <p className="welcome-sub">
                      macOS requires these so Wren can hear your microphone, watch your dictation shortcut, and paste into any app.
                    </p>
                  </div>
                </DitherBand>

                <div className="welcome-body welcome-stack">
                  <div className="welcome-perm">
                    <span className="welcome-perm__icon" aria-hidden="true">
                      <Mic size={17} strokeWidth={1.7} />
                    </span>
                    <div className="welcome-perm__text">
                      <div className="welcome-perm__title">Microphone</div>
                      <p className="welcome-perm__desc">
                        {mic.state === "error"
                          ? mic.message
                          : "Lets Wren hear your voice while you hold your dictation shortcut."}
                      </p>
                    </div>
                    <div className="welcome-perm__action">
                      {mic.state === "on" ? (
                        <Chip tone="accent" icon={<Check size={13} strokeWidth={2.2} aria-hidden="true" />}>
                          Allowed
                        </Chip>
                      ) : (
                        <Button size="sm" variant="secondary" onClick={() => void popupOpenMicSettings()}>
                          Open Settings
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="welcome-perm">
                    <span className="welcome-perm__icon" aria-hidden="true">
                      <ShieldCheck size={17} strokeWidth={1.7} />
                    </span>
                    <div className="welcome-perm__text">
                      <div className="welcome-perm__title">Accessibility</div>
                      <p className="welcome-perm__desc">
                        {axOk
                          ? "Allowed in System Settings → Privacy & Security → Accessibility."
                          : `Lets Wren detect your shortcut globally and paste your dictated text. ${FIX_PERMISSIONS_HINT}`}
                      </p>
                    </div>
                    <div className="welcome-perm__action">
                      {axOk ? (
                        <Chip tone="accent" icon={<Check size={13} strokeWidth={2.2} aria-hidden="true" />}>
                          Allowed
                        </Chip>
                      ) : (
                        <div className="welcome-perm__btns">
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => void openAccessibilitySettings().then(() => accessibilityStatus().then(setAxOk))}
                          >
                            Allow in Settings
                          </Button>
                          <FixPermissionsButton
                            variant="ghost"
                            onDone={() => {
                              void accessibilityStatus().then(setAxOk).catch(() => {});
                              setMicProbeTick((n) => n + 1);
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <footer className="welcome-foot">
                  <Button variant="quiet" icon={<ChevronLeft size={15} strokeWidth={2} />} onClick={() => void goBack()}>
                    Back
                  </Button>
                  <div className="welcome-foot__right">
                    <button type="button" className="welcome-skip" onClick={() => void onSkip()}>
                      {replay ? "Close" : "Skip for now"}
                    </button>
                    <Button variant="primary" icon={<ArrowRight size={15} strokeWidth={2} />} onClick={() => void goNext()}>
                      Continue
                    </Button>
                  </div>
                </footer>
              </>
            )}

            {/* ---------------- Step 4: Microphone ---------------- */}
            {step === "microphone" && (
              <>
                <DitherBand className="welcome-band" glow={setupGlow}>
                  <div className="welcome-head">
                    <p className="welcome-eyebrow">Step {stepIndex + 1} of {steps.length}</p>
                    <h1 className="welcome-title">Check your microphone</h1>
                    <p className="welcome-sub">
                      Choose which microphone Wren should listen to, then say a few words to check the level.
                    </p>
                  </div>
                </DitherBand>

                <div className="welcome-body welcome-stack">
                  <div className="welcome-field">
                    <label className="welcome-label" htmlFor="welcome-mic-select">
                      Microphone
                    </label>
                    <select
                      id="welcome-mic-select"
                      className="select welcome-select"
                      value={settings.micDevice ?? ""}
                      onChange={(e) => void pickMic(e.target.value)}
                    >
                      <option value="">{osName} default</option>
                      {(devices ?? []).map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="welcome-meter-card">
                    <div className="welcome-meter-row">
                      <span className="mictest__end" aria-hidden="true">Quiet</span>
                      <div
                        className="mictest__meter"
                        role="meter"
                        aria-label="Microphone level"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={mic.state === "on" ? Math.round(mic.level * 100) : 0}
                      >
                        {Array.from({ length: METER_DOTS }, (_, i) => (
                          <span
                            key={i}
                            className={`mictest__dot ${i < litDots ? "is-lit" : ""} ${i >= METER_DOTS - 4 ? "is-hot" : ""}`}
                          />
                        ))}
                      </div>
                      <span className="mictest__end" aria-hidden="true">Loud</span>
                    </div>
                    <div className="welcome-meter-foot">
                      {mic.state === "error" ? (
                        <>
                          <span className="is-bad">{mic.message}</span>
                          <Button size="sm" variant="secondary" onClick={() => void popupOpenMicSettings()}>
                            Open microphone settings
                          </Button>
                        </>
                      ) : mic.state === "on" ? (
                        <span>
                          Listening to <strong>{mic.device ?? `${osName} default`}</strong>. Dots light up as you speak (amber means very loud).
                        </span>
                      ) : (
                        <span>Opening microphone…</span>
                      )}
                    </div>
                  </div>
                </div>

                <footer className="welcome-foot">
                  <Button variant="quiet" icon={<ChevronLeft size={15} strokeWidth={2} />} onClick={() => void goBack()}>
                    Back
                  </Button>
                  <div className="welcome-foot__right">
                    <button type="button" className="welcome-skip" onClick={() => void onSkip()}>
                      {replay ? "Close" : "Skip for now"}
                    </button>
                    <Button variant="primary" icon={<ArrowRight size={15} strokeWidth={2} />} onClick={() => void goNext()}>
                      Continue
                    </Button>
                  </div>
                </footer>
              </>
            )}

            {/* ---------------- Step 5: Finishing local speech setup ---------------- */}
            {step === "speech" && (
              <>
                <DitherBand className="welcome-band" glow={setupGlow}>
                  <div className="welcome-head">
                    <p className="welcome-eyebrow">Step {stepIndex + 1} of {steps.length}</p>
                    <h1 className="welcome-title">{stageInfo.title}</h1>
                    <p className="welcome-sub">{stageInfo.subtitle}</p>
                  </div>
                </DitherBand>

                <div className="welcome-body welcome-stack">
                  <div className="welcome-progress-box" aria-live="polite">
                    <div className="welcome-progress-top">
                      <span className="welcome-progress-stage">{stageInfo.stage}</span>
                      <span className="welcome-progress-pct num">
                        {setup.state === "running"
                          ? `${Math.round(setup.fraction * 100)}%`
                          : setup.state === "starting"
                            ? "98%"
                            : isReady
                              ? "100%"
                              : ""}
                      </span>
                    </div>
                    <DotProgress
                      fraction={
                        setup.state === "running"
                          ? setup.fraction
                          : setup.state === "starting"
                            ? 0.98
                            : isReady
                              ? 1
                              : 0
                      }
                      label="Local speech setup progress"
                      live={setup.state === "running" || setup.state === "starting"}
                      className="welcome-dotbar"
                    />
                    <div className="welcome-progress-actions">
                      {setup.state === "running" && (
                        <>
                          <span className="welcome-help">You can keep using other apps while this finishes.</span>
                          <Button size="sm" variant="secondary" icon={<Pause size={14} strokeWidth={2} />} onClick={() => void onPauseSetup()}>
                            Pause
                          </Button>
                        </>
                      )}
                      {setup.state === "failed" && (
                        <>
                          <span className={setup.paused ? "welcome-help" : "is-bad"}>{setup.message}</span>
                          <Button
                            size="sm"
                            variant="primary"
                            icon={setup.paused ? <Play size={14} strokeWidth={2} /> : <RotateCw size={14} strokeWidth={2} />}
                            onClick={() => void onStartSetup()}
                          >
                            {setup.paused ? "Continue download" : "Try again"}
                          </Button>
                        </>
                      )}
                      {setup.state === "needed" && setup.plan.supported && (
                        <>
                          <span className="welcome-help">
                            {downloadSizeText ? `One-time download (${downloadSizeText}).` : "Ready to verify local speech files."}
                          </span>
                          <Button size="sm" variant="primary" icon={<Download size={14} strokeWidth={2} />} onClick={() => void onStartSetup()}>
                            Start download
                          </Button>
                        </>
                      )}
                      {setup.state === "starting" && (
                        <span className="welcome-help">First startup takes a few extra seconds to warm up the model.</span>
                      )}
                    </div>
                  </div>

                  {plan && (
                    <details className="welcome-details">
                      <summary className="welcome-details__summary">
                        <Info size={14} strokeWidth={1.8} aria-hidden="true" />
                        <span>Technical details</span>
                      </summary>
                      <div className="welcome-details__body">
                        <ul className="welcome-parts-list">
                          {plan.parts.map((p) => (
                            <li key={p.id}>
                              <span>{setupPartLabel(p.id, p.label)}</span>
                              <span className="num">{p.done ? "Installed" : sizeLabel(p.bytes)}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="welcome-details__path">
                          Installs into <code>{plan.location}</code>
                        </p>
                      </div>
                    </details>
                  )}
                </div>

                <footer className="welcome-foot">
                  <Button variant="quiet" icon={<ChevronLeft size={15} strokeWidth={2} />} onClick={() => void goBack()}>
                    Back
                  </Button>
                  <div className="welcome-foot__right">
                    <button type="button" className="welcome-skip" onClick={() => void onSkip()}>
                      Skip for now
                    </button>
                    <Button variant={isReady ? "primary" : "secondary"} icon={<ArrowRight size={15} strokeWidth={2} />} onClick={() => void goNext()}>
                      {isReady ? "Continue" : "Continue anyway"}
                    </Button>
                  </div>
                </footer>
              </>
            )}

            {/* ---------------- Step 6: Try it & finish ---------------- */}
            {step === "try" && (
              <>
                <DitherBand className="welcome-band welcome-band--try" glow={homeGlow}>
                  <div className="welcome-head">
                    {isReady ? (
                      <p className="welcome-ready-pill">
                        <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                        Speech is ready
                      </p>
                    ) : (
                      <p className="welcome-eyebrow">Final step</p>
                    )}
                    <h1 className="welcome-title">Try your first dictation</h1>
                    <p className="welcome-sub">
                      Click the box below, hold {prose.hold} while you speak, then let go. Double-tap {prose.pronoun} for hands-free.
                    </p>
                  </div>
                  <div className="welcome-hotkey-glass">
                    <span>Hold</span>
                    <KeyChord keys={dictationKeysFor(isMac, activeShortcut)} />
                  </div>
                </DitherBand>

                <div className="welcome-body welcome-stack">
                  <div className="welcome-try-wrap">
                    <textarea
                      id="welcome-try-box"
                      className="input welcome-try-box"
                      rows={3}
                      value={tried}
                      onChange={(e) => setTried(e.target.value)}
                      placeholder={
                        isReady
                          ? "Click here, hold your shortcut, and say a sentence…"
                          : "Speech setup is still finishing. You can still test this anytime from Home."
                      }
                      aria-label="Try dictating here"
                    />
                    {tried.trim().length > 0 && (
                      <div className="welcome-try-ok" role="status">
                        <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                        <span>Dictation is working.</span>
                      </div>
                    )}
                  </div>

                  {others.length > 0 && (
                    <div className="welcome-notice welcome-notice--warn" role="status">
                      <TriangleAlert size={16} strokeWidth={1.9} aria-hidden="true" />
                      <div>
                        <strong>{joinNames(others)} {others.length === 1 ? "is" : "are"} running.</strong> Close {others.length === 1 ? "it" : "them"} if you see duplicate pastes.
                      </div>
                    </div>
                  )}

                  <div className="welcome-autostart">
                    <div>
                      <div className="welcome-label">{isMac ? "Start at login" : "Start with Windows"}</div>
                      <p className="welcome-help">
                        {isMac
                          ? "Open Wren quietly in your menu bar when you sign in."
                          : "Open Wren quietly in your system tray when you sign in."}
                      </p>
                    </div>
                    <Toggle
                      checked={settings.startWithWindows}
                      onChange={(v) => void onSaveSettings({ startWithWindows: v })}
                      label={isMac ? "Start at login" : "Start with Windows"}
                    />
                  </div>
                </div>

                <footer className="welcome-foot">
                  <Button variant="quiet" icon={<ChevronLeft size={15} strokeWidth={2} />} onClick={() => void goBack()}>
                    Back
                  </Button>
                  <Button variant="primary" disabled={finishing} onClick={() => void goNext()}>
                    {replay ? "Done" : "Start using Wren"}
                  </Button>
                </footer>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
