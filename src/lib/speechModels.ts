// Speech models for the UI (Ticket 05): friendly names for model folders, the Model picker's rows in
// Settings → Speech engine, and the one-time Cohere Transcribe 2 Nano offer banner. Pure, so
// scripts/unit-tests.mjs checks them directly. Rust decides what is installed, active, downloadable and
// removable (`runtime_setup::models::catalog_status`); this only turns that into what each row shows.
import type { EngineStatus, ModelDownloadStatus, SpeechModelEntry, SpeechModels } from "./types";
import { sizeLabel } from "./setupSpace.ts";

/** Model folder → its friendly name and the short one the sidebar's line has room for. Both platforms'
 *  folders (sidecar/runtime-manifest.json), plus the Backup model. */
const NAMES: Record<string, { name: string; short: string }> = {
  "cohere-transcribe-2.0-nano": { name: "Cohere Transcribe 2 Nano", short: "Cohere Nano" },
  "cohere-transcribe-2.0-nano-8bit": { name: "Cohere Transcribe 2 Nano", short: "Cohere Nano" },
  "parakeet-tdt-v2": { name: "Parakeet TDT v2", short: "Parakeet v2" },
  "parakeet-tdt-v2-q8": { name: "Parakeet TDT v2", short: "Parakeet v2" },
  "large-v3-turbo": { name: "Whisper Large v3 Turbo", short: "Whisper Turbo" },
  "large-v3-turbo-q4": { name: "Whisper Large v3 Turbo", short: "Whisper Turbo" },
  "small.en": { name: "Whisper Small (English backup)", short: "Whisper Small" },
};

/** "cohere-transcribe-2.0-nano" → "Cohere Transcribe 2 Nano". A custom model keeps its own name. */
export function modelName(model: string | null | undefined): string {
  if (!model) return "";
  return NAMES[model]?.name ?? model;
}

/** "cohere-transcribe-2.0-nano" → "Cohere Nano", for the sidebar. A custom model keeps its own name. */
export function modelShortName(model: string | null | undefined): string {
  if (!model) return "";
  return NAMES[model]?.short ?? model;
}

/** The picker id of the model the offer is for. */
export const OFFER_MODEL_ID = "cohere-nano";

const BACKUP_MODEL = "small.en";

export type PickerRowState = "active" | "loading" | "installed" | "available" | "downloading" | "custom";

export interface PickerRow {
  id: string;
  name: string;
  description: string;
  /** On disk when installed, the download otherwise; null for a custom model with nothing on disk. */
  size: string | null;
  state: PickerRowState;
  /** The radio mark: this is the model Wren uses. */
  selected: boolean;
  chip: { label: "Active" | "Loading"; tone: "accent" | "soft" } | null;
  use: { disabled: boolean } | null;
  remove: { disabled: boolean } | null;
  /** `setupFirst`: the speech runtime predates v0.1.20, so the download goes through Setup. */
  download: { label: string; disabled: boolean; setupFirst: boolean } | null;
  cancel: boolean;
  progress: { fraction: number; text: string } | null;
}

export interface PickerView {
  /** The latest `app://model-download` status (newer than the list's own). */
  download: ModelDownloadStatus;
  engine: EngineStatus;
  /** The model the user just picked, until the engine has started on it. */
  switching: string | null;
}

/** The engine is (re)starting, so the active model is still loading. */
function engineLoading(engine: EngineStatus): boolean {
  return engine.state === "unknown" || engine.state === "starting" || engine.state === "warming";
}

/** "40% · 503 MB of 1.3 GB" under a download's dot bar, "92% · Checking…" while Wren checks the bytes of a
 *  file that has arrived. Null when nothing is downloading. */
export function downloadProgress(d: ModelDownloadStatus): { fraction: number; text: string } | null {
  if (d.state !== "downloading") return null;
  const fraction = Math.min(1, Math.max(0, Number.isFinite(d.fraction) ? d.fraction : 0));
  const pct = `${Math.round(fraction * 100)}%`;
  if (d.checking) return { fraction, text: `${pct} · Checking…` };
  return { fraction, text: `${pct} · ${sizeLabel(d.doneBytes)} of ${sizeLabel(d.totalBytes)}` };
}

