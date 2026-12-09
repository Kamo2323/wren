//! The Model picker's side of the speech runtime: which picker models are on disk, downloading one
//! on demand, removing one, switching the engine to one, and the one-time offer to switch to Cohere
//! Transcribe 2 Nano.
//!
//! Downloads reuse setup's `install_model` (resumable `.part` files, SHA-256 checked, the folder put
//! in place only once every file is verified) but stage in `model-downloads/`, not `setup-cache/`:
//! setup reads any `setup-cache/` folder as an unfinished setup and deletes it when it succeeds, so a
//! picker download kept there would reopen Setup after a cancel or be wiped by a setup run.

use super::download::{self, Cancelled};
use super::gpu::{self, RuntimeTier};
use super::manifest::{self, CatalogModel, CatalogPlatform, ModelPins};
use super::{
    EMIT_EVERY, Layout, REVISION_MARKER, backup_model_installed, dir_size, gpu_upgrade_available_for,
    install_model, installed_runtime_tier, remove_tree, venv_has_platform_packages,
};
use crate::settings::{EngineSettings, Settings};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Payload: `ModelDownloadStatus`, on every change (progress is throttled).
pub const EVENT_MODEL_DOWNLOAD: &str = "app://model-download";
/// Id of the read-only row for an engine model the picker doesn't list.
pub const CUSTOM_ID: &str = "custom";
/// The Model picker id of the default model.
pub const COHERE_NANO_ID: &str = "cohere-nano";

// ------------------------------------------------------------------------------------------ errors

/// Why a Model picker command was refused. The UI branches on `code`; `message` is one sentence it
/// can show as it is.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ModelErrorCode {
    /// No pinned speech runtime for this computer (Intel Mac, Windows on ARM, Linux).
    Unsupported,
    UnknownModel,
    NotInstalled,
    AlreadyInstalled,
    /// The venv predates v0.1.20 and lacks this platform's packages: run Setup first.
    RuntimeUpdateNeeded,
    /// A meeting is recording: switching is locked until it stops.
    MeetingActive,
    /// The model the engine uses now.
    ActiveModel,
    /// The Backup model (`small.en`).
    BackupModel,
    /// The folder has no `.wren-revision`: Wren didn't put it there, so it won't delete it.
    NotWrenMade,
    /// Another model download is running.
    Busy,
    /// Speech setup is running.
    SetupRunning,
    /// A file operation failed.
    Failed,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelError {
    pub code: ModelErrorCode,
    pub message: String,
}

impl ModelError {
    pub fn new(code: ModelErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

impl std::fmt::Display for ModelError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

// ------------------------------------------------------------------------------------------ status

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ModelDownloadStatus {
    Idle,
    /// `checking`: the bytes of a file are in and Wren is checking them (SHA-256).
    Downloading { model_id: String, label: String, done_bytes: u64, total_bytes: u64, fraction: f64, checking: bool },
    /// Verified and in place. `switched` says whether the engine is now loading it; `message` says
    /// why not (a meeting was recording, or another model was picked meanwhile).
    Done { model_id: String, label: String, switched: bool, message: String },
    Failed { model_id: String, label: String, message: String },
}

/// One Model picker row.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModelEntry {
    /// `cohere-nano`, `parakeet-v2`, `whisper-turbo`, or `custom`.
    pub id: String,
    pub label: String,
    pub description: String,
    /// Model folder on this platform (for `custom`, whatever `engine.model` holds).
    pub model: String,
    pub compute_type: String,
    /// Exact download size of the pinned files (0 for `custom`).
    pub download_bytes: u64,
    /// Size of the model folder on disk now (0 when not installed).
    pub disk_bytes: u64,
    pub installed: bool,
    pub active: bool,
    pub downloadable: bool,
    pub removable: bool,
    /// The model needs the v0.1.20 platform packages and this venv lacks them: Setup comes first.
    pub needs_runtime_update: bool,
    pub custom: bool,
}

/// What `speech_models_list` returns.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModels {
    /// False where Wren has no pinned runtime for this computer; `models` then holds only `custom`.
    pub supported: bool,
    /// Installed **Runtime tier** (or the detected hardware tier before first-run setup).
    pub runtime_tier: RuntimeTier,
    /// Plain-English summary of the active **Runtime tier** (or GPU upgrade notice).
    pub runtime_tier_note: String,
    /// True when the installed runtime is CPU-only on a Windows PC that now has an NVIDIA GPU.
    pub gpu_upgrade_available: bool,
    /// True when the `small.en` **Backup model** is on disk.
    pub backup_model_installed: bool,
    pub models: Vec<SpeechModelEntry>,
    /// `engine.model` now.
    pub active_model: String,
    /// Show the one-time Cohere Transcribe 2 Nano banner.
    pub show_upgrade_offer: bool,
    /// A meeting is recording: switching is locked.
    pub meeting_active: bool,
    /// Speech setup is running: switching and removing are locked until it ends.
    pub setup_running: bool,
    /// The venv lacks this platform's v0.1.20 packages (Cohere Nano and Parakeet need Setup first).
    pub runtime_update_needed: bool,
    pub download: ModelDownloadStatus,
}

