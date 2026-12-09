// Typed wrappers over Tauri `invoke()` for every command the UI uses (Tasks 1, 4, 8, 9).
// When the page is not running inside Tauri (Playwright screenshots, `vite` in a browser) every call
// falls back to mock data from mock.ts, so the UI can be built and checked without the Rust side.
// Add `?mock=empty` to the URL for the first-run (no data) look, or `?mock=c2` for the C2 mock-up's data
// (mockC2.ts; what scripts/shots.mjs shoots). Other mock switches (screenshots only):
// `?others=Willow,Glaido` (apps running), `?claude=nokey` (no Claude key saved), `?watcher=off`,
// `?big=1` (six-figure totals), `?fail=1` (every read fails, for the error states), `?engine=failed|cpu|setup`,
// `?starfield=on` (Settings → Appearance → Starfield switched on),
// `?setup=needed|running|paused|failed|nospace|starting|done|unsupported` (first-run speech setup),
// `?models=installed|downloading|meeting|custom|offer|offer-old` (Model picker and the Cohere banner, mock.ts),
// `?engine=starting` (the engine still loading its model).

import type {
  DictationShortcut,
  DictationShortcutPreset,
  DictionaryEntry,
  EngineStatus,
  EntryStatus,
  FixWordResult,
  ModelDownloadStatus,
  ModelError,
  ModifierKey,
  PopupState,
  RuntimeTier,
  Settings,
  SetupPlan,
  SetupStatus,
  ShortcutRecordEvent,
  ModelSelected,
  SpeechModels,
  Stats,
  TranscriptionRow,
  UiConstants,
  UpdateStatus,
  WatcherStatus,
} from "./types";
import { replaceWord, wordCount } from "./text";
import { browserCopy, copyTextWith } from "./copy";
import { markLoadInReady, markWindowShown } from "./loadIn";
import {
  canonicalizeShortcut,
  defaultShortcutPresets,
  parseMockShortcut,
  shortcutsEqual,
  validateDictationShortcut,
} from "./shortcut";
import type { ResolvedTheme } from "./theme";

export { replaceWord } from "./text";

export const inTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>);

const mockParams = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const mockEmpty = mockParams.get("mock") === "empty";
const mockC2 = mockParams.get("mock") === "c2";

// The browser mock's sample data (mock.ts; mockC2.ts for ?mock=c2) are chunks of their own, fetched only
// outside Tauri, so the real app never downloads or parses them (code review #11).
const sample = inTauri ? null : await import("./mock");
const sampleC2 = inTauri || !mockC2 ? null : await import("./mockC2");

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** A change made in this window that adds or removes dictations, dictionary entries or meetings. The
 *  sidebar's counts follow it (useNavCounts); Rust's own changes arrive as events instead. */
export const DATA_CHANGED_EVENT = "wren:data-changed";

export function notifyDataChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
}

/** Resolves like `p`, then tells the sidebar the counts may have changed. */
export function changesData<T>(p: Promise<T>): Promise<T> {
  return p.then((v) => {
    notifyDataChanged();
    return v;
  });
}

// ---------- mock store (browser only) ----------
// Every mock read hands out copies, like the real IPC does, so the pages can't share objects with the store.

const mock = {
  history: !sample || mockEmpty ? [] : sampleC2 ? sampleC2.c2Transcriptions(Date.now()) : sample.mockTranscriptions(),
  dictionary: !sample || mockEmpty ? [] : sampleC2 ? sampleC2.c2Dictionary(Date.now()) : sample.mockDictionary(),
  nextId: 100,
  settings: {
    version: 1,
    engine: {
      model: "",
      computeType: "",
      beamSize: 1,
      cpuFallbackModel: "small.en",
      language: "en",
      vadFilter: true,
      conditionOnPreviousText: false,
    },
    micDevice: null,
    alwaysOpenMic: false,
    typingWpm: 52,
    startWithWindows: false,
    sounds: false,
    aiCleanup: { enabled: mockParams.get("ai") === "on", model: "claude-haiku-5-5", codingStyle: "rewrite" },
    watcherEnabled: null,
    willowSeedImported: false,
    // Like a new install: Dark unless the URL picks a theme (?theme=system follows the OS).
    theme: ((): ResolvedTheme | null => {
      const t = mockParams.get("theme");
      return t === "light" ? t : t === "system" ? null : "dark";
    })(),
    // Off, like a new install; `?starfield=on` turns it on (`npm run shots -- --starfield`).
    starfield: mockParams.get("starfield") === "on",
    meetingName: mockParams.get("name") ?? sampleC2?.C2_NAME ?? "",
    meetingAudioSource: "smart",
    claudeModel: "claude-opus-5-5",
    saveCallDiagnostics: false,
    cohereOfferResolved: true,
    dictationShortcut: parseMockShortcut(mockParams.get("shortcut"), detectMockPlatform() === "macos"),
    onboardingCompleted: !mockParams.has("welcome"),
  } as Settings,
};

const later = <T,>(value: T, ms = 60) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const mockFail = mockParams.get("fail") === "1";
/** A mock read: like `later`, but rejects under `?fail=1` so the error states can be seen. */
const read = <T,>(value: T) => (mockFail ? new Promise<T>((_, no) => setTimeout(() => no(new Error("mock failure")), 60)) : later(value));

// ---------- Task 1: app + settings ----------

/** Defaults matching src-tauri/src/constants.rs; used before `get_constants` answers and in mock mode. */
function detectMockPlatform(): "windows" | "macos" {
  if (typeof window !== "undefined") {
    const p = new URLSearchParams(window.location.search).get("platform");
    if (p === "macos" || p === "windows") return p;
    if (typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent)) {
      return "macos";
    }
  }
  return "windows";
}

export const DEFAULT_CONSTANTS: UiConstants = {
  platform: detectMockPlatform(),
  retentionHours: 72,
  typingWpmDefault: 52,
  popupWindowW: 360,
  popupWindowH: 120,
  recordingWarnMs: 540_000,
  maxRecordingMs: 600_000,
  popupPastedMs: 400,
  popupStillWorkingAfterMs: 1500,
  popupNothingMs: 1500,
  popupNoSoundMs: 4000,
  popupNotPastedMs: 4000,
  popupLearnedMs: 6000,
  popupErrorMs: 5000,
};

