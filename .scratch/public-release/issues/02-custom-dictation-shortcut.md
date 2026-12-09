# Ticket 02: Customizable Dictation shortcut

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decision 4; ADR-0003)
**Blocked by:** none

## Goal

Replace the hardcoded `Left Ctrl + Left Win` / `fn + Left Control` trigger with a user-configurable **Dictation shortcut** supporting any single modifier key or two-modifier combination, with live reload and zero key swallowing.

## Scope

1. **Settings schema (`src-tauri/src/settings.rs`):**
   - Add a `dictation_shortcut` struct (serialized as `dictationShortcut` in `settings.json`) representing 1 or 2 modifier keys using platform-neutral canonical IDs (e.g. `leftCtrl`, `rightCtrl`, `leftAlt`, `rightAlt`, `leftShift`, `rightShift`, `leftMeta`, `rightMeta`, `fn`).
   - Default to `[leftCtrl, leftMeta]` on Windows and `[fn, leftCtrl]` on macOS.
   - Missing or unknown shortcut fields in existing `settings.json` fall back safely to the platform default.
   - Validate shortcuts: reject empty lists, >2 keys, duplicate keys, or OS-unsafe single keys (such as bare `leftShift`, `rightShift`, `leftMeta` on Windows, or `leftCommand` on Mac) while allowing safe single modifiers (`rightAlt`, `rightCtrl`, `rightMeta`, `fn`, `rightOption`, `rightCommand`) and two-modifier combinations.
2. **Generalized `ChordMachine` (`src-tauri/src/hotkey/chord.rs`):**
   - Generalize `ChordMachine` from fixed `VK_CHORD_CTRL` / `VK_CHORD_WIN` to accept a configured 1-key or 2-key trigger slice (`TriggerKeys`).
   - Preserve all existing rules: hold (> `TAP_MAX_MS`), tap (< `TAP_MAX_MS` discarded), double-tap hands-free (`DOUBLE_TAP_GAP_MS`), cancel when any non-trigger key joins a hold, Start-menu mask (`MaskNow`) only when a Windows key is part of the trigger.
3. **Platform listeners & live reconfiguration (`hook.rs`, `macos.rs`, `hotkey/mod.rs`):**
   - Update Windows `WH_KEYBOARD_LL` (`hook.rs`) to track any configured modifier VK code, still ignoring AltGr's synthetic `Left Ctrl` (`ALTGR_FAKE_LCTRL_SCAN`), and only emitting `VK_MASK` when `Left Win` or `Right Win` is part of the active shortcut.
   - Update macOS `CGEventTap` (`macos.rs`) to distinguish left vs right modifiers via device-dependent `CGEventFlags` bits (`NX_DEVICELCTLKEYMASK`, `NX_DEVICERCTLKEYMASK`, `NX_DEVICELALTKEYMASK`, `NX_DEVICERALTKEYMASK`, `NX_DEVICELCMDKEYMASK`, `NX_DEVICERCMDKEYMASK`, `NX_DEVICELSHIFTKEYMASK`, `NX_DEVICERSHIFTKEYMASK`, `MASK_SECONDARY_FN`) and ignore the hardware keycodes of whichever modifiers are active.
   - Support hot-reloading the active **Dictation shortcut** via `HotkeyService::set_shortcut(...)` when saved from Settings or the **Welcome guide**, without restarting Wren.
4. **IPC & live shortcut recorder (`src-tauri/src/commands.rs`, `src/lib/api.ts`, `src/components/Chip.tsx`):**
   - Add IPC commands for reading/updating the shortcut, listing curated presets per OS, and a live "press-to-record" mode that pauses dictation triggering while the user presses their desired modifier(s) and returns the recorded keys (or a plain validation message if invalid).
   - Update `dictationKeys` / `KeyChord` / `ChordKeys` helpers so Home, Setup, Welcome guide, and Empty states display the user's configured **Dictation shortcut** instead of hardcoded keys.

## Acceptance criteria

- `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes with unit tests covering 1-key and 2-key `ChordMachine` holds, taps, double-taps, cancels, Start-menu masking, AltGr filtering, macOS left/right modifier masks, validation, and settings round-trip migration.
- Changing the **Dictation shortcut** in a live run takes effect immediately and updates every shortcut pill across the app.
- Zero new Clippy warnings in touched files.

## Answer

Implemented and merged into `feat/v0.2.0-public-release` (`5fd2189`, merged at `8e34ac5`):
- Configurable `DictationShortcut` (`ModifierKey`, validation, per-OS presets) in `src-tauri/src/settings.rs` and `src/lib/shortcut.ts`.
- Generalized `ChordMachine` supporting 1-key and 2-key modifier triggers with conditional Start-menu masking, live reload in Windows `hook.rs` and macOS `macos.rs` / `macos_flags.rs`, live press-to-record `hotkey/recorder.rs`, and dynamic UI shortcut labels via `src/lib/useDictationShortcut.ts`.
- Combined verification on `8e34ac5`: `cargo test --lib` `599 passed; 0 failed; 18 ignored`, `tsc --noEmit` exit `0`, `npm run build` exit `0`, `node scripts/unit-tests.mjs` exit `0`, `node scripts/check-pages.mjs` exit `0`.

## Comments
