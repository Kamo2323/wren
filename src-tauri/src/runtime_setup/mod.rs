//! First-run speech setup, inside the installed app (no terminal, no preinstalled uv or Python).
//!
//! What it installs is exactly what `scripts/setup-runtime.ps1` / `.sh` install, from the same pins
//! (`sidecar/runtime-manifest.json`): a private CPython (via a pinned, checksum-verified uv), the
//! sidecar venv from the frozen `uv.lock`, and the pinned model folders. Layout is unchanged, so a
//! runtime built by the scripts keeps working and is never rebuilt unless it is broken.
//!
//! Safety rules:
//! - The venv is built in `runtime/.venv.staging` and only swapped in after it imports cleanly; a
//!   failed or paused attempt never touches a working `.venv`.
//! - Model files download to `setup-cache/models/<name>/` (resumable `.part` files, SHA-256 checked)
//!   and the folder only replaces `models/<name>` once every file is verified. A folder Wren did not
//!   create (no `.wren-revision`) is moved aside, never deleted.
//! - Setup is "done" only when the real engine reports `Ready` after warming up on its clip.
//! - Network use is only here, only after the user presses the button. The engine stays offline.

pub mod download;
pub mod gpu;
pub mod manifest;
pub mod models;

use crate::engine::EngineStatus;
use crate::paths::Paths;
use crate::settings::{EngineSettings, Settings};
use anyhow::{Context, Result, anyhow, bail};
use download::Cancelled;
pub use gpu::{FORCE_CPU_TIER_ENV, FORCE_GPU_TIER_ENV, RuntimeTier, detect_runtime_tier, windows_has_cuda_gpu};
pub use manifest::BACKUP_MODEL;
use manifest::{ModelPins, PlatformPins, UvBuild};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Payload: `SetupStatus`, on every change (progress is throttled).
pub const EVENT_SETUP: &str = "app://runtime-setup";
const HF_BASE: &str = "https://huggingface.co";
/// Extra free space kept spare beyond the estimate.
const SPACE_MARGIN_BYTES: u64 = 300_000_000;
const EMIT_EVERY: Duration = Duration::from_millis(250);
const REVISION_MARKER: &str = ".wren-revision";
const RUNTIME_MARKER: &str = ".wren-runtime.json";

// ------------------------------------------------------------------------------------------ status

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub id: String,
    pub label: String,
    /// Download size (estimate for the runtime, exact for models).
    pub bytes: u64,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    /// False where Wren has no pinned runtime for this computer (Intel Mac, Windows on ARM, Linux).
    pub supported: bool,
    /// "windows", "macos" or "other".
    pub platform: String,
    /// Detected or target **Runtime tier** (`appleSilicon`, `windowsGpu`, `windowsCpu`, `unsupported`).
    pub runtime_tier: RuntimeTier,
    /// Plain-English summary of the selected tier (e.g. calm CPU notice on `windowsCpu`).
    pub runtime_tier_note: String,
    /// True when the installed runtime is CPU-only on a Windows PC that now has an NVIDIA GPU.
    pub gpu_upgrade_available: bool,
    /// Folder everything goes in (shown so the user knows where the space goes).
    pub location: String,
    pub parts: Vec<Part>,
    /// What still has to come down.
    pub download_bytes: u64,
    /// Free space needed while setting up (includes temporary files).
    pub needed_bytes: u64,
    /// Free space on that drive now (`None` if it could not be read).
    pub free_bytes: Option<u64>,
    pub log_path: String,
}

/// Which kind of setup run the user triggered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SetupMode {
    /// Normal first-run, resume, repair, or Model picker runtime update.
    #[default]
    Normal,
    /// Download the `small.en` **Backup model** on demand (e.g. after a CUDA failure at runtime).
    BackupModel,
    /// Upgrade a `WindowsCpu` install to the `WindowsGpu` runtime + Cohere Transcribe 2 Nano.
    UpgradeToGpu,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SetupStatus {
    /// Everything is in place (or setup is not Wren's job here).
    NotNeeded,
    /// Something is missing; waiting for the user to start.
    Needed { reason: String, plan: Plan },
    Running {
        plan: Plan,
        step: String,
        step_label: String,
        step_index: u32,
        step_count: u32,
        /// 0..1 over the whole setup (weighted by bytes).
        fraction: f64,
        detail: String,
    },
    /// Stopped. `paused` = the user pressed Pause; otherwise `message` says what went wrong.
    Failed { plan: Plan, step: String, message: String, paused: bool },
    /// Files are in place; the real engine is loading and transcribing its warm-up clip.
    Starting { plan: Plan },
    /// The engine reported Ready after setup.
    Done { model: String, device: String },
}

// ------------------------------------------------------------------------------------------ layout

/// Where setup reads and writes.
#[derive(Debug, Clone)]
pub struct Layout {
    pub runtime: PathBuf,
    pub models: PathBuf,
    /// Temporary: uv itself, uv's package cache, the lock copy, half-downloaded models.
    pub cache: PathBuf,
    pub log: PathBuf,
    /// Bundled sidecar folder (holds the lock files).
    pub sidecar_dir: PathBuf,
    pub hf_base: String,
}

impl Layout {
    pub fn from_paths(paths: &Paths) -> Self {
        let runtime = paths.runtime_dir();
        let cache = runtime.parent().map(|p| p.join("setup-cache")).unwrap_or_else(|| paths.local.join("setup-cache"));
        Self {
            runtime,
            models: paths.models_dir(),
            cache,
            log: paths.logs_dir().join("runtime-setup.log"),
            sidecar_dir: crate::engine::resolve_sidecar_dir(),
            hf_base: HF_BASE.into(),
        }
    }

    pub fn venv(&self) -> PathBuf {
        self.runtime.join(".venv")
    }
    fn staging(&self) -> PathBuf {
        self.runtime.join(".venv.staging")
    }
    /// Where Model picker downloads stage (beside `setup-cache`, never inside it).
    pub fn model_downloads(&self) -> PathBuf {
        self.cache.with_file_name("model-downloads")
    }
    fn python_dir(&self) -> PathBuf {
        self.runtime.join("python")
    }
}

/// The interpreter inside a venv folder.
pub fn venv_python(venv: &Path) -> PathBuf {
    if cfg!(windows) { venv.join("Scripts").join("python.exe") } else { venv.join("bin").join("python") }
}

// ------------------------------------------------------------------------------- cheap checks

/// Where `venv`'s `site-packages` directory lives for this platform's pinned Python.
pub(crate) fn venv_site_packages(venv: &Path) -> PathBuf {
    if cfg!(windows) {
        venv.join("Lib").join("site-packages")
    } else {
        venv.join("lib").join(format!("python{}", manifest::manifest().python)).join("site-packages")
    }
}

/// True when `site_packages` holds a `.dist-info` folder for `dist_prefix` (the PEP 427 normalized
/// name with a trailing `-`, such as `"onnxruntime_gpu-"`).
#[cfg(any(all(windows, target_arch = "x86_64"), all(target_os = "macos", target_arch = "aarch64")))]
fn has_dist_info(site_packages: &Path, dist_prefix: &str) -> bool {
    let Ok(entries) = std::fs::read_dir(site_packages) else { return false };
    entries.flatten().any(|e| {
        let name = e.file_name().to_string_lossy().to_ascii_lowercase();
        name.starts_with(dist_prefix) && name.ends_with(".dist-info") && e.path().is_dir()
    })
}

/// True when `venv`'s `site-packages` exists and actually contains the Windows CUDA/GPU distributions.
fn venv_has_gpu_dist_info(venv: &Path) -> bool {
    let sp = venv_site_packages(venv);
    if !sp.is_dir() {
        return false;
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        has_dist_info(&sp, "onnxruntime_gpu-") && has_dist_info(&sp, "nvidia_cuda_runtime_cu12-")
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = sp;
        false
    }
}

/// Filesystem check (fast): a venv with a real `site-packages` holds the packages required for `tier`.
/// A bare test stub with no `site-packages` passes, so tests that only touch the interpreter keep working.
pub(crate) fn venv_has_packages_for_tier(venv: &Path, tier: RuntimeTier) -> bool {
    let sp = venv_site_packages(venv);
    if !sp.is_dir() {
        return true;
    }
    match tier {
        RuntimeTier::WindowsGpu => {
            #[cfg(all(windows, target_arch = "x86_64"))]
            {
                has_dist_info(&sp, "onnxruntime_gpu-") && has_dist_info(&sp, "nvidia_cuda_runtime_cu12-")
            }
            #[cfg(not(all(windows, target_arch = "x86_64")))]
            {
                let _ = sp;
                true
            }
        }
        RuntimeTier::WindowsCpu => {
            #[cfg(all(windows, target_arch = "x86_64"))]
            {
                sp.join("faster_whisper").is_dir() || has_dist_info(&sp, "faster_whisper-")
            }
            #[cfg(not(all(windows, target_arch = "x86_64")))]
            {
                let _ = sp;
                true
            }
        }
        RuntimeTier::AppleSilicon => {
            #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
            {
                sp.join("parakeet_mlx").is_dir() || has_dist_info(&sp, "parakeet_mlx-")
            }
            #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
            {
                let _ = sp;
                true
            }
        }
        RuntimeTier::Unsupported => true,
    }
}