export const getConstants = (): Promise<UiConstants> =>
  inTauri ? call<UiConstants>("get_constants").then((c) => ({ ...DEFAULT_CONSTANTS, ...c })) : later({ ...DEFAULT_CONSTANTS });

export const appVersion = (): Promise<string> => (inTauri ? call("app_version") : later(mockC2 ? "0.1.14" : "0.1.0"));
export const getSettings = (): Promise<Settings> => (inTauri ? call("get_settings") : read(structuredClone(mock.settings)));
export const saveSettings = (settings: Settings): Promise<void> => {
  if (inTauri) return call("save_settings", { settings });
  const isMac = detectMockPlatform() === "macos";
  const next = structuredClone(settings);
  if (next.dictationShortcut) {
    const err = validateDictationShortcut(next.dictationShortcut, isMac);
    if (err) return Promise.reject(new Error(err));
    next.dictationShortcut = canonicalizeShortcut(next.dictationShortcut);
  }
  const changed = !shortcutsEqual(mock.settings.dictationShortcut, next.dictationShortcut);
  mock.settings = next;
  if (changed && next.dictationShortcut) emitMockShortcut(next.dictationShortcut);
  return later(undefined);
};

// ---------- dictation shortcut ----------

const mockShortcutListeners = new Set<(s: DictationShortcut) => void>();
const mockRecordListeners = new Set<(ev: ShortcutRecordEvent) => void>();
let stopMockRecord: (() => void) | null = null;

function emitMockShortcut(next: DictationShortcut) {
  mockShortcutListeners.forEach((h) => h(structuredClone(next)));
}

function emitMockRecord(ev: ShortcutRecordEvent) {
  mockRecordListeners.forEach((h) => h(structuredClone(ev)));
}

function browserEventToModifier(e: KeyboardEvent): ModifierKey | null {
  switch (e.code) {
    case "ControlLeft":
      return "leftCtrl";
    case "ControlRight":
      return "rightCtrl";
    case "AltLeft":
      return "leftAlt";
    case "AltRight":
      return "rightAlt";
    case "ShiftLeft":
      return "leftShift";
    case "ShiftRight":
      return "rightShift";
    case "MetaLeft":
      return "leftMeta";
    case "MetaRight":
      return "rightMeta";
    default:
      return null;
  }
}

export const shortcutPresets = (): Promise<DictationShortcutPreset[]> =>
  inTauri
    ? call<DictationShortcutPreset[]>("shortcut_presets")
    : later(sample ? sample.mockShortcutPresets(detectMockPlatform()) : defaultShortcutPresets(detectMockPlatform() === "macos"));

export const setDictationShortcut = async (shortcut: DictationShortcut): Promise<DictationShortcut> => {
  if (inTauri) return call<DictationShortcut>("set_dictation_shortcut", { shortcut });
  const isMac = detectMockPlatform() === "macos";
  const err = validateDictationShortcut(shortcut, isMac);
  if (err) throw new Error(err);
  const canonical = canonicalizeShortcut(shortcut);
  const changed = !shortcutsEqual(mock.settings.dictationShortcut, canonical);
  mock.settings.dictationShortcut = structuredClone(canonical);
  if (changed) emitMockShortcut(canonical);
  return later(structuredClone(canonical));
};

export const shortcutRecordStart = async (): Promise<void> => {
  if (inTauri) return call("shortcut_record_start");
  if (stopMockRecord) stopMockRecord();
  const isMac = detectMockPlatform() === "macos";
  const held = new Set<ModifierKey>();
  const peak = new Set<ModifierKey>();
  let active = true;

  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener("keydown", onDown, true);
    window.removeEventListener("keyup", onUp, true);
    if (stopMockRecord === cleanup) stopMockRecord = null;
  };

  const onDown = (e: KeyboardEvent) => {
    if (!active) return;
    e.preventDefault();
    if (e.key === "Escape") {
      cleanup();
      emitMockRecord({ state: "cancelled" });
      return;
    }
    const mod = browserEventToModifier(e);
    if (!mod) {
      cleanup();
      emitMockRecord({
        state: "invalid",
        keys: canonicalizeShortcut({ keys: [...peak] }).keys,
        message: isMac
          ? "Only modifier keys can be used for the dictation shortcut. Try a single key like Right Option or fn, or two modifiers together."
          : "Only modifier keys can be used for the dictation shortcut. Try a single key like Right Alt or Right Ctrl, or two modifiers together.",
      });
      return;
    }
    held.add(mod);
    peak.add(mod);
    emitMockRecord({ state: "listening", held: canonicalizeShortcut({ keys: [...peak] }).keys });
  };

  const onUp = (e: KeyboardEvent) => {
    if (!active) return;
    const mod = browserEventToModifier(e);
    if (!mod) return;
    held.delete(mod);
    if (peak.size === 0 || held.size > 0) return;
    cleanup();
    const keys = canonicalizeShortcut({ keys: [...peak] }).keys;
    const candidate: DictationShortcut = { keys };
    const err = validateDictationShortcut(candidate, isMac);
    if (err) emitMockRecord({ state: "invalid", keys, message: err });
    else emitMockRecord({ state: "captured", shortcut: candidate });
  };

  stopMockRecord = cleanup;
  window.addEventListener("keydown", onDown, true);
  window.addEventListener("keyup", onUp, true);
  emitMockRecord({ state: "listening", held: [] });
};

export const shortcutRecordCancel = async (): Promise<void> => {
  if (inTauri) return call("shortcut_record_cancel");
  if (stopMockRecord) {
    stopMockRecord();
    emitMockRecord({ state: "cancelled" });
  }
};

export const setWindowTheme = (theme: ResolvedTheme | null): Promise<void> =>
  inTauri ? call("set_window_theme", { theme }) : Promise.resolve();

export const accessibilityStatus = (): Promise<boolean> =>
  inTauri
    ? call<boolean>("accessibility_status")
    : Promise.resolve(
        typeof window === "undefined" || new URLSearchParams(window.location.search).get("accessibility") !== "0",
      );

export const openAccessibilitySettings = (): Promise<void> =>
  inTauri ? call("open_accessibility_settings") : Promise.resolve();