/// What `speech_model_select` returns: the list, and whether the engine is reloading. Using the
/// model that is already active changes nothing, so no Starting follows and the row must not wait.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelSelected {
    #[serde(flatten)]
    pub list: SpeechModels,
    pub reloading: bool,
}

/// What locks the Model picker now. A meeting locks switching. Setup locks switching and removing,
/// since it may be replacing the venv and the model files a new engine would open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Locks {
    pub meeting_active: bool,
    pub setup_running: bool,
}

fn setup_running_error() -> ModelError {
    ModelError::new(ModelErrorCode::SetupRunning, "Speech setup is running. Try again when it has finished.")
}

/// The Backup model, kept for computers without a supported graphics card: never removable.
fn is_backup(engine: &EngineSettings, folder: &str) -> bool {
    folder == engine.cpu_fallback_model || folder == manifest::BACKUP_MODEL
}

fn is_installed(layout: &Layout, folder: &str, pins: &ModelPins) -> bool {
    pins.present_in(&layout.models.join(folder))
}

fn runtime_outdated(layout: &Layout) -> bool {
    !venv_has_platform_packages(&layout.venv())
}

/// The Model picker rows for this platform, plus a read-only `custom` row when `engine.model` is
/// not one of them. Filesystem only (folder sizes are summed, nothing is hashed).
pub fn catalog_status(layout: &Layout, settings: &Settings, download: &ModelDownloadStatus, locks: Locks) -> SpeechModels {
    catalog_status_for_tier(layout, settings, download, locks, gpu::detect_runtime_tier())
}

pub(crate) fn catalog_status_for_tier(
    layout: &Layout,
    settings: &Settings,
    download: &ModelDownloadStatus,
    locks: Locks,
    detected: RuntimeTier,
) -> SpeechModels {
    let engine = &settings.engine;
    let downloading = match download {
        ModelDownloadStatus::Downloading { model_id, .. } => Some(model_id.as_str()),
        _ => None,
    };
    let outdated = runtime_outdated(layout);
    let installed_tier = installed_runtime_tier(layout, &engine.model);
    let gpu_upgrade = gpu_upgrade_available_for(layout, &engine.model, detected);
    let runtime_tier = installed_tier.unwrap_or(detected);
    let runtime_tier_note = if gpu_upgrade {
        RuntimeTier::gpu_upgrade_note()
    } else {
        runtime_tier.note()
    }
    .to_string();
    let mut models = Vec::new();
    let supported = detected.supported();
    if supported {
        for entry in &manifest::manifest().catalog {
            // On a CPU-only Windows PC without an NVIDIA GPU, GPU-only models cannot run.
            if detected == RuntimeTier::WindowsCpu && entry.requires_platform_packages {
                continue;
            }
            let Some((_, pick)) = manifest::catalog_entry(&entry.id) else { continue };
            let Some(pins) = manifest::manifest().models.get(&pick.model) else { continue };
            models.push(row(layout, engine, entry, pick, pins, downloading, outdated));
        }
    }
    if manifest::catalog_entry_for_folder(&engine.model).is_none() {
        models.push(custom_row(layout, engine, supported));
    }
    SpeechModels {
        supported,
        runtime_tier,
        runtime_tier_note,
        gpu_upgrade_available: gpu_upgrade,
        backup_model_installed: backup_model_installed(&layout.models),
        models,
        active_model: engine.model.clone(),
        show_upgrade_offer: detected != RuntimeTier::WindowsCpu && settings.show_cohere_upgrade_offer(),
        meeting_active: locks.meeting_active,
        setup_running: locks.setup_running,
        runtime_update_needed: supported && detected != RuntimeTier::WindowsCpu && outdated,
        download: download.clone(),
    }
}