/// Filesystem check (fast): a venv with a real `site-packages` holds the GPU/MLX packages v0.1.20
/// added for this platform (`onnxruntime-gpu` and the CUDA runtime on Windows, `parakeet-mlx` on the
/// Mac). A venv built by v0.1.19 or older, or a `WindowsCpu` venv, has only Whisper and CPU packages.
/// A bare test stub with no `site-packages` passes, so tests that only touch the interpreter keep working.
pub(crate) fn venv_has_platform_packages(venv: &Path) -> bool {
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        venv_has_packages_for_tier(venv, RuntimeTier::WindowsGpu)
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        venv_has_packages_for_tier(venv, RuntimeTier::AppleSilicon)
    }
    #[cfg(not(any(all(windows, target_arch = "x86_64"), all(target_os = "macos", target_arch = "aarch64"))))]
    {
        let _ = venv;
        true
    }
}

/// Reads the installed **Runtime tier** from `.wren-runtime.json` and the `.venv` on disk, or `None`
/// when no speech runtime is installed yet.
pub fn installed_runtime_tier(layout: &Layout, active_model: &str) -> Option<RuntimeTier> {
    let venv = layout.venv();
    if !venv_python(&venv).is_file() {
        return None;
    }
    if let Ok(text) = std::fs::read_to_string(layout.runtime.join(RUNTIME_MARKER))
        && let Ok(val) = serde_json::from_str::<serde_json::Value>(&text)
    {
        let tier = val.get("tier").and_then(|v| v.as_str());
        let platform = val.get("platform").and_then(|v| v.as_str());
        if tier == Some("windowsCpu") || platform == Some("windows-x86_64-cpu") {
            return Some(if venv_has_gpu_dist_info(&venv) { RuntimeTier::WindowsGpu } else { RuntimeTier::WindowsCpu });
        }
        if tier == Some("windowsGpu") {
            return Some(RuntimeTier::WindowsGpu);
        }
        if tier == Some("appleSilicon") {
            return Some(RuntimeTier::AppleSilicon);
        }
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        let _ = active_model;
        Some(RuntimeTier::AppleSilicon)
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        if venv_has_platform_packages(&venv) {
            Some(RuntimeTier::WindowsGpu)
        } else if active_model == BACKUP_MODEL {
            Some(RuntimeTier::WindowsCpu)
        } else {
            // Pre-v0.1.20 Whisper install on a GPU PC (needs runtime update for Cohere/Parakeet).
            Some(RuntimeTier::WindowsGpu)
        }
    }
    #[cfg(not(any(all(windows, target_arch = "x86_64"), all(target_os = "macos", target_arch = "aarch64"))))]
    {
        let _ = active_model;
        None
    }
}

/// True when the installed runtime is CPU-only on a Windows PC where an NVIDIA GPU is detected now.
pub(crate) fn gpu_upgrade_available_for(layout: &Layout, active_model: &str, detected: RuntimeTier) -> bool {
    detected == RuntimeTier::WindowsGpu && installed_runtime_tier(layout, active_model) == Some(RuntimeTier::WindowsCpu)
}

/// True when the installed runtime is CPU-only on a Windows PC that now has an NVIDIA GPU.
pub fn gpu_upgrade_available(layout: &Layout, active_model: &str) -> bool {
    gpu_upgrade_available_for(layout, active_model, gpu::detect_runtime_tier())
}

/// True when the `small.en` **Backup model** is present on disk.
pub fn backup_model_installed(models_dir: &Path) -> bool {
    manifest::manifest()
        .models
        .get(BACKUP_MODEL)
        .is_some_and(|m| m.present_in(&models_dir.join(BACKUP_MODEL)))
}

/// On a fresh profile (no `settings.json` yet) running on `WindowsCpu`, configure `small.en` + `int8`
/// in memory so startup and setup target CPU cleanly without attempting CUDA first.
/// Returns true when `settings` was updated.
pub fn configure_fresh_profile_for_tier(settings: &mut Settings, file_existed: bool, tier: RuntimeTier) -> bool {
    if file_existed || tier != RuntimeTier::WindowsCpu {
        return false;
    }
    settings.engine.model = BACKUP_MODEL.into();
    settings.engine.compute_type = "int8".into();
    settings.cohere_offer_resolved = true;
    true
}

/// True when model folder `model` is a Model picker model that needs the v0.1.20 platform packages
/// (Cohere Transcribe 2 Nano and Parakeet; Whisper runs on an older venv).
pub(crate) fn needs_platform_packages(model: &str) -> bool {
    manifest::catalog_entry_for_folder(model).is_some_and(|(c, _)| c.requires_platform_packages)
}

/// The venv that holds `python` (`<venv>/Scripts/python.exe` or `<venv>/bin/python`).
fn venv_of(python: &Path) -> Option<&Path> {
    python.parent().and_then(Path::parent)
}

/// Why the engine cannot start yet, or `None` when its files are in place. Filesystem only (fast):
/// the supervisor asks before every launch, so a fresh install shows setup instead of a crash loop.
/// The setup models and the Model picker models are checked for presence; a custom model name is
/// the user's own business.
pub fn engine_files_missing(python: &Path, models_dir: &Path, settings: &EngineSettings) -> Option<String> {
    engine_files_missing_for_tier(python, models_dir, settings, gpu::detect_runtime_tier())
}

pub(crate) fn engine_files_missing_for_tier(
    python: &Path,
    models_dir: &Path,
    settings: &EngineSettings,
    tier: RuntimeTier,
) -> Option<String> {
    if !python.is_file() {
        return Some("Speech recognition isn't set up on this computer yet.".into());
    }
    manifest::platform_for_tier(tier)?;
    if is_known_manifest_model(&settings.model) {
        let model = &manifest::manifest().models[&settings.model];
        if !model.present_in(&models_dir.join(&settings.model)) {
            return Some("The speech model hasn't been downloaded yet.".into());
        }
    }
    if needs_platform_packages(&settings.model) && venv_of(python).is_some_and(|venv| !venv_has_platform_packages(venv)) {
        return Some("The speech engine needs an update for this speech model.".into());
    }
    None
}

/// True when `name` is a known model pinned by the manifest for this platform (including `small.en`
/// and Model picker models). Custom user model folders return false.
fn is_known_manifest_model(name: &str) -> bool {
    manifest::manifest().models.contains_key(name)
        && (name == BACKUP_MODEL || manifest::catalog_entry_for_folder(name).is_some())
}

/// True when setup for `tier` can fetch model folder `name`. On `WindowsCpu`, GPU-only models
/// (`requires_platform_packages == true`) are excluded so CPU-only PCs never fetch CUDA weights.
fn is_setup_model_for_tier(name: &str, tier: RuntimeTier) -> bool {
    let Some((pins, _)) = manifest::platform_for_tier(tier) else { return false };
    if !manifest::manifest().models.contains_key(name) {
        return false;
    }
    if pins.models.iter().any(|n| n == name) || name == BACKUP_MODEL {
        return true;
    }
    match manifest::catalog_entry_for_folder(name) {
        Some((entry, _)) => !(tier == RuntimeTier::WindowsCpu && entry.requires_platform_packages),
        None => false,
    }
}

