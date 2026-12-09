//! User settings, stored as versioned JSON at `%APPDATA%\Wren\settings.json` and written atomically.
//! Unknown or missing fields fall back to defaults, so old files keep loading.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const SETTINGS_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct EngineSettings {
    /// faster-whisper model name or folder under `models_dir`.
    pub model: String,
    /// CTranslate2 compute type on the GPU.
    pub compute_type: String,
    pub beam_size: u32,
    /// Spoken language passed to the model (forced; skips language detection).
    pub language: String,
    pub vad_filter: bool,
    pub condition_on_previous_text: bool,
    /// Model used if CUDA is unavailable (runs on CPU, int8). Always announced to the user.
    pub cpu_fallback_model: String,
}

impl EngineSettings {
    /// The default Speech model folder and its compute type: Cohere Transcribe 2 Nano (8-bit MLX on
    /// the Mac, FP16 ONNX on Windows).
    pub fn default_model_and_compute() -> (&'static str, &'static str) {
        if cfg!(target_os = "macos") { ("cohere-transcribe-2.0-nano-8bit", "q8") } else { ("cohere-transcribe-2.0-nano", "fp16") }
    }
}

impl Default for EngineSettings {
    fn default() -> Self {
        let (model, compute_type) = Self::default_model_and_compute();
        Self {
            model: model.into(),
            compute_type: compute_type.into(),
            beam_size: 1,
            language: "en".into(),
            vad_filter: true,
            condition_on_previous_text: false,
            cpu_fallback_model: "small.en".into(),
        }
    }
}

/// AI clean-up models (Settings → AI clean-up). Haiku is the default: fast and cheap.
pub const AI_CLEANUP_MODEL_HAIKU: &str = "claude-haiku-5-5";
pub const AI_CLEANUP_MODEL_SONNET: &str = "claude-sonnet-5-5";

/// How much AI clean-up may change text going into coding apps.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum CodingStyle {
    /// "Tidy + format only": words kept; punctuation, backticks, lists.
    Tidy,
    /// "Rewrite as a clear prompt": ums, repeats and false starts go; reordered; lists and
    /// backticks. Meaning kept, words not. An unknown value in the file reads as this.
    #[default]
    #[serde(other)]
    Rewrite,
}

/// Default Meeting audio source: where Wren captures the other side of a call.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum MeetingAudioSource {
    /// Always capture all system audio (excluding Wren's own process tree).
    #[serde(alias = "all_sound")]
    AllSound,
    /// Isolate Microsoft Teams when active, or capture all system audio otherwise.
    /// An unknown value in the file reads as this.
    #[default]
    #[serde(other)]
    Smart,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct AiCleanupSettings {
    pub enabled: bool,
    /// Claude model: [`AI_CLEANUP_MODEL_HAIKU`] or [`AI_CLEANUP_MODEL_SONNET`].
    pub model: String,
    pub coding_style: CodingStyle,
}

impl Default for AiCleanupSettings {
    fn default() -> Self {
        Self { enabled: false, model: AI_CLEANUP_MODEL_HAIKU.into(), coding_style: CodingStyle::Rewrite }
    }
}

impl AiCleanupSettings {
    /// A model Wren offers; anything else (e.g. the old Ollama tag "qwen2.5:3b") becomes Haiku and
    /// the switch goes off: clean-up used to run on this computer, and now sends text to Anthropic,
    /// so the user turns it back on from the card that says so.
    pub fn normalise(&mut self) {
        if self.model != AI_CLEANUP_MODEL_HAIKU && self.model != AI_CLEANUP_MODEL_SONNET {
            self.model = AI_CLEANUP_MODEL_HAIKU.into();
            self.enabled = false;
        }
    }
}

/// A modifier key that can be part of a user's **Dictation shortcut** (ADR-0003).
/// Serialized with platform-neutral camelCase IDs in `settings.json`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum ModifierKey {
    LeftCtrl,
    RightCtrl,
    LeftAlt,
    RightAlt,
    LeftShift,
    RightShift,
    LeftMeta,
    RightMeta,
    Fn,
}

impl ModifierKey {
    /// All canonical modifier keys in canonical display/storage order.
    pub const ALL: [ModifierKey; 9] = [
        ModifierKey::Fn,
        ModifierKey::LeftCtrl,
        ModifierKey::RightCtrl,
        ModifierKey::LeftAlt,
        ModifierKey::RightAlt,
        ModifierKey::LeftShift,
        ModifierKey::RightShift,
        ModifierKey::LeftMeta,
        ModifierKey::RightMeta,
    ];

    /// Sort rank so 2-key shortcuts store in a deterministic canonical order matching presets
    /// (e.g. `Left Ctrl + Left Win`, `fn + Left Control`, `Left Ctrl + Left Alt`).
    pub const fn sort_rank(self) -> u8 {
        match self {
            Self::Fn => 0,
            Self::LeftCtrl => 1,
            Self::RightCtrl => 2,
            Self::LeftAlt => 3,
            Self::RightAlt => 4,
            Self::LeftShift => 5,
            Self::RightShift => 6,
            Self::LeftMeta => 7,
            Self::RightMeta => 8,
        }
    }

    /// True if this modifier key is supported on the target OS (`fn` is macOS-only).
    pub const fn is_supported(self, is_macos: bool) -> bool {
        match self {
            Self::Fn => is_macos,
            _ => true,
        }
    }

