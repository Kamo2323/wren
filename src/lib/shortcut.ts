// Pure Dictation shortcut helpers shared across UI pages, Popup, mock mode, and unit tests.
// Mirrors src-tauri/src/settings.rs (ModifierKey, DictationShortcut, validation, presets).
import type { DictationShortcut, DictationShortcutPreset, ModifierKey } from "./types";

const VALID_MODIFIER_KEYS = new Set<ModifierKey>([
  "leftCtrl",
  "rightCtrl",
  "leftAlt",
  "rightAlt",
  "leftShift",
  "rightShift",
  "leftMeta",
  "rightMeta",
  "fn",
]);

const SORT_RANK: Record<ModifierKey, number> = {
  fn: 0,
  leftCtrl: 1,
  rightCtrl: 2,
  leftAlt: 3,
  rightAlt: 4,
  leftShift: 5,
  rightShift: 6,
  leftMeta: 7,
  rightMeta: 8,
};

export function defaultDictationShortcut(isMac: boolean): DictationShortcut {
  return isMac ? { keys: ["fn", "leftCtrl"] } : { keys: ["leftCtrl", "leftMeta"] };
}

export function canonicalizeShortcut(shortcut: DictationShortcut): DictationShortcut {
  return { keys: [...shortcut.keys].sort((a, b) => SORT_RANK[a] - SORT_RANK[b]) };
}

export function shortcutsEqual(
  a: DictationShortcut | null | undefined,
  b: DictationShortcut | null | undefined,
): boolean {
  if (!a || !b || a.keys.length !== b.keys.length) return false;
  const ca = canonicalizeShortcut(a).keys;
  const cb = canonicalizeShortcut(b).keys;
  return ca.every((k, i) => k === cb[i]);
}

export function isDefaultShortcut(shortcut: DictationShortcut | null | undefined, isMac: boolean): boolean {
  if (!shortcut || shortcut.keys.length === 0) return true;
  return shortcutsEqual(shortcut, defaultDictationShortcut(isMac));
}

export function modifierKeyLabel(key: ModifierKey, isMac: boolean): string {
  if (isMac) {
    switch (key) {
      case "leftCtrl":
        return "Left Control";
      case "rightCtrl":
        return "Right Control";
      case "leftAlt":
        return "Left Option";
      case "rightAlt":
        return "Right Option";
      case "leftShift":
        return "Left Shift";
      case "rightShift":
        return "Right Shift";
      case "leftMeta":
        return "Left Command";
      case "rightMeta":
        return "Right Command";
      case "fn":
        return "fn";
    }
  }
  switch (key) {
    case "leftCtrl":
      return "Left Ctrl";
    case "rightCtrl":
      return "Right Ctrl";
    case "leftAlt":
      return "Left Alt";
    case "rightAlt":
      return "Right Alt";
    case "leftShift":
      return "Left Shift";
    case "rightShift":
      return "Right Shift";
    case "leftMeta":
      return "Left Win";
    case "rightMeta":
      return "Right Win";
    case "fn":
      return "fn";
  }
}

/** Keycap labels drawn by KeyChord, ChordKeys, and Popup's hands-free finish hint.
 *  Falls back to the platform default when `shortcut` is absent or empty. */
export function dictationKeysFor(isMac: boolean, shortcut?: DictationShortcut | null): string[] {
  const active = shortcut && shortcut.keys.length > 0 ? canonicalizeShortcut(shortcut) : defaultDictationShortcut(isMac);
  if (isDefaultShortcut(active, isMac)) {
    return isMac ? ["fn", "Control"] : ["Ctrl", "Win"];
  }
  return active.keys.map((k) => modifierKeyLabel(k, isMac));
}

/** Single-line shortcut label joined with " + " (e.g. "Ctrl + Win", "fn + Control", "Right Alt"). */
export function shortcutLabel(isMac: boolean, shortcut?: DictationShortcut | null): string {
  return dictationKeysFor(isMac, shortcut).join(" + ");
}

/** Natural-English phrase for instructional copy ("Hold <hold> while you talk... Double-tap <pronoun>..."). */
export function shortcutProse(
  isMac: boolean,
  shortcut?: DictationShortcut | null,
): { hold: string; pronoun: "it" | "them" } {
  const active = shortcut && shortcut.keys.length > 0 ? canonicalizeShortcut(shortcut) : defaultDictationShortcut(isMac);
  if (isDefaultShortcut(active, isMac)) {
    return isMac
      ? { hold: "the fn and Control keys", pronoun: "them" }
      : { hold: "the left Ctrl and Windows keys", pronoun: "them" };
  }
  const labels = active.keys.map((k) => modifierKeyLabel(k, isMac));
  if (labels.length === 1) {
    return { hold: labels[0], pronoun: "it" };
  }
  return { hold: `${labels[0]} and ${labels[1]}`, pronoun: "them" };
}