/// The model folders a setup run puts in place for `tier`, and the Setup screen lists.
/// - `AppleSilicon` / `WindowsGpu`: first run installs Cohere Transcribe 2 Nano only (no `small.en`);
///   later runs install/check the active picker model and any requested model.
/// - `WindowsCpu`: installs `small.en` only (never GPU-only models).
/// - `SetupMode::BackupModel`: downloads `small.en` only on demand.
/// - `SetupMode::UpgradeToGpu`: installs `WindowsGpu`'s default (`cohere-transcribe-2.0-nano`).
pub(crate) fn setup_models_for_tier(
    layout: &Layout,
    tier: RuntimeTier,
    active: &str,
    requested: Option<&str>,
    mode: SetupMode,
) -> Vec<String> {
    let Some((pins, _)) = manifest::platform_for_tier(tier) else { return Vec::new() };
    if mode == SetupMode::BackupModel {
        return vec![BACKUP_MODEL.to_string()];
    }
    if mode == SetupMode::UpgradeToGpu {
        let mut out = pins.models.clone();
        if let Some(r) = requested
            && is_setup_model_for_tier(r, tier)
            && !out.iter().any(|n| n == r)
        {
            out.push(r.to_string());
        }
        return out;
    }
    let first_run = !venv_python(&layout.venv()).is_file();
    let mut out: Vec<String> = Vec::new();
    let mut add = |name: &str| {
        if is_setup_model_for_tier(name, tier) && !out.iter().any(|n| n == name) {
            out.push(name.to_string());
        }
    };
    if first_run {
        pins.models.iter().for_each(|n| add(n));
    }
    add(active);
    if let Some(r) = requested {
        add(r);
    }
    if out.is_empty() && tier == RuntimeTier::WindowsCpu {
        out.push(BACKUP_MODEL.to_string());
    }
    out
}

/// Convenience wrapper using the detected **Runtime tier** and normal setup mode.
#[cfg(test)]
pub(crate) fn setup_models(layout: &Layout, active: &str, requested: Option<&str>) -> Vec<String> {
    setup_models_for_tier(layout, gpu::detect_runtime_tier(), active, requested, SetupMode::Normal)
}

/// True when a prior Wren installation already has a completed speech runtime (`.venv` plus at
/// least one installed manifest model) and no interrupted setup or pending repair markers.
/// Used at startup so pre-v0.2.0 updaters without a saved `settings.json` skip the Welcome guide,
/// while a fresh user who quit mid-download still resumes onboarding where they left off.
pub fn has_completed_install(paths: &crate::paths::Paths) -> bool {
    if !paths.runtime_python().is_file() {
        return false;
    }
    let layout = Layout::from_paths(paths);
    if layout.cache.exists() || repair_pending(&layout) {
        return false;
    }
    manifest::manifest()
        .models
        .iter()
        .any(|(name, m)| m.present_in(&layout.models.join(name)))
}

/// Wren's own setup started (its temporary folder is still there) and one of its models is still
/// missing: e.g. it was paused or Wren quit while the backup model downloaded. The main model may
/// already work, but setup stays open until everything it promised is in place.
fn unfinished(layout: &Layout, models: &[String]) -> Option<String> {
    if repair_pending(layout) {
        return Some("A speech repair didn't finish: Wren checks every file again when you continue.".into());
    }
    if !layout.cache.exists() {
        return None;
    }
    let missing = models.iter().any(|n| !manifest::manifest().models[n].present_in(&layout.models.join(n)));
    missing.then(|| "Speech setup didn't finish: some files are still to download.".to_string())
}

/// A repair asked for (Settings, or a retry after the engine failed) is written down before
/// anything changes and only cleared once the new engine is Ready, so a pause, a plain "Try again"
/// or a relaunch can't quietly skip the full check (a readable but corrupt model looks present).
fn repair_marker(layout: &Layout) -> PathBuf {
    layout.cache.with_file_name("setup-repair-pending")
}

/// A run repairs when asked to, or when an earlier repair has not finished yet.
pub(crate) fn effective_repair(layout: &Layout, requested: bool) -> bool {
    requested || repair_pending(layout)
}

/// Free space a run needs: room for what is still to download, the unpacked runtime (with uv's
/// temporary package cache) if it must be built, and a margin. The setup screen shows the same.
pub(crate) fn space_needed(venv_ok: bool, pins: &PlatformPins, uv: &UvBuild, remaining_model_bytes: u64) -> u64 {
    let mut needed = remaining_model_bytes;
    if !venv_ok {
        needed += uv.size + pins.packages_download_bytes + pins.runtime_disk_bytes;
    }
    if needed > 0 { needed + SPACE_MARGIN_BYTES } else { 0 }
}

pub(crate) fn repair_pending(layout: &Layout) -> bool {
    repair_marker(layout).is_file()
}

fn set_repair_pending(layout: &Layout) -> std::io::Result<()> {
    let marker = repair_marker(layout);
    if let Some(dir) = marker.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(marker, chrono::Utc::now().to_rfc3339())
}

/// Bytes of model `name` already downloaded into the setup cache by an earlier, interrupted try,
/// counting only what a resume really keeps (sizes only: the UI never hashes big files):
/// - a finished file of exactly the pinned size counts in full. If it then fails its checksum,
///   `download::fetch` deletes it before re-downloading, so its space is freed first and the
///   estimate of room needed still holds;
/// - a finished file of the wrong size is deleted, not resumed: it counts for nothing;
/// - a `.part` no bigger than the file resumes and counts; a bigger one restarts and counts nothing.
pub(crate) fn staged_bytes(cache: &Path, name: &str, m: &ModelPins) -> u64 {
    let stage = cache.join("models").join(name);
    m.files
        .iter()
        .map(|f| {
            let done = std::fs::metadata(stage.join(&f.name)).map(|x| x.len()).unwrap_or(0);
            let part = std::fs::metadata(download::part_path(&stage.join(&f.name))).map(|x| x.len()).unwrap_or(0);
            if done == f.size {
                f.size
            } else if part <= f.size {
                part
            } else {
                0
            }
        })
        .sum()
}

fn platform_label() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "other"
    }
}

/// What setup would do now for `tier` and model folders `models` (no network; quick).
pub fn plan_for_tier(layout: &Layout, tier: RuntimeTier, models: &[String], detected: RuntimeTier, active_model: &str) -> Plan {
    let free = free_space(&layout.runtime);
    let gpu_upgrade = gpu_upgrade_available_for(layout, active_model, detected);
    let note = if gpu_upgrade && tier == RuntimeTier::WindowsCpu {
        RuntimeTier::gpu_upgrade_note()
    } else {
        tier.note()
    };
    let mut plan = Plan {
        supported: false,
        platform: platform_label().into(),
        runtime_tier: tier,
        runtime_tier_note: note.into(),
        gpu_upgrade_available: gpu_upgrade,
        location: layout.runtime.parent().unwrap_or(&layout.runtime).display().to_string(),
        parts: Vec::new(),
        download_bytes: 0,
        needed_bytes: 0,
        free_bytes: free,
        log_path: layout.log.display().to_string(),
    };
    let Some((pins, uv)) = manifest::platform_for_tier(tier) else { return plan };
    plan.supported = true;
    let venv_done = venv_python(&layout.venv()).is_file() && venv_has_packages_for_tier(&layout.venv(), tier);
    plan.parts.push(Part {
        id: "runtime".into(),
        label: "Speech engine (Python and its packages)".into(),
        bytes: uv.size + pins.python_download_bytes + pins.packages_download_bytes,
        done: venv_done,
    });
    let mut remaining_models = 0u64;
    for name in models {
        let m = &manifest::manifest().models[name];
        let done = m.present_in(&layout.models.join(name));
        // What is still to come down (an interrupted download keeps what it already has).
        let remaining = m.bytes().saturating_sub(staged_bytes(&layout.cache, name, m));
        plan.parts.push(Part {
            id: format!("model:{name}"),
            label: if name == BACKUP_MODEL {
                if tier == RuntimeTier::WindowsCpu {
                    format!("Speech model ({name})")
                } else {
                    format!("Backup model for slower computers ({name})")
                }
            } else {
                let shown = manifest::catalog_entry_for_folder(name).map_or(name.as_str(), |(c, _)| c.label.as_str());
                format!("Speech model ({shown})")
            },
            bytes: if done { m.bytes() } else { remaining },
            done,
        });
        if !done {
            remaining_models += remaining;
        }
    }
    plan.download_bytes = plan.parts.iter().filter(|p| !p.done).map(|p| p.bytes).sum();
    // The same sum the run checks before it starts.
    plan.needed_bytes = space_needed(venv_done, pins, uv, remaining_models);
    plan
}

/// What setup would do now for model folders `models` on the detected **Runtime tier** (no network; quick).
pub fn plan(layout: &Layout, models: &[String]) -> Plan {
    let detected = gpu::detect_runtime_tier();
    plan_for_tier(layout, detected, models, detected, "")
}

// ----------------------------------------------------------------------------------- service

