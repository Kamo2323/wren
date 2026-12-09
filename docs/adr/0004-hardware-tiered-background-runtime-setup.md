# Hardware-tiered background runtime setup instead of bundled installers

Status: accepted

Wren continues to ship a small (~10 MB) platform installer and downloads its Python sidecar and **Speech model** on first launch, rather than bundling multi-gigabyte runtimes into the installer or rewriting the sidecar in native Rust/C++. Before downloading, Wren detects the machine's **Runtime tier** (`Apple Silicon`, `Windows GPU`, or `Windows CPU`) so each user downloads only what their hardware can run, and starts the download in the background while the user completes the **Welcome guide**.

**Considered options.**

- **Bundle the Python environment (or models) inside the installer.** Removes or shrinks the first-run download, but bloats the macOS DMG to ~400 MB+ and the Windows installer to ~1.5 to 3 GB, slows every auto-update even when only the UI changes, and forces CPU-only Windows PCs to download CUDA libraries they cannot use.
- **Rewrite the sidecar in native Rust/C++ (`ort`, `whisper.cpp`, CoreML).** Eliminates Python and `uv`, but revisits ADR-0002's Python-owned Cohere decode loop and logit-level **Dictionary biasing**, and delays public release by weeks.

**Consequences.**

- Apple Silicon Macs skip the 486 MB `small.en` **Backup model** (~930 MB total instead of ~1.4 GB).
- Windows PCs with an NVIDIA GPU skip `small.en` at first install (~2.9 GB instead of ~3.4 GB) and only offer to download it on demand if CUDA fails at runtime.
- Windows PCs without an NVIDIA GPU install a lightweight CPU-only venv plus `small.en` (~600 MB instead of ~3.4 GB) and tell the user upfront that CPU mode is slower than a graphics card.
- Fast connections finish most or all of the download while the user sets their name, **Dictation shortcut**, permissions, and microphone, so the progress step is skipped automatically when ready.