/// The read-only row for `engine.model` when the picker doesn't list it. Without a picker on this
/// computer (an Intel Mac, Linux) that is usually Wren's default, which the user never chose.
pub(crate) fn custom_row(layout: &Layout, engine: &EngineSettings, supported: bool) -> SpeechModelEntry {
    let dir = layout.models.join(&engine.model);
    let installed = dir.exists();
    let description = if !supported {
        "Set in settings. This computer can't switch speech models."
    } else if engine.model == manifest::BACKUP_MODEL {
        "CPU speech model for PCs without an NVIDIA graphics card."
    } else {
        "Your own model, set in settings.json."
    };
    SpeechModelEntry {
        id: CUSTOM_ID.into(),
        label: Path::new(&engine.model).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| engine.model.clone()),
        description: description.into(),
        model: engine.model.clone(),
        compute_type: engine.compute_type.clone(),
        download_bytes: 0,
        disk_bytes: if installed { dir_size(&dir) } else { 0 },
        installed,
        active: true,
        downloadable: false,
        removable: false,
        needs_runtime_update: false,
        custom: true,
    }
}

fn row(
    layout: &Layout,
    engine: &EngineSettings,
    entry: &CatalogModel,
    pick: &CatalogPlatform,
    pins: &ModelPins,
    downloading: Option<&str>,
    outdated: bool,
) -> SpeechModelEntry {
    let dir = layout.models.join(&pick.model);
    let installed = is_installed(layout, &pick.model, pins);
    let active = engine.model == pick.model;
    let busy = downloading == Some(entry.id.as_str());
    let protected = is_backup(engine, &pick.model);
    SpeechModelEntry {
        id: entry.id.clone(),
        label: entry.label.clone(),
        description: entry.description.clone(),
        model: pick.model.clone(),
        compute_type: pick.compute_type.clone(),
        download_bytes: pins.bytes(),
        disk_bytes: if installed { dir_size(&dir) } else { 0 },
        installed,
        active,
        downloadable: !installed && !busy,
        removable: installed && !active && !busy && !protected && dir.join(REVISION_MARKER).is_file(),
        needs_runtime_update: entry.requires_platform_packages && outdated,
        custom: false,
    }
}

// ------------------------------------------------------------------------------------- choosing

/// The picker row `model_id` on this platform, or the matching error.
fn lookup(model_id: &str) -> Result<(&'static CatalogModel, &'static CatalogPlatform), ModelError> {
    if manifest::platform().is_none() {
        return Err(ModelError::new(ModelErrorCode::Unsupported, "Wren can't download speech models on this computer."));
    }
    manifest::catalog_entry(model_id).ok_or_else(|| ModelError::new(ModelErrorCode::UnknownModel, format!("Wren doesn't know the speech model \"{model_id}\".")))
}

fn runtime_update_error(label: &str) -> ModelError {
    ModelError::new(
        ModelErrorCode::RuntimeUpdateNeeded,
        format!("Wren's speech engine needs an update before it can run {label}. Speech setup will update it."),
    )
}