/// What the app does around setup: stop the engine before files it may hold are replaced, optionally
/// update engine settings for a tier transition, and start a fresh engine once everything is in place.
pub struct Hooks {
    pub quiesce: Box<dyn Fn() + Send + Sync>,
    /// Start a fresh engine with the current settings: after a finished setup (its Ready completes
    /// setup), and after a run that stopped the engine and then stopped early.
    /// Returns a generation floor (`AppEnv::replace_engine`): setup completes on the first Ready of
    /// an engine installed after the call, so a settings change that overtakes it still finishes setup.
    pub installed: Box<dyn Fn() -> u64 + Send + Sync>,
    /// Optional hook called just before `installed` when setup installs a tier that requires a
    /// matching engine configuration (`WindowsCpu` -> `small.en` + `int8`, `UpgradeToGpu` -> Cohere + `fp16`).
    pub configure_engine: Option<Box<dyn Fn(&str, &str) + Send + Sync>>,
}

type Emit = Box<dyn Fn(&SetupStatus) + Send + Sync>;
/// Reads the engine settings in force now: Settings can switch the model while Wren runs.
pub type EngineReader = Box<dyn Fn() -> EngineSettings + Send + Sync>;

struct Inner {
    layout: Layout,
    engine: EngineReader,
    /// Folder of the Model picker model that sent the user to Setup (a runtime update), kept across
    /// a pause and cleared when setup is done.
    requested: Mutex<Option<String>>,
    /// Active setup mode (normal, on-demand backup model, or CPU->GPU upgrade), kept across a pause
    /// and reset to `Normal` when setup is done.
    mode: Mutex<SetupMode>,
    status: Mutex<SetupStatus>,
    emit: Emit,
    cancel: AtomicBool,
    running: AtomicBool,
    /// This run stopped the engine (to replace files it may hold); a run that then stops early
    /// must start a fresh one so the app never sits on a stopped engine.
    quiesced: AtomicBool,
    /// Generation floor of the last finished run: only engines installed after it count (see `Hooks::installed`).
    awaiting: Mutex<Option<u64>>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

/// Managed state behind the `runtime_setup_*` commands.
#[derive(Clone)]
pub struct Service {
    inner: Arc<Inner>,
}

impl Service {
    pub fn new(layout: Layout, python: &Path, engine: EngineReader, emit: Emit) -> Self {
        let settings = engine();
        let detected = gpu::detect_runtime_tier();
        let effective = effective_tier_for(&layout, &settings.model, None, SetupMode::Normal, detected);
        let models = setup_models_for_tier(&layout, effective, &settings.model, None, SetupMode::Normal);
        let initial = match engine_files_missing_for_tier(python, &layout.models, &settings, effective)
            .or_else(|| unfinished(&layout, &models))
        {
            Some(reason) => SetupStatus::Needed {
                reason,
                plan: plan_for_tier(&layout, effective, &models, detected, &settings.model),
            },
            None => SetupStatus::NotNeeded,
        };
        tracing::info!(needed = !matches!(initial, SetupStatus::NotNeeded), ?effective, ?detected, "speech setup check");
        Self {
            inner: Arc::new(Inner {
                layout,
                engine,
                requested: Mutex::new(None),
                mode: Mutex::new(SetupMode::Normal),
                status: Mutex::new(initial),
                emit,
                cancel: AtomicBool::new(false),
                running: AtomicBool::new(false),
                quiesced: AtomicBool::new(false),
                awaiting: Mutex::new(None),
                worker: Mutex::new(None),
            }),
        }
    }

    pub fn status(&self) -> SetupStatus {
        // Free space changes while the screen is open: refresh the plan of an idle status.
        let mut s = self.inner.status.lock();
        if let SetupStatus::Needed { plan: p, .. } = &mut *s {
            *p = self.inner.plan();
        }
        s.clone()
    }

    pub fn is_running(&self) -> bool {
        self.inner.running.load(Ordering::SeqCst)
    }

    /// Start (or resume, or repair) in the background. `repair` also re-checks files that look present.
    /// `requested` is the Model picker id that sent the user here to update the runtime: setup fetches
    /// it too. A resume without one keeps the earlier request.
    pub fn start(&self, repair: bool, requested: Option<&str>, hooks: Hooks) -> Result<(), String> {
        self.start_with_mode(repair, requested, SetupMode::Normal, hooks)
    }

    /// Download the `small.en` **Backup model** on demand (for when CUDA fails at runtime on a
    /// `WindowsGpu` install that skipped `small.en` at first run), then restart the engine.
    pub fn start_backup_model(&self, hooks: Hooks) -> Result<(), String> {
        self.start_with_mode(false, None, SetupMode::BackupModel, hooks)
    }

    /// Upgrade a `WindowsCpu` install to the `WindowsGpu` runtime + Cohere Transcribe 2 Nano.
    pub fn start_gpu_upgrade(&self, hooks: Hooks) -> Result<(), String> {
        self.start_with_mode(false, None, SetupMode::UpgradeToGpu, hooks)
    }

    pub fn start_with_mode(&self, repair: bool, requested: Option<&str>, mode: SetupMode, hooks: Hooks) -> Result<(), String> {
        let detected = gpu::detect_runtime_tier();
        if !detected.supported() {
            return Err("Automatic speech setup isn't available on this computer.".into());
        }
        if mode == SetupMode::UpgradeToGpu && detected != RuntimeTier::WindowsGpu {
            return Err("No NVIDIA graphics card was detected on this computer.".into());
        }
        if self.inner.running.swap(true, Ordering::SeqCst) {
            return Err("Speech setup is already running.".into());
        }
        if let Err(e) = self.inner.set_request(requested) {
            self.inner.running.store(false, Ordering::SeqCst);
            return Err(e);
        }
        if mode != SetupMode::Normal || repair || requested.is_some() {
            *self.inner.mode.lock() = mode;
        }
        // Written before anything changes; a retry or relaunch then repairs again (see `repair_marker`).
        if repair && let Err(e) = set_repair_pending(&self.inner.layout) {
            self.inner.running.store(false, Ordering::SeqCst);
            return Err(format!("Couldn't start the repair ({e})."));
        }
        let repair = effective_repair(&self.inner.layout, repair);
        self.inner.cancel.store(false, Ordering::SeqCst);
        self.inner.quiesced.store(false, Ordering::SeqCst);
        *self.inner.awaiting.lock() = None;
        if let Some(old) = self.inner.worker.lock().take() {
            let _ = old.join();
        }
        let inner = self.inner.clone();
        let spawned = std::thread::Builder::new().name("wren-setup".into()).spawn(move || {
            let outcome = inner.run(repair, &hooks);
            match outcome {
                Ok(()) => {}
                Err((step, err)) => {
                    let paused = err.downcast_ref::<Cancelled>().is_some();
                    let message = if paused {
                        "Setup is paused. What has downloaded so far is kept, so it carries on from there.".to_string()
                    } else {
                        user_message(&step, &err)
                    };
                    inner.log(&format!("stopped at {step}: {err:#}"));
                    tracing::warn!(%step, paused, error = %format!("{err:#}"), "speech setup stopped");
                    inner.set(SetupStatus::Failed { plan: inner.plan(), step, message, paused });
                    if inner.quiesced.swap(false, Ordering::SeqCst) {
                        // It reports "needs setup" (or runs, if the files it needs are complete).
                        (hooks.installed)();
                    }
                }
            }
            inner.running.store(false, Ordering::SeqCst);
        });
        match spawned {
            Ok(h) => {
                *self.inner.worker.lock() = Some(h);
                Ok(())
            }
            Err(e) => {
                self.inner.running.store(false, Ordering::SeqCst);
                Err(format!("Couldn't start speech setup ({e})."))
            }
        }
    }

    /// Pause: stops the current download or install step; finished parts stay.
    pub fn cancel(&self) {
        self.inner.cancel.store(true, Ordering::SeqCst);
    }