/** Curated per-OS presets (mirrors Rust `dictation_shortcut_presets_for`). */
export function defaultShortcutPresets(isMac: boolean): DictationShortcutPreset[] {
  if (isMac) {
    return [
      { id: "fn-left-ctrl", label: "fn + Left Control", shortcut: { keys: ["fn", "leftCtrl"] }, isDefault: true },
      { id: "right-alt", label: "Right Option", shortcut: { keys: ["rightAlt"] }, isDefault: false },
      { id: "right-meta", label: "Right Command", shortcut: { keys: ["rightMeta"] }, isDefault: false },
      { id: "fn", label: "fn", shortcut: { keys: ["fn"] }, isDefault: false },
    ];
  }
  return [
    { id: "left-ctrl-left-meta", label: "Left Ctrl + Left Win", shortcut: { keys: ["leftCtrl", "leftMeta"] }, isDefault: true },
    { id: "right-alt", label: "Right Alt", shortcut: { keys: ["rightAlt"] }, isDefault: false },
    { id: "right-ctrl", label: "Right Ctrl", shortcut: { keys: ["rightCtrl"] }, isDefault: false },
    { id: "left-ctrl-left-alt", label: "Left Ctrl + Left Alt", shortcut: { keys: ["leftCtrl", "leftAlt"] }, isDefault: false },
  ];
}

/** Validates a Dictation shortcut on the client/mock side (mirrors Rust `DictationShortcut::validate_for_platform`).
 *  Returns `null` if valid, or a plain-English error message if invalid. */
export function validateDictationShortcut(shortcut: DictationShortcut, isMac: boolean): string | null {
  const keys = shortcut.keys;
  if (keys.length === 0) return "Choose 1 or 2 modifier keys for your dictation shortcut.";
  if (keys.length > 2) return "Use at most 2 modifier keys for your dictation shortcut.";
  if (keys.length === 2 && keys[0] === keys[1]) return "Choose two different modifier keys.";
  for (const k of keys) {
    if (!VALID_MODIFIER_KEYS.has(k)) return "Choose valid modifier keys for your dictation shortcut.";
    if (k === "fn" && !isMac) return "The fn key is only supported as a dictation shortcut on macOS.";
  }
  if (keys.length === 1) {
    const k = keys[0];
    const safe = isMac
      ? k === "rightAlt" || k === "rightMeta" || k === "rightCtrl" || k === "fn"
      : k === "rightAlt" || k === "rightCtrl" || k === "rightMeta";
    if (!safe) {
      if (k === "leftShift" || k === "rightShift") {
        return "Shift on its own interferes with typing capital letters. Pair it with another modifier or pick a right-hand key.";
      }
      if (k === "leftCtrl") {
        return isMac
          ? "Left Control on its own is used by system shortcuts. Pair it with another modifier or try Right Option."
          : "Left Ctrl on its own is used by everyday shortcuts. Pair it with another modifier or try Right Ctrl.";
      }
      if (k === "leftAlt") {
        return isMac
          ? "Left Option on its own is used for typing special characters. Pair it with another modifier or try Right Option."
          : "Left Alt on its own opens app menus. Pair it with another modifier or try Right Alt.";
      }
      if (k === "leftMeta") {
        return isMac
          ? "Left Command on its own triggers everyday shortcuts. Pair it with another modifier or try Right Command."
          : "Left Win on its own opens the Start menu. Pair it with another modifier or try Right Alt.";
      }
      return "That key can't be used on its own. Pair it with another modifier.";
    }
  }
  return null;
}

/** Parses an optional `?shortcut=rightAlt` or `?shortcut=leftCtrl,leftAlt` mock URL override. */
export function parseMockShortcut(raw: string | null, isMac: boolean): DictationShortcut {
  if (!raw) return defaultDictationShortcut(isMac);
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter((p): p is ModifierKey => VALID_MODIFIER_KEYS.has(p as ModifierKey));
  const candidate = { keys: parts };
  if (validateDictationShortcut(candidate, isMac) === null) {
    return canonicalizeShortcut(candidate);
  }
  return defaultDictationShortcut(isMac);
}