/** Orders the two sources of the download status. An `app://model-download` event (or a change made here)
 *  is the newest word when it arrives. A `speech_models_list` reply is only as new as its request: it applies
 *  only when nothing changed the download since it was asked for. Without this, a reply that left before a
 *  Cancel lands after the idle event and puts the download back on screen. */
export class DownloadClock {
  private seq = 0;
  /** An event arrived, or the hook changed the download itself. */
  bump(): void {
    this.seq += 1;
  }
  /** Taken just before asking for the list. */
  stamp(): number {
    return this.seq;
  }
  /** The list asked for at `stamp` may set the download: nothing has changed it since. */
  fresh(stamp: number): boolean {
    return stamp === this.seq;
  }
}

/** The line a finished or failed download leaves under the picker (Rust writes the sentence). With `list`,
 *  a finished note shows only while it still describes the model it names: "Switched to X" while X is the
 *  active model, "X is downloaded" while X is on disk and not in use. */
export function downloadNote(d: ModelDownloadStatus, list?: SpeechModels | null): { tone: "ok" | "bad"; text: string } | null {
  if (d.state === "done") {
    const m = list?.models.find((x) => x.id === d.modelId);
    if (list && (!m || (d.switched ? !m.active : !m.installed || m.active))) return null;
    return { tone: "ok", text: d.message };
  }
  if (d.state === "failed") return { tone: "bad", text: d.message };
  return null;
}

/** What each Model picker row shows: the three picker models in Rust's order, then a custom one. */
export function pickerRows(list: SpeechModels, view: PickerView): PickerRow[] {
  if (!list.supported && !list.models.some((m) => m.custom)) return [];
  const download = view.download;
  const downloadingId = download.state === "downloading" ? download.modelId : null;
  const loading = engineLoading(view.engine) || view.switching != null;
  const rows = list.models.map((m) => row(m, list, view, downloadingId, loading));
  return [...rows.filter((r) => r.state !== "custom"), ...rows.filter((r) => r.state === "custom")];
}

function row(m: SpeechModelEntry, list: SpeechModels, view: PickerView, downloadingId: string | null, loading: boolean): PickerRow {
  const base: PickerRow = {
    id: m.id,
    name: m.custom ? m.label || modelName(m.model) : modelName(m.model) || m.label,
    description: m.description,
    size: m.installed && m.diskBytes > 0 ? sizeLabel(m.diskBytes) : m.downloadBytes > 0 ? sizeLabel(m.downloadBytes) : null,
    state: "available",
    selected: false,
    chip: null,
    use: null,
    remove: null,
    download: null,
    cancel: false,
    progress: null,
  };
  if (m.custom) return { ...base, state: "custom", selected: m.active, chip: m.active ? { label: "Active", tone: "accent" } : null };
  if (downloadingId === m.id) return { ...base, state: "downloading", cancel: true, progress: downloadProgress(view.download) };
  if (m.active) {
    const isLoading = engineLoading(view.engine) || view.switching === m.id;
    return isLoading
      ? { ...base, state: "loading", selected: true, chip: { label: "Loading", tone: "soft" } }
      : { ...base, state: "active", selected: true, chip: { label: "Active", tone: "accent" } };
  }
  if (m.installed) {
    return {
      ...base,
      state: "installed",
      // Setup may be replacing the venv and model files: no switching and no removing until it ends.
      use: { disabled: list.meetingActive || list.setupRunning || loading },
      remove: m.removable && m.model !== BACKUP_MODEL ? { disabled: list.setupRunning } : null,
    };
  }
  return {
    ...base,
    state: "available",
    download: { label: base.size ? `Download (${base.size})` : "Download", disabled: downloadingId != null, setupFirst: m.needsRuntimeUpdate },
  };
}

