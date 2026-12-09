//! Hardware tier detection for first-run speech setup (ADR-0004).
//!
//! On Windows x64, probes `nvcuda.dll` dynamically from System32 (`cuInit(0)` + `cuDeviceGetCount`)
//! so PCs without NVIDIA drivers never crash or show missing-DLL dialogs. Supports deterministic
//! test overrides via `WREN_FORCE_CPU_TIER=1` and `WREN_FORCE_GPU_TIER=1`.

use serde::{Deserialize, Serialize};

/// Env override that forces `RuntimeTier::WindowsCpu` on Windows x64 (tests and QA on GPU PCs).
pub const FORCE_CPU_TIER_ENV: &str = "WREN_FORCE_CPU_TIER";
/// Env override that forces `RuntimeTier::WindowsGpu` on Windows x64 (tests).
pub const FORCE_GPU_TIER_ENV: &str = "WREN_FORCE_GPU_TIER";

/// Which speech runtime Wren installs for this machine (GLOSSARY.md: Runtime tier).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RuntimeTier {
    AppleSilicon,
    WindowsGpu,
    WindowsCpu,
    Unsupported,
}

impl RuntimeTier {
    /// Key under `platforms` in `sidecar/runtime-manifest.json`, or `None` when unsupported.
    pub fn manifest_platform_key(self) -> Option<&'static str> {
        match self {
            Self::AppleSilicon => Some("macos-aarch64"),
            Self::WindowsGpu => Some("windows-x86_64"),
            Self::WindowsCpu => Some("windows-x86_64-cpu"),
            Self::Unsupported => None,
        }
    }

    /// Key under `uv` in `sidecar/runtime-manifest.json`, or `None` when unsupported.
    pub fn uv_platform_key(self) -> Option<&'static str> {
        match self {
            Self::AppleSilicon => Some("macos-aarch64"),
            Self::WindowsGpu | Self::WindowsCpu => Some("windows-x86_64"),
            Self::Unsupported => None,
        }
    }

    /// Key under `catalog[].platforms` in `sidecar/runtime-manifest.json`, or `None` when unsupported.
    pub fn catalog_platform_key(self) -> Option<&'static str> {
        self.uv_platform_key()
    }

    pub fn supported(self) -> bool {
        self != Self::Unsupported
    }

    /// Plain-English summary shown in Setup and Settings.
    pub fn note(self) -> &'static str {
        match self {
            Self::AppleSilicon => {
                "Apple Silicon Mac detected. Wren will install the MLX speech engine and Cohere Transcribe 2 Nano."
            }
            Self::WindowsGpu => {
                "NVIDIA graphics card detected. Wren will install the GPU speech engine and Cohere Transcribe 2 Nano."
            }
            Self::WindowsCpu => {
                "No NVIDIA graphics card detected. Wren will install a smaller CPU speech engine (~600 MB). Dictation runs locally on your processor and is slower than on a graphics card."
            }
            Self::Unsupported => {
                "Automatic speech setup isn't available on this computer. Wren needs Windows on an x64 PC or a Mac with Apple Silicon."
            }
        }
    }

    /// Plain-English notice when a CPU-only Windows install is now running on a PC with an NVIDIA GPU.
    pub fn gpu_upgrade_note() -> &'static str {
        "An NVIDIA graphics card is available on this PC. Upgrade from the CPU engine to the GPU speech engine for faster, more accurate dictation."
    }
}

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
fn is_truthy(val: Option<&str>) -> bool {
    val.is_some_and(|v| {
        let t = v.trim();
        t == "1" || t.eq_ignore_ascii_case("true") || t.eq_ignore_ascii_case("yes")
    })
}

