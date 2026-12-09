// Main window shell (the C2 window frame): the sidebar, the main area's top strip with the page name and
// the Dark / Light switch (it never scrolls), the scrolling page below, toasts, and the app-wide banners:
// another dictation app (Willow, Glaido) running, and the one-time Cohere Transcribe 2 Nano offer. It owns
// the Model picker's state (lib/useSpeechModels.ts), so the banner and Settings share one download.
// Styles: styles/frame.css.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { EngineStatus, Settings as SettingsData, SetupStatus, UpdateStatus } from "./lib/types";
import {
  accessibilityStatus,
  engineStatus,
  getSettings,
  mainReady,
  onEngineStatus,
  onOpenUpdates,
  onRuntimeSetup,
  onShortcutChanged,
  onUpdateStatus,
  openAccessibilitySettings,
  otherAppsRunning,
  runtimeSetupCancel,
  runtimeSetupInstallBackupModel,
  runtimeSetupStart,
  runtimeSetupStatus,
  runtimeSetupUpgradeToGpu,
  saveSettings,
  setWindowTheme,
  showMainAfter,
  subscribe,
  updateCheck,
  updateInstall,
  updateStatus,
} from "./lib/api";
import { useConstants } from "./lib/useConstants";
import { updateCachedShortcut } from "./lib/useDictationShortcut";
import { useNavCounts } from "./lib/useNavCounts";
import { fadePage } from "./lib/loadIn";
import {
  applyDomTheme,
  normalizeThemePreference,
  readCachedTheme,
  themeGuess,
  toSettingsTheme,
  urlThemeOverride,
  type ResolvedTheme,
  type ThemeChoice,
} from "./lib/theme";
import { Sidebar, type PageId } from "./components/Sidebar";
import { WindowControls } from "./components/WindowControls";
import { setupActive } from "./lib/sidebar";
import { ToastProvider, useToast } from "./components/Toast";
import { AccessibilityBanner, ModelOfferBanner, OthersBanner } from "./components/Banner";
import { useSpeechModels } from "./lib/useSpeechModels";
import { OFFER_MODEL_ID, upgradeOffer } from "./lib/speechModels";
import { sizeLabel } from "./lib/setupSpace";
import { Moon, Sun } from "./components/Icon";
import { PageTitleReport } from "./components/PageHeader";
import Home from "./pages/Home";
import Meetings from "./pages/Meetings";
import { QuitConfirm } from "./pages/meeting/QuitConfirm";
import { inTauri } from "./lib/api";
import { meetingActive, onConfirmQuit, onMeetingEvent } from "./lib/meetings";
import History from "./pages/History";
import Dictionary from "./pages/Dictionary";
import Stats from "./pages/Stats";
import Settings from "./pages/Settings";
import Setup from "./pages/Setup";
import WelcomeGuide from "./pages/WelcomeGuide";

/** How long the theme switch's colour cross-fade class stays on (frame.css `html.theme-anim`). */
const THEME_FADE_MS = 260;

const TITLES: Record<PageId, string> = {
  home: "Home",
  meetings: "Meetings",
  history: "History",
  dictionary: "Dictionary",
  stats: "Stats",
  settings: "Settings",
  setup: "Setup",
};

function initialPage(): PageId {
  const h = location.hash.replace("#", "") as PageId;
  return h in TITLES ? h : "home";
}

/** Cross-fade the page's colours for a moment when the user switches theme (as the C2 mock-up does).
 *  Not on first paint, not for OS theme changes, and not with reduced motion. */
let themeFadeTimer = 0;
function fadeThemeChange(): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const html = document.documentElement;
  html.classList.add("theme-anim");
  window.clearTimeout(themeFadeTimer);
  themeFadeTimer = window.setTimeout(() => html.classList.remove("theme-anim"), THEME_FADE_MS);
}

/** A short fade whenever the stage gets a new page: a switch in the sidebar, or Meetings opening a meeting or
 *  going back to the list (lib/loadIn.ts fadePage). Watched on the stage itself, so the fade is in place
 *  before the new page's first frame. */
function usePageFade(stage: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const mo = new MutationObserver(() => fadePage(el));
    mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, [stage]);
}