// ---------- enhanced notes export (src-tauri/src/notes_export) ----------

/** What the browser preview "exported" last, so page checks can see it. */
export interface MockExport {
  kind: "copy" | "share" | "email" | "pdf" | "docx";
  html?: string;
  plain?: string;
  bytes?: number[];
  name?: string;
  subject?: string;
  rect?: number[];
}
function recordExport(e: MockExport) {
  (window as unknown as { __wrenExport?: MockExport }).__wrenExport = e;
}

/** Copy: formatted HTML (+ RTF on macOS) and clean plain text in one clipboard write. */
export const notesCopyRich = (html: string, plain: string): Promise<void> => {
  if (inTauri) return call("notes_copy_rich", { html, plain });
  recordExport({ kind: "copy", html, plain });
  return later(undefined);
};

/** Save as Word: asks where (native dialog) and writes the .docx. Resolves to the file name, or null if cancelled. */
export const notesSaveDocx = (bytes: Uint8Array, suggestedName: string): Promise<string | null> => {
  if (inTauri) return call("notes_save_docx", { bytes: Array.from(bytes), suggestedName });
  recordExport({ kind: "docx", bytes: Array.from(bytes), name: suggestedName });
  return later(`${suggestedName}.docx`);
};

/** Save as PDF (macOS, Windows): asks where, renders the page off-screen to a paginated PDF. */
export const notesSavePdf = (html: string, suggestedName: string): Promise<string | null> => {
  if (inTauri) return call("notes_save_pdf", { html, suggestedName });
  recordExport({ kind: "pdf", html, name: suggestedName });
  return later(`${suggestedName}.pdf`);
};

/** Share (macOS): the system Share menu under `rect` ([x, y, width, height] in CSS px of the window). */
export const notesShare = (html: string, plain: string, subject: string, rect: [number, number, number, number]): Promise<void> => {
  if (inTauri) return call("notes_share", { html, plain, subject, rect });
  recordExport({ kind: "share", html, plain, subject, rect });
  return later(undefined);
};

/** Email (Windows): opens the notes as an unsent email draft (HTML + plain text) in the default mail app.
 *  Resolves to that app's name. */
export const notesEmailDraft = (html: string, plain: string, subject: string): Promise<string> => {
  if (inTauri) return call("notes_email_draft", { html, plain, subject });
  recordExport({ kind: "email", html, plain, subject });
  return later("Outlook");
};

/** macOS: clear Wren's privacy permissions left over from an older build and ask again. */
export const resetMacPermissions = (): Promise<void> =>
  inTauri ? call("reset_mac_permissions") : Promise.resolve();

export const appIcon = (processName: string): Promise<string | null> =>
  inTauri ? call<string | null>("app_icon", { processName }) : Promise.resolve(null);

export const historyAudioIds = (ids: string[]): Promise<string[]> =>
  inTauri ? call<string[]>("history_audio_ids", { ids }) : Promise.resolve([]);

export const historyAudio = (id: string): Promise<string | null> =>
  inTauri ? call<string | null>("history_audio", { id }) : Promise.resolve(null);

// ---------- Task 4: history, stats, dictionary ----------

export const historyRecent = (limit: number): Promise<TranscriptionRow[]> =>
  inTauri ? call("history_recent", { limit }) : read(structuredClone(mock.history.slice(0, limit)));

export const historySearch = (query: string): Promise<TranscriptionRow[]> => {
  if (inTauri) return call("history_search", { query });
  const q = query.trim().toLowerCase();
  return read(structuredClone(mock.history.filter((r) => r.finalText.toLowerCase().includes(q))));
};

export const historyDelete = (id: string): Promise<void> => {
  if (inTauri) return changesData(call("history_delete", { id }));
  mock.history = mock.history.filter((r) => r.id !== id);
  return changesData(later(undefined));
};

/** Deletes every transcription (and its audio) now; resolves to how many were deleted. Stats stay. */
export const historyDeleteAll = (): Promise<number> => {
  if (inTauri) return changesData(call("history_delete_all"));
  const n = mock.history.length;
  mock.history = [];
  return changesData(later(n));
};

export const statsGet = (): Promise<Stats> =>
  inTauri
    ? call("stats_get")
    : read(
        mockEmpty
          ? sample!.emptyStats()
          : sampleC2
            ? sampleC2.c2Stats(Date.now())
            : sample!.mockStats(new Date(), mockParams.get("big") === "1"),
      );

/** Replace `from` with `to` in a transcription and teach the dictionary (Task 4 `fix_word`). */
export const historyFixWord = (id: string, from: string, to: string): Promise<FixWordResult> => {
  if (inTauri) return changesData(call("history_fix_word", { id, from, to }));
  const row = mock.history.find((r) => r.id === id);
  if (row) {
    // mirrors Rust Store::fix_word: the text is rewritten and its word count follows
    row.finalText = replaceWord(row.finalText, from, to);
    row.words = wordCount(row.finalText);
  }
  const entry: DictionaryEntry = {
    id: mock.nextId++,
    kind: "replacement",
    fromText: from,
    toText: to,
    source: "learnedHistory",
    status: "active",
    observations: 1,
    hits: 0,
    createdAt: new Date().toISOString(),
  };
  mock.dictionary.push(entry);
  let term: DictionaryEntry | null = null;
  if (!mock.dictionary.some((d) => d.kind === "term" && d.toText.toLowerCase() === to.toLowerCase())) {
    term = { ...entry, id: mock.nextId++, kind: "term", fromText: null };
    mock.dictionary.push(term);
  }
  return changesData(later(structuredClone({ replacement: entry, term })));
};

export const dictionaryList = (): Promise<DictionaryEntry[]> => (inTauri ? call("dictionary_list") : read(structuredClone(mock.dictionary)));

export const dictionaryAddTerm = (word: string): Promise<DictionaryEntry> => {
  if (inTauri) return changesData(call("dictionary_add_term", { word }));
  const e: DictionaryEntry = { id: mock.nextId++, kind: "term", fromText: null, toText: word, source: "manual", status: "active", observations: 0, hits: 0, createdAt: new Date().toISOString() };
  mock.dictionary.push(e);
  return changesData(later(structuredClone(e)));
};

