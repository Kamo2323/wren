//! Pure macOS `CGEventFlags` left/right modifier classification and hardware keycode tables.
//!
//! Compiled on every OS so macOS modifier decoding, diff ordering, and hardware keycode filtering
//! are unit-tested on both Windows and macOS without touching CoreGraphics FFI.

use super::chord::{KeyDir, KeyEvent, TriggerSpec};
use crate::settings::ModifierKey;

// Device-dependent left/right modifier flag bits from Apple `IOLLEvent.h`.
pub const NX_DEVICELCTLKEYMASK: u64 = 0x0000_0001;
pub const NX_DEVICELSHIFTKEYMASK: u64 = 0x0000_0002;
pub const NX_DEVICERSHIFTKEYMASK: u64 = 0x0000_0004;
pub const NX_DEVICELCMDKEYMASK: u64 = 0x0000_0008;
pub const NX_DEVICERCMDKEYMASK: u64 = 0x0000_0010;
pub const NX_DEVICELALTKEYMASK: u64 = 0x0000_0020;
pub const NX_DEVICERALTKEYMASK: u64 = 0x0000_0040;
pub const NX_DEVICERCTLKEYMASK: u64 = 0x0000_2000;

// Device-independent `CGEventFlags` modifier bits.
pub const MASK_SHIFT: u64 = 1 << 17;
pub const MASK_CONTROL: u64 = 1 << 18;
pub const MASK_ALTERNATE: u64 = 1 << 19;
pub const MASK_COMMAND: u64 = 1 << 20;
pub const MASK_SECONDARY_FN: u64 = 1 << 23;

// Synthetic key-code range for non-modifier macOS hardware keycodes (never collides with
// `ModifierKey::to_chord_vk()`, which are all <= 0x00FF).
pub const OTHER_KEY_BASE: u16 = 0x1000;

// macOS HIToolbox virtual keycodes (`Events.h`) for modifiers and Escape.
pub const K_VK_ESCAPE: u16 = 53;
pub const K_VK_RIGHT_COMMAND: u16 = 54;
pub const K_VK_COMMAND: u16 = 55;
pub const K_VK_SHIFT: u16 = 56;
pub const K_VK_OPTION: u16 = 58;
pub const K_VK_LEFT_CONTROL: u16 = 59;
pub const K_VK_RIGHT_SHIFT: u16 = 60;
pub const K_VK_RIGHT_OPTION: u16 = 61;
pub const K_VK_RIGHT_CONTROL: u16 = 62;
pub const K_VK_FUNCTION: u16 = 63;
pub const K_VK_GLOBE: u16 = 179;

/// Hardware virtual keycode(s) macOS or keyboard drivers may emit for a given modifier.
pub const fn macos_hardware_keycodes(key: ModifierKey) -> &'static [u16] {
    match key {
        ModifierKey::LeftCtrl => &[K_VK_LEFT_CONTROL],
        ModifierKey::RightCtrl => &[K_VK_RIGHT_CONTROL],
        ModifierKey::LeftShift => &[K_VK_SHIFT],
        ModifierKey::RightShift => &[K_VK_RIGHT_SHIFT],
        ModifierKey::LeftAlt => &[K_VK_OPTION],
        ModifierKey::RightAlt => &[K_VK_RIGHT_OPTION],
        ModifierKey::LeftMeta => &[K_VK_COMMAND],
        ModifierKey::RightMeta => &[K_VK_RIGHT_COMMAND],
        ModifierKey::Fn => &[K_VK_FUNCTION, K_VK_GLOBE],
    }
}

/// True if `keycode` is any macOS modifier hardware keycode (tracked via `FlagsChanged`).
pub const fn is_macos_modifier_keycode(keycode: u16) -> bool {
    matches!(
        keycode,
        K_VK_RIGHT_COMMAND
            | K_VK_COMMAND
            | K_VK_SHIFT
            | K_VK_OPTION
            | K_VK_LEFT_CONTROL
            | K_VK_RIGHT_SHIFT
            | K_VK_RIGHT_OPTION
            | K_VK_RIGHT_CONTROL
            | K_VK_FUNCTION
            | K_VK_GLOBE
    )
}

