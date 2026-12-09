//! Wren — local dictation for Windows. See docs/design/SPEC.md.

pub mod ai_cleanup;
pub mod app_icons;
pub mod audio;
pub mod claude_api;
pub mod claude_key_file;
pub mod commands;
pub mod constants;
pub mod dictionary;
pub mod engine;
pub mod hotkey;
pub mod logging;
pub mod meetings;
pub mod notes_export;
pub mod paste;
pub mod paths;
pub mod pipeline;
pub mod popup;
pub mod runtime_setup;
pub mod selftest;
pub mod session;
pub mod settings;
pub mod store;
pub mod tray;
pub mod updater;
pub mod watcher;
pub mod win_frame;

use parking_lot::RwLock;
use std::sync::Arc;
use paths::Paths;
use session::app::Services;
use settings::Settings;
use store::Store;
use tauri::Manager;

/// Marker for this build (`WREN_BUILD_ID`, set by scripts/release.ps1 and scripts/live-test.ps1;
/// "dev" otherwise). The scripts search the exe for this exact text to prove they are running the
/// build they just made, not one another build left in the shared target folder.
pub const BUILD_ID: &str = concat!("wren-build-id:", env!("WREN_BUILD_ID"));

/// State shared with commands. The running services (session, engine, hotkey, recorder) are a
/// separate managed `session::app::Services`, started in `setup` once this exists.
pub struct AppState {
    pub paths: Paths,
    pub settings: RwLock<Settings>,
    /// History, dictionary and stats. If the database could not be opened this is an
    /// unavailable store whose calls all return the reason; the app still runs.
    pub store: Arc<Store>,
}

/// Open the database, or log why not and carry on with an unavailable store.
fn open_store(paths: &Paths) -> Store {
    match Store::open(&paths.db_file()) {
        Ok(store) => store,
        Err(err) => {
            tracing::error!(error = %err, "cannot open the database; History and the dictionary are unavailable");
            Store::unavailable(err.to_string())
        }
    }
}

/// One retention sweep (spec §9). Logs counts only, never text.
fn sweep_store(store: &Store, paths: &Paths) {
    if store.unavailable_reason().is_some() {
        return;
    }
    match store.sweep(chrono::Utc::now(), &paths.audio_dir()) {
        Ok(r) => tracing::info!(
            rows_deleted = r.rows_deleted,
            audio_deleted = r.audio_deleted,
            orphan_audio_deleted = r.orphan_audio_deleted,
            events_deleted = r.events_deleted,
            "retention sweep"
        ),
        Err(err) => tracing::warn!(error = %err, "retention sweep failed"),
    }
    match store.meeting_sweep(chrono::Utc::now(), &paths.meetings_dir()) {
        Ok(n) => tracing::info!(meetings_audio_deleted = n, "meeting retention sweep"),
        Err(err) => tracing::warn!(error = %err, "meeting retention sweep failed"),
    }
}

/// The Windows window border's colour as COLORREF (0x00BBGGRR), from the C2 colour list in
/// `src/styles/tokens.css`: the window hairline (`--edge` over `--bg`). A test keeps them in step.
/// Windows has no title bar (win_frame.rs), so the 1 px border is all of the frame Windows draws.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn border_colour(dark: bool) -> u32 {
    if dark {
        0x0020_191B // #1b1920
    } else {
        0x00DF_D6D8 // #d8d6df
    }
}