    /// True if this modifier key is safe to bind on its own (without a second modifier).
    pub const fn is_safe_single(self, is_macos: bool) -> bool {
        if !self.is_supported(is_macos) {
            return false;
        }
        if is_macos {
            matches!(self, Self::RightAlt | Self::RightMeta | Self::RightCtrl | Self::Fn)
        } else {
            matches!(self, Self::RightAlt | Self::RightCtrl | Self::RightMeta)
        }
    }

    /// Windows virtual-key code (`VK_*`) for this modifier, or `None` for macOS-only `Fn`.
    pub const fn to_win_vk(self) -> Option<u16> {
        match self {
            Self::LeftShift => Some(0xA0),
            Self::RightShift => Some(0xA1),
            Self::LeftCtrl => Some(0xA2),
            Self::RightCtrl => Some(0xA3),
            Self::LeftAlt => Some(0xA4),
            Self::RightAlt => Some(0xA5),
            Self::LeftMeta => Some(0x5B),
            Self::RightMeta => Some(0x5C),
            Self::Fn => None,
        }
    }

    /// Maps a Windows virtual-key code back to a `ModifierKey`, if it is one of our 8 modifiers.
    pub const fn from_win_vk(vk: u16) -> Option<Self> {
        match vk {
            0xA0 => Some(Self::LeftShift),
            0xA1 => Some(Self::RightShift),
            0xA2 => Some(Self::LeftCtrl),
            0xA3 => Some(Self::RightCtrl),
            0xA4 => Some(Self::LeftAlt),
            0xA5 => Some(Self::RightAlt),
            0x5B => Some(Self::LeftMeta),
            0x5C => Some(Self::RightMeta),
            _ => None,
        }
    }

    /// Non-colliding `u16` code used inside [`crate::hotkey::chord::ChordMachine`].
    /// Matches Windows `VK_*` codes for the 8 standard modifiers and `0x00FF` for macOS `Fn`.
    pub const fn to_chord_vk(self) -> u16 {
        match self.to_win_vk() {
            Some(vk) => vk,
            None => 0x00FF,
        }
    }

    /// Inverse of [`Self::to_chord_vk`].
    pub const fn from_chord_vk(vk: u16) -> Option<Self> {
        match vk {
            0x00FF => Some(Self::Fn),
            other => Self::from_win_vk(other),
        }
    }

    /// Human-readable key label for the given OS.
    pub const fn label(self, is_macos: bool) -> &'static str {
        if is_macos {
            match self {
                Self::LeftCtrl => "Left Control",
                Self::RightCtrl => "Right Control",
                Self::LeftAlt => "Left Option",
                Self::RightAlt => "Right Option",
                Self::LeftShift => "Left Shift",
                Self::RightShift => "Right Shift",
                Self::LeftMeta => "Left Command",
                Self::RightMeta => "Right Command",
                Self::Fn => "fn",
            }
        } else {
            match self {
                Self::LeftCtrl => "Left Ctrl",
                Self::RightCtrl => "Right Ctrl",
                Self::LeftAlt => "Left Alt",
                Self::RightAlt => "Right Alt",
                Self::LeftShift => "Left Shift",
                Self::RightShift => "Right Shift",
                Self::LeftMeta => "Left Win",
                Self::RightMeta => "Right Win",
                Self::Fn => "fn",
            }
        }
    }
}

/// User-configurable **Dictation shortcut**: 1 or 2 modifier keys (ADR-0003).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DictationShortcut {
    pub keys: Vec<ModifierKey>,
}