/// True if `keycode` belongs to one of the active trigger modifiers, so any hardware KeyDown/KeyUp
/// macOS or a keyboard driver emits for it is never mistaken for a cancelling "other" key.
pub fn is_ignored_key_event_code(keycode: u16, trigger: TriggerSpec) -> bool {
    for &vk in trigger.active_keys() {
        if let Some(mod_key) = ModifierKey::from_chord_vk(vk)
            && macos_hardware_keycodes(mod_key).contains(&keycode)
        {
            return true;
        }
    }
    false
}

/// Decodes one left/right modifier pair from `CGEventFlags`. Only trusts device-dependent bits
/// while the device-independent `any_mask` is active; when both sides are held, releasing one
/// never synthesises a spurious down for the other. Synthetic events with only `any_mask` default
/// to Left.
const fn decode_lr(flags: u64, any_mask: u64, left_mask: u64, right_mask: u64) -> (bool, bool) {
    if (flags & any_mask) == 0 {
        return (false, false);
    }
    let left_dev = (flags & left_mask) != 0;
    let right_dev = (flags & right_mask) != 0;
    if left_dev || right_dev { (left_dev, right_dev) } else { (true, false) }
}

/// Snapshot of every left/right macOS modifier flag (pure, unit-tested on all platforms).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MacModState {
    pub left_ctrl: bool,
    pub right_ctrl: bool,
    pub left_shift: bool,
    pub right_shift: bool,
    pub left_alt: bool,
    pub right_alt: bool,
    pub left_meta: bool,
    pub right_meta: bool,
    pub fn_key: bool,
}

impl MacModState {
    pub const fn from_flags(flags: u64) -> Self {
        let (left_ctrl, right_ctrl) = decode_lr(flags, MASK_CONTROL, NX_DEVICELCTLKEYMASK, NX_DEVICERCTLKEYMASK);
        let (left_shift, right_shift) = decode_lr(flags, MASK_SHIFT, NX_DEVICELSHIFTKEYMASK, NX_DEVICERSHIFTKEYMASK);
        let (left_alt, right_alt) = decode_lr(flags, MASK_ALTERNATE, NX_DEVICELALTKEYMASK, NX_DEVICERALTKEYMASK);
        let (left_meta, right_meta) = decode_lr(flags, MASK_COMMAND, NX_DEVICELCMDKEYMASK, NX_DEVICERCMDKEYMASK);
        Self {
            left_ctrl,
            right_ctrl,
            left_shift,
            right_shift,
            left_alt,
            right_alt,
            left_meta,
            right_meta,
            fn_key: (flags & MASK_SECONDARY_FN) != 0,
        }
    }

    pub const fn is_down(self, key: ModifierKey) -> bool {
        match key {
            ModifierKey::LeftCtrl => self.left_ctrl,
            ModifierKey::RightCtrl => self.right_ctrl,
            ModifierKey::LeftShift => self.left_shift,
            ModifierKey::RightShift => self.right_shift,
            ModifierKey::LeftAlt => self.left_alt,
            ModifierKey::RightAlt => self.right_alt,
            ModifierKey::LeftMeta => self.left_meta,
            ModifierKey::RightMeta => self.right_meta,
            ModifierKey::Fn => self.fn_key,
        }
    }

    /// If `vk` corresponds to one of the 9 modifier keys, returns whether it is currently down.
    pub const fn is_vk_down(self, vk: u16) -> Option<bool> {
        match ModifierKey::from_chord_vk(vk) {
            Some(key) => Some(self.is_down(key)),
            None => None,
        }
    }

    /// Computes modifier transitions between `self` and `next`. Non-trigger modifiers are emitted
    /// before trigger modifiers so an extra modifier joining simultaneously always blocks or
    /// cancels the trigger cleanly.
    pub fn diff_events(self, next: MacModState, trigger: TriggerSpec, t_ms: u64, tagged: bool) -> Vec<KeyEvent> {
        let mut out = Vec::new();
        // Pass 1: non-trigger modifiers first.
        for key in ModifierKey::ALL {
            let vk = key.to_chord_vk();
            if trigger.contains(vk) {
                continue;
            }
            let (was, now) = (self.is_down(key), next.is_down(key));
            if was != now {
                out.push(KeyEvent {
                    vk,
                    dir: if now { KeyDir::Down } else { KeyDir::Up },
                    injected: false,
                    tagged,
                    t_ms,
                });
            }
        }
        // Pass 2: active trigger modifiers.
        for key in ModifierKey::ALL {
            let vk = key.to_chord_vk();
            if !trigger.contains(vk) {
                continue;
            }
            let (was, now) = (self.is_down(key), next.is_down(key));
            if was != now {
                out.push(KeyEvent {
                    vk,
                    dir: if now { KeyDir::Down } else { KeyDir::Up },
                    injected: false,
                    tagged,
                    t_ms,
                });
            }
        }
        out
    }
}