/// Switch the engine to picker model `model_id`: sets `engine.model` and its compute type together
/// and answers the Cohere offer. Returns whether the engine settings changed (the caller saves and
/// restarts the engine). Refused while a meeting records, while Setup runs, for a model not on disk,
/// and for a model whose platform packages the venv lacks.
pub fn select_model(settings: &mut Settings, layout: &Layout, model_id: &str, locks: Locks) -> Result<bool, ModelError> {
    if locks.setup_running {
        return Err(setup_running_error());
    }
    if locks.meeting_active {
        return Err(ModelError::new(
            ModelErrorCode::MeetingActive,
            "You can't switch speech models while a meeting is recording. Stop the meeting first.",
        ));
    }
    let (entry, pick) = lookup(model_id)?;
    if entry.requires_platform_packages && gpu::detect_runtime_tier() == RuntimeTier::WindowsCpu {
        return Err(ModelError::new(
            ModelErrorCode::Unsupported,
            format!("{} requires an NVIDIA graphics card on Windows.", entry.label),
        ));
    }
    let pins = &manifest::manifest().models[&pick.model];
    if !is_installed(layout, &pick.model, pins) {
        return Err(ModelError::new(ModelErrorCode::NotInstalled, format!("{} isn't downloaded yet.", entry.label)));
    }
    if entry.requires_platform_packages && runtime_outdated(layout) {
        return Err(runtime_update_error(&entry.label));
    }
    let changed = settings.engine.model != pick.model || settings.engine.compute_type != pick.compute_type;
    settings.engine.model = pick.model.clone();
    settings.engine.compute_type = pick.compute_type.clone();
    settings.resolve_cohere_offer();
    Ok(changed)
}

/// Delete an installed, inactive picker model's folder. Never the active model, never the Backup
/// model, never one downloading now, never while Setup runs (it may be re-checking the folder), and
/// never a folder Wren didn't make.
pub fn remove_model(
    layout: &Layout,
    engine: &EngineSettings,
    model_id: &str,
    downloading: Option<&str>,
    setup_running: bool,
) -> Result<(), ModelError> {
    if setup_running {
        return Err(setup_running_error());
    }
    let (entry, pick) = lookup(model_id)?;
    if pick.model == engine.model {
        return Err(ModelError::new(ModelErrorCode::ActiveModel, format!("{} is in use. Switch to another model first.", entry.label)));
    }
    if is_backup(engine, &pick.model) {
        return Err(ModelError::new(ModelErrorCode::BackupModel, "Wren keeps its backup model for computers without a supported graphics card."));
    }
    if downloading == Some(model_id) {
        return Err(ModelError::new(ModelErrorCode::Busy, format!("{} is downloading. Cancel the download instead.", entry.label)));
    }
    let dir = layout.models.join(&pick.model);
    if !dir.exists() {
        return Err(ModelError::new(ModelErrorCode::NotInstalled, format!("{} isn't on this computer.", entry.label)));
    }
    if !dir.join(REVISION_MARKER).is_file() {
        return Err(ModelError::new(
            ModelErrorCode::NotWrenMade,
            format!("Wren didn't download the folder {}, so it won't delete it.", dir.display()),
        ));
    }
    remove_tree(&dir).map_err(|e| ModelError::new(ModelErrorCode::Failed, format!("Couldn't remove {} ({e}).", entry.label)))?;
    tracing::info!(model = %pick.model, "speech model removed");
    Ok(())
}

/// What happens when a download finishes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoSwitch {
    Switch,
    /// A meeting is recording: the model stays downloaded and the engine is left alone.
    KeepForMeeting,
    /// Another model was picked while this one downloaded: the newer choice wins.
    KeepUserChoice,
    /// The caller asked to download only.
    NotRequested,
}

pub fn auto_switch(requested: bool, meeting_active: bool, model_now: &str, model_at_start: &str) -> AutoSwitch {
    if !requested {
        AutoSwitch::NotRequested
    } else if meeting_active {
        AutoSwitch::KeepForMeeting
    } else if model_now != model_at_start {
        AutoSwitch::KeepUserChoice
    } else {
        AutoSwitch::Switch
    }
}

/// A profile with no `settings.json` yet is either a new install or an updater who never changed a
/// setting. When a prior default (Parakeet, then Whisper) is on disk and Cohere Nano is not, it is an
/// updater: keep that model so dictation works at once, and leave the Cohere offer unanswered.
/// Returns true when it changed `settings`.
pub fn adopt_installed_prior_default(settings: &mut Settings, file_existed: bool, models_dir: &Path) -> bool {
    if file_existed || manifest::platform().is_none() {
        return false;
    }
    let present = |id: &str| {
        manifest::catalog_entry(id)
            .and_then(|(_, p)| manifest::manifest().models.get(&p.model).map(|pins| (p, pins.present_in(&models_dir.join(&p.model)))))
    };
    if present(COHERE_NANO_ID).is_none_or(|(_, here)| here) {
        return false;
    }
    for id in ["parakeet-v2", "whisper-turbo"] {
        if let Some((pick, true)) = present(id) {
            settings.engine.model = pick.model.clone();
            settings.engine.compute_type = pick.compute_type.clone();
            settings.cohere_offer_resolved = false;
            return true;
        }
    }
    false
}

