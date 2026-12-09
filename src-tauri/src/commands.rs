//! Tauri commands the front end calls. Later tasks add their commands here, one section each.

use crate::constants::{ui_constants, UiConstants};
use crate::dictionary::{DictionaryEntry, Source, Status};
use crate::engine::EngineStatus;
use crate::hotkey::ShortcutRecordEvent;
use crate::runtime_setup::models::{self as picker, ModelError, ModelErrorCode, SpeechModels};
use crate::session::app::{Services, EVENT_HISTORY_CHANGED, EVENT_SHORTCUT_CHANGED, EVENT_SHORTCUT_RECORD};
use crate::session::Msg;
use crate::settings::{DictationShortcut, DictationShortcutPreset, Settings};
use crate::store::{Stats, TranscriptionRow};
use crate::AppState;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

fn history_changed(app: &AppHandle) {
    let _ = app.emit(EVENT_HISTORY_CHANGED, ());
}

// ---- app ----

#[tauri::command]
pub fn get_constants() -> UiConstants {
    ui_constants()
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

// ---- settings ----

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.read().clone()
}

/// One settings write at a time (`save_settings` and `set_audio_device`).
static SETTINGS_WRITE: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn set_autostart(app: &AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    let r = if on { launcher.enable() } else { launcher.disable() };
    r.map_err(|err| {
        tracing::warn!(error = %err, "cannot change start at login");
        #[cfg(target_os = "macos")]
        {
            "Wren couldn't change starting at login.".to_string()
        }
        #[cfg(not(target_os = "macos"))]
        {
            "Wren couldn't change starting with Windows.".to_string()
        }
    })
}

/// Applies what changed (start with Windows, the microphone), then saves. If any step fails the
/// earlier ones are undone and nothing is saved, so the next save tries again. A changed engine is
/// restarted after the save.
#[tauri::command(async)]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    services: State<'_, Services>,
    mut settings: Settings,
) -> Result<(), String> {
    settings.ai_cleanup.normalise();
    settings.dictation_shortcut.validate()?;
    settings.dictation_shortcut = settings.dictation_shortcut.canonicalized();
    let _one_writer = SETTINGS_WRITE.lock();
    let old = state.settings.read().clone();
    // The Model picker commands own the engine model and the Cohere offer flag (see keep_picker_state).
    settings.keep_picker_state(&old);
    let autostart_changed = old.start_with_windows != settings.start_with_windows;
    let mic_changed = old.mic_device != settings.mic_device;
    let recorder = services.env.audio_recorder();
    if autostart_changed {
        set_autostart(&app, settings.start_with_windows)?;
    }
    let undo = |mic: bool| {
        if autostart_changed {
            let _ = set_autostart(&app, old.start_with_windows);
        }
        if mic && let Some(rec) = recorder {
            let _ = rec.set_device(old.mic_device.clone());
        }
    };
    if mic_changed
        && let Some(rec) = recorder
        && let Err(err) = rec.set_device(settings.mic_device.clone())
    {
        undo(false);
        return Err(err.to_string());
    }
    if let Err(err) = settings.save(&state.paths.settings_file()) {
        undo(mic_changed);
        return Err(err.to_string());
    }
    *state.settings.write() = settings.clone();
    if old.dictation_shortcut != settings.dictation_shortcut {
        services.env.set_dictation_shortcut(&settings.dictation_shortcut);
        let _ = app.emit(EVENT_SHORTCUT_CHANGED, &settings.dictation_shortcut);
    }
    if old.theme != settings.theme
        && let Some(main) = app.get_webview_window(crate::tray::MAIN_LABEL)
    {
        crate::apply_window_theme(&main, settings.theme.as_deref());
    }
    if old.engine != settings.engine {
        services.env.replace_engine();
    }
    Ok(())
}

// ---- dictation shortcut ----

/// Curated **Dictation shortcut** presets for the current operating system.
#[tauri::command]
pub fn shortcut_presets() -> Vec<DictationShortcutPreset> {
    crate::settings::dictation_shortcut_presets()
}