export const dictionaryAddReplacement = (from: string, to: string): Promise<DictionaryEntry> => {
  if (inTauri) return changesData(call("dictionary_add_replacement", { from, to }));
  const e: DictionaryEntry = { id: mock.nextId++, kind: "replacement", fromText: from, toText: to, source: "manual", status: "active", observations: 0, hits: 0, createdAt: new Date().toISOString() };
  mock.dictionary.push(e);
  return changesData(later(structuredClone(e)));
};

export const dictionarySetStatus = (id: number, status: EntryStatus): Promise<void> => {
  if (inTauri) return call("dictionary_set_status", { id, status });
  const e = mock.dictionary.find((d) => d.id === id);
  if (e) e.status = status;
  return later(undefined);
};

export const dictionaryDelete = (id: number): Promise<void> => {
  if (inTauri) return changesData(call("dictionary_delete", { id }));
  mock.dictionary = mock.dictionary.filter((d) => d.id !== id);
  return changesData(later(undefined));
};

// ---------- Task 8: popup actions, engine, audio ----------

export const popupCopyText = (text: string): Promise<void> => (inTauri ? call("popup_copy_text", { text }) : later(undefined));
export const popupUndoLearned = (entryId: number): Promise<void> => (inTauri ? call("popup_undo_learned", { entryId }) : later(undefined));
export const popupDiscard = (): Promise<void> => (inTauri ? call("popup_discard") : later(undefined));
export const popupOpenMain = (): Promise<void> => (inTauri ? call("popup_open_main") : later(undefined));
/** "No sound from your mic" click: Windows' microphone privacy settings. */
export const popupOpenMicSettings = (): Promise<void> => (inTauri ? call("popup_open_mic_settings") : later(undefined));
/** Where the pill sits inside the popup window (CSS px), so only the pill catches clicks. */
export const popupHitRect = (r: { x: number; y: number; w: number; h: number }): Promise<void> =>
  inTauri ? call("popup_hit_rect", r) : Promise.resolve();

let readySent = false;
let showAfter: Promise<void> = Promise.resolve();

/** Keeps the window hidden until `p` settles, even once the page has painted. App uses it while the theme is
 *  only the pre-paint's guess, so the window never opens in the wrong theme. Rust still shows the window
 *  after MAIN_SHOW_FALLBACK_MS. Call it before mainReady(). */
export function showMainAfter(p: Promise<unknown>): void {
  showAfter = p.then(
    () => undefined,
    () => undefined,
  );
}

/** The main window has painted its first screen: Rust shows the window (once), and the load-in can start
 *  once the window is on screen (`main_ready` answers whether it is; with `--hidden` it isn't yet, and
 *  `main://shown` follows when it opens). Safe to call often. */
export function mainReady(): void {
  markLoadInReady();
  if (readySent || !inTauri) return;
  readySent = true;
  void showAfter
    .then(() => call<boolean>("main_ready"))
    .then((visible) => {
      if (visible) markWindowShown();
    })
    .catch(() => {});
}

/** Accepts the Rust `EngineStatus` however serde tags it (unit strings, external or internal tags). */
export function normaliseEngineStatus(raw: unknown): EngineStatus {
  if (raw == null) return { state: "unknown" };
  if (typeof raw === "string") {
    const s = raw.toLowerCase();
    if (s === "starting") return { state: "starting" };
    if (s === "warmingup" || s === "warming_up" || s === "warming") return { state: "warming" };
    return { state: "unknown" };
  }
  if (typeof raw !== "object") return { state: "unknown" };
  const o = raw as Record<string, unknown>;
  const tag = (o.kind ?? o.state ?? o.status ?? o.type) as string | undefined;
  if (typeof tag === "string") {
    const inner = normaliseEngineStatus(tag);
    if (inner.state !== "unknown") return inner;
    const t = tag.toLowerCase();
    if (t === "ready") return readyFrom(o);
    if (t === "failed" || t === "error") {
      const backupModelMissing = Boolean(o.backupModelMissing ?? o.backup_model_missing);
      return backupModelMissing
        ? { state: "failed", reason: String(o.reason ?? o.message ?? ""), backupModelMissing: true }
        : { state: "failed", reason: String(o.reason ?? o.message ?? "") };
    }
    if (t === "needssetup") return { state: "needsSetup", reason: String(o.reason ?? "") };
  }
  if ("Ready" in o || "ready" in o) return readyFrom((o.Ready ?? o.ready) as Record<string, unknown>);
  if ("Failed" in o || "failed" in o) {
    const f = (o.Failed ?? o.failed) as Record<string, unknown> | string;
    return { state: "failed", reason: typeof f === "string" ? f : String(f?.reason ?? "") };
  }
  return { state: "unknown" };
}

function readyFrom(o: Record<string, unknown>): EngineStatus {
  return {
    state: "ready",
    model: String(o?.model ?? ""),
    device: String(o?.device ?? "cuda"),
    vramMb: Number(o?.vramMb ?? o?.vram_mb ?? 0),
  };
}

export const engineStatus = async (): Promise<EngineStatus> =>
  inTauri ? normaliseEngineStatus(await call<unknown>("engine_status")) : later(mockEngineState);
/** `?engine=failed|cpu|starting` (screenshots and checks only). */
function mockEngine(): EngineStatus {
  const e = mockParams.get("engine");
  if (e === "failed") return { state: "failed", reason: "The speech engine stopped 5 times in 5 minutes." };
  if (e === "starting") return { state: "starting" };
  const setup = mockParams.get("setup");
  if (e === "setup" || (setup && setup !== "done")) return { state: "needsSetup", reason: "Speech recognition isn't set up on this computer yet." };
  return mockReady();
}
function mockReady(): EngineStatus {
  const cpu = mockParams.get("engine") === "cpu";
  return { state: "ready", model: mock.settings.engine.model, device: cpu ? "cpu" : "cuda", vramMb: cpu ? 0 : 1840 };
}
let mockEngineState: EngineStatus = { state: "unknown" };
const mockEngineListeners = new Set<(s: EngineStatus) => void>();
function emitMockEngine(next: EngineStatus) {
  mockEngineState = next;
  mockEngineListeners.forEach((h) => h(structuredClone(next)));
}
/** Browser mock of `replace_engine`: Starting, then Ready on the new model a moment later. */
function mockReloadEngine() {
  emitMockEngine({ state: "starting" });
  setTimeout(() => emitMockEngine(mockReady()), 1200);
}
export const engineRestart = (): Promise<void> => (inTauri ? call("engine_restart") : later(undefined));