impl DictationShortcut {
    pub fn default_for_platform(is_macos: bool) -> Self {
        if is_macos {
            Self { keys: vec![ModifierKey::Fn, ModifierKey::LeftCtrl] }
        } else {
            Self { keys: vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta] }
        }
    }

    /// Returns a copy with keys sorted into canonical order (preserving any duplicates so
    /// validation still catches them).
    pub fn canonicalized(&self) -> Self {
        let mut keys = self.keys.clone();
        keys.sort_by_key(|k| k.sort_rank());
        Self { keys }
    }

    /// Validates this shortcut for the current OS.
    pub fn validate(&self) -> Result<(), String> {
        self.validate_for_platform(cfg!(target_os = "macos"))
    }

    /// Validates this shortcut for the specified OS (`is_macos`), returning a plain-English
    /// message explaining why an invalid choice is rejected.
    pub fn validate_for_platform(&self, is_macos: bool) -> Result<(), String> {
        if self.keys.is_empty() {
            return Err("Choose 1 or 2 modifier keys for your dictation shortcut.".into());
        }
        if self.keys.len() > 2 {
            return Err("Use at most 2 modifier keys for your dictation shortcut.".into());
        }
        if self.keys.len() == 2 && self.keys[0] == self.keys[1] {
            return Err("Choose two different modifier keys.".into());
        }
        for &key in &self.keys {
            if !key.is_supported(is_macos) {
                return Err("The fn key is only supported as a dictation shortcut on macOS.".into());
            }
        }
        if self.keys.len() == 1 {
            let key = self.keys[0];
            if !key.is_safe_single(is_macos) {
                let msg = match (key, is_macos) {
                    (ModifierKey::LeftShift | ModifierKey::RightShift, _) => {
                        "Shift on its own interferes with typing capital letters. Pair it with another modifier or pick a right-hand key."
                    }
                    (ModifierKey::LeftCtrl, true) => {
                        "Left Control on its own is used by system shortcuts. Pair it with another modifier or try Right Option."
                    }
                    (ModifierKey::LeftCtrl, false) => {
                        "Left Ctrl on its own is used by everyday shortcuts. Pair it with another modifier or try Right Ctrl."
                    }
                    (ModifierKey::LeftAlt, true) => {
                        "Left Option on its own is used for typing special characters. Pair it with another modifier or try Right Option."
                    }
                    (ModifierKey::LeftAlt, false) => {
                        "Left Alt on its own opens app menus. Pair it with another modifier or try Right Alt."
                    }
                    (ModifierKey::LeftMeta, true) => {
                        "Left Command on its own triggers everyday shortcuts. Pair it with another modifier or try Right Command."
                    }
                    (ModifierKey::LeftMeta, false) => {
                        "Left Win on its own opens the Start menu. Pair it with another modifier or try Right Alt."
                    }
                    _ => "That key can't be used on its own. Pair it with another modifier.",
                };
                return Err(msg.into());
            }
        }
        Ok(())
    }

    /// Replaces an invalid shortcut with the platform default (used when loading `settings.json`).
    pub fn normalise_for_platform(&mut self, is_macos: bool) {
        if self.validate_for_platform(is_macos).is_err() {
            *self = Self::default_for_platform(is_macos);
        } else {
            self.keys.sort_by_key(|k| k.sort_rank());
        }
    }

    pub fn normalise(&mut self) {
        self.normalise_for_platform(cfg!(target_os = "macos"));
    }

    /// Human-readable label joined with ` + ` (e.g. `"Left Ctrl + Left Win"` or `"Right Option"`).
    pub fn display_label(&self, is_macos: bool) -> String {
        self.keys.iter().map(|k| k.label(is_macos)).collect::<Vec<_>>().join(" + ")
    }
}

impl Default for DictationShortcut {
    fn default() -> Self {
        Self::default_for_platform(cfg!(target_os = "macos"))
    }
}

/// Curated **Dictation shortcut** preset offered in Settings and the **Welcome guide**.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DictationShortcutPreset {
    pub id: String,
    pub label: String,
    pub shortcut: DictationShortcut,
    pub is_default: bool,
}

/// Curated presets for the specified OS (`is_macos`).
pub fn dictation_shortcut_presets_for(is_macos: bool) -> Vec<DictationShortcutPreset> {
    if is_macos {
        vec![
            DictationShortcutPreset {
                id: "fn-left-ctrl".into(),
                label: "fn + Left Control".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::Fn, ModifierKey::LeftCtrl] },
                is_default: true,
            },
            DictationShortcutPreset {
                id: "right-alt".into(),
                label: "Right Option".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightAlt] },
                is_default: false,
            },
            DictationShortcutPreset {
                id: "right-meta".into(),
                label: "Right Command".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightMeta] },
                is_default: false,
            },
            DictationShortcutPreset {
                id: "fn".into(),
                label: "fn".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::Fn] },
                is_default: false,
            },
        ]
    } else {
        vec![
            DictationShortcutPreset {
                id: "left-ctrl-left-meta".into(),
                label: "Left Ctrl + Left Win".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta] },
                is_default: true,
            },
            DictationShortcutPreset {
                id: "right-alt".into(),
                label: "Right Alt".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightAlt] },
                is_default: false,
            },
            DictationShortcutPreset {
                id: "right-ctrl".into(),
                label: "Right Ctrl".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::RightCtrl] },
                is_default: false,
            },
            DictationShortcutPreset {
                id: "left-ctrl-left-alt".into(),
                label: "Left Ctrl + Left Alt".into(),
                shortcut: DictationShortcut { keys: vec![ModifierKey::LeftCtrl, ModifierKey::LeftAlt] },
                is_default: false,
            },
        ]
    }
}

/// Curated presets for the current OS.
pub fn dictation_shortcut_presets() -> Vec<DictationShortcutPreset> {
    dictation_shortcut_presets_for(cfg!(target_os = "macos"))
}

/// Deserialises `dictationShortcut` leniently so unknown key names or malformed values in an older
/// or hand-edited `settings.json` fall back to the platform default without discarding the file.
fn deserialize_dictation_shortcut<'de, D>(deserializer: D) -> Result<DictationShortcut, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = Option::<serde_json::Value>::deserialize(deserializer)?;
    let Some(val) = raw else {
        return Ok(DictationShortcut::default());
    };
    if let Ok(shortcut) = serde_json::from_value::<DictationShortcut>(val.clone()) {
        return Ok(shortcut);
    }
    if let Ok(keys) = serde_json::from_value::<Vec<ModifierKey>>(val) {
        return Ok(DictationShortcut { keys });
    }
    Ok(DictationShortcut::default())
}

