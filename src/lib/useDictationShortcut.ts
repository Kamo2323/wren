// Live Dictation shortcut state shared across the main window and popup window.
// Loads once from saved settings and updates immediately whenever `app://shortcut-changed` fires.
import { useEffect, useState } from "react";
import type { DictationShortcut } from "./types";
import { DEFAULT_CONSTANTS, getSettings, onShortcutChanged, subscribe } from "./api";
import { defaultDictationShortcut } from "./shortcut";

let cached: DictationShortcut | null = null;
let loaded = false;
let loading: Promise<DictationShortcut> | null = null;
let generation = 0;
const listeners = new Set<(s: DictationShortcut) => void>();
let subscribed = false;

function broadcast(next: DictationShortcut) {
  cached = next;
  listeners.forEach((fn) => fn(next));
}

function ensureSubscribed() {
  if (subscribed) return;
  subscribed = true;
  subscribe(
    onShortcutChanged((next) => {
      if (next && Array.isArray(next.keys) && next.keys.length > 0) {
        generation += 1;
        loaded = true;
        broadcast(next);
      }
    }),
  );
}

function ensureLoaded(): Promise<DictationShortcut> {
  ensureSubscribed();
  if (loaded && cached) return Promise.resolve(cached);
  if (!loading) {
    const startGen = generation;
    const req = getSettings()
      .then((s) => {
        if (generation !== startGen && cached) {
          return cached;
        }
        loaded = true;
        const next = s.dictationShortcut && s.dictationShortcut.keys.length > 0
          ? s.dictationShortcut
          : defaultDictationShortcut(DEFAULT_CONSTANTS.platform === "macos");
        broadcast(next);
        return next;
      })
      .catch(() => cached ?? defaultDictationShortcut(DEFAULT_CONSTANTS.platform === "macos"))
      .finally(() => {
        if (loading === req) loading = null;
      });
    loading = req;
  }
  return loading;
}

/** Updates the client-side cache immediately after an optimistic or completed settings save. */
export function updateCachedShortcut(shortcut: DictationShortcut | undefined | null): void {
  if (shortcut && shortcut.keys.length > 0) {
    generation += 1;
    loaded = true;
    broadcast(shortcut);
  }
}

/** Returns the active Dictation shortcut (or `override` when supplied). */
export function useDictationShortcut(override?: DictationShortcut | null): DictationShortcut {
  const [shortcut, setShortcut] = useState<DictationShortcut>(
    () => override ?? cached ?? defaultDictationShortcut(DEFAULT_CONSTANTS.platform === "macos"),
  );

  useEffect(() => {
    if (override && override.keys.length > 0) {
      setShortcut(override);
      return;
    }
    let alive = true;
    const onNext = (next: DictationShortcut) => {
      if (alive) setShortcut(next);
    };
    listeners.add(onNext);
    void ensureLoaded().then((next) => {
      if (alive) setShortcut(next);
    });
    return () => {
      alive = false;
      listeners.delete(onNext);
    };
  }, [override]);

  return override && override.keys.length > 0 ? override : shortcut;
}
