// The Model picker's state, shared by the Cohere banner (App) and Settings → Speech engine: the rows from
// `speech_models_list`, the latest `app://model-download` status, the model being switched to, and the
// actions. A model that needs a newer speech runtime goes through Setup first (`onNeedsSetup`); once
// Setup reports done, App calls `afterSetup` and the model is picked (or downloaded, if Setup didn't
// bring it).
import { useCallback, useEffect, useRef, useState } from "react";
import type { EngineStatus, ModelDownloadStatus, SpeechModels } from "./types";
import {
  dismissCohereUpgradeOffer,
  isModelError,
  onModelDownload,
  speechModelCancelDownload,
  speechModelDownload,
  speechModelRemove,
  speechModelSelect,
  speechModelsList,
  subscribe,
} from "./api";
import { DownloadClock, switchingAfterSelect } from "./speechModels";

/** The engine has this long to report Starting and then Ready before the row stops showing Loading. */
const SWITCH_TIMEOUT_MS = 60_000;

export interface SpeechModelsState {
  list: SpeechModels | null;
  download: ModelDownloadStatus;
  /** The model just picked, until the engine has started on it. */
  switching: string | null;
  /** "Keep <model>" was clicked; the next list says the same. */
  dismissed: boolean;
  /** A picker id that waits for Setup to update the speech runtime. */
  afterSetupModel: string | null;
  refresh: () => Promise<void>;
  select: (modelId: string) => Promise<void>;
  startDownload: (modelId: string) => Promise<void>;
  cancel: () => Promise<void>;
  remove: (modelId: string) => Promise<void>;
  dismiss: () => Promise<void>;
  afterSetup: () => Promise<void>;
}