fn default_onboarding_completed() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub version: u32,
    pub engine: EngineSettings,
    /// Microphone device name; `None` follows the Windows default input.
    pub mic_device: Option<String>,
    /// Keep the mic stream open with a short pre-roll (only if first words get clipped).
    pub always_open_mic: bool,
    /// Typing speed (words per minute) used for "time saved".
    pub typing_wpm: u32,
    pub start_with_windows: bool,
    pub sounds: bool,
    pub ai_cleanup: AiCleanupSettings,
    /// Correction watcher: `None` = decided by the UI Automation probe result.
    pub watcher_enabled: Option<bool>,
    /// The Willow dictionary has been offered/imported once.
    pub willow_seed_imported: bool,
    /// Colour theme preference: `None` follows the OS, or `Some("dark")` / `Some("light")`.
    /// A new install starts on Dark ([`Settings::default`]). A settings file without this field
    /// (saved before it existed) keeps following the OS, so an existing user's look isn't changed.
    #[serde(default)]
    pub theme: Option<String>,
    /// Settings → Appearance → Starfield: the small patch of stars behind the logo at the top of the
    /// sidebar. Off on a new install, and off for a file saved before it existed.
    pub starfield: bool,
    /// The user's name: on their own meeting lines (meetings spec §5.3) and the Home greeting.
    /// Empty on a fresh profile (meeting lines then say "Me"); a name the user saved is kept.
    pub meeting_name: String,
    /// Default Meeting audio source: `Smart` (Teams isolated when active, else all system audio) or
    /// `AllSound` (always all system audio, excluding Wren).
    pub meeting_audio_source: MeetingAudioSource,
    /// Claude model for enhanced meeting notes (meetings spec §5.4).
    pub claude_model: String,
    /// Save each meeting's Teams readings and lines to `call-diagnostics.jsonl` (off; deleted with the audio).
    pub save_call_diagnostics: bool,
    /// The one-time offer to switch to Cohere Transcribe 2 Nano has been answered (dismissed, or a
    /// model picked in the Model picker). A new install starts answered; a settings file saved before
    /// the flag existed reads `false`, so an updater on Parakeet or Whisper sees the offer once.
    #[serde(default)]
    pub cohere_offer_resolved: bool,
    /// User-configurable **Dictation shortcut** (1 or 2 modifier keys). Missing or unrecognised
    /// values in existing `settings.json` files fall back cleanly to the platform default.
    #[serde(default, deserialize_with = "deserialize_dictation_shortcut")]
    pub dictation_shortcut: DictationShortcut,
    /// Whether the **Welcome guide** has been finished or skipped. A brand-new install starts
    /// `false`; a `settings.json` saved before this field existed deserialises as `true` so
    /// existing updaters go straight to Home.
    #[serde(default = "default_onboarding_completed")]
    pub onboarding_completed: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            engine: EngineSettings::default(),
            mic_device: None,
            always_open_mic: false,
            typing_wpm: crate::constants::TYPING_WPM_DEFAULT,
            start_with_windows: false,
            sounds: false,
            ai_cleanup: AiCleanupSettings::default(),
            watcher_enabled: None,
            willow_seed_imported: false,
            theme: Some("dark".into()),
            starfield: false,
            meeting_name: String::new(),
            meeting_audio_source: MeetingAudioSource::Smart,
            claude_model: "claude-opus-5-5".into(),
            save_call_diagnostics: false,
            cohere_offer_resolved: true,
            dictation_shortcut: DictationShortcut::default(),
            onboarding_completed: false,
        }
    }
}

impl Settings {
    /// Show the Cohere Transcribe 2 Nano offer: not answered yet, and the engine is an unmodified
    /// prior default (a Model picker model other than Cohere Nano, with that model's compute type).
    /// A custom model or compute type is the user's own choice and is never offered a switch.
    pub fn show_cohere_upgrade_offer(&self) -> bool {
        use crate::runtime_setup::manifest;
        !self.cohere_offer_resolved
            && manifest::catalog_entry_for_folder(&self.engine.model)
                .is_some_and(|(entry, pick)| entry.id != "cohere-nano" && pick.compute_type == self.engine.compute_type)
    }

    /// The offer is answered for good.
    pub fn resolve_cohere_offer(&mut self) {
        self.cohere_offer_resolved = true;
    }

    /// Only the Model picker commands change the engine model, its compute type and the offer flag.
    /// A whole-settings save from a page that loaded its copy earlier keeps the current values, so a
    /// later switch or field change can't put the previous model back.
    pub fn keep_picker_state(&mut self, current: &Settings) {
        self.engine.model = current.engine.model.clone();
        self.engine.compute_type = current.engine.compute_type.clone();
        self.cohere_offer_resolved = current.cohere_offer_resolved;
    }

    /// Load from `path`; a missing or unreadable file gives defaults (a corrupt file is kept aside as `.bad`).
    pub fn load(path: &Path) -> Self {
        match std::fs::read_to_string(path) {
            Ok(text) => match serde_json::from_str::<Settings>(&text) {
                Ok(mut s) => {
                    s.version = SETTINGS_VERSION;
                    s.ai_cleanup.normalise();
                    s.dictation_shortcut.normalise();
                    s
                }
                Err(err) => {
                    tracing::warn!(%err, "settings file unreadable; using defaults");
                    let _ = std::fs::rename(path, path.with_extension("json.bad"));
                    Self::default()
                }
            },
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(err) => {
                // Unreadable but present (permissions, bad encoding): keep a copy so a later save
                // cannot overwrite the only original.
                tracing::warn!(%err, "settings file unreadable; using defaults");
                let _ = std::fs::copy(path, path.with_extension("json.bad"));
                Self::default()
            }
        }
    }

