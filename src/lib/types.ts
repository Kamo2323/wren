// Shapes shared with the Rust side. Rust structs use serde camelCase; these mirror them.
import type { ResolvedTheme } from "./theme";
import type { MeetingAudioSource } from "./meetingTypes";

export type { MeetingAudioSource };

/** What the session (Task 8) emits on "popup://state". Rust: enum with serde tag = "kind", camelCase. */
export type PopupState =
  | { kind: "hidden" }
  | { kind: "listening"; cpu: boolean }
  | { kind: "handsfree"; startedAtMs: number; cpu: boolean }
  | { kind: "warming" }
  | { kind: "transcribing"; sinceMs: number }
  | { kind: "pasted" }
  | { kind: "nothing" }
  /** `recording`: shown during a recording (silent mic) — stays until replaced, no countdown. */
  | { kind: "noSound"; recording: boolean }
  | { kind: "notPasted"; text: string }
  | { kind: "learned"; from: string; to: string; entryId: number }
  | { kind: "error"; message: string }
  | { kind: "capWarning"; remainingMs: number; mode: "hold" | "handsFree" };

export type PopupKind = PopupState["kind"];

export interface UiConstants {
  platform: "windows" | "macos";
  retentionHours: number;
  typingWpmDefault: number;
  popupWindowW: number;
  popupWindowH: number;
  recordingWarnMs: number;
  maxRecordingMs: number;
  popupPastedMs: number;
  popupStillWorkingAfterMs: number;
  popupNothingMs: number;
  popupNoSoundMs: number;
  popupNotPastedMs: number;
  popupLearnedMs: number;
  popupErrorMs: number;
}

export interface EngineSettings {
  model: string;
  computeType: string;
  beamSize: number;
  cpuFallbackModel: string;
  language: string;
  vadFilter: boolean;
  conditionOnPreviousText: boolean;
}

export interface AiCleanupSettings {
  enabled: boolean;
  /** "claude-haiku-5-5" (default) | "claude-sonnet-5-5" */
  model: string;
  /** How much Claude may change text going into coding apps. */
  codingStyle: "rewrite" | "tidy";
}

export type ModifierKey =
  | "leftCtrl"
  | "rightCtrl"
  | "leftAlt"
  | "rightAlt"
  | "leftShift"
  | "rightShift"
  | "leftMeta"
  | "rightMeta"
  | "fn";

export interface DictationShortcut {
  keys: ModifierKey[];
}

export interface DictationShortcutPreset {
  id: string;
  label: string;
  shortcut: DictationShortcut;
  isDefault: boolean;
}

/** Live press-to-record event from Rust (`hotkey::recorder::ShortcutRecordEvent`, event `app://shortcut-record`). */
export type ShortcutRecordEvent =
  | { state: "listening"; held: ModifierKey[] }
  | { state: "captured"; shortcut: DictationShortcut }
  | { state: "invalid"; keys: ModifierKey[]; message: string }
  | { state: "cancelled" };

export interface Settings {
  version: number;
  engine: EngineSettings;
  micDevice: string | null;
  alwaysOpenMic: boolean;
  typingWpm: number;
  startWithWindows: boolean;
  sounds: boolean;
  aiCleanup: AiCleanupSettings;
  watcherEnabled: boolean | null;
  willowSeedImported: boolean;
  /** Colour theme preference: `null` / omitted follows the OS, or `"dark"` / `"light"`. New installs start on `"dark"`. */
  theme?: ResolvedTheme | null;
  /** Settings → Appearance → Starfield: the patch of stars behind the sidebar's logo. Off by default
   *  (src-tauri/src/settings.rs). */
  starfield: boolean;
  /** Name on the user's own meeting lines. */
  meetingName: string;
  /** Default Meeting audio source: `"smart"` (Teams isolated when active, else all system audio) or `"allSound"`. */
  meetingAudioSource: MeetingAudioSource;
  /** "claude-opus-5-5" | "claude-sonnet-5-5" */
  claudeModel: string;
  /** Save each meeting's Teams readings and lines next to its audio (off by default). */
  saveCallDiagnostics: boolean;
  /** The one-time Cohere Transcribe 2 Nano offer is answered. Only `dismiss_cohere_upgrade_offer` and
   *  `speech_model_select` change it; `save_settings` keeps Rust's value (and Rust's engine model). */
  cohereOfferResolved?: boolean;
  /** User-configurable Dictation shortcut (1 or 2 modifier keys). */
  dictationShortcut?: DictationShortcut;
  /** Whether the Welcome guide has been completed or skipped. */
  onboardingCompleted?: boolean;
}

/** Task 4 `Mode`. Serialised in camelCase; "handsfree" is accepted too (it is how the DB stores it). */
export type Mode = "hold" | "handsFree" | "handsfree";
export type PasteOutcome = "pasted" | "notPasted" | "copied" | "failed" | "not_pasted";

export interface TranscriptionRow {
  id: string;
  createdAtUtc: string; // RFC 3339
  mode: Mode;
  durationMs: number;
  finalText: string;
  rawText: string;
  words: number;
  targetProcess: string;
  pasteOutcome: PasteOutcome;
}

export interface DayPoint {
  date: string; // YYYY-MM-DD, local
  words: number;
  speakingMs: number; // speaking time that day; 0 = nothing spoken (a gap in the WPM trend)
}

export interface Stats {
  timeSavedMsAll: number;
  timeSavedMsWeek: number;
  wpmToday: number | null;
  wpmAll: number | null;
  streakDays: number;
  busiestHour: number | null;
  wordsToday: number;
  wordsWeek: number;
  wordsAll: number;
  dictationsAll: number;
  /** Dictations so far today (local), deleted ones included: Home's summary line. */
  dictationsToday: number;
  daily: DayPoint[]; // 30 entries, oldest first
  hourly: number[]; // 24 entries
}