/// Colour the main window's frame to match the active Light or Dark theme (`None` / `"system"` follows
/// the OS). Windows 11: DWM's dark mode and the 1 px border. macOS: `NSWindow` appearance.
pub fn apply_window_theme(win: &tauri::WebviewWindow, theme: Option<&str>) {
    let dark = match theme.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("dark") => {
            let _ = win.set_theme(Some(tauri::Theme::Dark));
            true
        }
        Some("light") => {
            let _ = win.set_theme(Some(tauri::Theme::Light));
            false
        }
        _ => {
            let _ = win.set_theme(None);
            matches!(win.theme(), Ok(tauri::Theme::Dark))
        }
    };

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{COLORREF, HWND};
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
        };

        let Ok(h) = win.hwnd() else { return };
        let hwnd = HWND(h.0 as *mut core::ffi::c_void);
        let dark_flag: i32 = if dark { 1 } else { 0 };
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark_flag as *const i32 as *const core::ffi::c_void,
                std::mem::size_of::<i32>() as u32,
            )
        };

        let border = COLORREF(border_colour(dark));
        let result = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &border as *const COLORREF as *const core::ffi::c_void,
                std::mem::size_of::<COLORREF>() as u32,
            )
        };
        if let Err(err) = result {
            tracing::info!(error = %err, "border colour not supported (Windows 10?); using window theme only");
        }
    }
    #[cfg(not(windows))]
    {
        let _ = dark;
    }
}

/// WebView2 asks "tauri.localhost wants to use your microphones" the first time Wren's own page
/// opens the microphone (the setup screen's and Settings' level meters). That page is Wren itself,
/// so it is allowed without a browser prompt; Windows' own microphone privacy setting still applies.
/// Any other origin, and every other permission, keeps WebView2's default.
#[cfg(windows)]
fn allow_own_microphone(win: &tauri::WebviewWindow) {
    let result = win.with_webview(|wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
        };
        use webview2_com::PermissionRequestedEventHandler;
        let Ok(core) = wv.controller().CoreWebView2() else { return };
        let mut token: i64 = 0;
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                return Ok(());
            }
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            if own_origin(&webview2_com::take_pwstr(uri)) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        if let Err(err) = core.add_PermissionRequested(&handler, &mut token) {
            tracing::warn!(error = %err, "cannot watch WebView2 permission requests");
        }
    });
    if let Err(err) = result {
        tracing::warn!(error = %err, "cannot reach the main window's WebView2");
    }
}

