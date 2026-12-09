//! Pure press-to-record capture state machine for choosing a **Dictation shortcut** (ADR-0003).
//!
//! Shared between the Windows `WH_KEYBOARD_LL` hook and the macOS `CGEventTap` machine thread.
//! While active, dictation triggering is suspended; releasing the pressed modifier(s) validates
//! the shortcut and finishes recording so normal dictation resumes immediately.

use serde::Serialize;

use super::chord::KeyDir;
use crate::settings::{DictationShortcut, ModifierKey};

/// Event emitted to the UI on `app://shortcut-record` during press-to-record capture.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ShortcutRecordEvent {
    /// Listening for modifier keys; `held` shows keys currently captured in this gesture.
    Listening { held: Vec<ModifierKey> },
    /// A valid 1- or 2-modifier shortcut was captured. Recording has ended.
    Captured { shortcut: DictationShortcut },
    /// An invalid shortcut or a non-modifier key was pressed. Recording has ended.
    Invalid { keys: Vec<ModifierKey>, message: String },
    /// Recording was cancelled (Escape pressed or `shortcut_record_cancel` invoked).
    Cancelled,
}

impl ShortcutRecordEvent {
    /// True once recording has ended and normal dictation triggering has resumed.
    pub fn is_terminal(&self) -> bool {
        !matches!(self, Self::Listening { .. })
    }
}

fn canonicalize_keys(keys: &[ModifierKey]) -> Vec<ModifierKey> {
    let mut out = keys.to_vec();
    out.sort_by_key(|k| k.sort_rank());
    out
}

/// Pure press-to-record state machine. No OS calls, no locks, no timers.
#[derive(Debug, Clone)]
pub struct ShortcutRecorder {
    is_macos: bool,
    active: bool,
    currently_held: Vec<ModifierKey>,
    peak_modifiers: Vec<ModifierKey>,
    saw_too_many: bool,
}

impl ShortcutRecorder {
    pub fn new(is_macos: bool) -> Self {
        Self {
            is_macos,
            active: false,
            currently_held: Vec::new(),
            peak_modifiers: Vec::new(),
            saw_too_many: false,
        }
    }

    pub fn is_active(&self) -> bool {
        self.active
    }

    /// Starts (or restarts) press-to-record capture.
    pub fn start(&mut self) -> ShortcutRecordEvent {
        self.active = true;
        self.currently_held.clear();
        self.peak_modifiers.clear();
        self.saw_too_many = false;
        ShortcutRecordEvent::Listening { held: Vec::new() }
    }

    /// Cancels an active capture; returns `None` if not recording.
    pub fn cancel(&mut self) -> Option<ShortcutRecordEvent> {
        if !self.active {
            return None;
        }
        self.reset();
        Some(ShortcutRecordEvent::Cancelled)
    }

    /// Feeds one modifier key down/up event during capture.
    pub fn on_modifier(&mut self, key: ModifierKey, dir: KeyDir) -> Option<ShortcutRecordEvent> {
        if !self.active {
            return None;
        }
        match dir {
            KeyDir::Down => {
                let mut changed = false;
                if !self.currently_held.contains(&key) {
                    self.currently_held.push(key);
                    changed = true;
                }
                if !self.peak_modifiers.contains(&key) {
                    self.peak_modifiers.push(key);
                    if self.peak_modifiers.len() > 2 {
                        self.saw_too_many = true;
                    }
                    changed = true;
                }
                if changed {
                    Some(ShortcutRecordEvent::Listening { held: canonicalize_keys(&self.peak_modifiers) })
                } else {
                    None
                }
            }
            KeyDir::Up => {
                self.currently_held.retain(|k| *k != key);
                if self.peak_modifiers.is_empty() {
                    // Stray release of a key that was already held before recording started.
                    return None;
                }
                if !self.currently_held.is_empty() {
                    return None;
                }
                let keys = canonicalize_keys(&self.peak_modifiers);
                let too_many = self.saw_too_many || keys.len() > 2;
                self.reset();
                if too_many {
                    return Some(ShortcutRecordEvent::Invalid {
                        keys,
                        message: "Use 1 or 2 modifier keys for your dictation shortcut.".into(),
                    });
                }
                let shortcut = DictationShortcut { keys: keys.clone() };
                match shortcut.validate_for_platform(self.is_macos) {
                    Ok(()) => Some(ShortcutRecordEvent::Captured { shortcut }),
                    Err(message) => Some(ShortcutRecordEvent::Invalid { keys, message }),
                }
            }
        }
    }

    /// Feeds Escape key down: cancels recording immediately.
    pub fn on_escape(&mut self) -> Option<ShortcutRecordEvent> {
        self.cancel()
    }

    /// Feeds any non-modifier key down (letters, Space, arrows, etc.): rejects immediately with a
    /// plain-English message because Wren only supports modifier-only shortcuts (ADR-0003).
    pub fn on_non_modifier(&mut self) -> Option<ShortcutRecordEvent> {
        if !self.active {
            return None;
        }
        let keys = canonicalize_keys(&self.peak_modifiers);
        self.reset();
        let message = if self.is_macos {
            "Only modifier keys can be used for the dictation shortcut. Try a single key like Right Option or fn, or two modifiers together."
        } else {
            "Only modifier keys can be used for the dictation shortcut. Try a single key like Right Alt or Right Ctrl, or two modifiers together."
        };
        Some(ShortcutRecordEvent::Invalid { keys, message: message.into() })
    }