// ---------- Model picker (speech models) ----------

// The browser mock's picker (`?models=`, mock.ts). Commands change it as Rust would, and a download ticks
// through `app://model-download` events, so the pages can be clicked through without Tauri.
let mockModels: SpeechModels = sample
  ? sample.mockSpeechModels(detectMockPlatform(), mockParams.get("models"))
  : {
      supported: false,
      runtimeTier: "unsupported",
      runtimeTierNote: "Automatic speech setup isn't available on this computer. Wren needs Windows on an x64 PC or a Mac with Apple Silicon.",
      gpuUpgradeAvailable: false,
      backupModelInstalled: false,
      models: [],
      activeModel: "",
      showUpgradeOffer: false,
      meetingActive: false,
      setupRunning: false,
      runtimeUpdateNeeded: false,
      download: { state: "idle" },
    };
mock.settings.engine.model = mockModels.activeModel;
mock.settings.engine.computeType = mockModels.models.find((m) => m.active)?.computeType ?? "";
mock.settings.cohereOfferResolved = !mockModels.showUpgradeOffer;
mockEngineState = mockEngine();
const mockDownloadListeners = new Set<(s: ModelDownloadStatus) => void>();
let mockDownloadTimer = 0;
const modelError = (code: ModelError["code"], message: string): ModelError => ({ code, message });

function emitMockDownload(next: ModelDownloadStatus) {
  mockModels.download = next;
  mockDownloadListeners.forEach((h) => h(structuredClone(next)));
}

function mockUse(modelId: string) {
  for (const m of mockModels.models) {
    m.active = m.id === modelId;
    if (m.installed && !m.custom) m.removable = !m.active;
  }
  mockModels.models = mockModels.models.filter((m) => !m.custom);
  const picked = mockModels.models.find((m) => m.id === modelId);
  mockModels.activeModel = picked?.model ?? "";
  mockModels.showUpgradeOffer = false;
  mock.settings.engine.model = mockModels.activeModel;
  mock.settings.engine.computeType = picked?.computeType ?? "";
  mock.settings.cohereOfferResolved = true;
  mockReloadEngine();
}

/** True when a Model picker command rejected with a `ModelError` (it carries a `code` to branch on). */
export function isModelError(e: unknown): e is ModelError {
  return typeof e === "object" && e !== null && typeof (e as ModelError).code === "string" && typeof (e as ModelError).message === "string";
}

/** The Model picker's rows, the download in progress, and whether to show the Cohere offer. */
export const speechModelsList = (): Promise<SpeechModels> =>
  inTauri ? call<SpeechModels>("speech_models_list") : later(structuredClone(mockModels));

/** Use an installed model. Rejects with a `ModelError` (`meetingActive`, `notInstalled`, `runtimeUpdateNeeded`, ...).
 *  The engine reloads in the background: watch `onEngineStatus` for Starting, then Ready. */
export const speechModelSelect = async (modelId: string): Promise<ModelSelected> => {
  if (inTauri) return call<ModelSelected>("speech_model_select", { modelId });
  await later(undefined);
  const m = mockModels.models.find((x) => x.id === modelId);
  if (!m) throw modelError("unknownModel", "Wren doesn't know that model.");
  if (mockModels.meetingActive) throw modelError("meetingActive", "A meeting is recording. Switch models after it ends.");
  if (!m.installed) throw modelError("notInstalled", `${m.label} isn't downloaded yet.`);
  const reloading = !m.active;
  mockUse(modelId);
  return { ...structuredClone(mockModels), reloading };
};

/** Download one model in the background (allowed during a meeting); progress arrives on `onModelDownload`.
 *  Wren switches to it once verified unless `switchWhenDone` is false or a meeting is recording. */
export const speechModelDownload = async (modelId: string, switchWhenDone = true): Promise<void> => {
  if (inTauri) return call("speech_model_download", { modelId, switchWhenDone });
  await later(undefined);
  const m = mockModels.models.find((x) => x.id === modelId);
  if (!m) throw modelError("unknownModel", "Wren doesn't know that model.");
  if (m.installed) throw modelError("alreadyInstalled", `${m.label} is already downloaded.`);
  if (m.needsRuntimeUpdate) throw modelError("runtimeUpdateNeeded", "The speech engine needs an update first.");
  if (mockModels.download.state === "downloading") throw modelError("busy", "Another model is downloading.");
  m.downloadable = false;
  const total = m.downloadBytes;
  let done = 0;
  emitMockDownload({ state: "downloading", modelId, label: m.label, doneBytes: 0, totalBytes: total, fraction: 0 });
  window.clearInterval(mockDownloadTimer);
  mockDownloadTimer = window.setInterval(() => {
    done = Math.min(total, done + Math.round(total * 0.12));
    if (done < total) {
      emitMockDownload({ state: "downloading", modelId, label: m.label, doneBytes: done, totalBytes: total, fraction: done / total });
      return;
    }
    window.clearInterval(mockDownloadTimer);
    Object.assign(m, { installed: true, diskBytes: total, removable: true });
    const switched = switchWhenDone && !mockModels.meetingActive;
    if (switched) mockUse(modelId);
    emitMockDownload({
      state: "done",
      modelId,
      label: m.label,
      switched,
      message: switched ? `Switched to ${m.label}.` : mockModels.meetingActive ? `${m.label} is downloaded. Switch to it after the meeting.` : `${m.label} is downloaded.`,
    });
  }, 250);
};

export const speechModelCancelDownload = async (): Promise<void> => {
  if (inTauri) return call("speech_model_cancel_download");
  window.clearInterval(mockDownloadTimer);
  const d = mockModels.download;
  if (d.state === "downloading") {
    const m = mockModels.models.find((x) => x.id === d.modelId);
    if (m) m.downloadable = true;
  }
  emitMockDownload({ state: "idle" });
};