/// Wren's own page: the bundled app (`tauri.localhost`) or the dev server.
#[cfg_attr(not(windows), allow(dead_code))]
fn own_origin(uri: &str) -> bool {
    ["http://tauri.localhost/", "https://tauri.localhost/", "http://localhost:1420/"]
        .iter()
        .any(|o| uri.starts_with(o) || uri == o.trim_end_matches('/'))
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let start_hidden = args.iter().any(|a| a == "--hidden");
    let popup_check = args.iter().any(|a| a == "--popup-check");
    let selftest = args.iter().any(|a| a == "--selftest");
    // `wren --quit`: asks a running Wren to quit as if from the tray (installer, live test).
    let quit = args.iter().any(|a| a == "--quit");

    let paths = Paths::resolve();
    if let Err(err) = paths.ensure_dirs() {
        eprintln!("Wren: cannot create data folders: {err}");
    }
    let _log_guard = logging::init(&paths.logs_dir());
    logging::install_panic_hook();
    let settings_existed = paths.settings_file().exists();
    let mut settings = Settings::load(&paths.settings_file());
    // An updater who never saved a setting keeps the Parakeet or Whisper model already on disk,
    // and skips the Welcome guide when a prior speech runtime or model is already installed.
    if runtime_setup::models::adopt_installed_prior_default(&mut settings, settings_existed, &paths.models_dir()) {
        settings.onboarding_completed = true;
        tracing::info!(model = %settings.engine.model, "no settings file: kept the speech model already installed");
        if let Err(err) = settings.save(&paths.settings_file()) {
            tracing::warn!(%err, "could not save the kept speech model");
        }
    } else if !settings_existed && runtime_setup::has_completed_install(&paths) {
        settings.onboarding_completed = true;
    } else if runtime_setup::configure_fresh_profile_for_tier(
        &mut settings,
        settings_existed,
        runtime_setup::detect_runtime_tier(),
    ) {
        tracing::info!(
            model = %settings.engine.model,
            compute = %settings.engine.compute_type,
            "Windows CPU tier detected: defaulting fresh profile to small.en (int8)"
        );
    }
    let settings = settings;
    if quit {
        // A release build has no console; print into the terminal that ran `wren --quit`, if any.
        selftest::attach_console();
        println!("Wren: asking the running Wren to quit");
    }
    tracing::info!(version = env!("CARGO_PKG_VERSION"), build = BUILD_ID, start_hidden, selftest, quit, "Wren starting");
    if let Some(root) = paths::runtime_root_override() {
        tracing::warn!(
            root = %root.display(),
            "WREN_RUNTIME_ROOT is set: the speech runtime and models are read from this folder (tests only)"
        );
    }
    if selftest {
        // Headless: no window, no single-instance hand-off, no keys sent.
        let code = selftest::run(&paths, &settings);
        drop(_log_guard);
        std::process::exit(code);
    }

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(false);

    builder
        // Must be first: a second launch just brings the running Wren forward.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|a| a == "--quit") {
                tracing::info!("asked to quit by a second launch (--quit)");
                app.exit(0);
                return;
            }
            // An autostart launch (`--hidden`) while Wren already runs must not pop the window up.
            if !args.iter().any(|a| a == "--hidden") {
                tray::show_main(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            if quit {
                // `--quit` with no Wren running: nothing to do.
                println!("Wren: no Wren was running");
                std::process::exit(0);
            }
            // The database is opened here, after the plugins' setup, so a second launch (which
            // the single-instance plugin ends before this point) never opens, migrates or sweeps it.
            let store = open_store(&paths);
            // A meeting still `recording`/`paused` in the database means Wren quit or crashed mid-meeting
            // (meetings spec §5.5): it becomes `interrupted`, keeping everything transcribed so far.
            if store.unavailable_reason().is_none() {
                match store.mark_interrupted() {
                    Ok(0) => {}
                    Ok(n) => tracing::warn!(meetings = n, "meetings interrupted by the last shutdown"),
                    Err(err) => tracing::warn!(error = %err, "could not mark interrupted meetings"),
                }
                // A crash leaves WAV headers up to 10 s behind the audio: fix them so ▶ plays everything.
                for id in store.interrupted_with_audio().unwrap_or_default() {
                    meetings::capture::wav::repair_meeting_audio(&paths.meeting_dir(&id));
                }
            }
            let updates_dir = paths.updates_dir();
            let logs_dir = paths.logs_dir();
            // Before the engine starts: its first status may already be "needs setup".
            {
                let handle = app.handle().clone();
                let reader = app.handle().clone();
                let initial = settings.engine.clone();
                app.manage(runtime_setup::Service::new(
                    runtime_setup::Layout::from_paths(&paths),
                    &paths.runtime_python(),
                    // AppState is managed just below; until then the settings loaded here are current.
                    Box::new(move || reader.try_state::<AppState>().map_or_else(|| initial.clone(), |s| s.settings.read().engine.clone())),
                    Box::new(move |s| {
                        let _ = tauri::Emitter::emit(&handle, runtime_setup::EVENT_SETUP, s);
                    }),
                ));
                let handle = app.handle().clone();
                app.manage(runtime_setup::models::Downloads::new(
                    runtime_setup::Layout::from_paths(&paths),
                    Box::new(move |s| {
                        let _ = tauri::Emitter::emit(&handle, runtime_setup::models::EVENT_MODEL_DOWNLOAD, s);
                    }),
                ));
            }
            app.manage(AppState {
                paths,
                settings: RwLock::new(settings),
                store: Arc::new(store),
            });
            app.manage(updater::UpdaterService::new(
                app.package_info().version.to_string(),
                updates_dir,
                logs_dir,
            ));
            // Neither is fatal (M-7): without the tray or the popup Wren still dictates and pastes
            // (the popup helpers no-op without a window). The popup check needs the popup.
            if let Err(err) = tray::build(app.handle()) {
                tracing::error!(error = %err, "cannot create the tray icon; continuing without it");
            }
            if let Err(err) = popup::create(app.handle()) {
                if popup_check {
                    return Err(err.into());
                }
                tracing::error!(error = %err, "cannot create the popup window; continuing without it");
            }
            // Recorder, engine, hotkey and the session (needs AppState and both windows). The popup
            // check only exercises the window: no sidecar, no hook.
            if !popup_check {
                let services = session::app::start_services(app.handle())?;
                let meetings = meetings::commands::build_service(app.handle(), services.env.clone());
                app.manage(meetings::commands::Meetings(meetings));
                app.manage(services);
                updater::UpdaterService::start_background(app.handle().clone());
            }
            // Retention sweep now (off the main thread) and then every SWEEP_INTERVAL_MS.
            let handle = app.handle().clone();
            std::thread::Builder::new()
                .name("wren-sweep".into())
                .spawn(move || loop {
                    let state = handle.state::<AppState>();
                    sweep_store(&state.store, &state.paths);
                    std::thread::sleep(std::time::Duration::from_millis(constants::SWEEP_INTERVAL_MS));
                })?;
            if let Some(main) = app.get_webview_window(tray::MAIN_LABEL) {
                let theme = app.state::<AppState>().settings.read().theme.clone();
                apply_window_theme(&main, theme.as_deref());
                #[cfg(windows)]
                {
                    allow_own_microphone(&main);
                    // No title bar on Windows: the page draws the window buttons (win_frame.rs).
                    win_frame::undecorate(&main);
                    win_frame::attach(&main);
                }
            }
            if start_hidden || popup_check {
                #[cfg(target_os = "macos")]
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            } else {
                // Shown once the page has painted (it calls `main_ready`), so the first thing seen is
                // the finished Home page, not an empty canvas filling in. A fallback shows it anyway.
                tray::arm_first_show();
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(constants::MAIN_SHOW_FALLBACK_MS));
                    let h = handle.clone();
                    let _ = handle.run_on_main_thread(move || tray::first_show(&h));
                });
            }
            if popup_check {
                // Exercise the popup from a worker thread (as the session will) and exit.
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let failures = popup::self_check(&handle);
                    if failures.is_empty() {
                        println!("POPUP CHECK PASS");
                        tracing::info!("popup check pass");
                        handle.exit(0);
                    } else {
                        for f in &failures {
                            println!("POPUP CHECK FAIL: {f}");
                        }
                        tracing::error!(?failures, "popup check failed");
                        handle.exit(1);
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window hides it to the tray/menu bar; Quit lives in the tray menu.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == tray::MAIN_LABEL {
                    api.prevent_close();
                    let _ = window.hide();
                    #[cfg(target_os = "macos")]
                    let _ = window.app_handle().set_activation_policy(tauri::ActivationPolicy::Accessory);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_constants,
            commands::app_version,
            commands::get_settings,
            commands::save_settings,
            commands::shortcut_presets,
            commands::set_dictation_shortcut,
            commands::shortcut_record_start,
            commands::shortcut_record_cancel,
            commands::set_window_theme,
            win_frame::set_max_button_rect,
            commands::app_icon,
            commands::accessibility_status,
            commands::open_accessibility_settings,
            commands::reset_mac_permissions,
            notes_export::notes_copy_rich,
            notes_export::notes_save_docx,
            notes_export::notes_save_pdf,
            notes_export::notes_share,
            notes_export::notes_email_draft,
            commands::history_recent,
            commands::nav_counts,
            commands::history_search,
            commands::history_delete,
            commands::history_delete_all,
            commands::history_fix_word,
            commands::history_audio_ids,
            commands::history_audio,
            commands::stats_get,
            commands::dictionary_list,
            commands::dictionary_add_term,
            commands::dictionary_add_replacement,
            commands::dictionary_set_status,
            commands::dictionary_delete,
            commands::popup_copy_text,
            commands::copy_text,
            commands::popup_undo_learned,
            commands::popup_discard,
            commands::popup_open_main,
            commands::popup_hit_rect,
            commands::main_ready,
            meetings::commands::meeting_start,
            meetings::commands::meeting_pause,
            meetings::commands::meeting_resume,
            meetings::commands::meeting_set_audio_source,
            meetings::commands::meeting_stop,
            meetings::commands::meeting_stop_and_quit,
            meetings::commands::meeting_active,
            meetings::commands::meeting_list,
            meetings::commands::meeting_get,
            meetings::commands::meeting_update,
            meetings::commands::meeting_rename_speaker,
            meetings::commands::meeting_delete,
            meetings::commands::meeting_audio_clip,
            meetings::commands::system_audio_permission,
            meetings::commands::open_system_audio_settings,
            meetings::commands::meeting_enhance,
            meetings::commands::meeting_generating,
            meetings::commands::claude_key_status,
            meetings::commands::claude_key_save,
            meetings::commands::claude_key_remove,
            meetings::commands::claude_spend_month,
            commands::popup_open_mic_settings,
            commands::engine_status,
            commands::engine_restart,
            commands::runtime_setup_status,
            commands::runtime_setup_start,
            commands::runtime_setup_install_backup_model,
            commands::runtime_setup_upgrade_to_gpu,
            commands::runtime_setup_cancel,
            commands::speech_models_list,
            commands::speech_model_select,
            commands::speech_model_download,
            commands::speech_model_cancel_download,
            commands::speech_model_remove,
            commands::dismiss_cohere_upgrade_offer,
            commands::audio_devices,
            commands::set_audio_device,
            commands::other_apps_running,
            commands::watcher_status,
            commands::update_status,
            commands::update_check,
            commands::update_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Wren")
        .run(move |app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Ready = event {
                meetings::quit_macos::install(app);
                if start_hidden || popup_check {
                    popup::prime_hidden_launch(app);
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                let main_visible = app
                    .get_webview_window(tray::MAIN_LABEL)
                    .is_some_and(|w| w.is_visible().unwrap_or(false));
                if !main_visible {
                    tray::show_main(app);
                }
            }
            // Cmd+Q, Dock → Quit, the app menu: with a meeting recording, ask first (spec §5.5).
            // (macOS sends Cmd+Q / Dock → Quit through `applicationShouldTerminate:` instead, which never
            // reaches here: see `meetings::quit_macos`.)
            if let tauri::RunEvent::ExitRequested { api, .. } = &event
                && meetings::commands::recording(app)
                && !meetings::commands::QUIT_CONFIRMED.load(std::sync::atomic::Ordering::SeqCst)
            {
                api.prevent_exit();
                meetings::commands::ask_before_quit(app);
            }
            if let tauri::RunEvent::Exit = event {
                // A meeting still recording ends properly (short drain, no paid notes request) rather
                // than "interrupted".
                if let Some(m) = app.try_state::<meetings::commands::Meetings>() {
                    m.0.stop_for_quit(std::time::Duration::from_secs(3));
                }
                // A running speech setup stops its download or installer now (it resumes next time).
                if let Some(setup) = app.try_state::<runtime_setup::Service>() {
                    setup.shutdown(std::time::Duration::from_secs(3));
                }
                // A Model picker download stops too; it starts afresh next time.
                if let Some(downloads) = app.try_state::<runtime_setup::models::Downloads>() {
                    downloads.shutdown(std::time::Duration::from_secs(3));
                }
                // Unhook, stop the sidecar, put back a clipboard a paste still owes (paste::flush).
                if let Some(services) = app.try_state::<Services>() {
                    services.shutdown();
                }
                tracing::info!("Wren stopped");
            }
        });
}

#[cfg(test)]
mod caption_tests {
    /// `--name: #rrggbb` or `--name: rgba(r, g, b, a)` from one theme's block of tokens.css, as (r, g, b, a).
    fn token(theme: &str, name: &str) -> (f64, f64, f64, f64) {
        let css = include_str!("../../src/styles/tokens.css");
        let start = match theme {
            "dark" => css.find(":root[data-theme=\"dark\"]").unwrap(),
            _ => css.find(":root[data-theme=\"light\"]").unwrap(),
        };
        let block = &css[start..start + css[start..].find("\n}").unwrap()];
        let line = block.lines().find(|l| l.trim_start().starts_with(&format!("{name}:"))).unwrap_or_else(|| panic!("{theme} {name}"));
        let value = line.split_once(':').unwrap().1.trim().trim_end_matches(';');
        if let Some(hex) = value.strip_prefix('#') {
            let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f64;
            return (byte(0), byte(2), byte(4), 1.0);
        }
        let inner = value.trim_start_matches("rgba(").trim_end_matches(')');
        let n: Vec<f64> = inner.split(',').map(|p| p.trim().parse().unwrap()).collect();
        (n[0], n[1], n[2], n[3])
    }

    fn colorref((r, g, b, _): (f64, f64, f64, f64)) -> u32 {
        ((b.round() as u32) << 16) | ((g.round() as u32) << 8) | (r.round() as u32)
    }

    #[test]
    fn the_windows_window_border_matches_the_app_in_both_themes() {
        for (theme, dark) in [("dark", true), ("light", false)] {
            let bg = token(theme, "--bg");
            let (er, eg, eb, ea) = token(theme, "--edge");
            // The window hairline: --edge painted over the background.
            let edge = (er * ea + bg.0 * (1.0 - ea), eg * ea + bg.1 * (1.0 - ea), eb * ea + bg.2 * (1.0 - ea), 1.0);
            assert_eq!(super::border_colour(dark), colorref(edge), "{theme}");
        }
    }
}

#[cfg(test)]
mod mac_frame_tests {
    use serde_json::Value;

    fn main_window() -> Value {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        conf["app"]["windows"].as_array().unwrap().iter().find(|w| w["label"] == "main").unwrap().clone()
    }

    /// `--name: 48px;` from the window frame's stylesheet, in px.
    fn frame_px(name: &str) -> f64 {
        let css = include_str!("../../src/styles/frame.css");
        let line = css.lines().find(|l| l.trim_start().starts_with(&format!("{name}:"))).unwrap_or_else(|| panic!("{name}"));
        line.split_once(':').unwrap().1.trim().trim_end_matches(';').trim_end_matches("px").parse().unwrap()
    }

    #[test]
    fn on_the_mac_the_title_bar_is_transparent_with_the_traffic_lights_in_the_sidebar() {
        let w = main_window();
        assert_eq!(w["titleBarStyle"], "Overlay", "the page runs up under a transparent title bar");
        assert_eq!(w["hiddenTitle"], true, "no \"Wren\" title text over the page");
        assert_ne!(w["decorations"], false, "the traffic lights need the native decorations");
        let x = w["trafficLightPosition"]["x"].as_f64().expect("trafficLightPosition.x");
        let y = w["trafficLightPosition"]["y"].as_f64().expect("trafficLightPosition.y");
        // tao makes the native title bar strip (close button height 16 + y) tall and lays the three buttons
        // (14 wide, 20 apart) from x. That strip has to end above the sidebar's logo row, and the buttons
        // have to fit across the narrowest sidebar (960-wide window).
        let strip = frame_px("--mac-top");
        assert!(16.0 + y <= strip, "title bar strip {} is taller than the sidebar's top strip {strip}", 16.0 + y);
        assert!(x + 2.0 * 20.0 + 14.0 <= frame_px("--sidebar-min"), "traffic lights run past the sidebar");
    }

    #[test]
    fn the_main_window_can_be_dragged_from_its_top_strip() {
        // data-tauri-drag-region calls the window plugin's start_dragging (double-click to zoom is in core:default).
        let cap: Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let perms: Vec<&str> = cap["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(perms.contains(&"core:window:allow-start-dragging"), "{perms:?}");
    }
}

#[cfg(test)]
mod origin_tests {
    #[test]
    fn only_wrens_own_page_gets_the_microphone() {
        for ok in ["http://tauri.localhost/", "http://tauri.localhost/index.html#setup", "https://tauri.localhost/x", "http://localhost:1420/"] {
            assert!(super::own_origin(ok), "{ok}");
        }
        for bad in ["http://tauri.localhost.evil.com/", "https://example.com/", "http://localhost:1421/", "file:///C:/x.html", ""] {
            assert!(!super::own_origin(bad), "{bad}");
        }
    }
}