// ------------------------------------------------------------------------------------ downloads

/// One model to fetch.
#[derive(Debug, Clone)]
pub struct Job {
    pub model_id: String,
    pub label: String,
    /// Folder under `models/`.
    pub folder: String,
    pub pins: ModelPins,
}

/// Runs after a verified download, on the download thread: returns (switched, message).
pub type AfterDownload = Box<dyn FnOnce(&Job) -> (bool, String) + Send>;
type Emit = Box<dyn Fn(&ModelDownloadStatus) + Send + Sync>;

struct Inner {
    layout: Layout,
    status: Mutex<ModelDownloadStatus>,
    emit: Emit,
    cancel: AtomicBool,
    running: AtomicBool,
    worker: Mutex<Option<JoinHandle<()>>>,
}

/// Managed state behind `speech_model_download` / `speech_model_cancel_download`: one download at a time.
#[derive(Clone)]
pub struct Downloads {
    inner: Arc<Inner>,
}

impl Downloads {
    pub fn new(layout: Layout, emit: Emit) -> Self {
        Self {
            inner: Arc::new(Inner {
                layout,
                status: Mutex::new(ModelDownloadStatus::Idle),
                emit,
                cancel: AtomicBool::new(false),
                running: AtomicBool::new(false),
                worker: Mutex::new(None),
            }),
        }
    }

    pub fn status(&self) -> ModelDownloadStatus {
        self.inner.status.lock().clone()
    }

    pub fn layout(&self) -> &Layout {
        &self.inner.layout
    }

    pub fn is_running(&self) -> bool {
        self.inner.running.load(Ordering::SeqCst)
    }

    /// Picker id of the model downloading now.
    pub fn downloading(&self) -> Option<String> {
        match &*self.inner.status.lock() {
            ModelDownloadStatus::Downloading { model_id, .. } if self.is_running() => Some(model_id.clone()),
            _ => None,
        }
    }

    /// Check and start downloading picker model `model_id` in the background. Progress arrives as
    /// `app://model-download` events; `after` runs once every file is verified and in place.
    pub fn start(&self, model_id: &str, after: AfterDownload) -> Result<(), ModelError> {
        let (entry, pick) = lookup(model_id)?;
        if entry.requires_platform_packages && gpu::detect_runtime_tier() == RuntimeTier::WindowsCpu {
            return Err(ModelError::new(
                ModelErrorCode::Unsupported,
                format!("{} requires an NVIDIA graphics card on Windows.", entry.label),
            ));
        }
        let pins = &manifest::manifest().models[&pick.model];
        if is_installed(&self.inner.layout, &pick.model, pins) {
            return Err(ModelError::new(ModelErrorCode::AlreadyInstalled, format!("{} is already downloaded.", entry.label)));
        }
        if entry.requires_platform_packages && runtime_outdated(&self.inner.layout) {
            return Err(runtime_update_error(&entry.label));
        }
        self.start_job(Job { model_id: entry.id.clone(), label: entry.label.clone(), folder: pick.model.clone(), pins: pins.clone() }, after)
    }