/// Privacy-safe category label for diagnostics when an unexpected non-trigger key cancels a hold
/// or clears a pending double-tap window. Never logs regular character keycodes.
pub fn other_vk_category(vk: u16) -> String {
    if let Some(mod_key) = ModifierKey::from_chord_vk(vk) {
        return match mod_key {
            ModifierKey::LeftCtrl => "left_control",
            ModifierKey::RightCtrl => "right_control",
            ModifierKey::LeftAlt => "left_option",
            ModifierKey::RightAlt => "right_option",
            ModifierKey::LeftShift => "left_shift",
            ModifierKey::RightShift => "right_shift",
            ModifierKey::LeftMeta => "left_command",
            ModifierKey::RightMeta => "right_command",
            ModifierKey::Fn => "fn",
        }
        .into();
    }
    if (OTHER_KEY_BASE..0x2000).contains(&vk) {
        let raw = vk & 0x0FFF;
        if raw >= 128 { format!("ext_key_{raw}") } else { "regular_key".into() }
    } else {
        "unknown".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hotkey::chord::{ChordMachine, ChordOutput};
    use crate::settings::DictationShortcut;

    #[test]
    fn decodes_all_left_and_right_device_modifier_masks_independently() {
        let cases: &[(u64, ModifierKey)] = &[
            (MASK_CONTROL | NX_DEVICELCTLKEYMASK, ModifierKey::LeftCtrl),
            (MASK_CONTROL | NX_DEVICERCTLKEYMASK, ModifierKey::RightCtrl),
            (MASK_SHIFT | NX_DEVICELSHIFTKEYMASK, ModifierKey::LeftShift),
            (MASK_SHIFT | NX_DEVICERSHIFTKEYMASK, ModifierKey::RightShift),
            (MASK_ALTERNATE | NX_DEVICELALTKEYMASK, ModifierKey::LeftAlt),
            (MASK_ALTERNATE | NX_DEVICERALTKEYMASK, ModifierKey::RightAlt),
            (MASK_COMMAND | NX_DEVICELCMDKEYMASK, ModifierKey::LeftMeta),
            (MASK_COMMAND | NX_DEVICERCMDKEYMASK, ModifierKey::RightMeta),
            (MASK_SECONDARY_FN, ModifierKey::Fn),
        ];

        for &(flags, expected) in cases {
            let state = MacModState::from_flags(flags);
            for key in ModifierKey::ALL {
                assert_eq!(state.is_down(key), key == expected, "flags={flags:#x}, key={key:?}");
            }
        }
    }

    #[test]
    fn stray_device_bits_without_device_independent_mask_are_ignored() {
        let stray = NX_DEVICELCTLKEYMASK
            | NX_DEVICERCTLKEYMASK
            | NX_DEVICELSHIFTKEYMASK
            | NX_DEVICERSHIFTKEYMASK
            | NX_DEVICELALTKEYMASK
            | NX_DEVICERALTKEYMASK
            | NX_DEVICELCMDKEYMASK
            | NX_DEVICERCMDKEYMASK;
        assert_eq!(MacModState::from_flags(stray), MacModState::default());
    }

    #[test]
    fn synthetic_modifier_without_device_bit_defaults_to_left_side() {
        let s = MacModState::from_flags(MASK_CONTROL | MASK_SHIFT | MASK_ALTERNATE | MASK_COMMAND);
        assert!(s.left_ctrl && !s.right_ctrl);
        assert!(s.left_shift && !s.right_shift);
        assert!(s.left_alt && !s.right_alt);
        assert!(s.left_meta && !s.right_meta);
    }

    #[test]
    fn both_sides_held_releasing_one_does_not_synthesise_down_for_the_other() {
        let trigger = TriggerSpec::from_shortcut(&DictationShortcut { keys: vec![ModifierKey::RightAlt] }, true);
        let mut m = ChordMachine::with_trigger(trigger);
        let s0 = MacModState::default();
        // Both Left Option and Right Option held -> Left Option blocks Right Option trigger.
        let s1 = MacModState::from_flags(MASK_ALTERNATE | NX_DEVICELALTKEYMASK | NX_DEVICERALTKEYMASK);
        // Release Left Option while Right Option stays down.
        let s2 = MacModState::from_flags(MASK_ALTERNATE | NX_DEVICERALTKEYMASK);
        assert!(s1.left_alt && s1.right_alt);
        assert!(!s2.left_alt && s2.right_alt);

        let mut out = Vec::new();
        for ev in s0.diff_events(s1, trigger, 0, false) {
            out.extend(m.on_key(ev));
        }
        assert!(out.is_empty(), "Left Option + Right Option must not start Right Option hold: {out:?}");
        for ev in s1.diff_events(s2, trigger, 100, false) {
            out.extend(m.on_key(ev));
        }
        assert!(out.is_empty(), "releasing Left Option must not start a hold: {out:?}");
    }

    #[test]
    fn right_option_and_right_command_single_keys_drive_chord_machine_without_left_interference() {
        for (shortcut_key, right_flags, left_flags) in [
            (
                ModifierKey::RightAlt,
                MASK_ALTERNATE | NX_DEVICERALTKEYMASK,
                MASK_ALTERNATE | NX_DEVICELALTKEYMASK,
            ),
            (
                ModifierKey::RightMeta,
                MASK_COMMAND | NX_DEVICERCMDKEYMASK,
                MASK_COMMAND | NX_DEVICELCMDKEYMASK,
            ),
        ] {
            let trigger = TriggerSpec::from_shortcut(&DictationShortcut { keys: vec![shortcut_key] }, true);
            assert!(!trigger.needs_win_mask);
            let mut m = ChordMachine::with_trigger(trigger);
            let s0 = MacModState::default();

            // Left twin does NOT trigger.
            let sl = MacModState::from_flags(left_flags);
            let mut out = Vec::new();
            for ev in s0.diff_events(sl, trigger, 0, false) {
                out.extend(m.on_key(ev));
            }
            for ev in sl.diff_events(s0, trigger, 600, false) {
                out.extend(m.on_key(ev));
            }
            assert!(out.is_empty(), "left twin must not trigger {shortcut_key:?}");

            // Right key triggers HoldStart and HoldEnd with no MaskNow.
            let sr = MacModState::from_flags(right_flags);
            for ev in s0.diff_events(sr, trigger, 1_000, false) {
                out.extend(m.on_key(ev));
            }
            assert_eq!(out, vec![ChordOutput::HoldStart]);
            out.clear();
            for ev in sr.diff_events(s0, trigger, 1_700, false) {
                out.extend(m.on_key(ev));
            }
            assert_eq!(out, vec![ChordOutput::HoldEnd { held_ms: 700 }]);
        }
    }

    #[test]
    fn ignored_hardware_keycodes_follow_active_trigger() {
        let fn_ctrl = TriggerSpec::from_shortcut(
            &DictationShortcut { keys: vec![ModifierKey::Fn, ModifierKey::LeftCtrl] },
            true,
        );
        assert!(is_ignored_key_event_code(K_VK_LEFT_CONTROL, fn_ctrl));
        assert!(is_ignored_key_event_code(K_VK_FUNCTION, fn_ctrl));
        assert!(is_ignored_key_event_code(K_VK_GLOBE, fn_ctrl));
        assert!(!is_ignored_key_event_code(K_VK_RIGHT_OPTION, fn_ctrl));
        assert!(!is_ignored_key_event_code(123, fn_ctrl));

        let right_opt = TriggerSpec::from_shortcut(&DictationShortcut { keys: vec![ModifierKey::RightAlt] }, true);
        assert!(is_ignored_key_event_code(K_VK_RIGHT_OPTION, right_opt));
        assert!(!is_ignored_key_event_code(K_VK_OPTION, right_opt));
        assert!(!is_ignored_key_event_code(K_VK_LEFT_CONTROL, right_opt));
        assert!(!is_ignored_key_event_code(K_VK_GLOBE, right_opt));
    }
}
