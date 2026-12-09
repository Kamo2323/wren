//! The pinned speech runtime (`sidecar/runtime-manifest.json`, compiled in): which uv build to fetch,
//! which Python, which lock file folder, and every model file with its size and SHA-256.

use super::gpu::{self, RuntimeTier};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::OnceLock;

const MANIFEST_JSON: &str = include_str!("../../../sidecar/runtime-manifest.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub python: String,
    pub uv: UvPins,
    pub platforms: BTreeMap<String, PlatformPins>,
    pub models: BTreeMap<String, ModelPins>,
    /// The Model picker's rows, in the order Settings shows them.
    pub catalog: Vec<CatalogModel>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UvPins {
    pub version: String,
    #[serde(flatten)]
    pub builds: BTreeMap<String, UvBuild>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UvBuild {
    pub url: String,
    pub sha256: String,
    pub size: u64,
    /// File name of the uv executable inside the archive (found wherever the archive puts it).
    pub exe: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformPins {
    /// Folder under the sidecar dir holding this platform's `pyproject.toml` + `uv.lock` ("" = the sidecar dir).
    pub project: String,
    /// Modules the finished venv must import (proves the packages really installed). A `dist:<name>`
    /// entry only needs the installed distribution `<name>` (for packages with no module of that name,
    /// such as `onnxruntime-gpu`, which installs as `onnxruntime`).
    pub verify_imports: Vec<String>,
    /// Estimates, for the size shown before setup starts.
    pub python_download_bytes: u64,
    pub packages_download_bytes: u64,
    pub runtime_disk_bytes: u64,
    /// Model folders this platform installs on first run.
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModelPins {
    pub repo: String,
    pub revision: String,
    /// At least one of these must exist for the folder to count as a model.
    pub required: Vec<String>,
    pub files: Vec<ModelFile>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFile {
    /// File name inside the local model folder (always flat).
    pub name: String,
    pub size: u64,
    pub sha256: String,
    /// Path inside the Hugging Face repo when it differs from `name` (for example
    /// `onnx/encoder_model_fp16.onnx`). The file still lands flat, as `name`.
    #[serde(default)]
    pub remote_path: Option<String>,
    /// A file hosted in another repo than its model (both set, or neither): lets one file, such as
    /// Wren's own decoder, come from a different repo and revision.
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub revision: Option<String>,
}

/// One Model picker row: a friendly name and, per platform, the model folder and its compute type.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModel {
    /// Stable id the UI sends back: `cohere-nano`, `parakeet-v2` or `whisper-turbo`.
    pub id: String,
    pub label: String,
    /// One line on the trade-off.
    pub description: String,
    /// True when the model needs the platform packages added in v0.1.20 (`onnxruntime-gpu` on
    /// Windows, `parakeet-mlx` on the Mac). A venv built before then must be updated through Setup.
    pub requires_platform_packages: bool,
    pub platforms: BTreeMap<String, CatalogPlatform>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPlatform {
    /// Model folder name, a key of `models`.
    pub model: String,
    /// The `engine.computeType` that goes with it.
    pub compute_type: String,
}

impl ModelPins {
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }

    /// Download URL of one file at its pinned revision (`base` is `https://huggingface.co` outside
    /// tests). A file may name its own repo and revision, and its own path inside the repo.
    pub fn file_url(&self, base: &str, file: &ModelFile) -> String {
        let repo = file.repo.as_deref().unwrap_or(&self.repo);
        let revision = file.revision.as_deref().unwrap_or(&self.revision);
        let path = file.remote_path.as_deref().unwrap_or(&file.name);
        format!("{}/{}/resolve/{}/{}", base.trim_end_matches('/'), repo, revision, path)
    }

    /// A folder counts as this model when a required file is there (the sidecar's own test).
    pub fn present_in(&self, dir: &Path) -> bool {
        self.required.iter().any(|f| dir.join(f).is_file())
    }
}

/// Folder of the Backup model: the small CPU model every platform keeps. It is never a Model picker row.
pub const BACKUP_MODEL: &str = "small.en";

/// The compiled-in manifest. It is checked by tests, so a parse failure here is a build mistake.
pub fn manifest() -> &'static Manifest {
    static M: OnceLock<Manifest> = OnceLock::new();
    M.get_or_init(|| serde_json::from_str(MANIFEST_JSON).expect("sidecar/runtime-manifest.json is valid"))
}

/// Key of this build's platform in the manifest, or `None` where in-app setup is not offered.
pub fn platform_key() -> Option<&'static str> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Some("windows-x86_64")
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("macos-aarch64")
    } else {
        None
    }
}

/// The Model picker row with this id, and its entry for this platform.
pub fn catalog_entry(id: &str) -> Option<(&'static CatalogModel, &'static CatalogPlatform)> {
    let key = platform_key()?;
    let entry = manifest().catalog.iter().find(|c| c.id == id)?;
    Some((entry, entry.platforms.get(key)?))
}

/// The Model picker row whose model folder on this platform is `folder`.
pub fn catalog_entry_for_folder(folder: &str) -> Option<(&'static CatalogModel, &'static CatalogPlatform)> {
    let key = platform_key()?;
    manifest().catalog.iter().find_map(|c| c.platforms.get(key).filter(|p| p.model == folder).map(|p| (c, p)))
}

/// Pins for a specific **Runtime tier** (`None` = unsupported).
pub fn platform_for_tier(tier: RuntimeTier) -> Option<(&'static PlatformPins, &'static UvBuild)> {
    let p_key = tier.manifest_platform_key()?;
    let uv_key = tier.uv_platform_key()?;
    let m = manifest();
    Some((m.platforms.get(p_key)?, m.uv.builds.get(uv_key)?))
}

/// This platform's pins for the detected **Runtime tier** (`None` = unsupported here).
pub fn platform() -> Option<(&'static PlatformPins, &'static UvBuild)> {
    platform_for_tier(gpu::detect_runtime_tier())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn is_hex64(s: &str) -> bool {
        s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    }

    /// Checks one pinned model: full commit, required files downloaded, flat local names, valid
    /// hashes, and nested repo paths that land under their flat name.
    fn check_model(m: &Manifest, name: &str) {
        let model = m.models.get(name).unwrap_or_else(|| panic!("model {name}"));
        assert_eq!(model.revision.len(), 40, "{name} pins a full commit");
        assert!(model.required.iter().all(|r| model.files.iter().any(|f| &f.name == r)), "{name} required files are downloaded");
        for f in &model.files {
            assert!(is_hex64(&f.sha256) && f.size > 0, "{name}/{}", f.name);
            assert!(!f.name.contains('/') && !f.name.contains('\\') && !f.name.starts_with('.'), "flat file names only");
            if let Some(remote) = &f.remote_path {
                assert!(!remote.starts_with('/') && !remote.contains('\\') && !remote.split('/').any(|p| p == ".." || p.is_empty()), "{remote}");
                assert_eq!(remote.rsplit('/').next(), Some(f.name.as_str()), "{remote} lands as {}", f.name);
            }
            assert_eq!(f.repo.is_some(), f.revision.is_some(), "{name}/{}: a file from another repo pins both", f.name);
            if let Some(rev) = &f.revision {
                assert_eq!(rev.len(), 40, "{name}/{} pins a full commit", f.name);
            }
        }
    }

    #[test]
    fn manifest_is_complete_and_consistent() {
        let m = manifest();
        assert_eq!(m.version, 1);
        assert_eq!(m.python, "3.12");
        for key in ["windows-x86_64", "macos-aarch64"] {
            let p = m.platforms.get(key).unwrap_or_else(|| panic!("platform {key}"));
            let uv = m.uv.builds.get(key).unwrap_or_else(|| panic!("uv build {key}"));
            assert!(uv.url.starts_with("https://github.com/astral-sh/uv/releases/download/"), "{}", uv.url);
            assert!(uv.url.contains(&m.uv.version), "uv url pins the version: {}", uv.url);
            assert!(is_hex64(&uv.sha256) && uv.size > 1_000_000);
            assert!(!p.verify_imports.is_empty() && p.models.len() == 1);
            for name in &p.models {
                check_model(m, name);
            }
        }
        let cpu = m.platforms.get("windows-x86_64-cpu").expect("platform windows-x86_64-cpu");
        assert_eq!(cpu.project, "cpu");
        assert!(!cpu.verify_imports.is_empty() && cpu.models == ["small.en"]);
        assert!(
            !cpu.verify_imports.iter().any(|i| i.contains("onnxruntime-gpu") || i.contains("nvidia")),
            "CPU tier must never require CUDA packages: {:?}",
            cpu.verify_imports
        );
        for name in m.models.keys() {
            check_model(m, name);
        }
    }

    #[test]
    fn first_run_setup_fetches_hardware_tiered_models_only() {
        let m = manifest();
        assert_eq!(m.platforms["windows-x86_64"].models, ["cohere-transcribe-2.0-nano"]);
        assert_eq!(m.platforms["windows-x86_64-cpu"].models, ["small.en"]);
        assert_eq!(m.platforms["macos-aarch64"].models, ["cohere-transcribe-2.0-nano-8bit"]);
        // Every tier has pins and a uv build.
        assert!(platform_for_tier(RuntimeTier::AppleSilicon).is_some());
        assert!(platform_for_tier(RuntimeTier::WindowsGpu).is_some());
        assert!(platform_for_tier(RuntimeTier::WindowsCpu).is_some());
        assert!(platform_for_tier(RuntimeTier::Unsupported).is_none());
    }

    #[test]
    fn the_windows_venv_must_hold_the_gpu_onnx_runtime() {
        let imports = &manifest().platforms["windows-x86_64"].verify_imports;
        for dist in ["dist:onnxruntime-gpu", "dist:nvidia-cuda-runtime-cu12"] {
            assert!(imports.iter().any(|i| i == dist), "{dist} in {imports:?}");
        }
    }

    #[test]
    fn the_picker_lists_three_models_with_their_compute_types_on_both_platforms() {
        let m = manifest();
        let rows: Vec<_> = m.catalog.iter().map(|c| (c.id.as_str(), c.label.as_str())).collect();
        assert_eq!(
            rows,
            [("cohere-nano", "Cohere Transcribe 2 Nano"), ("parakeet-v2", "Parakeet TDT v2"), ("whisper-turbo", "Whisper Large v3 Turbo")]
        );
        let expected = [
            ("cohere-nano", "windows-x86_64", "cohere-transcribe-2.0-nano", "fp16"),
            ("cohere-nano", "macos-aarch64", "cohere-transcribe-2.0-nano-8bit", "q8"),
            ("parakeet-v2", "windows-x86_64", "parakeet-tdt-v2", "fp16"),
            ("parakeet-v2", "macos-aarch64", "parakeet-tdt-v2-q8", "q8"),
            ("whisper-turbo", "windows-x86_64", "large-v3-turbo", "int8_float16"),
            ("whisper-turbo", "macos-aarch64", "large-v3-turbo-q4", "q4"),
        ];
        for (id, platform, folder, compute) in expected {
            let entry = m.catalog.iter().find(|c| c.id == id).unwrap();
            let p = &entry.platforms[platform];
            assert_eq!((p.model.as_str(), p.compute_type.as_str()), (folder, compute), "{id} on {platform}");
            check_model(m, folder);
        }
        for c in &m.catalog {
            assert_eq!(c.platforms.len(), 2, "{} on both platforms", c.id);
            assert!(!c.description.is_empty() && c.description.len() < 80, "{}: one short line", c.id);
        }
        let needs: Vec<_> = m.catalog.iter().filter(|c| c.requires_platform_packages).map(|c| c.id.as_str()).collect();
        assert_eq!(needs, ["cohere-nano", "parakeet-v2"], "old Whisper runs on a pre-v0.1.20 venv");
    }

    #[test]
    fn nested_repo_files_land_flat() {
        let m = &manifest().models["cohere-transcribe-2.0-nano"];
        let enc = m.files.iter().find(|f| f.name == "encoder_model_fp16.onnx_data").unwrap();
        assert_eq!(enc.remote_path.as_deref(), Some("onnx/encoder_model_fp16.onnx_data"));
        assert_eq!(
            m.file_url("https://huggingface.co", enc),
            "https://huggingface.co/Masterx/cohere-transcribe-2.0-nano-ONNX/resolve/631c0c4e359270fa367d66941638e028265efdc4/onnx/encoder_model_fp16.onnx_data"
        );
        let names: Vec<_> = m.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "config.json",
                "tokenizer.json",
                "encoder_model_fp16.onnx",
                "encoder_model_fp16.onnx_data",
                "decoder_static_fp16.onnx",
                "decoder_static_fp16.onnx_data"
            ]
        );
    }

    #[test]
    fn windows_cohere_uses_wrens_static_decoder() {
        let m = &manifest().models["cohere-transcribe-2.0-nano"];
        assert_eq!(m.required, ["decoder_static_fp16.onnx_data"], "installs with the slow decoder must re-fetch");
        let dec = m.files.iter().find(|f| f.name == "decoder_static_fp16.onnx_data").unwrap();
        assert_eq!(
            m.file_url("https://huggingface.co", dec),
            "https://huggingface.co/Kamo23/cohere-transcribe-2.0-nano-wren-onnx/resolve/6921adc6fb75f31880f7eacfd3ce5060b70bfa72/decoder_static_fp16.onnx_data"
        );
    }

    #[test]
    fn a_file_can_come_from_another_repo_and_revision() {
        let m = ModelPins {
            repo: "org/model".into(),
            revision: "a".repeat(40),
            required: vec!["x.onnx".into()],
            files: vec![ModelFile {
                name: "x.onnx".into(),
                size: 1,
                sha256: "0".repeat(64),
                remote_path: Some("onnx/x.onnx".into()),
                repo: Some("me/decoder".into()),
                revision: Some("b".repeat(40)),
            }],
        };
        assert_eq!(m.file_url("http://h/", &m.files[0]), format!("http://h/me/decoder/resolve/{}/onnx/x.onnx", "b".repeat(40)));
    }

    #[test]
    fn this_platform_has_pins_where_setup_is_offered() {
        if cfg!(any(all(windows, target_arch = "x86_64"), all(target_os = "macos", target_arch = "aarch64"))) {
            assert!(platform().is_some());
        }
    }

    #[test]
    fn default_engine_models_are_pinned_for_this_platform() {
        let Some(key) = platform_key() else { return };
        let p = &manifest().platforms[key];
        let d = crate::settings::EngineSettings::default();
        assert_eq!(p.models[0], d.model, "the main model is the default engine model");
        assert!(manifest().models.contains_key(&d.cpu_fallback_model), "the processor fallback is pinned in the manifest");
        let (entry, pick) = catalog_entry_for_folder(&d.model).expect("the default is a picker model");
        assert_eq!((entry.id.as_str(), pick.compute_type.as_str()), ("cohere-nano", d.compute_type.as_str()));
        assert_eq!(catalog_entry("cohere-nano").map(|(c, _)| c.id.as_str()), Some("cohere-nano"));
        assert!(catalog_entry("nope").is_none() && catalog_entry_for_folder("small.en").is_none());
    }

    #[test]
    fn file_urls_use_the_pinned_revision() {
        let m = &manifest().models["small.en"];
        let f = m.files.iter().find(|f| f.name == "model.bin").unwrap();
        assert_eq!(
            m.file_url("https://huggingface.co/", f),
            "https://huggingface.co/Systran/faster-whisper-small.en/resolve/d1d751a5f8271d482d14ca55d9e2deeebbae577f/model.bin"
        );
    }
}