/** Delete an installed model that isn't in use (never the active one or the backup model). */
export const speechModelRemove = async (modelId: string): Promise<SpeechModels> => {
  if (inTauri) return call<SpeechModels>("speech_model_remove", { modelId });
  await later(undefined);
  const m = mockModels.models.find((x) => x.id === modelId);
  if (!m || !m.installed) throw modelError("notInstalled", "That model isn't downloaded.");
  if (m.active) throw modelError("activeModel", `${m.label} is in use. Switch to another model first.`);
  Object.assign(m, { installed: false, diskBytes: 0, removable: false, downloadable: true });
  return structuredClone(mockModels);
};

/** "Keep <current model>": the Cohere Transcribe 2 Nano offer is answered for good. */
export const dismissCohereUpgradeOffer = async (): Promise<void> => {
  if (inTauri) return call("dismiss_cohere_upgrade_offer");
  await later(undefined);
  mockModels.showUpgradeOffer = false;
  mock.settings.cohereOfferResolved = true;
};

// ---------- first-run speech setup ----------

const mockSetupListeners = new Set<(s: SetupStatus) => void>();

function mockPlan(done = false): SetupPlan {
  const mac = detectMockPlatform() === "macos";
  const unsupported = mockParams.get("setup") === "unsupported";
  const cpuTier = !mac && !unsupported && mockParams.get("tier") === "cpu";
  const runtimeTier: RuntimeTier = unsupported ? "unsupported" : mac ? "appleSilicon" : cpuTier ? "windowsCpu" : "windowsGpu";
  const runtimeTierNote = unsupported
    ? "Automatic speech setup isn't available on this computer. Wren needs Windows on an x64 PC or a Mac with Apple Silicon."
    : mac
      ? "Apple Silicon Mac detected. Wren will install the MLX speech engine and Cohere Transcribe 2 Nano."
      : cpuTier
        ? "No NVIDIA graphics card detected. Wren will install a smaller CPU speech engine (~600 MB). Dictation runs locally on your processor and is slower than on a graphics card."
        : "NVIDIA graphics card detected. Wren will install the GPU speech engine and Cohere Transcribe 2 Nano.";
  const parts = unsupported
    ? []
    : mac
      ? [
          { id: "runtime", label: "Speech engine (Python and its packages)", bytes: 381_674_623, done },
          { id: "model:cohere-transcribe-2.0-nano-8bit", label: "Speech model (Cohere Transcribe 2 Nano)", bytes: 566_585_224, done },
        ]
      : cpuTier
        ? [
            { id: "runtime", label: "Speech engine (Python and its packages)", bytes: 137_612_025, done },
            { id: "model:small.en", label: "Speech model (small.en)", bytes: 486_098_798, done },
          ]
        : [
            { id: "runtime", label: "Speech engine (Python and its packages)", bytes: 1_947_612_025, done },
            { id: "model:cohere-transcribe-2.0-nano", label: "Speech model (Cohere Transcribe 2 Nano)", bytes: 921_389_065, done },
          ];
  const downloadBytes = parts.filter((p) => !p.done).reduce((n, p) => n + p.bytes, 0);
  return {
    supported: !unsupported,
    platform: mac ? "macos" : "windows",
    runtimeTier,
    runtimeTierNote,
    gpuUpgradeAvailable: mockParams.get("models") === "gpu-upgrade",
    location: mac ? "/Users/you/Library/Application Support/Wren" : "C:\\Users\\you\\AppData\\Local\\Wren",
    parts,
    downloadBytes,
    neededBytes: done || unsupported ? 0 : mac ? 2_350_000_000 : cpuTier ? 1_260_000_000 : 6_340_000_000,
    freeBytes: mockParams.get("setup") === "nospace" ? 3_400_000_000 : 212_400_000_000,
    logPath: mac ? "/Users/you/Library/Application Support/Wren/logs/runtime-setup.log" : "C:\\Users\\you\\AppData\\Local\\Wren\\logs\\runtime-setup.log",
  };
}

function initialMockSetup(): SetupStatus {
  const mode = mockParams.get("setup");
  const plan = mockPlan();
  const reason = "Speech recognition isn't set up on this computer yet.";
  switch (mode) {
    case "needed":
    case "unsupported":
      return { state: "needed", reason, plan };
    case "nospace":
      return {
        state: "failed",
        plan,
        step: "space",
        message: "Wren needs about 6.2 GB free for speech setup, but only 3.4 GB is free on that drive. Free up some space, then try again.",
        paused: false,
      };
    case "running":
      return {
        state: "running",
        plan,
        step: "models",
        stepLabel: "Downloading the speech models",
        stepIndex: 5,
        stepCount: 6,
        fraction: 0.62,
        detail: "models: 812 MB of 2.11 GB",
      };
    case "paused":
      return { state: "failed", plan, step: "models", message: "Setup is paused. What has downloaded so far is kept, so it carries on from there.", paused: true };
    case "failed":
      return {
        state: "failed",
        plan,
        step: "models",
        message: "Couldn't download the speech models: cannot reach huggingface.co: no internet connection (or the server could not be reached)",
        paused: false,
      };
    case "starting":
      return { state: "starting", plan: mockPlan(true) };
    case "done":
      return { state: "done", model: mock.settings.engine.model, device: "cuda" };
    default:
      return { state: "notNeeded" };
  }
}

let mockSetupState: SetupStatus = initialMockSetup();
function emitMockSetup(next: SetupStatus) {
  mockSetupState = next;
  mockSetupListeners.forEach((h) => h(structuredClone(next)));
}
let mockSetupCancelled = false;

export const runtimeSetupStatus = (): Promise<SetupStatus> =>
  inTauri ? call<SetupStatus>("runtime_setup_status") : later(structuredClone(mockSetupState));

/** Start, resume, or (`repair`) re-check and repair the speech runtime. Progress arrives as events.
 * `modelId` is the Model picker model that needs the runtime update: Setup fetches it too. */