/// Pure env override parser: `Some(false)` forces CPU, `Some(true)` forces GPU, `None` auto-detects.
/// If both are set, `WREN_FORCE_CPU_TIER` wins so CPU testing cannot be accidentally bypassed.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
pub(crate) fn parse_tier_override(force_cpu: Option<&str>, force_gpu: Option<&str>) -> Option<bool> {
    if is_truthy(force_cpu) {
        Some(false)
    } else if is_truthy(force_gpu) {
        Some(true)
    } else {
        None
    }
}

/// Maps a Windows NVIDIA GPU probe result to a `RuntimeTier` for the compiled target OS/arch.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
pub(crate) fn tier_for_target(windows_gpu: bool) -> RuntimeTier {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        RuntimeTier::AppleSilicon
    } else if cfg!(all(windows, target_arch = "x86_64")) {
        if windows_gpu { RuntimeTier::WindowsGpu } else { RuntimeTier::WindowsCpu }
    } else {
        RuntimeTier::Unsupported
    }
}

/// Detects the machine's **Runtime tier**. Fast, non-blocking, and safe without NVIDIA drivers.
pub fn detect_runtime_tier() -> RuntimeTier {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        RuntimeTier::AppleSilicon
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        tier_for_target(windows_has_cuda_gpu())
    }
    #[cfg(not(any(all(windows, target_arch = "x86_64"), all(target_os = "macos", target_arch = "aarch64"))))]
    {
        RuntimeTier::Unsupported
    }
}

/// Pure decision combining env overrides with a hardware probe closure.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
pub(crate) fn resolve_windows_gpu<F: FnOnce() -> bool>(
    force_cpu: Option<&str>,
    force_gpu: Option<&str>,
    probe: F,
) -> bool {
    if let Some(forced) = parse_tier_override(force_cpu, force_gpu) {
        return forced;
    }
    probe()
}

/// True when this Windows x64 PC has a CUDA-capable NVIDIA GPU (or an env override says so).
/// Always false on non-Windows-x64 targets.
pub fn windows_has_cuda_gpu() -> bool {
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        resolve_windows_gpu(
            std::env::var(FORCE_CPU_TIER_ENV).ok().as_deref(),
            std::env::var(FORCE_GPU_TIER_ENV).ok().as_deref(),
            || {
                static HARDWARE_GPU: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
                *HARDWARE_GPU.get_or_init(probe_nvcuda_dll)
            },
        )
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        false
    }
}

/// Dynamically probes `System32\nvcuda.dll` via `LoadLibraryExW`, `cuInit(0)`, and `cuDeviceGetCount`.
/// Returns `false` cleanly if no NVIDIA driver or CUDA-capable device is present.
#[cfg(all(windows, target_arch = "x86_64"))]
fn probe_nvcuda_dll() -> bool {
    use windows::Win32::Foundation::FreeLibrary;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW};
    use windows::core::{s, w};

    type CuInit = unsafe extern "system" fn(u32) -> i32;
    type CuDeviceGetCount = unsafe extern "system" fn(*mut i32) -> i32;

    let Ok(module) = (unsafe { LoadLibraryExW(w!("nvcuda.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) }) else {
        tracing::debug!("nvcuda.dll not present in System32; using WindowsCpu tier");
        return false;
    };

    let has_gpu = unsafe {
        let init_sym = GetProcAddress(module, s!("cuInit"));
        let count_sym = GetProcAddress(module, s!("cuDeviceGetCount"));
        match (init_sym, count_sym) {
            (Some(init_ptr), Some(count_ptr)) => {
                let cu_init: CuInit = std::mem::transmute(init_ptr);
                let cu_device_get_count: CuDeviceGetCount = std::mem::transmute(count_ptr);
                if cu_init(0) != 0 {
                    false
                } else {
                    let mut count: i32 = 0;
                    cu_device_get_count(&mut count) == 0 && count > 0
                }
            }
            _ => false,
        }
    };

    let _ = unsafe { FreeLibrary(module) };
    tracing::info!(has_gpu, "Windows NVIDIA CUDA GPU probe");
    has_gpu
}