export type EntryKind = "term" | "replacement";
export type EntrySource = "willowSeed" | "manual" | "learnedHistory" | "learnedPaste";
export type EntryStatus = "candidate" | "active" | "disabled";

export interface DictionaryEntry {
  id: number;
  kind: EntryKind;
  fromText: string | null;
  toText: string;
  source: EntrySource;
  status: EntryStatus;
  observations: number;
  hits: number;
  createdAt: string;
}

/** Result of `history_fix_word`: the replacement it created and, maybe, a new dictionary term. */
export interface FixWordResult {
  replacement: DictionaryEntry;
  term: DictionaryEntry | null;
}

/** Hardware-matched speech runtime tier (`runtime_setup::RuntimeTier`). */
export type RuntimeTier = "appleSilicon" | "windowsGpu" | "windowsCpu" | "unsupported";

/** Normalised engine status for the UI (see `normaliseEngineStatus` in api.ts). */
export type EngineStatus =
  | { state: "starting" }
  | { state: "warming" }
  | { state: "ready"; model: string; device: "cuda" | "cpu" | string; vramMb: number }
  | { state: "failed"; reason: string; backupModelMissing?: boolean }
  /** First run: the speech runtime or model isn't installed yet (in-app setup fixes it). */
  | { state: "needsSetup"; reason: string }
  | { state: "unknown" };

/** One thing first-run speech setup installs (`runtime_setup::Part`). */
export interface SetupPart {
  id: string;
  label: string;
  bytes: number;
  done: boolean;
}

/** What setup would do on this computer (`runtime_setup::Plan`). */
export interface SetupPlan {
  supported: boolean;
  platform: "windows" | "macos" | "other";
  runtimeTier: RuntimeTier;
  runtimeTierNote: string;
  gpuUpgradeAvailable: boolean;
  location: string;
  parts: SetupPart[];
  downloadBytes: number;
  neededBytes: number;
  freeBytes: number | null;
  logPath: string;
}

/** First-run speech setup (`runtime_setup::SetupStatus`, event `app://runtime-setup`). */
export type SetupStatus =
  | { state: "notNeeded" }
  | { state: "needed"; reason: string; plan: SetupPlan }
  | {
      state: "running";
      plan: SetupPlan;
      step: string;
      stepLabel: string;
      stepIndex: number;
      stepCount: number;
      fraction: number;
      detail: string;
    }
  | { state: "failed"; plan: SetupPlan; step: string; message: string; paused: boolean }
  | { state: "starting"; plan: SetupPlan }
  | { state: "done"; model: string; device: string };

/** One Model picker row (`runtime_setup::models::SpeechModelEntry`). */
export interface SpeechModelEntry {
  /** "cohere-nano" | "parakeet-v2" | "whisper-turbo" | "custom" */
  id: string;
  label: string;
  description: string;
  /** Model folder on this platform (for "custom", whatever `engine.model` holds). */
  model: string;
  computeType: string;
  /** Exact download size of the pinned files (0 for "custom"). */
  downloadBytes: number;
  /** Size on disk now (0 when not installed). */
  diskBytes: number;
  installed: boolean;
  active: boolean;
  downloadable: boolean;
  removable: boolean;
  /** Needs Setup to update an old (pre-v0.1.20) speech runtime first. */
  needsRuntimeUpdate: boolean;
  custom: boolean;
}

/** Model picker download (`runtime_setup::models::ModelDownloadStatus`, event `app://model-download`). */
export type ModelDownloadStatus =
  | { state: "idle" }
  | { state: "downloading"; modelId: string; label: string; doneBytes: number; totalBytes: number; fraction: number; checking?: boolean }
  | { state: "done"; modelId: string; label: string; switched: boolean; message: string }
  | { state: "failed"; modelId: string; label: string; message: string };

/** `speech_models_list` (also returned by `speech_model_select` and `speech_model_remove`). */
export interface SpeechModels {
  supported: boolean;
  runtimeTier: RuntimeTier;
  runtimeTierNote: string;
  gpuUpgradeAvailable: boolean;
  backupModelInstalled: boolean;
  models: SpeechModelEntry[];
  activeModel: string;
  showUpgradeOffer: boolean;
  meetingActive: boolean;
  /** Speech setup is running: Use and Remove are off until it ends. */
  setupRunning: boolean;
  runtimeUpdateNeeded: boolean;
  download: ModelDownloadStatus;
}

/** `speech_model_select`: the list, and whether the engine reloads (false when the model was already active). */
export type ModelSelected = SpeechModels & { reloading: boolean };

export type ModelErrorCode =
  | "unsupported"
  | "unknownModel"
  | "notInstalled"
  | "alreadyInstalled"
  | "runtimeUpdateNeeded"
  | "meetingActive"
  | "activeModel"
  | "backupModel"
  | "notWrenMade"
  | "busy"
  | "setupRunning"
  | "failed";

/** What a Model picker command rejects with. */
export interface ModelError {
  code: ModelErrorCode;
  message: string;
}

/** Task 9 `watcher_status`: whether the correction watcher runs, and the probe's verdict. */
export interface WatcherStatus {
  enabled: boolean;
  verdict: string | null;
  reason: string | null;
}

/** App updater state from Rust (`updater::UpdateStatus`, emitted on `app://update-status`). */
export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "upToDate"; checkedAt: string }
  | { state: "available"; version: string; notes?: string | null; pubDate?: string | null; releaseUrl?: string | null }
  | { state: "downloading"; version: string; downloadedBytes: number; totalBytes?: number | null; percent?: number | null }
  | { state: "installing"; version: string }
  | { state: "error"; message: string; version?: string | null };