export const runtimeSetupStart = async (
  repair = false,
  modelId?: string,
  opts?: { upgradeToGpu?: boolean; backupModel?: boolean },
): Promise<void> => {
  if (inTauri) {
    return call("runtime_setup_start", {
      repair,
      modelId: modelId ?? null,
      upgradeToGpu: opts?.upgradeToGpu ?? null,
      backupModel: opts?.backupModel ?? null,
    });
  }
  mockSetupCancelled = false;
  const plan = mockPlan();
  const steps: Array<[string, string, number]> = [
    ["check", "Checking what's already here", 0.01],
    ["uv", "Getting the installer", 0.02],
    ["python", "Installing Python", 0.03],
    ["packages", "Installing the speech engine", 0.42],
    ["models", "Downloading the speech models", 0.97],
  ];
  for (const [i, [step, stepLabel, fraction]] of steps.entries()) {
    if (mockSetupCancelled) {
      emitMockSetup({ state: "failed", plan, step, message: "Setup is paused. What has downloaded so far is kept, so it carries on from there.", paused: true });
      return;
    }
    emitMockSetup({ state: "running", plan, step, stepLabel, stepIndex: i + 1, stepCount: 6, fraction, detail: "" });
    await later(undefined, 350);
  }
  emitMockSetup({ state: "starting", plan: mockPlan(true) });
  await later(undefined, 700);
  // Setup brings the runtime up to date and puts the active model and the one the user asked for on
  // disk. It never fetches a model nobody uses.
  mockModels.runtimeUpdateNeeded = false;
  if (opts?.backupModel) mockModels.backupModelInstalled = true;
  if (opts?.upgradeToGpu) {
    mockModels.runtimeTier = "windowsGpu";
    mockModels.gpuUpgradeAvailable = false;
  }
  for (const m of mockModels.models) {
    m.needsRuntimeUpdate = false;
    if ((m.active || m.id === modelId) && !m.installed) Object.assign(m, { installed: true, diskBytes: m.downloadBytes, downloadable: false, removable: !m.active });
  }
  emitMockSetup({ state: "done", model: mock.settings.engine.model, device: plan.runtimeTier === "windowsCpu" ? "cpu" : "cuda" });
};

/** Download the `small.en` backup model on demand (after a CUDA failure on Windows GPU). */
export const runtimeSetupInstallBackupModel = (): Promise<void> =>
  inTauri ? call("runtime_setup_install_backup_model") : runtimeSetupStart(false, undefined, { backupModel: true });

/** Upgrade a `WindowsCpu` install to the `WindowsGpu` runtime + Cohere Transcribe 2 Nano. */
export const runtimeSetupUpgradeToGpu = (): Promise<void> =>
  inTauri ? call("runtime_setup_upgrade_to_gpu") : runtimeSetupStart(false, undefined, { upgradeToGpu: true });

export const runtimeSetupCancel = (): Promise<void> => {
  if (inTauri) return call("runtime_setup_cancel");
  mockSetupCancelled = true;
  return later(undefined);
};
export const audioDevices = (): Promise<string[]> =>
  inTauri ? call("audio_devices") : later(["Microphone (Shure MV7)", "Headset Microphone (Jabra Evolve2 65)", "Microphone Array (Realtek)"]);
/** `null` = follow the Windows default microphone. */
export const setAudioDevice = (name: string | null): Promise<void> => {
  if (inTauri) return call("set_audio_device", { name });
  mock.settings.micDevice = name;
  return later(undefined);
};
/** Names of other dictation apps running now (e.g. ["Glaido"]); empty when none. */
export const otherAppsRunning = (): Promise<string[]> => {
  if (inTauri) return call("other_apps_running");
  const others = mockParams.get("others");
  return later(others ? others.split(",").filter(Boolean) : []);
};

// ---------- Task 9: correction watcher, AI clean-up ----------

export const watcherStatus = (): Promise<WatcherStatus> => {
  if (inTauri) return call("watcher_status");
  const off = mockParams.get("watcher") === "off";
  return later(
    off
      ? { enabled: false, verdict: "slow", reason: "The Claude app's text box took 180 ms to read, so watching it could slow typing." }
      : { enabled: true, verdict: "readable", reason: "The Claude app's text box can be read in 12 ms." },
  );
};

// ---------- app updater ----------

const mockUpdateListeners = new Set<(s: UpdateStatus) => void>();

function initialMockUpdate(): UpdateStatus {
  const mode = mockParams.get("update");
  if (mode === "available") {
    return {
      state: "available",
      version: "0.1.2",
      notes: "• Add one-click GitHub updates in the sidebar and Settings\n• Keep history, dictionary and settings intact across updates",
      pubDate: new Date().toISOString(),
      releaseUrl: "https://github.com/Kamo2323/wren/releases/tag/v0.1.2",
    };
  }
  if (mode === "downloading") {
    return { state: "downloading", version: "0.1.2", downloadedBytes: 4_404_019, totalBytes: 10_485_760, percent: 42 };
  }
  if (mode === "installing") {
    return { state: "installing", version: "0.1.2" };
  }
  if (mode === "uptodate") {
    return { state: "upToDate", checkedAt: new Date().toISOString() };
  }
  if (mode === "error") {
    return { state: "error", message: "Couldn't reach GitHub. Check your internet connection and try again.", version: null };
  }
  if (mode === "retry") {
    return { state: "error", message: "The download was interrupted before it finished. Try again.", version: "0.1.2" };
  }
  return { state: "idle" };
}

let mockUpdateState: UpdateStatus = initialMockUpdate();

function emitMockUpdate(next: UpdateStatus) {
  mockUpdateState = next;
  mockUpdateListeners.forEach((h) => h(structuredClone(next)));
}

export const updateStatus = (): Promise<UpdateStatus> =>
  inTauri ? call<UpdateStatus>("update_status") : later(structuredClone(mockUpdateState));

export const updateCheck = async (): Promise<UpdateStatus> => {
  if (inTauri) return call<UpdateStatus>("update_check");
  emitMockUpdate({ state: "checking" });
  await later(undefined, 180);
  const next: UpdateStatus =
    mockParams.get("update") === "available"
      ? initialMockUpdate()
      : { state: "upToDate", checkedAt: new Date().toISOString() };
  emitMockUpdate(next);
  return structuredClone(next);
};