function AppShell() {
  const [page, setPage] = useState<PageId>(initialPage);
  const [engine, setEngine] = useState<EngineStatus>({ state: "unknown" });
  const [setup, setSetup] = useState<SetupStatus>({ state: "notNeeded" });
  const [savedSettings, setSavedSettings] = useState<SettingsData | null>(null);
  const [welcomeReplay, setWelcomeReplay] = useState(false);
  const setupShownRef = useRef(false);
  const [update, setUpdate] = useState<UpdateStatus>({ state: "idle" });
  const [typingWpm, setTypingWpm] = useState<number | undefined>(undefined);
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(() => themeGuess(readCachedTheme()));
  /** False while the theme is only the pre-paint's guess (nothing cached: a new install, or the first launch
   *  after updating from a version that cached System by removing the key). A guess is never cached and never
   *  sent to the native title bar, which Rust coloured from the saved settings at startup (code review #9). */
  const [themeKnown, setThemeKnown] = useState(() => readCachedTheme() !== null);
  const themeKnownAtStart = useRef(themeKnown);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => applyDomTheme(themeGuess(readCachedTheme()), false));
  const constants = useConstants();
  const [others, setOthers] = useState<string[]>([]);
  const [bannerHiddenFor, setBannerHiddenFor] = useState<string | null>(null);
  const [accessibilityOk, setAccessibilityOk] = useState(true);
  const [accessibilityDismissed, setAccessibilityDismissed] = useState(false);
  const [settingsFocus, setSettingsFocus] = useState<{ group: "engine" | "updates" | "meetings" | "ai"; at: number } | null>(null);
  const [meetingLive, setMeetingLive] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);

  useEffect(() => {
    void meetingActive().then((a) => setMeetingLive(!!a)).catch(() => {});
    const offMock = () => setConfirmQuit(true);
    if (!inTauri) window.addEventListener("wren-mock-confirm-quit", offMock);
    const off = subscribe([
      onMeetingEvent((e) => {
        if (e.kind === "status") setMeetingLive(!!e.active);
      }),
      onConfirmQuit(() => setConfirmQuit(true)),
    ]);
    return () => {
      off();
      window.removeEventListener("wren-mock-confirm-quit", offMock);
    };
  }, []);
  const updateRef = useRef<UpdateStatus>(update);
  updateRef.current = update;
  const settingsRef = useRef<SettingsData | null>(null);
  const toast = useToast();

  // Keep DOM + native Windows caption synced with themeChoice and OS theme changes.
  useEffect(() => {
    const resolved = applyDomTheme(themeChoice, themeKnown);
    setResolvedTheme(resolved);
    if (themeKnown) void setWindowTheme(toSettingsTheme(themeChoice)).catch(() => {});

    if (themeChoice !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      setResolvedTheme(applyDomTheme("system", false));
      void setWindowTheme(null).catch(() => {});
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeChoice, themeKnown]);

  // Home says when it has painted with its data; any other first page once it has painted.
  useEffect(() => {
    if (initialPage() !== "home") requestAnimationFrame(() => requestAnimationFrame(mainReady));
  }, []);

  const checkForUpdate = useCallback(async () => {
    try {
      const next = await updateCheck();
      setUpdate(next);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e || "Couldn't check for updates.");
      setUpdate({ state: "error", message: msg, version: null });
    }
  }, []);

  const installUpdate = useCallback(async () => {
    try {
      await updateInstall();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e || "The update didn't finish.");
      toast.show(msg, { tone: "danger" });
    }
  }, [toast]);

  useEffect(() => {
    void engineStatus().then(setEngine).catch(() => setEngine({ state: "unknown" }));
    void updateStatus().then(setUpdate).catch(() => {});
    const settings = getSettings();
    // Nothing cached: the pre-paint could only guess the theme, so the window stays hidden until the saved
    // settings say which it is (Rust still shows it after its fallback). Home's main_ready comes later than
    // this effect: it waits on its own reads.
    if (!themeKnownAtStart.current) showMainAfter(settings);
    void settings
      .then((s) => {
        settingsRef.current = s;
        setSavedSettings(s);
        setTypingWpm(s.typingWpm);
        updateCachedShortcut(s.dictationShortcut);
        if (!urlThemeOverride()) {
          setThemeChoice(normalizeThemePreference(s.theme));
          setThemeKnown(true);
        }
      })
      .catch(() => {
        // No settings: keep the guess on screen, but never cache it. The title bar follows the page.
        if (!themeKnownAtStart.current) void setWindowTheme(toSettingsTheme(themeGuess(null))).catch(() => {});
      });
    void runtimeSetupStatus()
      .then((s) => {
        setSetup(s);
        // Wait for settings so a fresh install (onboardingCompleted === false) never races into the
        // standalone Setup page before WelcomeGuide mounts.
        void settings
          .then((st) => {
            if (st.onboardingCompleted && setupActive(s) && !setupShownRef.current) {
              setupShownRef.current = true;
              setPage("setup");
            }
          })
          .catch(() => {});
      })
      .catch(() => {});
    return subscribe([
      onRuntimeSetup(setSetup),
      onEngineStatus(setEngine),
      onUpdateStatus(setUpdate),
      onShortcutChanged((next) => {
        updateCachedShortcut(next);
        setSavedSettings((prev) => {
          const updated = prev ? { ...prev, dictationShortcut: next } : prev;
          if (updated) settingsRef.current = updated;
          return updated;
        });
      }),
      onOpenUpdates(() => {
        setPage("settings");
        setSettingsFocus({ group: "updates", at: Date.now() });
        const st = updateRef.current.state;
        if (st === "idle" || st === "upToDate" || st === "error") {
          void checkForUpdate();
        }
      }),
    ]);
  }, [checkForUpdate]);

  useEffect(() => {
    const check = () => {
      void otherAppsRunning()
        .then(setOthers)
        .catch(() => setOthers([]));
      if (constants.platform === "macos") {
        void accessibilityStatus()
          .then(setAccessibilityOk)
          .catch(() => setAccessibilityOk(true));
      }
    };
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [constants.platform]);

  useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace("#", "") as PageId;
      if (h in TITLES) setPage(h);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (location.hash !== `#${page}`) history.replaceState(null, "", `${location.pathname}${location.search}#${page}`);
    document.title = page === "home" ? "Wren" : `${TITLES[page]} · Wren`;
  }, [page]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  usePageFade(stageRef);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
    setScrolled(false);
  }, [page]);
  /** The page's own title is on screen (components/PageHeader.tsx): the strip then leaves the page name out,
   *  so it isn't shown twice. Home has no title of its own, so its strip always says "Home". */
  const [titleOnScreen, setTitleOnScreen] = useState(false);
  const navCounts = useNavCounts(page);

  const onSaved = useCallback((s: SettingsData) => {
    settingsRef.current = s;
    setSavedSettings(s);
    setTypingWpm(s.typingWpm);
    updateCachedShortcut(s.dictationShortcut);
    setThemeChoice(normalizeThemePreference(s.theme));
    setThemeKnown(true);
  }, []);

  const switchTheme = useCallback(async (next: ThemeChoice) => {
    fadeThemeChange();
    setThemeChoice(next);
    setThemeKnown(true);
    const stored = settingsRef.current ?? (await getSettings().catch(() => null));
    if (!stored) return;
    const updated: SettingsData = { ...stored, theme: toSettingsTheme(next) };
    settingsRef.current = updated;
    await saveSettings(updated).catch(() => {});
  }, []);

  const select = useCallback((p: PageId) => {
    setSettingsFocus(null);
    setPage(p);
  }, []);

  const openMeetingSettings = useCallback(() => {
    setPage("settings");
    setSettingsFocus({ group: "ai", at: Date.now() });
  }, []);

  const openEngine = useCallback(() => {
    if (engine.state === "needsSetup" || setupActive(setup)) {
      setPage("setup");
      return;
    }
    setPage("settings");
    setSettingsFocus({ group: "engine", at: Date.now() });
  }, [engine.state, setup]);

  const startBackupModel = useCallback(async () => {
    setPage("setup");
    try {
      await runtimeSetupInstallBackupModel();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e || "Couldn't download the backup model."), { tone: "danger" });
    }
  }, [toast]);

  const startGpuUpgrade = useCallback(async () => {
    setPage("setup");
    try {
      await runtimeSetupUpgradeToGpu();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e || "Couldn't start the GPU upgrade."), { tone: "danger" });
    }
  }, [toast]);

  const startSetup = useCallback(
    async (repair = false, modelId?: string) => {
      setPage("setup");
      try {
        await runtimeSetupStart(repair, modelId);
      } catch (e) {
        toast.show(e instanceof Error ? e.message : String(e || "Couldn't start speech setup."), { tone: "danger" });
      }
    },
    [toast],
  );

  // ---- Model picker and the Cohere offer
  /** Goes up when Rust changed the saved settings itself (a model switch), so pages read them again. */
  const [settingsReload, setSettingsReload] = useState(0);
  const models = useSpeechModels({
    engine,
    onNeedsSetup: (modelId) => {
      toast.show("Updating the speech engine first.");
      void startSetup(false, modelId);
    },
    onSwitched: () => {
      setSettingsReload((n) => n + 1);
      void getSettings()
        .then((s) => {
          settingsRef.current = s;
          setSavedSettings(s);
        })
        .catch(() => {});
    },
    onError: (message) => toast.show(message, { tone: "danger" }),
    onRemoved: (label) => toast.show(`Removed ${label}.`, { tone: "success" }),
  });
  const refreshModels = models.refresh;
  // A meeting or Setup starting or ending turns switching (and, for Setup, removing) off or on.
  const setupRunning = setup.state === "running" || setup.state === "starting";
  useEffect(() => {
    void refreshModels();
  }, [meetingLive, setupRunning, refreshModels]);
  // Setup has updated an old speech runtime: now pick (or download) the model that sent the user there.
  const { afterSetup, afterSetupModel } = models;
  useEffect(() => {
    if (setup.state === "done" && afterSetupModel) void afterSetup();
  }, [setup.state, afterSetupModel, afterSetup]);
  const offer = upgradeOffer(models.list, {
    dismissed: models.dismissed,
    setupActive: setupActive(setup) || page === "setup",
    download: models.download,
  });
  const offerTarget = models.list?.models.find((m) => m.id === OFFER_MODEL_ID);

  const startWelcomeSetup = useCallback(async () => {
    try {
      await runtimeSetupStart(false);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e || "Couldn't start speech setup."), { tone: "danger" });
    }
  }, [toast]);

  const saveWelcomePatch = useCallback(
    async (patch: Partial<SettingsData>) => {
      const base = settingsRef.current ?? (await getSettings().catch(() => null));
      if (!base) return;
      const updated: SettingsData = { ...base, ...patch };
      settingsRef.current = updated;
      setSavedSettings(updated);
      setTypingWpm(updated.typingWpm);
      updateCachedShortcut(updated.dictationShortcut);
      await saveSettings(updated).catch(() => {});
    },
    [],
  );

  const completeWelcome = useCallback(async () => {
    if (welcomeReplay) {
      setWelcomeReplay(false);
      return;
    }
    await saveWelcomePatch({ onboardingCompleted: true });
    select("home");
  }, [welcomeReplay, saveWelcomePatch, select]);

  const skipWelcome = useCallback(async () => {
    if (welcomeReplay) {
      setWelcomeReplay(false);
      return;
    }
    await saveWelcomePatch({ onboardingCompleted: true });
    select("home");
  }, [welcomeReplay, saveWelcomePatch, select]);

  const finishSetup = useCallback(() => {
    setSetup({ state: "notNeeded" });
    select("home");
  }, [select]);

  const othersKey = others.join(",");
  const showBanner = others.length > 0 && bannerHiddenFor !== othersKey;
  const showAccessibilityBanner = constants.platform === "macos" && !accessibilityOk && !accessibilityDismissed;
  const mac = constants.platform === "macos";
  const initialWelcomeStep = !inTauri ? new URLSearchParams(location.search).get("welcome") : null;
  const showWelcome = savedSettings != null && (welcomeReplay || savedSettings.onboardingCompleted === false);

  if (showWelcome) {
    return (
      <>
        {confirmQuit && <QuitConfirm onClose={() => setConfirmQuit(false)} />}
        <WelcomeGuide
          isMac={mac}
          settings={savedSettings}
          setup={setup}
          engine={engine}
          others={others}
          resolvedTheme={resolvedTheme}
          onSwitchTheme={switchTheme}
          onSaveSettings={saveWelcomePatch}
          onShortcutChange={(next) => {
            updateCachedShortcut(next);
            setSavedSettings((prev) => {
              const updated = prev ? { ...prev, dictationShortcut: next } : prev;
              if (updated) settingsRef.current = updated;
              return updated;
            });
          }}
          onStartSetup={startWelcomeSetup}
          onPauseSetup={async () => {
            await runtimeSetupCancel().catch(() => {});
          }}
          onComplete={completeWelcome}
          onSkip={skipWelcome}
          replay={welcomeReplay}
          initialStep={welcomeReplay ? null : initialWelcomeStep}
        />
      </>
    );
  }

  const themeButton = (value: ResolvedTheme, label: string, icon: ReactNode) => (
    <button
      type="button"
      className="theme-switch__btn"
      data-theme-opt={value}
      aria-pressed={resolvedTheme === value}
      onClick={() => {
        if (resolvedTheme !== value || themeChoice === "system") void switchTheme(value);
      }}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className={`shell ${mac ? "shell--mac" : "shell--win"}`}>
      <Sidebar
        page={page}
        onSelect={select}
        engine={engine}
        onOpenEngine={openEngine}
        update={update}
        onInstallUpdate={() => void installUpdate()}
        meetingLive={meetingLive}
        setup={setup}
        counts={navCounts}
        starfield={savedSettings?.starfield ?? false}
      />
      {confirmQuit && <QuitConfirm onClose={() => setConfirmQuit(false)} />}
      {!mac && <WindowControls />}
      <main className="main">
        {/* There's no title bar (transparent on the Mac, none on Windows), so this strip drags the window. Its
            buttons don't: Tauri's drag script skips them. */}
        <header
          className={`main-head${scrolled ? " is-scrolled" : ""}${titleOnScreen ? "" : " has-title"}`}
          data-tauri-drag-region="deep"
        >
          <div className="main-head__inner">
            <div className="main-head__title" aria-hidden={titleOnScreen || undefined}>
              {TITLES[page]}
            </div>
            <div className="theme-switch" role="group" aria-label="Appearance">
              {themeButton("dark", "Dark", <Moon size={14} strokeWidth={1.5} aria-hidden="true" />)}
              {themeButton("light", "Light", <Sun size={14} strokeWidth={1.5} aria-hidden="true" />)}
            </div>
          </div>
        </header>
        <div className="main-scroll" ref={scrollRef} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>
          {showAccessibilityBanner && (
            <AccessibilityBanner
              shortcut={savedSettings?.dictationShortcut}
              onAllow={() =>
                void openAccessibilitySettings()
                  .then(() => accessibilityStatus().then(setAccessibilityOk))
                  .catch(() => {})
              }
              onDismiss={() => setAccessibilityDismissed(true)}
              onFixed={() => void accessibilityStatus().then(setAccessibilityOk).catch(() => {})}
            />
          )}
          {offer && (
            <ModelOfferBanner
              offer={offer}
              size={offerTarget && offerTarget.downloadBytes > 0 ? sizeLabel(offerTarget.downloadBytes) : null}
              onAccept={() => void (offerTarget?.installed ? models.select(offer.modelId) : models.startDownload(offer.modelId))}
              onKeep={() => void models.dismiss()}
              onCancel={() => void models.cancel()}
            />
          )}
          {showBanner && (
            <OthersBanner
              names={others}
              onDismiss={() => setBannerHiddenFor(othersKey)}
              onMore={page === "settings" ? undefined : () => select("settings")}
            />
          )}
          <div className="stage-inner" ref={stageRef}>
            <PageTitleReport.Provider value={setTitleOnScreen}>
            <Fragment key={page}>
              {page === "home" && (
                <Home
                  typingWpm={typingWpm}
                  userName={savedSettings?.meetingName ?? ""}
                  dictationShortcut={savedSettings?.dictationShortcut}
                  onOpenHistory={() => select("history")}
                  onOpenMeetings={() => select("meetings")}
                />
              )}
              {page === "setup" && (
                <Setup
                  setup={setup}
                  engine={engine}
                  isMac={constants.platform === "macos"}
                  micDevice={savedSettings?.micDevice ?? null}
                  dictationShortcut={savedSettings?.dictationShortcut}
                  onStart={() => void startSetup(setup.state === "failed" && setup.step === "engine")}
                  onPause={() => void runtimeSetupCancel()}
                  onFinish={finishSetup}
                />
              )}
              {page === "meetings" && <Meetings userName={savedSettings?.meetingName ?? ""} onOpenSettings={openMeetingSettings} />}
              {page === "history" && <History />}
              {page === "dictionary" && <Dictionary />}
              {page === "stats" && <Stats typingWpm={typingWpm} />}
              {page === "settings" && (
                <Settings
                  engine={engine}
                  others={others}
                  onSaved={onSaved}
                  focus={settingsFocus}
                  update={update}
                  onCheckUpdate={checkForUpdate}
                  onInstallUpdate={installUpdate}
                  themeChoice={themeChoice}
                  onThemeChange={switchTheme}
                  onRepairSpeech={() => void startSetup(true)}
                  onInstallBackupModel={() => void startBackupModel()}
                  onUpgradeToGpu={() => void startGpuUpgrade()}
                  onOpenWelcome={() => setWelcomeReplay(true)}
                  models={models}
                  reloadKey={settingsReload}
                />
              )}
            </Fragment>
            </PageTitleReport.Provider>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