    /// Write atomically: temp file in the same folder, then rename over the old one.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        let text = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        {
            use std::io::Write;
            let mut file = std::fs::File::create(&tmp)?;
            file.write_all(text.as_bytes())?;
            file.sync_all()?; // data on disk before the rename, so a power cut can't leave an empty file
        }
        std::fs::rename(&tmp, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A per-test folder under the system temp dir (removed again by `Cleanup`).
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("wren-settings-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn round_trips() {
        let dir = temp_dir("rt");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        let mut s = Settings::default();
        s.typing_wpm = 55;
        s.mic_device = Some("USB Mic".into());
        s.theme = Some("dark".into());
        s.save(&path).unwrap();
        assert_eq!(Settings::load(&path), s);
    }

    #[test]
    fn call_diagnostics_off_by_default_and_saved() {
        assert!(!Settings::default().save_call_diagnostics);
        let dir = temp_dir("diag");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"version":1,"saveCallDiagnostics":true}"#).unwrap();
        assert!(Settings::load(&path).save_call_diagnostics);
    }

    #[test]
    fn missing_file_gives_defaults() {
        let dir = temp_dir("missing");
        let _cleanup = Cleanup(dir.clone());
        assert_eq!(Settings::load(&dir.join("nope.json")), Settings::default());
    }

    #[test]
    fn partial_file_fills_defaults() {
        let dir = temp_dir("partial");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"typingWpm": 70}"#).unwrap();
        let s = Settings::load(&path);
        assert_eq!(s.typing_wpm, 70);
        assert_eq!(s.engine, EngineSettings::default());
        assert!(!s.ai_cleanup.enabled);
        assert_eq!(s.theme, None);
    }

    #[test]
    fn a_new_install_starts_dark_and_a_saved_theme_is_kept() {
        let dir = temp_dir("theme");
        let _cleanup = Cleanup(dir.clone());
        // A new install has no settings file yet: Dark (the C2 design's default).
        assert_eq!(Settings::load(&dir.join("settings.json")).theme.as_deref(), Some("dark"));

        // An existing user's saved choice stays, including "follow the system" (saved as null).
        let path = dir.join("existing.json");
        for (saved, kept) in [(r#""light""#, Some("light")), (r#""dark""#, Some("dark")), ("null", None)] {
            std::fs::write(&path, format!(r#"{{"version":1,"theme":{saved}}}"#)).unwrap();
            assert_eq!(Settings::load(&path).theme.as_deref(), kept, "saved {saved}");
        }
        // A file from before the theme setting existed (v0.1.8 and older) keeps following the system.
        std::fs::write(&path, r#"{"version":1,"typingWpm":60}"#).unwrap();
        assert_eq!(Settings::load(&path).theme, None);

        // Choosing "follow the system" survives a save and a restart.
        let mut s = Settings::load(&dir.join("settings.json"));
        s.theme = None;
        s.save(&path).unwrap();
        assert_eq!(Settings::load(&path).theme, None);
    }

    #[test]
    fn the_starfield_is_off_on_a_new_install_and_an_upgrade_and_turning_it_on_is_kept() {
        let dir = temp_dir("starfield");
        let _cleanup = Cleanup(dir.clone());
        // A new install has no settings file yet.
        assert!(!Settings::load(&dir.join("settings.json")).starfield);

        // An upgrade: a file saved before the setting existed (v0.1.15 and older) loads, keeps its
        // other choices, and has the starfield off.
        let path = dir.join("existing.json");
        std::fs::write(&path, r#"{"version":1,"typingWpm":60,"theme":"light","sounds":true}"#).unwrap();
        let old = Settings::load(&path);
        assert!(!old.starfield);
        assert_eq!((old.typing_wpm, old.theme.as_deref(), old.sounds), (60, Some("light"), true));
        assert!(!dir.join("existing.json.bad").exists(), "an old file is not set aside as unreadable");

        // Turned on, it survives a save and a restart, under the name the UI sends ("starfield").
        let mut s = old;
        s.starfield = true;
        s.save(&path).unwrap();
        assert!(std::fs::read_to_string(&path).unwrap().contains(r#""starfield": true"#));
        assert!(Settings::load(&path).starfield);
        // And off again.
        s.starfield = false;
        s.save(&path).unwrap();
        assert!(!Settings::load(&path).starfield);
    }

    #[test]
    fn a_fresh_profile_assumes_no_name_and_a_saved_name_is_kept() {
        assert_eq!(Settings::default().meeting_name, "");
        let dir = temp_dir("name");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"version":1,"meetingName":"Sam"}"#).unwrap();
        assert_eq!(Settings::load(&path).meeting_name, "Sam");
    }

    #[test]
    fn an_ollama_model_becomes_haiku_and_the_switch_goes_off() {
        let dir = temp_dir("ai");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"version":1,"aiCleanup":{"enabled":true,"model":"qwen2.5:3b"}}"#).unwrap();
        let s = Settings::load(&path);
        assert_eq!(s.ai_cleanup, AiCleanupSettings { enabled: false, model: AI_CLEANUP_MODEL_HAIKU.into(), coding_style: CodingStyle::Rewrite });
        // A Claude model already chosen keeps the switch as it was.
        std::fs::write(&path, r#"{"aiCleanup":{"enabled":true,"model":"claude-haiku-5-5"}}"#).unwrap();
        assert!(Settings::load(&path).ai_cleanup.enabled);
        std::fs::write(&path, r#"{"aiCleanup":{"enabled":false,"model":"claude-sonnet-5-5","codingStyle":"tidy"}}"#).unwrap();
        let s = Settings::load(&path);
        assert_eq!((s.ai_cleanup.model.as_str(), s.ai_cleanup.coding_style), (AI_CLEANUP_MODEL_SONNET, CodingStyle::Tidy));
        // An unknown style doesn't throw the file away.
        std::fs::write(&path, r#"{"typingWpm":61,"aiCleanup":{"codingStyle":"poetry"}}"#).unwrap();
        let s = Settings::load(&path);
        assert_eq!((s.typing_wpm, s.ai_cleanup.coding_style), (61, CodingStyle::Rewrite));
        assert_eq!(serde_json::to_value(CodingStyle::Tidy).unwrap(), "tidy");
    }

    /// A settings file from before the Cohere update, on the given engine.
    fn pre_update_file(dir: &std::path::Path, model: &str, compute: &str) -> std::path::PathBuf {
        let path = dir.join("settings.json");
        let text = format!(
            r#"{{"version":1,"engine":{{"model":"{model}","computeType":"{compute}","beamSize":1,"language":"en","vadFilter":true,"conditionOnPreviousText":false,"cpuFallbackModel":"small.en"}},"typingWpm":60}}"#
        );
        std::fs::write(&path, text).unwrap();
        path
    }

    /// The prior defaults on this platform: Parakeet (v0.1.20 to now) and Whisper (v0.1.19 and older).
    fn prior_defaults() -> [(&'static str, &'static str); 2] {
        if cfg!(target_os = "macos") {
            [("parakeet-tdt-v2-q8", "q8"), ("large-v3-turbo-q4", "q4")]
        } else {
            [("parakeet-tdt-v2", "fp16"), ("large-v3-turbo", "int8_float16")]
        }
    }

    #[test]
    fn a_new_install_starts_on_cohere_nano_with_the_offer_answered() {
        let d = Settings::default();
        let (model, compute) = EngineSettings::default_model_and_compute();
        assert_eq!((d.engine.model.as_str(), d.engine.compute_type.as_str()), (model, compute));
        if cfg!(target_os = "macos") {
            assert_eq!((model, compute), ("cohere-transcribe-2.0-nano-8bit", "q8"));
        } else {
            assert_eq!((model, compute), ("cohere-transcribe-2.0-nano", "fp16"));
        }
        assert!(d.cohere_offer_resolved);
        assert!(!d.show_cohere_upgrade_offer());
        let dir = temp_dir("cohere-new");
        let _cleanup = Cleanup(dir.clone());
        assert!(Settings::load(&dir.join("settings.json")).cohere_offer_resolved, "no file yet");
    }

    #[test]
    fn an_updater_keeps_parakeet_or_whisper_and_is_offered_cohere_once() {
        let dir = temp_dir("cohere-update");
        let _cleanup = Cleanup(dir.clone());
        for (model, compute) in prior_defaults() {
            let mut s = Settings::load(&pre_update_file(&dir, model, compute));
            assert_eq!((s.engine.model.as_str(), s.engine.compute_type.as_str()), (model, compute), "kept as it was");
            assert!(!s.cohere_offer_resolved, "{model}: a file from before the flag existed");
            assert_eq!(s.show_cohere_upgrade_offer(), crate::runtime_setup::manifest::platform_key().is_some(), "{model}");
            // Dismissed (or a model picked): gone for good, across a save and a restart.
            s.resolve_cohere_offer();
            assert!(!s.show_cohere_upgrade_offer());
            let path = dir.join("saved.json");
            s.save(&path).unwrap();
            let again = Settings::load(&path);
            assert!(again.cohere_offer_resolved && !again.show_cohere_upgrade_offer());
            assert_eq!(again.engine.model, model);
        }
    }

    #[test]
    fn a_custom_or_changed_engine_is_left_alone_and_never_offered() {
        let dir = temp_dir("cohere-custom");
        let _cleanup = Cleanup(dir.clone());
        let (parakeet, _) = prior_defaults()[0];
        for (model, compute) in [("my-own-model", "int8"), ("D:/models/tuned-whisper", "float16"), (parakeet, "int8")] {
            let s = Settings::load(&pre_update_file(&dir, model, compute));
            assert_eq!((s.engine.model.as_str(), s.engine.compute_type.as_str()), (model, compute), "untouched");
            assert!(!s.cohere_offer_resolved);
            assert!(!s.show_cohere_upgrade_offer(), "{model}/{compute} is not an unmodified prior default");
        }
        // Already on Cohere Nano: nothing to offer.
        let (model, compute) = EngineSettings::default_model_and_compute();
        assert!(!Settings::load(&pre_update_file(&dir, model, compute)).show_cohere_upgrade_offer());
    }

    #[test]
    fn a_stale_settings_save_cannot_undo_the_model_pickers_choice() {
        let mut current = Settings::default();
        let (parakeet, fp) = prior_defaults()[0];
        current.engine.model = parakeet.into();
        current.engine.compute_type = fp.into();
        current.cohere_offer_resolved = true;
        // The Settings page still holds the copy it loaded before the switch.
        let mut incoming = Settings { cohere_offer_resolved: false, typing_wpm: 72, ..Settings::default() };
        incoming.engine.beam_size = 3;
        incoming.keep_picker_state(&current);
        assert_eq!((incoming.engine.model.as_str(), incoming.engine.compute_type.as_str()), (parakeet, fp));
        assert!(incoming.cohere_offer_resolved);
        assert_eq!((incoming.typing_wpm, incoming.engine.beam_size), (72, 3), "everything else is the page's");
    }

    #[test]
    fn corrupt_file_is_set_aside() {
        let dir = temp_dir("corrupt");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(Settings::load(&path), Settings::default());
        assert!(dir.join("settings.json.bad").exists());
    }

    #[test]
    fn dictation_shortcut_defaults_and_presets_match_platform_spec() {
        let win_default = DictationShortcut::default_for_platform(false);
        assert_eq!(win_default.keys, vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta]);
        assert!(win_default.validate_for_platform(false).is_ok());

        let mac_default = DictationShortcut::default_for_platform(true);
        assert_eq!(mac_default.keys, vec![ModifierKey::Fn, ModifierKey::LeftCtrl]);
        assert!(mac_default.validate_for_platform(true).is_ok());

        let win_presets = dictation_shortcut_presets_for(false);
        assert_eq!(
            win_presets.iter().map(|p| p.label.as_str()).collect::<Vec<_>>(),
            vec!["Left Ctrl + Left Win", "Right Alt", "Right Ctrl", "Left Ctrl + Left Alt"]
        );
        assert!(win_presets[0].is_default);
        assert_eq!(win_presets[0].shortcut, win_default);
        for p in &win_presets {
            assert!(p.shortcut.validate_for_platform(false).is_ok(), "win preset {}", p.label);
        }

        let mac_presets = dictation_shortcut_presets_for(true);
        assert_eq!(
            mac_presets.iter().map(|p| p.label.as_str()).collect::<Vec<_>>(),
            vec!["fn + Left Control", "Right Option", "Right Command", "fn"]
        );
        assert!(mac_presets[0].is_default);
        assert_eq!(mac_presets[0].shortcut, mac_default);
        for p in &mac_presets {
            assert!(p.shortcut.validate_for_platform(true).is_ok(), "mac preset {}", p.label);
        }
    }

    #[test]
    fn dictation_shortcut_validation_rules_windows_and_macos() {
        // Empty, >2 keys, duplicate keys rejected on both OSes.
        for is_macos in [false, true] {
            assert!(DictationShortcut { keys: vec![] }.validate_for_platform(is_macos).is_err());
            assert!(
                DictationShortcut {
                    keys: vec![ModifierKey::LeftCtrl, ModifierKey::LeftAlt, ModifierKey::LeftShift],
                }
                .validate_for_platform(is_macos)
                .is_err()
            );
            assert!(
                DictationShortcut { keys: vec![ModifierKey::RightAlt, ModifierKey::RightAlt] }
                    .validate_for_platform(is_macos)
                    .is_err()
            );
        }

        // Unsafe single keys rejected on both OSes.
        for unsafe_single in [
            ModifierKey::LeftShift,
            ModifierKey::RightShift,
            ModifierKey::LeftCtrl,
            ModifierKey::LeftAlt,
            ModifierKey::LeftMeta,
        ] {
            let s = DictationShortcut { keys: vec![unsafe_single] };
            assert!(s.validate_for_platform(false).is_err(), "win should reject {unsafe_single:?}");
            assert!(s.validate_for_platform(true).is_err(), "mac should reject {unsafe_single:?}");
        }

        // Safe single keys on Windows.
        for safe_win in [ModifierKey::RightAlt, ModifierKey::RightCtrl, ModifierKey::RightMeta] {
            assert!(
                DictationShortcut { keys: vec![safe_win] }.validate_for_platform(false).is_ok(),
                "win should allow {safe_win:?}"
            );
        }
        // `fn` is rejected on Windows (alone or in a pair), allowed on macOS.
        assert!(DictationShortcut { keys: vec![ModifierKey::Fn] }.validate_for_platform(false).is_err());
        assert!(
            DictationShortcut { keys: vec![ModifierKey::Fn, ModifierKey::LeftCtrl] }
                .validate_for_platform(false)
                .is_err()
        );
        for safe_mac in [
            ModifierKey::RightAlt,
            ModifierKey::RightMeta,
            ModifierKey::RightCtrl,
            ModifierKey::Fn,
        ] {
            assert!(
                DictationShortcut { keys: vec![safe_mac] }.validate_for_platform(true).is_ok(),
                "mac should allow {safe_mac:?}"
            );
        }

        // Any valid 2-modifier pair is accepted on both OSes.
        for pair in [
            vec![ModifierKey::LeftShift, ModifierKey::LeftAlt],
            vec![ModifierKey::LeftCtrl, ModifierKey::LeftAlt],
            vec![ModifierKey::LeftCtrl, ModifierKey::RightShift],
            vec![ModifierKey::RightCtrl, ModifierKey::RightMeta],
        ] {
            let s = DictationShortcut { keys: pair };
            assert!(s.validate_for_platform(false).is_ok(), "win pair {s:?}");
            assert!(s.validate_for_platform(true).is_ok(), "mac pair {s:?}");
        }
    }

    #[test]
    fn dictation_shortcut_round_trips_and_migrates_missing_or_invalid() {
        let dir = temp_dir("shortcut-rt");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");

        // Missing field in existing settings.json -> falls back to platform default, keeps other fields.
        std::fs::write(&path, r#"{"version":1,"typingWpm":64}"#).unwrap();
        let loaded = Settings::load(&path);
        assert_eq!(loaded.typing_wpm, 64);
        assert_eq!(loaded.dictation_shortcut, DictationShortcut::default());
        assert!(!dir.join("settings.json.bad").exists());

        // Valid custom shortcut round-trips cleanly and serializes as camelCase `dictationShortcut`.
        let mut s = loaded;
        s.dictation_shortcut = DictationShortcut { keys: vec![ModifierKey::RightAlt] };
        s.save(&path).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains(r#""dictationShortcut""#));
        assert!(raw.contains(r#""rightAlt""#));
        assert_eq!(Settings::load(&path).dictation_shortcut.keys, vec![ModifierKey::RightAlt]);

        // Invalid single key in file -> falls back to platform default without discarding file.
        std::fs::write(&path, r#"{"version":1,"typingWpm":71,"dictationShortcut":{"keys":["leftShift"]}}"#).unwrap();
        let loaded = Settings::load(&path);
        assert_eq!(loaded.typing_wpm, 71);
        assert_eq!(loaded.dictation_shortcut, DictationShortcut::default());
        assert!(!dir.join("settings.json.bad").exists());

        // Unknown key name or wrong JSON type -> falls back to platform default without discarding file.
        for bad in [
            r#"{"version":1,"typingWpm":72,"dictationShortcut":{"keys":["hyperKey"]}}"#,
            r#"{"version":1,"typingWpm":72,"dictationShortcut":"Ctrl+Space"}"#,
            r#"{"version":1,"typingWpm":72,"dictationShortcut":null}"#,
            r#"{"version":1,"typingWpm":72,"dictationShortcut":{"keys":[]}}"#,
        ] {
            std::fs::write(&path, bad).unwrap();
            let loaded = Settings::load(&path);
            assert_eq!(loaded.typing_wpm, 72, "bad json: {bad}");
            assert_eq!(loaded.dictation_shortcut, DictationShortcut::default(), "bad json: {bad}");
            assert!(!dir.join("settings.json.bad").exists(), "must not discard file for {bad}");
        }

        // Unordered pair normalises to canonical order on load.
        std::fs::write(&path, r#"{"version":1,"dictationShortcut":{"keys":["leftMeta","leftCtrl"]}}"#).unwrap();
        assert_eq!(
            Settings::load(&path).dictation_shortcut.keys,
            vec![ModifierKey::LeftCtrl, ModifierKey::LeftMeta]
        );
    }

    #[test]
    fn meeting_audio_source_defaults_migrates_and_round_trips() {
        assert_eq!(Settings::default().meeting_audio_source, MeetingAudioSource::Smart);
        assert_eq!(serde_json::to_value(MeetingAudioSource::Smart).unwrap(), "smart");
        assert_eq!(serde_json::to_value(MeetingAudioSource::AllSound).unwrap(), "allSound");

        let dir = temp_dir("meeting-audio-source");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");

        // Pre-existing settings.json missing meetingAudioSource migrates cleanly to Smart.
        std::fs::write(&path, r#"{"version":1,"typingWpm":60,"meetingName":"Max"}"#).unwrap();
        let migrated = Settings::load(&path);
        assert_eq!(migrated.meeting_audio_source, MeetingAudioSource::Smart);
        assert_eq!(migrated.meeting_name, "Max");
        assert!(!dir.join("settings.json.bad").exists());

        // Round-trip AllSound in camelCase.
        let mut s = migrated;
        s.meeting_audio_source = MeetingAudioSource::AllSound;
        s.save(&path).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains(r#""meetingAudioSource": "allSound""#), "{raw}");
        assert_eq!(Settings::load(&path).meeting_audio_source, MeetingAudioSource::AllSound);

        // Snake-case alias and unknown values don't throw the file away.
        std::fs::write(&path, r#"{"version":1,"meetingAudioSource":"all_sound"}"#).unwrap();
        assert_eq!(Settings::load(&path).meeting_audio_source, MeetingAudioSource::AllSound);
        std::fs::write(&path, r#"{"version":1,"typingWpm":64,"meetingAudioSource":"futureMode"}"#).unwrap();
        let unknown = Settings::load(&path);
        assert_eq!((unknown.typing_wpm, unknown.meeting_audio_source), (64, MeetingAudioSource::Smart));
    }

    #[test]
    fn onboarding_completed_is_false_on_new_install_and_true_for_existing_updaters() {
        let dir = temp_dir("onboarding");
        let _cleanup = Cleanup(dir.clone());
        let path = dir.join("settings.json");
        // Brand-new install (no settings.json): Welcome guide runs.
        assert!(!Settings::default().onboarding_completed);
        assert!(!Settings::load(&path).onboarding_completed);
        // Existing settings.json from v0.1.x without onboardingCompleted: updater skips Welcome guide.
        std::fs::write(&path, r#"{"version":1,"typingWpm":60}"#).unwrap();
        assert!(Settings::load(&path).onboarding_completed);
        // Explicit false and true both round-trip cleanly.
        let mut s = Settings { onboarding_completed: false, ..Settings::default() };
        s.save(&path).unwrap();
        assert!(!Settings::load(&path).onboarding_completed);
        s.onboarding_completed = true;
        s.save(&path).unwrap();
        assert!(Settings::load(&path).onboarding_completed);
    }
}