/// Validates, persists, and hot-reloads the user's **Dictation shortcut** without restarting Wren.
#[tauri::command(async)]
pub fn set_dictation_shortcut(
    app: AppHandle,
    state: State<'_, AppState>,
    services: State<'_, Services>,
    shortcut: DictationShortcut,
) -> Result<DictationShortcut, String> {
    shortcut.validate()?;
    let shortcut = shortcut.canonicalized();
    let _one_writer = SETTINGS_WRITE.lock();
    let mut settings = state.settings.read().clone();
    let changed = settings.dictation_shortcut != shortcut;
    settings.dictation_shortcut = shortcut.clone();
    settings.save(&state.paths.settings_file()).map_err(|e| e.to_string())?;
    *state.settings.write() = settings;
    if changed {
        services.env.set_dictation_shortcut(&shortcut);
        let _ = app.emit(EVENT_SHORTCUT_CHANGED, &shortcut);
    }
    Ok(shortcut)
}

/// Starts live press-to-record capture for choosing a **Dictation shortcut**. Dictation triggering
/// is paused while recording and resumes automatically on capture, invalid input, or cancel.
/// Capture state updates arrive on the `app://shortcut-record` event.
#[tauri::command]
pub fn shortcut_record_start(app: AppHandle, services: State<'_, Services>) -> Result<(), String> {
    let (tx, rx) = crossbeam_channel::unbounded::<ShortcutRecordEvent>();
    services.env.start_shortcut_recording(tx)?;
    std::thread::Builder::new()
        .name("wren-shortcut-record".into())
        .spawn(move || {
            for ev in rx {
                let _ = app.emit(EVENT_SHORTCUT_RECORD, &ev);
            }
        })
        .map_err(|err| {
            services.env.cancel_shortcut_recording();
            tracing::warn!(error = %err, "cannot spawn shortcut record forwarder");
            "Couldn't start listening for keys.".to_string()
        })?;
    Ok(())
}

/// Cancels any active press-to-record capture and resumes normal dictation triggering.
#[tauri::command]
pub fn shortcut_record_cancel(services: State<'_, Services>) -> Result<(), String> {
    services.env.cancel_shortcut_recording();
    Ok(())
}

/// Apply Light / Dark / System to the native Windows titlebar immediately.
#[tauri::command]
pub fn set_window_theme(app: AppHandle, theme: Option<String>) {
    if let Some(main) = app.get_webview_window(crate::tray::MAIN_LABEL) {
        crate::apply_window_theme(&main, theme.as_deref());
    }
}

/// Extract and cache a real OS app icon PNG data URL for a process/app name.
#[tauri::command(async)]
pub fn app_icon(app: AppHandle, process_name: String) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        crate::app_icons::icon_data_url_on_app(&app, &process_name)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        crate::app_icons::icon_data_url(&process_name)
    }
}

/// On macOS, returns whether Accessibility permission is granted (needed for Fn + Control, ⌘V paste,
/// and the correction watcher). If permission was just granted after launch, installs the hotkey
/// immediately so no restart is needed. Always `true` on Windows.
#[tauri::command]
pub fn accessibility_status(app: AppHandle) -> bool {
    #[cfg(target_os = "macos")]
    {
        let trusted = crate::hotkey::accessibility_trusted(false);
        if trusted
            && let Some(services) = app.try_state::<Services>()
            && !services.env.has_hotkey()
        {
            services.session.send(Msg::ReinstallHook);
        }
        trusted
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        true
    }
}

/// macOS privacy services Wren uses, as `tccutil` names them: Accessibility (shortcut, paste),
/// Microphone (dictation, meetings) and AudioCapture (System Audio Recording, meetings).
#[cfg(target_os = "macos")]
const TCC_SERVICES: [&str; 3] = ["Accessibility", "Microphone", "AudioCapture"];