export function useSpeechModels({
  engine,
  onNeedsSetup,
  onSwitched,
  onError,
  onRemoved,
}: {
  engine: EngineStatus;
  /** The speech runtime predates v0.1.20: open Setup and run it. Setup also fetches `modelId`. */
  onNeedsSetup: (modelId: string) => void;
  /** Settings changed in Rust (model and compute type): reload any copy. */
  onSwitched: () => void;
  onError: (message: string) => void;
  onRemoved: (label: string) => void;
}): SpeechModelsState {
  const [list, setList] = useState<SpeechModels | null>(null);
  const [download, setDownloadState] = useState<ModelDownloadStatus>({ state: "idle" });
  /** Events and local changes always apply; a list reply only when nothing changed the download since. */
  const clock = useRef(new DownloadClock());
  const setDownload = useCallback((s: ModelDownloadStatus) => {
    clock.current.bump();
    setDownloadState(s);
  }, []);
  const [switching, setSwitching] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [afterSetupModel, setAfterSetupModel] = useState<string | null>(null);
  const listRef = useRef<SpeechModels | null>(null);
  listRef.current = list;
  const handlers = useRef({ onNeedsSetup, onSwitched, onError, onRemoved });
  handlers.current = { onNeedsSetup, onSwitched, onError, onRemoved };

  const refresh = useCallback(async () => {
    try {
      const asked = clock.current.stamp();
      const next = await speechModelsList();
      setList(next);
      // A reply that left before an event (Cancel's idle, a progress tick) is older than what is on screen.
      if (clock.current.fresh(asked)) setDownloadState(next.download);
    } catch {
      // Leave what is on screen; the next event or visit tries again.
    }
  }, []);

  useEffect(() => {
    void refresh();
    return subscribe(
      onModelDownload((s) => {
        setDownload(s);
        if (s.state === "done" || s.state === "failed") void refresh();
        if (s.state === "done" && s.switched) {
          setSwitching(s.modelId);
          handlers.current.onSwitched();
        }
      }),
    );
  }, [refresh, setDownload]);

  // The engine reports Starting, then Ready (or Failed) on the new model: then Loading ends. Until it has
  // started, a Ready is the old engine's. The reset runs first (effects run in order), so a Starting that
  // came before `switching` was set still counts.
  const started = useRef(false);
  useEffect(() => {
    if (!switching) return;
    started.current = false;
    const t = window.setTimeout(() => setSwitching(null), SWITCH_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [switching]);
  useEffect(() => {
    if (!switching) return;
    if (engine.state === "starting" || engine.state === "warming") started.current = true;
    else if (started.current && engine.state !== "unknown") {
      started.current = false;
      setSwitching(null);
    }
  }, [engine, switching]);

  /** The download command in flight (Cancel waits for it). */
  const starting = useRef<Promise<void>>(Promise.resolve());

  const needsSetup = useCallback((modelId: string) => {
    setAfterSetupModel(modelId);
    handlers.current.onNeedsSetup(modelId);
  }, []);

  const select = useCallback(
    async (modelId: string) => {
      setSwitching(modelId);
      try {
        const next = await speechModelSelect(modelId);
        setList(next);
        const still = switchingAfterSelect(modelId, next);
        if (!still) {
          // Already the active model (a stale row, or `afterSetup`): nothing restarts and nothing changed.
          setSwitching(null);
          return;
        }
        handlers.current.onSwitched();
      } catch (e) {
        setSwitching(null);
        if (isModelError(e) && e.code === "runtimeUpdateNeeded") return needsSetup(modelId);
        handlers.current.onError(isModelError(e) ? e.message : "Couldn't switch models.");
        void refresh();
      }
    },
    [needsSetup, refresh],
  );

  const startDownload = useCallback(
    async (modelId: string) => {
      const row = listRef.current?.models.find((m) => m.id === modelId);
      if (row?.needsRuntimeUpdate) return needsSetup(modelId);
      if (row) setDownload({ state: "downloading", modelId, label: row.label, doneBytes: 0, totalBytes: row.downloadBytes, fraction: 0 });
      const start = speechModelDownload(modelId, true);
      starting.current = start.catch(() => {});
      try {
        await start;
      } catch (e) {
        setDownload({ state: "idle" });
        if (isModelError(e) && e.code === "runtimeUpdateNeeded") return needsSetup(modelId);
        handlers.current.onError(isModelError(e) ? e.message : "Couldn't start the download.");
        void refresh();
      }
    },
    [needsSetup, refresh, setDownload],
  );

  const cancel = useCallback(async () => {
    try {
      // Cancel shows as soon as Download is pressed: let the start reach Rust first, or the cancel would
      // arrive before the download and the download would carry on.
      await starting.current;
      await speechModelCancelDownload();
      setDownload({ state: "idle" });
    } catch {
      handlers.current.onError("Couldn't cancel the download.");
    }
    void refresh();
  }, [refresh, setDownload]);

  const remove = useCallback(async (modelId: string) => {
    const label = listRef.current?.models.find((m) => m.id === modelId)?.label ?? "The model";
    try {
      setList(await speechModelRemove(modelId));
      handlers.current.onRemoved(label);
    } catch (e) {
      handlers.current.onError(isModelError(e) ? e.message : "Couldn't remove the model.");
      void refresh();
    }
  }, [refresh]);

  const dismiss = useCallback(async () => {
    setDismissed(true);
    try {
      await dismissCohereUpgradeOffer();
    } catch {
      // Hidden for this session either way; Rust asks again next launch.
    }
    void refresh();
  }, [refresh]);

  /** Setup has finished updating the runtime: pick the model the user asked for, or download it. */
  const afterSetup = useCallback(async () => {
    const modelId = afterSetupModel;
    if (!modelId) return;
    setAfterSetupModel(null);
    try {
      const next = await speechModelsList();
      setList(next);
      const row = next.models.find((m) => m.id === modelId);
      if (!row || row.active) return;
      if (row.installed) await select(modelId);
      else await startDownload(modelId);
    } catch {
      handlers.current.onError("Couldn't switch models after setup.");
    }
  }, [afterSetupModel, select, startDownload]);

  return { list, download, switching, dismissed, afterSetupModel, refresh, select, startDownload, cancel, remove, dismiss, afterSetup };
}
