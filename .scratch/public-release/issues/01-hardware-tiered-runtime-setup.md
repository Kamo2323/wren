# Ticket 01: Hardware-tiered runtime setup

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decisions 1, 2; ADR-0004)
**Blocked by:** none

## Goal

Detect the machine's **Runtime tier** (`Apple Silicon`, `Windows GPU`, or `Windows CPU`) before first-run speech setup downloads anything, so each platform downloads only what its hardware can run.

## Scope

1. **Windows NVIDIA GPU detection (Rust):**
   - Add a fast, non-blocking check in `src-tauri/src/runtime_setup/` (e.g. probing `nvcuda.dll` + `cuInit`/`cuDeviceGetCount` or DXGI NVIDIA vendor ID `0x10DE` + `nvcuda.dll` presence) that returns whether this Windows x64 machine has a CUDA-capable NVIDIA GPU.
   - Allow an env override (for example `WREN_FORCE_CPU_TIER=1`) for deterministic testing on GPU machines without touching the real runtime.
2. **Runtime tiers and manifest (`sidecar/runtime-manifest.json`, `sidecar/cpu/`, `src-tauri/src/runtime_setup/`):**
   - `macos-aarch64` (`Apple Silicon`): drop `small.en` from the initial `models` list so first-run downloads MLX packages + Cohere Transcribe 2 Nano only (~930 MB instead of ~1.4 GB).
   - `windows-x86_64` with NVIDIA GPU (`Windows GPU`): drop `small.en` from initial `models` so first-run downloads CUDA runtime + Cohere Transcribe 2 Nano only (~2.9 GB instead of ~3.4 GB).
   - `windows-x86_64` without NVIDIA GPU (`Windows CPU`): add a lightweight CPU-only sidecar project (`sidecar/cpu/pyproject.toml` + frozen `uv.lock` with `faster-whisper`, `ctranslate2`, `numpy`, and no `onnxruntime-gpu` or `nvidia-*-cu12` wheels), bundle it in `tauri.conf.json` resources, and pair it with `small.en` (~600 MB total).
   - Expose the detected **Runtime tier** (`appleSilicon` | `windowsGpu` | `windowsCpu` | `unsupported`) and a plain-English summary in `SetupPlan` (and `src/lib/types.ts`).
3. **Runtime fallback & upgrade paths:**
   - When `Windows CPU` is selected at first install, set `engine.model = "small.en"` and `engine.compute_type = "int8"` cleanly so startup never attempts CUDA or shows a scary failure.
   - If a `Windows GPU` machine fails CUDA initialization at runtime and `small.en` is not yet on disk, report a clear structured error/status so the UI can offer a one-click download of the 486 MB **Backup model** (`small.en`) on demand.
   - If a `Windows CPU` install later launches on a machine with an NVIDIA GPU detected, expose a flag (`gpuUpgradeAvailable: bool`) so `Settings -> Speech engine` can offer to upgrade to the `Windows GPU` runtime.
   - Keep existing `v0.1.x` installs working untouched (do not break `adopt_installed_prior_default` or `Model picker` checks).
4. **Update developer scripts and consistency tests:**
   - Keep `scripts/setup-runtime.ps1`, `scripts/setup-runtime.sh`, and `scripts/unit-tests.mjs` in sync with `sidecar/runtime-manifest.json`.

## Acceptance criteria

- `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes with new unit tests covering all three **Runtime tier** plans, `WREN_FORCE_CPU_TIER`, on-demand backup download, and `gpuUpgradeAvailable`.
- `sidecar/cpu/uv.lock` resolves cleanly and imports `faster_whisper` + `ctranslate2` without CUDA wheels.
- `node scripts/unit-tests.mjs` passes.
- Zero new Clippy warnings in touched files.

## Answer

Implemented and merged into `feat/v0.2.0-public-release` (`20fc57c`, merged at `8e34ac5`):
- Windows NVIDIA GPU probe in `src-tauri/src/runtime_setup/gpu.rs` with `WREN_FORCE_CPU_TIER` / `WREN_FORCE_GPU_TIER` overrides.
- `RuntimeTier` (`appleSilicon`, `windowsGpu`, `windowsCpu`, `unsupported`), `sidecar/cpu/pyproject.toml` + frozen `sidecar/cpu/uv.lock`, trimmed `AppleSilicon` and `WindowsGpu` initial model lists, on-demand backup model installation, and `gpuUpgradeAvailable` upgrade path.
- Combined verification on `8e34ac5`: `cargo test --lib` `599 passed; 0 failed; 18 ignored`, `tsc --noEmit` exit `0`, `npm run build` exit `0`, `node scripts/unit-tests.mjs` exit `0`, `node scripts/check-pages.mjs` exit `0`.

## Comments