    fn reset(&mut self) {
        self.active = false;
        self.currently_held.clear();
        self.peak_modifiers.clear();
        self.saw_too_many = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_single_safe_modifier_on_release() {
        let mut r = ShortcutRecorder::new(false);
        assert_eq!(r.start(), ShortcutRecordEvent::Listening { held: vec![] });
        assert!(r.is_active());
        assert_eq!(
            r.on_modifier(ModifierKey::RightAlt, KeyDir::Down),
            Some(ShortcutRecordEvent::Listening { held: vec![ModifierKey::RightAlt] })
        );
        // Auto-repeat is silent.
        assert_eq!(r.on_modifier(ModifierKey::RightAlt, KeyDir::Down), None);
        // Release finalizes and ends recording.
        assert_eq!(
            r.on_modifier(ModifierKey::RightAlt, KeyDir::Up),
            Some(ShortcutRecordEvent::Captured {
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightAlt] },
            })
        );
        assert!(!r.is_active());
    }

    #[test]
    fn records_two_modifier_combo_in_canonical_order_after_both_released() {
        let mut r = ShortcutRecorder::new(false);
        r.start();
        // Press Left Win first, then Left Ctrl.
        assert_eq!(
            r.on_modifier(ModifierKey::LeftMeta, KeyDir::Down),
            Some(ShortcutRecordEvent::Listening { held: vec![ModifierKey::LeftMeta] })
        );
        assert_eq!(
            r.on_modifier(ModifierKey::LeftCtrl, KeyDir::Down),
            Some(ShortcutRecordEvent::Listening {
                held: vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta],
            })
        );
        // Releasing the first key waits for the second key to come up.
        assert_eq!(r.on_modifier(ModifierKey::LeftMeta, KeyDir::Up), None);
        assert!(r.is_active());
        // Releasing the second key captures in canonical order.
        assert_eq!(
            r.on_modifier(ModifierKey::LeftCtrl, KeyDir::Up),
            Some(ShortcutRecordEvent::Captured {
                shortcut: DictationShortcut { keys: vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta] },
            })
        );
        assert!(!r.is_active());
    }

    #[test]
    fn rejects_unsafe_single_key_three_modifiers_and_non_modifier_keys() {
        // Bare Left Shift rejected on Windows with plain message.
        let mut r = ShortcutRecorder::new(false);
        r.start();
        r.on_modifier(ModifierKey::LeftShift, KeyDir::Down);
        let ev = r.on_modifier(ModifierKey::LeftShift, KeyDir::Up).unwrap();
        assert!(matches!(ev, ShortcutRecordEvent::Invalid { ref keys, ref message } if keys == &[ModifierKey::LeftShift] && message.contains("Shift")));
        assert!(!r.is_active());

        // Three modifiers rejected.
        r.start();
        r.on_modifier(ModifierKey::LeftCtrl, KeyDir::Down);
        r.on_modifier(ModifierKey::LeftAlt, KeyDir::Down);
        r.on_modifier(ModifierKey::LeftShift, KeyDir::Down);
        assert_eq!(r.on_modifier(ModifierKey::LeftShift, KeyDir::Up), None);
        assert_eq!(r.on_modifier(ModifierKey::LeftAlt, KeyDir::Up), None);
        let ev = r.on_modifier(ModifierKey::LeftCtrl, KeyDir::Up).unwrap();
        assert!(matches!(ev, ShortcutRecordEvent::Invalid { ref keys, .. } if keys.len() == 3));
        assert!(!r.is_active());

        // Non-modifier key rejected immediately.
        r.start();
        r.on_modifier(ModifierKey::LeftCtrl, KeyDir::Down);
        let ev = r.on_non_modifier().unwrap();
        assert!(matches!(ev, ShortcutRecordEvent::Invalid { ref message, .. } if message.contains("modifier")));
        assert!(!r.is_active());
    }

    #[test]
    fn ignores_stray_keyup_from_before_start_and_cancels_on_escape() {
        let mut r = ShortcutRecorder::new(true);
        r.start();
        assert_eq!(r.on_modifier(ModifierKey::LeftMeta, KeyDir::Up), None);
        assert!(r.is_active());
        assert_eq!(r.on_escape(), Some(ShortcutRecordEvent::Cancelled));
        assert!(!r.is_active());
        assert_eq!(r.cancel(), None);
    }

    #[test]
    fn macos_records_fn_and_right_option_and_rejects_left_command() {
        let mut r = ShortcutRecorder::new(true);
        r.start();
        r.on_modifier(ModifierKey::Fn, KeyDir::Down);
        assert_eq!(
            r.on_modifier(ModifierKey::Fn, KeyDir::Up),
            Some(ShortcutRecordEvent::Captured {
                shortcut: DictationShortcut { keys: vec![ModifierKey::Fn] },
            })
        );

        r.start();
        r.on_modifier(ModifierKey::RightAlt, KeyDir::Down);
        assert_eq!(
            r.on_modifier(ModifierKey::RightAlt, KeyDir::Up),
            Some(ShortcutRecordEvent::Captured {
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightAlt] },
            })
        );

        r.start();
        r.on_modifier(ModifierKey::LeftMeta, KeyDir::Down);
        let ev = r.on_modifier(ModifierKey::LeftMeta, KeyDir::Up).unwrap();
        assert!(matches!(ev, ShortcutRecordEvent::Invalid { ref message, .. } if message.contains("Command")));
    }
}