/** "Cohere Nano", "Cohere Nano and Parakeet v2". */
function joinShort(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The model still loading after `speech_model_select` answered: the one picked when the engine reloads,
 *  none when it was already active (no Starting will come, so Loading would sit for a minute). */
export function switchingAfterSelect(modelId: string, reply: { reloading: boolean }): string | null {
  return reply.reloading ? modelId : null;
}

/** One line above the rows: the Setup or meeting lock, or why a download will open Setup. */
export function pickerNote(list: SpeechModels): { tone: "info"; text: string } | null {
  if (list.setupRunning) return { tone: "info", text: "Speech setup is running. Switching and removing models wait until it finishes." };
  if (list.meetingActive) return { tone: "info", text: "Switching models is off while a meeting is recording. Downloads keep going." };
  if (list.runtimeUpdateNeeded) {
    const waiting = list.models.filter((m) => m.needsRuntimeUpdate && !m.installed && !m.custom).map((m) => modelShortName(m.model));
    if (waiting.length) {
      const verb = waiting.length === 1 ? "needs" : "need";
      return { tone: "info", text: `${joinShort(waiting)} ${verb} a speech engine update. Downloading one runs Setup first.` };
    }
  }
  return null;
}

export interface UpgradeOffer {
  modelId: string;
  /** "offer" before anything happens, "downloading" with progress, "failed" with Rust's message. */
  phase: "offer" | "downloading" | "failed";
  /** "Download and switch", "Switch now" (already on disk) or "Try again". */
  actionLabel: string;
  actionDisabled: boolean;
  keepLabel: string;
  setupFirst: boolean;
  progress: { fraction: number; text: string } | null;
  message: string | null;
}

/** The Cohere Transcribe 2 Nano banner for an updater who is still on Parakeet or Whisper. Rust decides
 *  who is eligible (`showUpgradeOffer`); `dismissed` covers the moment between Keep and the next list. */
export function upgradeOffer(
  list: SpeechModels | null,
  view: { dismissed: boolean; setupActive: boolean; download?: ModelDownloadStatus },
): UpgradeOffer | null {
  if (!list || !list.supported || !list.showUpgradeOffer || view.dismissed || view.setupActive) return null;
  const target = list.models.find((m) => m.id === OFFER_MODEL_ID);
  if (!target || target.active) return null;
  const download = view.download ?? list.download;
  const mine = download.state !== "idle" && download.modelId === OFFER_MODEL_ID;
  // the short name keeps both buttons on one line in the 960 px window
  const keepLabel = `Keep ${modelShortName(list.activeModel)}`;
  const base: UpgradeOffer = {
    modelId: target.id,
    phase: "offer",
    actionLabel: target.installed ? "Switch now" : "Download and switch",
    actionDisabled: false,
    keepLabel,
    setupFirst: target.needsRuntimeUpdate && !target.installed,
    progress: null,
    message: null,
  };
  if (mine && download.state === "downloading") return { ...base, phase: "downloading", progress: downloadProgress(download) };
  if (mine && download.state === "failed") return { ...base, phase: "failed", actionLabel: "Try again", message: download.message };
  if (target.installed && list.meetingActive) return { ...base, actionDisabled: true, message: "Switch after the meeting." };
  // another model downloading: Rust allows one at a time
  if (!target.installed && download.state === "downloading") return { ...base, actionDisabled: true };
  return base;
}

/** A Setup part's label with the model's friendly name in the brackets: "Speech model (cohere-transcribe-2.0-nano)"
 *  → "Speech model (Cohere Transcribe 2 Nano)". The Backup model gets its short name, so the label keeps one pair of
 *  brackets. Other parts, and labels Rust already wrote with a friendly name, stay as they are. */
export function setupPartLabel(id: string, label: string): string {
  if (!id.startsWith("model:") || !label.endsWith(")")) return label;
  const folder = id.slice("model:".length);
  const known = NAMES[folder];
  const at = label.indexOf(" (");
  if (!known || at < 0) return label;
  return `${label.slice(0, at)} (${folder === BACKUP_MODEL ? known.short : known.name})`;
}