    pub(crate) fn start_job(&self, job: Job, after: AfterDownload) -> Result<(), ModelError> {
        if self.inner.running.swap(true, Ordering::SeqCst) {
            return Err(ModelError::new(ModelErrorCode::Busy, "Another speech model is downloading. Wait for it or cancel it first."));
        }
        if let Some(old) = self.inner.worker.lock().take() {
            let _ = old.join();
        }
        self.inner.cancel.store(false, Ordering::SeqCst);
        self.inner.set(ModelDownloadStatus::Downloading {
            model_id: job.model_id.clone(),
            label: job.label.clone(),
            done_bytes: 0,
            total_bytes: job.pins.bytes(),
            fraction: 0.0,
            checking: false,
        });
        let inner = self.inner.clone();
        let spawned = std::thread::Builder::new().name("wren-model-download".into()).spawn(move || {
            let outcome = inner.run(&job);
            let next = match outcome {
                Ok(()) => {
                    tracing::info!(model = %job.folder, "speech model downloaded");
                    let (switched, message) = after(&job);
                    ModelDownloadStatus::Done { model_id: job.model_id.clone(), label: job.label.clone(), switched, message }
                }
                Err(err) if err.downcast_ref::<Cancelled>().is_some() => {
                    inner.discard_staged(&job.folder);
                    ModelDownloadStatus::Idle
                }
                Err(err) => {
                    tracing::warn!(model = %job.folder, error = %format!("{err:#}"), "speech model download failed");
                    ModelDownloadStatus::Failed {
                        model_id: job.model_id.clone(),
                        label: job.label.clone(),
                        message: format!("Couldn't download {}: {err:#}", job.label),
                    }
                }
            };
            // A new start joins this thread first, so its Downloading can't be overwritten by this status.
            inner.running.store(false, Ordering::SeqCst);
            inner.set(next);
        });
        match spawned {
            Ok(h) => {
                *self.inner.worker.lock() = Some(h);
                Ok(())
            }
            Err(e) => {
                self.inner.running.store(false, Ordering::SeqCst);
                self.inner.set(ModelDownloadStatus::Idle);
                Err(ModelError::new(ModelErrorCode::Failed, format!("Couldn't start the download ({e}).")))
            }
        }
    }

    /// A finished or failed download's status goes back to Idle (and the UI is told), so its note
    /// doesn't outlive a later Use or Remove. A download in progress is left alone.
    pub fn clear_finished(&self) {
        let mut cur = self.inner.status.lock();
        if matches!(*cur, ModelDownloadStatus::Done { .. } | ModelDownloadStatus::Failed { .. }) {
            *cur = ModelDownloadStatus::Idle;
            (self.inner.emit)(&cur);
        }
    }

    /// Stop the download; its staged files are deleted and the status goes back to Idle.
    pub fn cancel(&self) {
        self.inner.cancel.store(true, Ordering::SeqCst);
    }

    /// Wait for the download thread (tests; quitting).
    pub fn wait(&self, max: Duration) {
        let deadline = Instant::now() + max;
        while self.is_running() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        if !self.is_running()
            && let Some(h) = self.inner.worker.lock().take()
        {
            let _ = h.join();
        }
    }

    /// Quit: cancel and wait briefly. A cancelled download starts afresh next time.
    pub fn shutdown(&self, max: Duration) {
        self.cancel();
        self.wait(max);
    }
}

impl Inner {
    fn set(&self, s: ModelDownloadStatus) {
        let mut cur = self.status.lock();
        *cur = s.clone();
        (self.emit)(&s);
    }

    fn staging_root(&self) -> std::path::PathBuf {
        self.layout.model_downloads()
    }

    fn run(&self, job: &Job) -> anyhow::Result<()> {
        let client = download::client()?;
        let total = job.pins.bytes();
        let mut last = Instant::now();
        let mut was_checking = false;
        let mut progress = |done: u64, checking: bool| {
            // A change into or out of checking always shows: the check of a big file takes a while.
            if last.elapsed() < EMIT_EVERY && done < total && checking == was_checking {
                return;
            }
            last = Instant::now();
            was_checking = checking;
            self.set(ModelDownloadStatus::Downloading {
                model_id: job.model_id.clone(),
                label: job.label.clone(),
                done_bytes: done,
                total_bytes: total,
                fraction: if total == 0 { 1.0 } else { (done as f64 / total as f64).clamp(0.0, 1.0) },
                checking,
            });
        };
        // The model isn't the one the engine has open (it wasn't installed), so nothing is stopped.
        install_model(&client, &self.layout.hf_base, &job.folder, &job.pins, &self.layout.models, &self.staging_root(), &self.cancel, &mut progress, &|| {})?;
        self.remove_empty_staging();
        Ok(())
    }

    /// A cancelled download leaves nothing behind.
    fn discard_staged(&self, folder: &str) {
        let _ = remove_tree(&self.staging_root().join("models").join(folder));
        self.remove_empty_staging();
    }

    fn remove_empty_staging(&self) {
        let root = self.staging_root();
        let _ = std::fs::remove_dir(root.join("models"));
        let _ = std::fs::remove_dir(&root);
    }
}