    /// Quit: pause and wait (briefly) for the worker to stop its child process.
    pub fn shutdown(&self, max: Duration) {
        self.cancel();
        let deadline = Instant::now() + max;
        while self.is_running() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Engine status changes: setup is only Done when the real engine says Ready.
    /// `generation` identifies the installed engine that sent it (see `session::app::tagged_status`;
    /// replaced engines' events never get here). While Starting, only an engine installed after the
    /// run handed over counts: the old engine's "shut down" can't fail a repair, and if a settings
    /// change replaces the engine setup started, the replacement's Ready completes setup instead.
    pub fn on_engine_status(&self, generation: u64, engine: &EngineStatus) {
        let mut s = self.inner.status.lock();
        let floor = *self.inner.awaiting.lock();
        if matches!(*s, SetupStatus::Starting { .. }) && !floor.is_some_and(|f| generation > f) {
            return;
        }
        let next = {
            match (&*s, engine) {
                (SetupStatus::Starting { .. }, EngineStatus::Ready { model, device, .. }) => {
                    // The repair (if any) is complete only now: the new engine really works.
                    let _ = std::fs::remove_file(repair_marker(&self.inner.layout));
                    *self.inner.awaiting.lock() = None;
                    *self.inner.requested.lock() = None;
                    *self.inner.mode.lock() = SetupMode::Normal;
                    Some(SetupStatus::Done { model: model.clone(), device: device.clone() })
                }
                (SetupStatus::Starting { plan }, EngineStatus::Failed { reason, .. }) => Some(SetupStatus::Failed {
                    plan: plan.clone(),
                    step: "engine".into(),
                    message: format!("The speech engine didn't start: {reason}"),
                    paused: false,
                }),
                (SetupStatus::Starting { plan }, EngineStatus::NeedsSetup { reason }) => Some(SetupStatus::Failed {
                    plan: plan.clone(),
                    step: "engine".into(),
                    message: reason.clone(),
                    paused: false,
                }),
                (SetupStatus::NotNeeded, EngineStatus::NeedsSetup { reason }) if !self.is_running() => {
                    Some(SetupStatus::Needed { reason: reason.clone(), plan: self.inner.plan() })
                }
                // Files put in place another way (the developer scripts); not while Wren's own setup is unfinished.
                (SetupStatus::Needed { .. }, EngineStatus::Ready { .. }) if unfinished(&self.inner.layout, &self.inner.models()).is_none() => {
                    Some(SetupStatus::NotNeeded)
                }
                _ => None,
            }
        };
        if let Some(n) = next {
            *s = n.clone();
            (self.inner.emit)(&n);
        }
    }
}

// ------------------------------------------------------------------------------------- the run

struct Step {
    id: &'static str,
    label: &'static str,
    weight: f64,
}

struct Progress<'a> {
    inner: &'a Inner,
    plan: Plan,
    steps: Vec<Step>,
    index: usize,
    done_weight: f64,
    total: f64,
    last: Instant,
}

impl<'a> Progress<'a> {
    fn new(inner: &'a Inner, plan: Plan, steps: Vec<Step>) -> Self {
        let total = steps.iter().map(|s| s.weight).sum::<f64>().max(1.0);
        Self { inner, plan, steps, index: 0, done_weight: 0.0, total, last: Instant::now() - EMIT_EVERY }
    }

    /// Move to step `id` (skipping any listed before it).
    fn begin(&mut self, id: &str, detail: &str) {
        while self.index < self.steps.len() && self.steps[self.index].id != id {
            self.done_weight += self.steps[self.index].weight;
            self.index += 1;
        }
        self.inner.log(&format!("step {id}"));
        self.emit(0.0, detail, true);
    }

    fn update(&mut self, step_fraction: f64, detail: &str) {
        self.emit(step_fraction, detail, false);
    }

    fn emit(&mut self, step_fraction: f64, detail: &str, force: bool) {
        if !force && self.last.elapsed() < EMIT_EVERY {
            return;
        }
        self.last = Instant::now();
        let Some(step) = self.steps.get(self.index) else { return };
        let fraction = ((self.done_weight + step.weight * step_fraction.clamp(0.0, 1.0)) / self.total).clamp(0.0, 0.999);
        self.inner.set(SetupStatus::Running {
            plan: self.plan.clone(),
            step: step.id.into(),
            step_label: step.label.into(),
            step_index: self.index as u32 + 1,
            step_count: self.steps.len() as u32,
            fraction,
            detail: detail.into(),
        });
    }
}

type StepError = (String, anyhow::Error);

trait StepContext<T> {
    fn at(self, step: &str) -> Result<T, StepError>;
}
impl<T> StepContext<T> for Result<T> {
    fn at(self, step: &str) -> Result<T, StepError> {
        self.map_err(|e| (step.to_string(), e))
    }
}

/// Picks the active **Runtime tier** for planning or running setup:
/// - `UpgradeToGpu` always targets `WindowsGpu`.
/// - A Model picker update for a GPU-only model (`cohere-nano`, `parakeet-v2`) targets `detected`.
/// - An existing `WindowsCpu` install running `small.en` stays on `WindowsCpu` during normal checks
///   or repairs so adding a GPU later offers an opt-in upgrade instead of a surprise 2.9 GB download.
pub(crate) fn effective_tier_for(
    layout: &Layout,
    active_model: &str,
    requested: Option<&str>,
    mode: SetupMode,
    detected: RuntimeTier,
) -> RuntimeTier {
    if mode == SetupMode::UpgradeToGpu {
        return RuntimeTier::WindowsGpu;
    }
    if requested.is_some_and(needs_platform_packages) {
        return detected;
    }
    if detected == RuntimeTier::WindowsGpu
        && installed_runtime_tier(layout, active_model) == Some(RuntimeTier::WindowsCpu)
        && active_model == BACKUP_MODEL
    {
        return RuntimeTier::WindowsCpu;
    }
    detected
}

impl Inner {
    fn effective_tier(&self) -> (RuntimeTier, RuntimeTier, SetupMode, String) {
        let detected = gpu::detect_runtime_tier();
        let active = (self.engine)().model;
        let requested = self.requested.lock().clone();
        let mode = *self.mode.lock();
        let target = effective_tier_for(&self.layout, &active, requested.as_deref(), mode, detected);
        (target, detected, mode, active)
    }

    /// The model folders this run (or the next) puts in place: see `setup_models_for_tier`.
    fn models(&self) -> Vec<String> {
        let (target, _, mode, active) = self.effective_tier();
        setup_models_for_tier(&self.layout, target, &active, self.requested.lock().as_deref(), mode)
    }

    fn plan(&self) -> Plan {
        let (target, detected, mode, active) = self.effective_tier();
        let models = setup_models_for_tier(&self.layout, target, &active, self.requested.lock().as_deref(), mode);
        plan_for_tier(&self.layout, target, &models, detected, &active)
    }

    /// Records the Model picker model that sent the user to Setup. `None` keeps an earlier request
    /// (a resume after a pause).
    fn set_request(&self, requested: Option<&str>) -> Result<(), String> {
        let Some(id) = requested else { return Ok(()) };
        let (_, pick) =
            manifest::catalog_entry(id).ok_or_else(|| format!("Wren doesn't know the speech model \"{id}\"."))?;
        *self.requested.lock() = Some(pick.model.clone());
        Ok(())
    }

    fn set(&self, s: SetupStatus) {
        let mut cur = self.status.lock();
        *cur = s.clone();
        (self.emit)(&s);
    }

    fn log(&self, line: &str) {
        if let Some(dir) = self.layout.log.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&self.layout.log) {
            let _ = writeln!(f, "{} {line}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
        }
    }

    fn check_cancel(&self) -> Result<()> {
        if self.cancel.load(Ordering::SeqCst) { Err(Cancelled.into()) } else { Ok(()) }
    }