export const updateInstall = async (): Promise<void> => {
  if (inTauri) return call("update_install");
  const version = "version" in mockUpdateState && mockUpdateState.version ? mockUpdateState.version : "0.1.2";
  const total = 10_485_760;
  for (const pct of [18, 54, 100]) {
    emitMockUpdate({
      state: "downloading",
      version,
      downloadedBytes: Math.round((total * pct) / 100),
      totalBytes: total,
      percent: pct,
    });
    await later(undefined, 90);
  }
  emitMockUpdate({ state: "installing", version });
};

// ---------- events ----------

type Unlisten = () => void;

async function on<T>(event: string, handler: (payload: T) => void): Promise<Unlisten> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => handler(e.payload));
}

/**
 * Subscribe from a React effect: returns a synchronous cleanup that also unsubscribes when `listen`
 * resolves after the component has already gone (no leaked listeners).
 */
export function subscribe(start: Promise<Unlisten> | Array<Promise<Unlisten>>): Unlisten {
  let cancelled = false;
  const offs: Unlisten[] = [];
  for (const p of Array.isArray(start) ? start : [start]) {
    void p.then((u) => {
      if (cancelled) u();
      else offs.push(u);
    });
  }
  return () => {
    cancelled = true;
    offs.splice(0).forEach((u) => u());
  };
}

export const onPopupState = (h: (s: PopupState) => void) => on<PopupState>("popup://state", h);
export const onPopupLevel = (h: (level: number) => void) => on<number>("popup://level", h);
export const onEngineStatus = (h: (s: EngineStatus) => void): Promise<Unlisten> => {
  if (inTauri) return on<unknown>("app://engine-status", (raw) => h(normaliseEngineStatus(raw)));
  mockEngineListeners.add(h);
  return Promise.resolve(() => {
    mockEngineListeners.delete(h);
  });
};
export const onHistoryChanged = (h: () => void) => on<unknown>("app://history-changed", () => h());
export const onShortcutChanged = (h: (s: DictationShortcut) => void): Promise<Unlisten> => {
  if (inTauri) return on<DictationShortcut>("app://shortcut-changed", h);
  mockShortcutListeners.add(h);
  return Promise.resolve(() => {
    mockShortcutListeners.delete(h);
  });
};
export const onShortcutRecord = (h: (ev: ShortcutRecordEvent) => void): Promise<Unlisten> => {
  if (inTauri) return on<ShortcutRecordEvent>("app://shortcut-record", h);
  mockRecordListeners.add(h);
  return Promise.resolve(() => {
    mockRecordListeners.delete(h);
  });
};
export const onRuntimeSetup = (h: (s: SetupStatus) => void): Promise<Unlisten> => {
  if (inTauri) return on<SetupStatus>("app://runtime-setup", h);
  mockSetupListeners.add(h);
  return Promise.resolve(() => {
    mockSetupListeners.delete(h);
  });
};
export const onModelDownload = (h: (s: ModelDownloadStatus) => void): Promise<Unlisten> => {
  if (inTauri) return on<ModelDownloadStatus>("app://model-download", h);
  mockDownloadListeners.add(h);
  return Promise.resolve(() => {
    mockDownloadListeners.delete(h);
  });
};
export const onUpdateStatus = (h: (s: UpdateStatus) => void): Promise<Unlisten> => {
  if (inTauri) return on<UpdateStatus>("app://update-status", h);
  mockUpdateListeners.add(h);
  return Promise.resolve(() => {
    mockUpdateListeners.delete(h);
  });
};
export const onOpenUpdates = (h: () => void) => on<unknown>("tray://open-updates", () => h());
/** Rust has shown the main window (the first show, the tray, the dock, a second launch). */
export const onMainShown = (h: () => void) => on<unknown>("main://shown", () => h());

// ---------- helpers ----------

/** Copy dictated text from the main window (Home/History cards): through Rust, so it stays out of
 *  Win+V history and cloud clipboard (copy.ts). False when it could not be copied. */
export const copyText = (text: string): Promise<boolean> =>
  copyTextWith(text, { inTauri, rustCopy: (t) => call("copy_text", { text: t }), browserCopy });

// ---------- window buttons (Windows: no title bar, src-tauri/src/win_frame.rs) ----------

/** The native maximise hit area over the page's button: hovered or pressed (Rust's `MaxState`). */
export interface MaxState {
  hover: boolean;
  pressed: boolean;
}

// Browser mock: a pretend window, maximised with ?maximized=1.
let mockMaximized = mockParams.get("maximized") === "1";
const MOCK_RESIZED = "wren-mock-resized";
/** Browser mock: minimise and close have no window to act on, so they announce themselves instead. */
const MOCK_WINDOW = "wren-mock-window";

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export const windowMinimize = async (): Promise<void> => {
  if (inTauri) return (await currentWindow()).minimize();
  window.dispatchEvent(new CustomEvent(MOCK_WINDOW, { detail: "minimize" }));
};

export const windowToggleMaximize = async (): Promise<void> => {
  if (inTauri) return (await currentWindow()).toggleMaximize();
  mockMaximized = !mockMaximized;
  window.dispatchEvent(new Event(MOCK_RESIZED));
};

/** What the title bar's close did: raises CloseRequested, so the window hides to the tray. */
export const windowClose = async (): Promise<void> => {
  if (inTauri) return (await currentWindow()).close();
  window.dispatchEvent(new CustomEvent(MOCK_WINDOW, { detail: "close" }));
};

export const windowIsMaximized = async (): Promise<boolean> =>
  inTauri ? (await currentWindow()).isMaximized() : mockMaximized;

/** Calls `handler` after every resize, maximise and restore. */
export async function onWindowResized(handler: () => void): Promise<Unlisten> {
  if (!inTauri) {
    window.addEventListener(MOCK_RESIZED, handler);
    return () => window.removeEventListener(MOCK_RESIZED, handler);
  }
  return (await currentWindow()).onResized(() => handler());
}

/** Where the page's maximise button is, in CSS pixels; `null` when it's gone. */
export const setMaxButtonRect = (rect: { x: number; y: number; w: number; h: number } | null): Promise<void> =>
  inTauri ? call("set_max_button_rect", { rect }) : Promise.resolve();

export const onMaxState = (handler: (state: MaxState) => void): Promise<Unlisten> =>
  on<MaxState>("main://max-button", handler);
