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
}