    fn run(&self, repair: bool, hooks: &Hooks) -> Result<(), StepError> {
        let (target_tier, detected, mode, active) = self.effective_tier();
        let (pins, uv) = manifest::platform_for_tier(target_tier)
            .ok_or_else(|| ("check".to_string(), anyhow!("unsupported computer")))?;
        let layout = &self.layout;
        self.log(&format!(
            "--- speech setup (tier: {target_tier:?}, mode: {mode:?}, repair: {repair}, uv {}, python {})",
            manifest::manifest().uv.version,
            manifest::manifest().python
        ));
        // Fixed for the whole run: the list must not change when the new runtime is swapped in.
        let models = setup_models_for_tier(layout, target_tier, &active, self.requested.lock().as_deref(), mode);
        let first_plan = plan_for_tier(layout, target_tier, &models, detected, &active);
        {
            // Show something at once; the import check below can take a few seconds.
            let mut p = Progress::new(self, first_plan.clone(), vec![Step { id: "check", label: "Checking what's already here", weight: 1.0 }]);
            p.begin("check", "");
        }

        // 1. What is already usable?
        cleanup_stale(layout);
        let venv_ok = if mode == SetupMode::BackupModel {
            venv_python(&layout.venv()).is_file()
        } else {
            venv_python(&layout.venv()).is_file() && verify_imports(&venv_python(&layout.venv()), pins, &self.cancel).is_ok()
        };
        self.check_cancel().at("check")?;
        let mut models_needed = Vec::new();
        for name in &models {
            let m = &manifest::manifest().models[name];
            let dir = layout.models.join(name);
            let ok = if repair { model_verified(&dir, m, &self.cancel).at("check")? } else { m.present_in(&dir) };
            if !ok {
                models_needed.push(name.clone());
            }
        }
        self.log(&format!("runtime usable: {venv_ok}; models to fetch: {models_needed:?}"));

        // 2. Steps, weighted by what has to come down.
        // Only what is still to come down: an interrupted download keeps its finished and `.part` files.
        let model_bytes: u64 = models_needed
            .iter()
            .map(|n| {
                let m = &manifest::manifest().models[n];
                m.bytes().saturating_sub(staged_bytes(&layout.cache, n, m))
            })
            .sum();
        let mut steps = vec![Step { id: "check", label: "Checking what's already here", weight: 0.01 }];
        if !venv_ok {
            steps.push(Step { id: "uv", label: "Getting the installer", weight: uv.size as f64 });
            steps.push(Step { id: "python", label: "Installing Python", weight: pins.python_download_bytes as f64 });
            steps.push(Step { id: "packages", label: "Installing the speech engine", weight: pins.packages_download_bytes as f64 });
        }
        if !models_needed.is_empty() {
            steps.push(Step { id: "models", label: "Downloading the speech models", weight: model_bytes as f64 });
        }
        let total: f64 = steps.iter().map(|s| s.weight).sum();
        steps[0].weight = (total * 0.01).max(1.0);
        steps.push(Step { id: "engine", label: "Starting the speech engine", weight: (total * 0.03).max(1.0) });
        let mut progress = Progress::new(self, first_plan, steps);
        progress.begin("check", "");

        // 3. Space, now that we know exactly what is needed.
        let needed = space_needed(venv_ok, pins, uv, model_bytes);
        if needed > 0 {
            if let Some(free) = free_space(&layout.runtime)
                && free < needed
            {
                return Err((
                    "space".into(),
                    anyhow!(
                        "Wren needs about {} free for speech setup, but only {} is free on that drive. Free up some space, then try again.",
                        gb(needed),
                        gb(free)
                    ),
                ));
            }
        }

        // 4. The Python runtime.
        if !venv_ok {
            let client = download::client().at("uv")?;
            progress.begin("uv", &format!("uv {}", manifest::manifest().uv.version));
            let uv_exe = self.fetch_uv(&client, uv, &mut progress).at("uv")?;
            progress.begin("python", &format!("Python {}", manifest::manifest().python));
            self.install_python(&uv_exe).at("python")?;
            progress.begin("packages", "This is the biggest part and can take a while.");
            self.install_packages(&uv_exe, pins, &mut progress).at("packages")?;
            self.check_cancel().at("packages")?;
            self.quiesce(hooks);
            swap_venv(layout).at("packages")?;
            self.log("runtime swapped in");
            // The packages are in the venv now: uv's copy (about the same size again) can go at once.
            self.clean_uv_cache();
        }

        // 5. Models.
        if !models_needed.is_empty() {
            let client = download::client().at("models")?;
            progress.begin("models", "");
            // Progress counts every byte of the models (finished parts included); the step's share
            // of the bar is only what was still to download.
            let full: u64 = models_needed.iter().map(|n| manifest::manifest().models[n].bytes()).sum();
            let already = full.saturating_sub(model_bytes);
            let mut base = 0u64;
            for name in &models_needed {
                let m = &manifest::manifest().models[name];
                let mut on_progress = |done: u64, checking: bool| {
                    let all = base + done;
                    let fetched = all.saturating_sub(already);
                    let fraction = fetched as f64 / model_bytes.max(1) as f64;
                    if checking {
                        // Shown at once (not throttled): the check of a big file takes a while.
                        progress.emit(fraction, &format!("models: {} of {}, checking the download", mb(all), mb(full)), true);
                    } else {
                        progress.update(fraction, &format!("models: {} of {}", mb(all), mb(full)));
                    }
                };
                install_model(&client, &layout.hf_base, name, m, &layout.models, &layout.cache, &self.cancel, &mut on_progress, &|| {
                    self.quiesce(hooks)
                })
                .at("models")?;
                base += m.bytes();
                self.log(&format!("model {name} installed"));
            }
        }

        // 6. Hand over to the engine; Done comes from `on_engine_status`.
        write_runtime_marker(layout, target_tier, pins);
        if let Some(configure) = &hooks.configure_engine {
            if target_tier == RuntimeTier::WindowsCpu && mode != SetupMode::BackupModel {
                // Always persist small.en + int8 so a fresh WindowsCpu profile keeps its tier
                // settings on disk across restarts even when in-memory defaults already matched.
                configure(BACKUP_MODEL, "int8");
            } else if mode == SetupMode::UpgradeToGpu {
                let (model, compute) = EngineSettings::default_model_and_compute();
                configure(model, compute);
            }
        }
        progress.begin("engine", "Loading the model and transcribing a short test clip.");
        let active_after = (self.engine)().model;
        let final_plan = plan_for_tier(layout, target_tier, &models, detected, &active_after);
        self.log("files in place; starting the engine");
        {
            // Under the status lock, so not even the new engine's first event can arrive before we
            // know which engine to wait for.
            let mut st = self.status.lock();
            let floor = (hooks.installed)();
            *self.awaiting.lock() = Some(floor);
            *st = SetupStatus::Starting { plan: final_plan };
            (self.emit)(&st);
        }
        self.clean_cache();
        Ok(())
    }

