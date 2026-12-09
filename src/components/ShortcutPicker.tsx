// Reusable Dictation shortcut picker shared by Settings -> Dictation and the Welcome guide.
// Shows the active shortcut as C2 keycaps, curated per-OS presets, and live press-to-record capture.
import { useCallback, useEffect, useState } from "react";
import type { DictationShortcut, DictationShortcutPreset, ModifierKey, ShortcutRecordEvent } from "../lib/types";
import { onShortcutRecord, setDictationShortcut, shortcutPresets, shortcutRecordCancel, shortcutRecordStart, subscribe } from "../lib/api";
import { defaultShortcutPresets, dictationKeysFor, modifierKeyLabel, shortcutProse, shortcutsEqual } from "../lib/shortcut";
import { updateCachedShortcut } from "../lib/useDictationShortcut";
import { Button } from "./Button";
import { KeyChord } from "./Chip";
import { CircleAlert, Keyboard, X } from "./Icon";

export function ShortcutPicker({
  isMac,
  value,
  onChange,
  compact = false,
}: {
  isMac: boolean;
  value: DictationShortcut;
  /** Called after Rust validates and persists the new shortcut. */
  onChange?: (next: DictationShortcut) => void;
  /** Tighter spacing for the Welcome guide card. */
  compact?: boolean;
}) {
  const [presets, setPresets] = useState<DictationShortcutPreset[]>(() => defaultShortcutPresets(isMac));
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState<ModifierKey[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPresets(defaultShortcutPresets(isMac));
    void shortcutPresets()
      .then((list) => {
        if (list.length > 0) setPresets(list);
      })
      .catch(() => {});
  }, [isMac]);

  const applyShortcut = useCallback(
    async (next: DictationShortcut) => {
      setSaving(true);
      setError(null);
      try {
        const saved = await setDictationShortcut(next);
        updateCachedShortcut(saved);
        onChange?.(saved);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e || "Couldn't save that shortcut."));
      } finally {
        setSaving(false);
      }
    },
    [onChange],
  );

  useEffect(() => {
    if (!recording) return;
    const off = subscribe([
      onShortcutRecord((ev: ShortcutRecordEvent) => {
        if (ev.state === "listening") {
          setHeld(ev.held);
          setError(null);
          return;
        }
        setRecording(false);
        setHeld([]);
        if (ev.state === "captured") {
          void applyShortcut(ev.shortcut);
        } else if (ev.state === "invalid") {
          setError(ev.message);
        }
      }),
    ]);
    return () => {
      off();
      void shortcutRecordCancel().catch(() => {});
    };
  }, [recording, applyShortcut]);

  const startRecord = async () => {
    setError(null);
    setHeld([]);
    setRecording(true);
    try {
      await shortcutRecordStart();
    } catch (e) {
      setRecording(false);
      setError(e instanceof Error ? e.message : String(e || "Couldn't start recording shortcut."));
    }
  };

  const cancelRecord = async () => {
    setRecording(false);
    setHeld([]);
    await shortcutRecordCancel().catch(() => {});
  };

  const activeKeys = dictationKeysFor(isMac, value);
  const prose = shortcutProse(isMac, value);
  const heldLabels = held.map((k) => modifierKeyLabel(k, isMac));

  return (
    <div className={`shortcut-picker${compact ? " shortcut-picker--compact" : ""}`}>
      <div className="shortcut-picker__top">
        <div className="shortcut-picker__current" aria-live="polite">
          {recording ? (
            heldLabels.length > 0 ? (
              <KeyChord keys={heldLabels} />
            ) : (
              <span className="shortcut-picker__listening">Press 1 or 2 modifier keys…</span>
            )
          ) : (
            <KeyChord keys={activeKeys} />
          )}
        </div>
        <div className="shortcut-picker__actions">
          {recording ? (
            <Button size="sm" variant="quiet" icon={<X size={14} strokeWidth={2} />} onClick={() => void cancelRecord()}>
              Cancel
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              icon={<Keyboard size={14} strokeWidth={1.8} />}
              disabled={saving}
              onClick={() => void startRecord()}
            >
              Record shortcut
            </Button>
          )}
        </div>
      </div>

      <div className="shortcut-picker__presets" role="group" aria-label="Shortcut presets">
        {presets.map((p) => {
          const active = shortcutsEqual(value, p.shortcut);
          return (
            <button
              key={p.id}
              type="button"
              className={`shortcut-preset${active ? " is-active" : ""}`}
              aria-pressed={active}
              disabled={saving || recording}
              onClick={() => void applyShortcut(p.shortcut)}
            >
              <span>{p.label}</span>
              {p.isDefault && <span className="shortcut-preset__tag">Default</span>}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="shortcut-picker__error" role="alert">
          <CircleAlert size={14} strokeWidth={1.8} aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : (
        <p className="shortcut-picker__hint">
          {recording
            ? "Hold a right-hand modifier key or any two modifiers, then release. Press Esc to cancel."
            : `Hold ${prose.hold} to dictate. Double-tap ${prose.pronoun} for hands-free.`}
        </p>
      )}
    </div>
  );
}