/// "Fix permissions" (macOS): clears Wren's privacy entries so a switch left over from an older build
/// stops shadowing this one, then asks for Accessibility again. An app signed differently from the one
/// a switch was granted to (an ad-hoc signed update) is refused even though the switch shows "on", and
/// toggling that switch doesn't help; resetting does. Microphone and System Audio Recording are asked
/// for again the next time Wren records. `tccutil` needs no password for the app's own bundle id.
#[tauri::command(async)]
pub fn reset_mac_permissions(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let bundle_id = app.config().identifier.clone();
        let mut failed = Vec::new();
        for service in TCC_SERVICES {
            match std::process::Command::new("/usr/bin/tccutil").args(["reset", service, &bundle_id]).output() {
                Ok(out) if out.status.success() => tracing::info!(service, "reset macOS permission"),
                Ok(out) => {
                    tracing::warn!(
                        service,
                        code = ?out.status.code(),
                        stderr = %String::from_utf8_lossy(&out.stderr).trim(),
                        "tccutil reset failed"
                    );
                    failed.push(service);
                }
                Err(err) => {
                    tracing::warn!(service, error = %err, "could not run tccutil");
                    failed.push(service);
                }
            }
        }
        if failed.len() == TCC_SERVICES.len() {
            return Err("Couldn't reset Wren's permissions. In System Settings → Privacy & Security, select Wren, press −, then add it again.".into());
        }
        // Puts Wren back in the Accessibility list and shows macOS's own "allow" prompt.
        if crate::hotkey::accessibility_trusted(true) {
            if let Some(services) = app.try_state::<Services>() {
                services.session.send(Msg::ReinstallHook);
            }
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

/// On macOS, prompts for Accessibility (if needed) and opens System Settings → Privacy & Security →
/// Accessibility. Also reinstalls the hotkey if permission is already granted.
#[tauri::command]
pub fn open_accessibility_settings(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if crate::hotkey::accessibility_trusted(true) {
            if let Some(services) = app.try_state::<Services>() {
                services.session.send(Msg::ReinstallHook);
            }
            return Ok(());
        }
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url(ACCESSIBILITY_SETTINGS_URI, None::<&str>)
            .map_err(|err| {
                tracing::warn!(error = %err, "cannot open Accessibility settings");
                "Couldn't open Accessibility settings.".to_string()
            })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub const ACCESSIBILITY_SETTINGS_URI: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

// ---- history, stats and dictionary (Task 4) ----
// Errors come back as the store's message (British English, no dictated text).
// `async` runs them on Tauri's worker pool, so database and file work (e.g. delete-all removing
// 72 h of WAVs under the store's lock) never blocks the main event loop.

#[tauri::command(async)]
pub fn history_recent(state: State<'_, AppState>, limit: u32) -> Result<Vec<TranscriptionRow>, String> {
    state.store.recent(limit).map_err(|e| e.to_string())
}

/// The sidebar's Meetings and History counts (`useNavCounts`), without sending the lists over IPC.
#[tauri::command(async)]
pub fn nav_counts(state: State<'_, AppState>) -> Result<crate::store::NavCounts, String> {
    state.store.nav_counts().map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn history_search(state: State<'_, AppState>, query: String) -> Result<Vec<TranscriptionRow>, String> {
    state.store.search(&query).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn history_delete(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.store.delete_transcription(&id).map_err(|e| e.to_string())?;
    history_changed(&app);
    Ok(())
}

/// Returns how many dictations were deleted.
#[tauri::command(async)]
pub fn history_delete_all(app: AppHandle, state: State<'_, AppState>) -> Result<usize, String> {
    let n = state.store.delete_all_history().map_err(|e| e.to_string())?;
    history_changed(&app);
    Ok(n)
}

/// What "Fix a word" added: the replacement, and the term if it was new or switched back on.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixWordResult {
    pub replacement: DictionaryEntry,
    pub term: Option<DictionaryEntry>,
}

#[tauri::command(async)]
pub fn history_fix_word(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    from: String,
    to: String,
) -> Result<FixWordResult, String> {
    let (replacement, term) = state.store.fix_word(&id, &from, &to).map_err(|e| e.to_string())?;
    history_changed(&app);
    Ok(FixWordResult { replacement, term })
}

/// Returns the subset of transcription ids whose local WAV recording currently exists on disk.
#[tauri::command(async)]
pub fn history_audio_ids(state: State<'_, AppState>, ids: Vec<String>) -> Result<Vec<String>, String> {
    state.store.ids_with_audio(&ids).map_err(|e| e.to_string())
}

/// Reads the local WAV recording for one dictation as a `data:audio/wav;base64,...` URL, if present.
#[tauri::command(async)]
pub fn history_audio(state: State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    use base64::Engine;
    let Some(path) = state.store.audio_path(&id).map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = std::fs::read(&path).map_err(|_| "Couldn't read that recording.".to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(Some(format!("data:audio/wav;base64,{b64}")))
}

#[tauri::command(async)]
pub fn stats_get(state: State<'_, AppState>) -> Result<Stats, String> {
    let typing_wpm = state.settings.read().typing_wpm;
    state.store.stats(chrono::Local::now(), typing_wpm).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn dictionary_list(state: State<'_, AppState>) -> Result<Vec<DictionaryEntry>, String> {
    state.store.dictionary_list().map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn dictionary_add_term(state: State<'_, AppState>, word: String) -> Result<DictionaryEntry, String> {
    state.store.add_term(&word, Source::Manual).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn dictionary_add_replacement(
    state: State<'_, AppState>,
    from: String,
    to: String,
) -> Result<DictionaryEntry, String> {
    state
        .store
        .add_replacement(&from, &to, Source::Manual, Status::Active)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn dictionary_set_status(state: State<'_, AppState>, id: i64, status: Status) -> Result<(), String> {
    state.store.set_status(id, status).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn dictionary_delete(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.store.delete_entry(id).map_err(|e| e.to_string())
}

// ---- popup, engine, audio, other apps (Task 8) ----

/// "Not pasted — click to copy".
#[tauri::command(async)]
pub fn popup_copy_text(text: String) -> Result<(), String> {
    crate::paste::copy_text(&text).map_err(|err| {
        tracing::warn!(error = %err, "popup copy failed");
        "Couldn't copy it. Open Wren to copy.".to_string()
    })
}

/// Copy from the main window (Home/History cards). Same as the popup's copy — plain text marked
/// out of clipboard history and cloud clipboard — never the WebView's clipboard API (I-2).
#[tauri::command(async)]
pub fn copy_text(text: String) -> Result<(), String> {
    crate::paste::copy_text(&text).map_err(|err| {
        tracing::warn!(error = %err, "copy failed");
        "Couldn't copy.".to_string()
    })
}

/// "Learned X → Y · Undo": switch off what that learn added — the replacement and a term created
/// with it (a term that was already there stays). A switched-off rule is never re-learned.
#[tauri::command(async)]
pub fn popup_undo_learned(app: AppHandle, state: State<'_, AppState>, entry_id: i64) -> Result<(), String> {
    state.store.undo_learned(entry_id).map_err(|e| e.to_string())?;
    history_changed(&app);
    Ok(())
}

/// The × on the hands-free popup.
#[tauri::command]
pub fn popup_discard(services: State<'_, Services>) {
    services.session.send(Msg::Discard);
}

/// "No sound from your mic" click: Windows' microphone privacy page (spec §4).
#[tauri::command]
pub fn popup_open_mic_settings(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(MIC_SETTINGS_URI, None::<&str>).map_err(|err| {
        tracing::warn!(error = %err, "cannot open the microphone settings");
        "Couldn't open the microphone settings.".to_string()
    })
}

/// OS Microphone privacy settings URI.
#[cfg(target_os = "macos")]
pub const MIC_SETTINGS_URI: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
#[cfg(not(target_os = "macos"))]
pub const MIC_SETTINGS_URI: &str = "ms-settings:privacy-microphone";

/// The popup reports where the pill is (logical px inside the popup window), so only the pill takes
/// clicks in the clickable states.
#[tauri::command]
pub fn popup_hit_rect(x: f64, y: f64, w: f64, h: f64) {
    crate::popup::set_hit_rect(crate::popup::HitRect { x, y, w, h });
}

/// The main window's page has painted its first screen: show the window now (once). Answers whether
/// the window is on screen, so the page knows to play its load-in (not yet when Wren started hidden).
#[tauri::command]
pub fn main_ready(app: AppHandle) -> bool {
    crate::tray::first_show(&app);
    crate::tray::main_visible(&app)
}

/// Error popup click: open Wren.
#[tauri::command]
pub fn popup_open_main(app: AppHandle) {
    crate::tray::show_main(&app);
}

/// Through the session's view (M-5): "Starting" while Settings swaps the engine, never the old
/// engine's "Failed: shut down".
#[tauri::command]
pub fn engine_status(services: State<'_, Services>) -> EngineStatus {
    crate::session::Env::engine_status(services.env.as_ref())
}

#[tauri::command(async)]
pub fn engine_restart(services: State<'_, Services>) {
    services.env.engine().restart();
}

// ---- first-run speech setup ----

#[tauri::command]
pub fn runtime_setup_status(setup: State<'_, crate::runtime_setup::Service>) -> crate::runtime_setup::SetupStatus {
    setup.status()
}

fn runtime_setup_hooks(app: &AppHandle, services: &State<'_, Services>) -> crate::runtime_setup::Hooks {
    let quiet = services.env.clone();
    let fresh = services.env.clone();
    let cfg_app = app.clone();
    crate::runtime_setup::Hooks {
        // Before files the engine may hold open are replaced (Windows locks open DLLs and models).
        quiesce: Box::new(move || quiet.engine().shutdown()),
        // A brand-new engine with the current settings; its Ready is what completes setup.
        installed: Box::new(move || fresh.replace_engine()),
        // Persist tier-specific engine settings (WindowsCpu -> small.en/int8, GPU upgrade -> Cohere/fp16).
        configure_engine: Some(Box::new(move |model: &str, compute_type: &str| {
            let state = cfg_app.state::<AppState>();
            let _one_writer = SETTINGS_WRITE.lock();
            let mut settings = state.settings.read().clone();
            settings.engine.model = model.to_string();
            settings.engine.compute_type = compute_type.to_string();
            settings.resolve_cohere_offer();
            if let Err(err) = settings.save(&state.paths.settings_file()) {
                tracing::warn!(%err, model, compute_type, "could not save runtime tier engine settings");
            }
            *state.settings.write() = settings;
        })),
    }
}

/// Starts, resumes or (with `repair`) re-checks and repairs the speech runtime and models. Returns
/// at once; progress arrives as `app://runtime-setup` events. `model_id` is the Model picker model
/// that needs the runtime update: setup fetches it too.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn runtime_setup_start(
    app: AppHandle,
    setup: State<'_, crate::runtime_setup::Service>,
    services: State<'_, Services>,
    downloads: State<'_, picker::Downloads>,
    repair: Option<bool>,
    model_id: Option<String>,
    upgrade_to_gpu: Option<bool>,
    backup_model: Option<bool>,
) -> Result<(), String> {
    if downloads.is_running() {
        return Err("A speech model is downloading. Wait for it to finish or cancel it, then try again.".into());
    }
    let mode = if backup_model.unwrap_or(false) {
        crate::runtime_setup::SetupMode::BackupModel
    } else if upgrade_to_gpu.unwrap_or(false) {
        crate::runtime_setup::SetupMode::UpgradeToGpu
    } else {
        crate::runtime_setup::SetupMode::Normal
    };
    let hooks = runtime_setup_hooks(&app, &services);
    setup.start_with_mode(repair.unwrap_or(false), model_id.as_deref(), mode, hooks)
}

/// Download the `small.en` **Backup model** on demand (for when CUDA initialization fails at runtime
/// on a `WindowsGpu` install that skipped `small.en` at first run), then restart the engine.
#[tauri::command(async)]
pub fn runtime_setup_install_backup_model(
    app: AppHandle,
    setup: State<'_, crate::runtime_setup::Service>,
    services: State<'_, Services>,
    downloads: State<'_, picker::Downloads>,
) -> Result<(), String> {
    if downloads.is_running() {
        return Err("A speech model is downloading. Wait for it to finish or cancel it, then try again.".into());
    }
    let hooks = runtime_setup_hooks(&app, &services);
    setup.start_backup_model(hooks)
}

/// Upgrade a `WindowsCpu` install to the `WindowsGpu` runtime + Cohere Transcribe 2 Nano on a PC
/// where an NVIDIA GPU is now detected.
#[tauri::command(async)]
pub fn runtime_setup_upgrade_to_gpu(
    app: AppHandle,
    setup: State<'_, crate::runtime_setup::Service>,
    services: State<'_, Services>,
    downloads: State<'_, picker::Downloads>,
) -> Result<(), String> {
    if downloads.is_running() {
        return Err("A speech model is downloading. Wait for it to finish or cancel it, then try again.".into());
    }
    let hooks = runtime_setup_hooks(&app, &services);
    setup.start_gpu_upgrade(hooks)
}

/// Pause: the current step stops; downloaded files are kept for the next try.
#[tauri::command]
pub fn runtime_setup_cancel(setup: State<'_, crate::runtime_setup::Service>) {
    setup.cancel();
}

// ---- Model picker (Settings, Speech engine) and the Cohere Transcribe 2 Nano offer ----

/// What locks the Model picker now: a recording meeting, a running Setup.
fn picker_locks(app: &AppHandle) -> picker::Locks {
    picker::Locks {
        meeting_active: crate::meetings::commands::recording(app),
        setup_running: app.try_state::<crate::runtime_setup::Service>().is_some_and(|s| s.is_running()),
    }
}

fn speech_models(app: &AppHandle, state: &AppState, downloads: &picker::Downloads) -> SpeechModels {
    picker::catalog_status(downloads.layout(), &state.settings.read(), &downloads.status(), picker_locks(app))
}

/// Switch to picker model `model_id`: model and compute type saved together, the offer answered,
/// and the engine restarted on its own thread (`replace_engine`). Loading takes several seconds (Cohere
/// Nano on Windows: 6 to 12 s warm, median 7.9 s, measured in Ticket 06); `app://engine-status`
/// reports Starting, then Ready.
/// Returns whether the engine reloads (false when `model_id` was already the active model).
fn apply_model_choice(app: &AppHandle, model_id: &str) -> Result<bool, ModelError> {
    let state = app.state::<AppState>();
    let downloads = app.state::<picker::Downloads>();
    let _one_writer = SETTINGS_WRITE.lock();
    let mut settings = state.settings.read().clone();
    let changed = picker::select_model(&mut settings, downloads.layout(), model_id, picker_locks(app))?;
    settings
        .save(&state.paths.settings_file())
        .map_err(|e| ModelError::new(ModelErrorCode::Failed, format!("Couldn't save your choice ({e}).")))?;
    *state.settings.write() = settings;
    if changed && let Some(services) = app.try_state::<Services>() {
        services.env.replace_engine();
    }
    tracing::info!(model_id, changed, "speech model chosen");
    Ok(changed)
}

/// The Model picker's rows, the download in progress, and whether to show the Cohere offer. Off the
/// main thread: it sums the size of each installed model folder.
#[tauri::command(async)]
pub fn speech_models_list(app: AppHandle, state: State<'_, AppState>, downloads: State<'_, picker::Downloads>) -> SpeechModels {
    speech_models(&app, &state, &downloads)
}

/// Use an installed picker model. Refused while a meeting records (`meetingActive`), while Setup runs
/// (`setupRunning`), for a model not downloaded (`notInstalled`) and before Setup updates an old
/// runtime (`runtimeUpdateNeeded`).
/// Returns at once; the engine reloads in the background.
#[tauri::command(async)]
pub fn speech_model_select(
    app: AppHandle,
    state: State<'_, AppState>,
    downloads: State<'_, picker::Downloads>,
    model_id: String,
) -> Result<picker::ModelSelected, ModelError> {
    let reloading = apply_model_choice(&app, &model_id)?;
    // An older download's "Switched to ..." no longer describes the engine.
    downloads.clear_finished();
    Ok(picker::ModelSelected { list: speech_models(&app, &state, &downloads), reloading })
}

/// Download one picker model in the background (allowed during a meeting). Progress arrives as
/// `app://model-download` events. Once verified, Wren switches to it unless `switchWhenDone` is false,
/// a meeting is recording, or another model was picked meanwhile.
#[tauri::command(async)]
pub fn speech_model_download(
    app: AppHandle,
    state: State<'_, AppState>,
    setup: State<'_, crate::runtime_setup::Service>,
    downloads: State<'_, picker::Downloads>,
    model_id: String,
    switch_when_done: Option<bool>,
) -> Result<(), ModelError> {
    if setup.is_running() {
        return Err(ModelError::new(ModelErrorCode::SetupRunning, "Speech setup is running. Try again when it has finished."));
    }
    let requested = switch_when_done.unwrap_or(true);
    let model_at_start = state.settings.read().engine.model.clone();
    let handle = app.clone();
    downloads.start(
        &model_id,
        Box::new(move |job| {
            let model_now = handle.state::<AppState>().settings.read().engine.model.clone();
            let meeting = crate::meetings::commands::recording(&handle);
            match picker::auto_switch(requested, meeting, &model_now, &model_at_start) {
                picker::AutoSwitch::Switch => match apply_model_choice(&handle, &job.model_id) {
                    Ok(_) => (true, format!("Switched to {}.", job.label)),
                    Err(e) => (false, e.message),
                },
                picker::AutoSwitch::KeepForMeeting => (false, format!("{} is downloaded. Switch to it after the meeting.", job.label)),
                picker::AutoSwitch::KeepUserChoice | picker::AutoSwitch::NotRequested => (false, format!("{} is downloaded.", job.label)),
            }
        }),
    )
}

/// Stop the model download; what it fetched so far is deleted.
#[tauri::command]
pub fn speech_model_cancel_download(downloads: State<'_, picker::Downloads>) {
    downloads.cancel();
}

/// Delete an installed picker model that isn't in use. Never the active model (`activeModel`), the
/// Backup model (`backupModel`), or while Setup runs (`setupRunning`).
#[tauri::command(async)]
pub fn speech_model_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    downloads: State<'_, picker::Downloads>,
    model_id: String,
) -> Result<SpeechModels, ModelError> {
    {
        // Held so a switch can't make this model the active one while it is being deleted.
        let _one_writer = SETTINGS_WRITE.lock();
        let engine = state.settings.read().engine.clone();
        picker::remove_model(downloads.layout(), &engine, &model_id, downloads.downloading().as_deref(), picker_locks(&app).setup_running)?;
    }
    downloads.clear_finished();
    Ok(speech_models(&app, &state, &downloads))
}

/// "Keep <current model>": the Cohere Transcribe 2 Nano offer is answered for good.
#[tauri::command(async)]
pub fn dismiss_cohere_upgrade_offer(state: State<'_, AppState>) -> Result<(), String> {
    let _one_writer = SETTINGS_WRITE.lock();
    let mut settings = state.settings.read().clone();
    if settings.cohere_offer_resolved {
        return Ok(());
    }
    settings.resolve_cohere_offer();
    settings.save(&state.paths.settings_file()).map_err(|e| e.to_string())?;
    *state.settings.write() = settings;
    Ok(())
}

#[tauri::command(async)]
pub fn audio_devices() -> Vec<String> {
    crate::audio::list_input_devices()
}

/// `None` follows the Windows default microphone. Applied at once and saved.
#[tauri::command(async)]
pub fn set_audio_device(
    state: State<'_, AppState>,
    services: State<'_, Services>,
    name: Option<String>,
) -> Result<(), String> {
    let _one_writer = SETTINGS_WRITE.lock();
    let mut settings = state.settings.read().clone();
    let old = settings.mic_device.clone();
    let recorder = services.env.audio_recorder();
    if let Some(rec) = recorder {
        rec.set_device(name.clone()).map_err(|e| e.to_string())?;
    }
    settings.mic_device = name;
    if let Err(err) = settings.save(&state.paths.settings_file()) {
        if let Some(rec) = recorder {
            let _ = rec.set_device(old);
        }
        return Err(err.to_string());
    }
    *state.settings.write() = settings;
    Ok(())
}

/// Other dictation apps running now ("Willow", "Glaido"): both pasting would double the text.
#[tauri::command(async)]
pub fn other_apps_running() -> Vec<String> {
    other_apps_in(running_process_names())
}

/// Maps process file names to the apps the banner names, each once, Willow first.
pub fn other_apps_in(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let (mut willow, mut glaido) = (false, false);
    for n in names {
        let n = n.to_lowercase();
        willow |= n.contains("willow");
        glaido |= n.contains("glaido");
    }
    let mut out = Vec::new();
    if willow {
        out.push("Willow".to_string());
    }
    if glaido {
        out.push("Glaido".to_string());
    }
    out
}

#[cfg(windows)]
fn running_process_names() -> Vec<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    let mut names = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return names;
        };
        let mut pe = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snap, &mut pe).is_ok();
        while more {
            let len = pe.szExeFile.iter().position(|c| *c == 0).unwrap_or(pe.szExeFile.len());
            names.push(String::from_utf16_lossy(&pe.szExeFile[..len]));
            more = Process32NextW(snap, &mut pe).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    names
}

#[cfg(target_os = "macos")]
fn running_process_names() -> Vec<String> {
    objc2::rc::autoreleasepool(|_| {
        use objc2_app_kit::NSWorkspace;
        let mut names = Vec::new();
        let apps = NSWorkspace::sharedWorkspace().runningApplications();
        for app in apps.iter() {
            if let Some(name) = app.localizedName() {
                names.push(name.to_string());
            }
            if let Some(exe) = app.executableURL().and_then(|u| u.lastPathComponent()) {
                names.push(exe.to_string());
            }
        }
        names
    })
}

// ---- correction watcher, AI clean-up (Task 9) ----

/// Whether the correction watcher runs (the setting, or the Claude-app probe's default) and why.
#[tauri::command]
pub fn watcher_status(state: State<'_, AppState>, services: State<'_, Services>) -> crate::watcher::WatcherStatus {
    let setting = state.settings.read().watcher_enabled;
    crate::watcher::status(setting, &services.env.watcher().slow_apps())
}

// ---- app updater ----

#[tauri::command]
pub fn update_status(updater: State<'_, crate::updater::UpdaterService>) -> crate::updater::UpdateStatus {
    updater.current_status()
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    updater: State<'_, crate::updater::UpdaterService>,
) -> Result<crate::updater::UpdateStatus, String> {
    Ok(updater.check(&app, true).await)
}

#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    updater: State<'_, crate::updater::UpdaterService>,
) -> Result<(), String> {
    updater.install(&app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn other_apps_are_named_once_each() {
        let names = ["Willow Voice.exe", "glaido-core.exe", "Glaido.exe", "willow voice.exe", "msedge.exe"].map(String::from);
        assert_eq!(other_apps_in(names), vec!["Willow".to_string(), "Glaido".to_string()]);
        assert_eq!(other_apps_in(["glaido-core.exe".to_string()]), vec!["Glaido".to_string()]);
        assert!(other_apps_in(["wren.exe".to_string(), "claude.exe".to_string()]).is_empty());
    }

    #[test]
    fn the_process_list_can_be_read() {
        let names = running_process_names();
        #[cfg(windows)]
        assert!(names.iter().any(|n| n.to_lowercase().ends_with(".exe")), "{} names", names.len());
        #[cfg(target_os = "macos")]
        assert!(!names.is_empty(), "expected at least one running macOS application");
    }
}