    fn fetch_uv(&self, client: &reqwest::blocking::Client, uv: &UvBuild, progress: &mut Progress) -> Result<PathBuf> {
        let dir = self.layout.cache.join("uv");
        let exe_name = Path::new(&uv.exe).file_name().unwrap_or_default().to_os_string();
        let ready = dir.join("bin").join(&exe_name);
        // Never run a uv left over from an earlier try: only one unpacked, this run, from the
        // archive just checked against its pinned SHA-256 (a cached archive is re-hashed by `fetch`).
        let _ = std::fs::remove_file(&ready);
        let version_ok = |exe: &Path| -> bool {
            let mut cmd = Command::new(exe);
            cmd.arg("--version");
            hide_window(&mut cmd);
            cmd.output()
                .ok()
                .filter(|o| o.status.success())
                .is_some_and(|o| String::from_utf8_lossy(&o.stdout).contains(&manifest::manifest().uv.version))
        };
        let archive_name = uv.url.rsplit('/').next().unwrap_or("uv-archive");
        let archive = dir.join(archive_name);
        let size = uv.size;
        download::fetch(client, &uv.url, &archive, uv.size, &uv.sha256, &self.cancel, &mut |b, _| {
            progress.update(b as f64 / size as f64, &format!("{} of {}", mb(b), mb(size)))
        })?;
        let unpack = dir.join("unpack");
        match std::fs::remove_dir_all(&unpack) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err).context("cannot clear the previous uv extraction"),
        }
        std::fs::create_dir(&unpack).context("cannot create a fresh uv extraction directory")?;
        extract(&archive, &unpack)?;
        let found = find_file(&unpack, &exe_name).ok_or_else(|| anyhow!("{} was not in the downloaded archive", exe_name.to_string_lossy()))?;
        std::fs::create_dir_all(dir.join("bin"))?;
        let _ = std::fs::remove_file(&ready);
        std::fs::rename(&found, &ready).context("cannot move uv into place")?;
        let _ = std::fs::remove_dir_all(&unpack);
        if !version_ok(&ready) {
            bail!("the downloaded uv does not run on this computer");
        }
        Ok(ready)
    }

    fn uv_command(&self, uv: &Path) -> Command {
        let mut cmd = Command::new(uv);
        // A user's own uv / Python / pip settings must not leak into Wren's private runtime.
        for (key, _) in std::env::vars_os() {
            let k = key.to_string_lossy().to_ascii_uppercase();
            if k.starts_with("UV_") || k.starts_with("PYTHON") || k.starts_with("PIP_") || k == "VIRTUAL_ENV" || k == "CONDA_PREFIX" {
                cmd.env_remove(&key);
            }
        }
        cmd.env("UV_PYTHON_INSTALL_DIR", self.layout.python_dir())
            .env("UV_PYTHON_PREFERENCE", "only-managed")
            .env("UV_CACHE_DIR", self.layout.cache.join("uv-cache"))
            .env("UV_LINK_MODE", "copy") // the venv must not hard-link into a cache that gets deleted
            .env("UV_NO_CONFIG", "1")
            .env("UV_NO_PROGRESS", "1")
            .env("UV_PROJECT_ENVIRONMENT", self.layout.staging())
            .env("NO_COLOR", "1")
            .current_dir(&self.layout.runtime);
        cmd
    }

    fn install_python(&self, uv: &Path) -> Result<()> {
        std::fs::create_dir_all(&self.layout.runtime)?;
        let mut cmd = self.uv_command(uv);
        cmd.args(["python", "install", "--no-bin"]);
        if cfg!(windows) {
            cmd.arg("--no-registry"); // private: never in the registry or on PATH
        }
        cmd.arg(&manifest::manifest().python);
        self.run_tool(cmd, "Installing Python", None)
    }

    fn install_packages(&self, uv: &Path, pins: &PlatformPins, progress: &mut Progress) -> Result<()> {
        let layout = &self.layout;
        // The lock is copied out of the app bundle: uv never writes next to Wren's own files.
        let project_src = if pins.project.is_empty() { layout.sidecar_dir.clone() } else { layout.sidecar_dir.join(&pins.project) };
        let project = layout.cache.join("project");
        std::fs::create_dir_all(&project)?;
        for f in ["pyproject.toml", "uv.lock"] {
            std::fs::copy(project_src.join(f), project.join(f))
                .with_context(|| format!("the bundled {} is missing from {}", f, project_src.display()))?;
        }
        let staging = layout.staging();
        if !(venv_python(&staging).is_file() && python_runs(&venv_python(&staging))) {
            let mut cmd = self.uv_command(uv);
            cmd.args(["venv", "--clear", "--relocatable", "--python"]).arg(&manifest::manifest().python).arg(&staging);
            self.run_tool(cmd, "Creating the speech engine's environment", None)?;
        }
        // uv gives no byte counts, so progress is estimated from what lands on disk.
        let expect = (pins.runtime_disk_bytes * 2) as f64;
        let watch = [layout.cache.join("uv-cache"), staging.clone()];
        let mut cmd = self.uv_command(uv);
        cmd.args(["sync", "--frozen", "--no-dev", "--no-install-project", "--compile-bytecode", "--project"]).arg(&project);
        self.run_tool(
            cmd,
            "Installing the speech engine's packages",
            Some(&mut |_: Duration| {
                let on_disk: u64 = watch.iter().map(|d| dir_size(d)).sum();
                progress.update((on_disk as f64 / expect).min(0.97), &format!("{} on disk so far", mb(on_disk)));
            }),
        )?;
        progress.update(0.98, "Checking the install");
        verify_imports(&venv_python(&staging), pins, &self.cancel).context("the packages installed but the speech engine can't load")
    }

    /// Runs one tool to completion: output appended to the setup log, the last error lines kept for
    /// the message, killed at once on Pause. `tick` runs every half second while it works.
    fn run_tool(&self, mut cmd: Command, what: &str, mut tick: Option<&mut dyn FnMut(Duration)>) -> Result<()> {
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        hide_window(&mut cmd);
        self.log(&format!("run: {cmd:?}"));
        let mut child = cmd.spawn().with_context(|| format!("{what}: cannot start {}", cmd.get_program().to_string_lossy()))?;
        let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
        let mut readers = Vec::new();
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>)]
            .into_iter()
            .flatten()
        {
            let tail = tail.clone();
            let log = self.layout.log.clone();
            readers.push(std::thread::spawn(move || {
                let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&log).ok();
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    if let Some(f) = f.as_mut() {
                        let _ = writeln!(f, "    {line}");
                    }
                    let t = line.trim();
                    if !t.is_empty() {
                        let mut q = tail.lock();
                        q.push_back(t.to_string());
                        if q.len() > 6 {
                            q.pop_front();
                        }
                    }
                }
            }));
        }
        let started = Instant::now();
        let mut last_tick = Instant::now();
        let status = loop {
            if self.cancel.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                for r in readers {
                    let _ = r.join();
                }
                return Err(Cancelled.into());
            }
            if let Some(s) = child.try_wait()? {
                break s;
            }
            if let Some(t) = tick.as_mut()
                && last_tick.elapsed() >= Duration::from_millis(500)
            {
                last_tick = Instant::now();
                t(started.elapsed());
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        for r in readers {
            let _ = r.join();
        }
        if !status.success() {
            let lines: Vec<String> = tail.lock().iter().cloned().collect();
            let detail = lines.iter().rev().find(|l| l.to_ascii_lowercase().contains("error")).cloned().or_else(|| lines.last().cloned());
            bail!("{what} failed ({}){}", status, detail.map(|d| format!(": {}", clip(&d, 300))).unwrap_or_default());
        }
        Ok(())
    }

    fn quiesce(&self, hooks: &Hooks) {
        if !self.quiesced.swap(true, Ordering::SeqCst) {
            (hooks.quiesce)();
        }
    }

    /// Plain file removal (read-only flags cleared): no program from the cache is ever run for it.
    fn clean_uv_cache(&self) {
        let _ = remove_tree(&self.layout.cache.join("uv-cache"));
    }

    /// After success the temporary files (uv, its package cache, staged downloads) go.
    fn clean_cache(&self) {
        if let Err(e) = remove_tree(&self.layout.cache) {
            self.log(&format!("could not remove {} ({e}); it is safe to delete", self.layout.cache.display()));
        }
    }
}

// --------------------------------------------------------------------------- building blocks

/// Leftovers of an interrupted swap. An old venv is removed only when a live one exists; if Wren
/// stopped between the two renames, the old one goes back. A staging venv is kept: uv carries on
/// filling it next time.
pub(crate) fn cleanup_stale(layout: &Layout) {
    let live = layout.venv();
    let Ok(entries) = std::fs::read_dir(&layout.runtime) else { return };
    let mut olds: Vec<PathBuf> =
        entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(".venv.old-")).map(|e| e.path()).collect();
    olds.sort();
    while let Some(old) = olds.pop() {
        if !live.exists() && venv_python(&old).is_file() && std::fs::rename(&old, &live).is_ok() {
            tracing::warn!("restored the previous speech runtime after an interrupted update");
            continue;
        }
        let _ = remove_tree(&old);
    }
}

/// Put the verified staging venv live. The old one is renamed first and only removed once the new
/// one is in place; any failure puts the old one back.
pub(crate) fn swap_venv(layout: &Layout) -> Result<()> {
    let live = layout.venv();
    let staging = layout.staging();
    if !venv_python(&staging).is_file() {
        bail!("the new environment is incomplete");
    }
    let old = layout.runtime.join(format!(".venv.old-{}", chrono::Utc::now().timestamp_millis()));
    if live.exists() {
        retry_rename(&live, &old).context("the old speech engine files are in use (is another copy of Wren running?)")?;
    }
    if let Err(e) = retry_rename(&staging, &live) {
        if old.exists() {
            let _ = std::fs::rename(&old, &live);
        }
        return Err(e.context("cannot move the new speech engine into place"));
    }
    if old.exists() {
        let _ = remove_tree(&old);
    }
    Ok(())
}

fn retry_rename(from: &Path, to: &Path) -> Result<()> {
    let mut last = None;
    for _ in 0..10 {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = Some(e);
                // Antivirus scanners and a just-stopped engine can hold files for a moment.
                std::thread::sleep(Duration::from_millis(300));
            }
        }
    }
    Err(last.map(anyhow::Error::from).unwrap_or_else(|| anyhow!("rename failed")))
}

fn python_runs(python: &Path) -> bool {
    let mut cmd = Command::new(python);
    cmd.args(["-I", "-c", "import sys; print(sys.version_info[:2])"]).stdout(Stdio::null()).stderr(Stdio::null());
    hide_window(&mut cmd);
    cmd.status().is_ok_and(|s| s.success())
}

/// Imports each module named on the command line; a `dist:<name>` argument only checks that the
/// distribution `<name>` is installed (`onnxruntime-gpu` installs a module called `onnxruntime`).
const VERIFY_PY: &str = r#"
import importlib, importlib.metadata, os, sys
from pathlib import Path
if os.name == "nt":
    root = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if root.is_dir():
        for sub in sorted(root.iterdir()):
            b = sub / "bin"
            if b.is_dir():
                os.add_dll_directory(str(b))
                os.environ["PATH"] = str(b) + os.pathsep + os.environ.get("PATH", "")
for name in sys.argv[1:]:
    if name.startswith("dist:"):
        importlib.metadata.distribution(name[5:])
    else:
        importlib.import_module(name)
print("imports ok")
"#;

/// The venv really loads the engine's packages (not just "python.exe exists").
fn verify_imports(python: &Path, pins: &PlatformPins, cancel: &AtomicBool) -> Result<()> {
    let mut cmd = Command::new(python);
    cmd.args(["-I", "-c", VERIFY_PY]).args(&pins.verify_imports).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().to_ascii_uppercase().starts_with("PYTHON") {
            cmd.env_remove(&key);
        }
    }
    cmd.env("PYTHONDONTWRITEBYTECODE", "1");
    hide_window(&mut cmd);
    let mut child = cmd.spawn().with_context(|| format!("cannot run {}", python.display()))?;
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Cancelled.into());
        }
        if let Some(status) = child.try_wait()? {
            if status.success() {
                return Ok(());
            }
            let mut err = String::new();
            if let Some(mut e) = child.stderr.take() {
                let _ = std::io::Read::read_to_string(&mut e, &mut err);
            }
            let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_string();
            bail!("import check failed ({status}){}", if last.is_empty() { String::new() } else { format!(": {}", clip(&last, 200)) });
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            bail!("the import check took too long");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Every pinned file is present with the right size and hash (repair only; reads the whole model).
fn model_verified(dir: &Path, m: &ModelPins, cancel: &AtomicBool) -> Result<bool> {
    for f in &m.files {
        if !download::file_matches(&dir.join(&f.name), f.size, &f.sha256, cancel)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Download (resuming) every file of one model into the cache, verify each, then put the folder
/// in place. Files already verified in a Wren-made folder are reused rather than downloaded again.
#[allow(clippy::too_many_arguments)]
pub(crate) fn install_model(
    client: &reqwest::blocking::Client,
    base: &str,
    name: &str,
    m: &ModelPins,
    models_dir: &Path,
    cache: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64, bool),
    quiesce: &dyn Fn(),
) -> Result<()> {
    let dest = models_dir.join(name);
    let stage = cache.join("models").join(name);
    std::fs::create_dir_all(&stage)?;
    let wren_made = dest.join(REVISION_MARKER).is_file();
    let mut done = 0u64;
    for f in &m.files {
        let staged = stage.join(&f.name);
        let existing = dest.join(&f.name);
        if wren_made && !staged.exists() && download::file_matches(&existing, f.size, &f.sha256, cancel)? {
            std::fs::copy(&existing, &staged).with_context(|| format!("cannot reuse {}", existing.display()))?;
        } else {
            let start = done;
            download::fetch(client, &m.file_url(base, f), &staged, f.size, &f.sha256, cancel, &mut |b, checking| progress(start + b, checking))?;
        }
        done += f.size;
        progress(done, false);
    }
    std::fs::write(stage.join(REVISION_MARKER), format!("{}\n", m.revision))?;
    quiesce();
    std::fs::create_dir_all(models_dir)?;
    if dest.exists() {
        if wren_made {
            remove_tree(&dest).with_context(|| format!("cannot replace {} (is it in use?)", dest.display()))?;
        } else {
            // Not ours: keep it, out of the way.
            let aside = models_dir.join(format!("{name}.user-backup-{}", chrono::Local::now().format("%Y%m%d-%H%M%S")));
            retry_rename(&dest, &aside).with_context(|| format!("cannot move {} aside", dest.display()))?;
            tracing::warn!(from = %dest.display(), to = %aside.display(), "a model folder Wren did not make was moved aside");
        }
    }
    retry_rename(&stage, &dest).with_context(|| format!("cannot move the {name} model into place"))?;
    Ok(())
}

fn write_runtime_marker(layout: &Layout, tier: RuntimeTier, pins: &PlatformPins) {
    let project_src = if pins.project.is_empty() { layout.sidecar_dir.clone() } else { layout.sidecar_dir.join(&pins.project) };
    let lock_sha = download::sha256_file(&project_src.join("uv.lock"), &AtomicBool::new(false)).unwrap_or_default();
    let marker = serde_json::json!({
        "uv": manifest::manifest().uv.version,
        "python": manifest::manifest().python,
        "lockSha256": lock_sha,
        "platform": tier.manifest_platform_key(),
        "tier": tier,
        "app": env!("CARGO_PKG_VERSION"),
        "installedAt": chrono::Utc::now().to_rfc3339(),
    });
    let _ = std::fs::write(layout.runtime.join(RUNTIME_MARKER), serde_json::to_string_pretty(&marker).unwrap_or_default());
}

/// Unpacks with the system `tar` (bsdtar reads .zip on Windows 10+; /usr/bin/tar on macOS), with
/// PowerShell's Expand-Archive as a Windows fallback.
fn extract(archive: &Path, into: &Path) -> Result<()> {
    #[cfg(windows)]
    let tar = std::env::var_os("SystemRoot").map(|r| PathBuf::from(r).join("System32").join("tar.exe")).unwrap_or_else(|| PathBuf::from("tar.exe"));
    #[cfg(not(windows))]
    let tar = PathBuf::from("/usr/bin/tar");
    let mut cmd = Command::new(&tar);
    cmd.arg("-xf").arg(archive).arg("-C").arg(into).stdout(Stdio::null()).stderr(Stdio::null());
    hide_window(&mut cmd);
    if cmd.status().is_ok_and(|s| s.success()) {
        return Ok(());
    }
    #[cfg(windows)]
    {
        let mut ps = Command::new("powershell.exe");
        ps.args(["-NoProfile", "-NonInteractive", "-Command", "Expand-Archive -LiteralPath $env:WREN_ARCHIVE -DestinationPath $env:WREN_UNPACK -Force"])
            .env("WREN_ARCHIVE", archive)
            .env("WREN_UNPACK", into)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_window(&mut ps);
        if ps.status().is_ok_and(|s| s.success()) {
            return Ok(());
        }
    }
    bail!("cannot unpack {}", archive.display())
}

fn find_file(dir: &Path, name: &std::ffi::OsStr) -> Option<PathBuf> {
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        if p.is_dir() {
            if let Some(found) = find_file(&p, name) {
                return Some(found);
            }
        } else if p.file_name() == Some(name) {
            return Some(p);
        }
    }
    None
}

pub(crate) fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push(e.path()),
                Ok(t) if t.is_file() => total += e.metadata().map(|m| m.len()).unwrap_or(0),
                _ => {}
            }
        }
    }
    total
}

/// `remove_dir_all` that also clears read-only flags (uv marks some cache files read-only).
pub(crate) fn remove_tree(path: &Path) -> std::io::Result<()> {
    if !path.exists() {
        return Ok(());
    }
    if std::fs::remove_dir_all(path).is_ok() {
        return Ok(());
    }
    let mut stack = vec![path.to_path_buf()];
    while let Some(d) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&d) {
            for e in entries.flatten() {
                let p = e.path();
                if let Ok(meta) = std::fs::symlink_metadata(&p) {
                    if meta.is_dir() {
                        stack.push(p.clone());
                    }
                    let mut perms = meta.permissions();
                    if perms.readonly() {
                        #[allow(clippy::permissions_set_readonly_false)]
                        perms.set_readonly(false);
                        let _ = std::fs::set_permissions(&p, perms);
                    }
                }
            }
        }
    }
    std::fs::remove_dir_all(path)
}

/// Free bytes on the drive holding `path` (the nearest existing folder above it).
pub fn free_space(path: &Path) -> Option<u64> {
    let mut p = path.to_path_buf();
    while !p.exists() {
        p = p.parent()?.to_path_buf();
    }
    free_space_at(&p)
}

#[cfg(windows)]
fn free_space_at(p: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = p.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut free = 0u64;
    unsafe { GetDiskFreeSpaceExW(windows::core::PCWSTR(wide.as_ptr()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

#[cfg(unix)]
fn free_space_at(p: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(p.as_os_str().as_bytes()).ok()?;
    let mut st = std::mem::MaybeUninit::<libc::statvfs>::zeroed();
    if unsafe { libc::statvfs(c.as_ptr(), st.as_mut_ptr()) } != 0 {
        return None;
    }
    let st = unsafe { st.assume_init() };
    Some(st.f_bavail as u64 * st.f_frsize as u64)
}

#[cfg(not(any(windows, unix)))]
fn free_space_at(_: &Path) -> Option<u64> {
    None
}

fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max { s.to_string() } else { format!("{}…", s.chars().take(max).collect::<String>()) }
}

fn mb(bytes: u64) -> String {
    if bytes >= 1_000_000_000 { format!("{:.2} GB", bytes as f64 / 1e9) } else { format!("{} MB", bytes / 1_000_000) }
}

fn gb(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / 1e9)
}

/// One sentence for the setup screen; the full detail is in the setup log.
fn user_message(step: &str, err: &anyhow::Error) -> String {
    let detail = clip(&format!("{err:#}"), 400);
    match step {
        "space" => detail,
        "uv" => format!("Couldn't download the installer: {detail}"),
        "python" => format!("Couldn't install Python: {detail}"),
        "packages" => format!("Couldn't install the speech engine: {detail}"),
        "models" => format!("Couldn't download the speech models: {detail}"),
        _ => format!("Speech setup stopped: {detail}"),
    }
}

#[cfg(test)]
mod tests;
