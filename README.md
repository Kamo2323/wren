# Wren

Wren is a free, open-source dictation and meeting transcription app for Windows and macOS. Hold a shortcut, speak, let go, and Wren types where your cursor is. Speech recognition runs locally on your computer: no account, no subscription, and no audio sent to the cloud.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/home-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/home-light-1200x800.png">
  <img alt="Wren Home screen showing today's dictation stats, daily word chart, recent meetings, and recent dictations" src="docs/screenshots/readme/home-dark-1200x800.png">
</picture>

## Download

Grab the latest release from [GitHub Releases](https://github.com/Kamo2323/wren/releases/latest):

- **Windows (x64):** `Wren_X.Y.Z_x64-setup.exe`
- **macOS (Apple Silicon, 14.2+):** `Wren_X.Y.Z_aarch64.dmg` (or `.app.tar.gz`)

The installer is about 10 MB. On first launch, Wren's **Welcome guide** walks you through your name, shortcut, permissions, and microphone while downloading the local speech engine in the background.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/welcome-start-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/welcome-start-light-1200x800.png">
  <img alt="Wren Welcome guide first-run screen" src="docs/screenshots/readme/welcome-start-dark-1200x800.png">
</picture>

### First launch on Windows and macOS

Wren releases are not signed with paid Authenticode or Apple Developer ID certificates yet. Your OS will show a one-time warning the first time you open a freshly downloaded build:

- **Windows (SmartScreen):** Click **More info**, then click **Run anyway**.
- **macOS (Gatekeeper):** Drag `Wren.app` to `Applications`. Right-click `Wren.app` and choose **Open** (or open **System Settings -> Privacy & Security** and click **Open Anyway**). If macOS still blocks the download quarantine attribute, run `xattr -dr com.apple.quarantine /Applications/Wren.app` once in Terminal.

On macOS, the Welcome guide also asks for **Microphone** and **Accessibility** access so Wren can hear your voice, watch your shortcut, and paste into other apps. Official macOS releases use a stable self-signed certificate so your permissions stay intact across in-app updates.

## Hardware and language support

Wren detects your hardware on first launch and downloads only what your machine can run:

| Platform | Local speech engine | One-time download | Notes |
| --- | --- | --- | --- |
| **macOS Apple Silicon** (M1/M2/M3/M4, macOS 14.2+) | Cohere Transcribe 2 Nano on MLX | ~950 MB | Runs fast on Apple Silicon unified memory |
| **Windows x64 with NVIDIA GPU** (CUDA) | Cohere Transcribe 2 Nano on CUDA | ~2.9 GB | Recommended Windows experience |
| **Windows x64 without NVIDIA GPU** (CPU) | Whisper `small.en` on CPU | ~600 MB | Works fully offline; slower than a GPU. Upgrade to GPU anytime in Settings if your hardware changes |

- **Unsupported hardware:** Intel Macs and Windows on ARM are not supported by the automatic speech installer yet.
- **Language:** English first.

## What Wren does

### Dictation everywhere

| Action | Result |
| --- | --- |
| **Hold your shortcut**, speak, let go | Records while held, then pastes where your cursor is |
| **Double-tap your shortcut** | Hands-free mode: keeps recording with no keys held |
| **Tap once** while hands-free | Stops recording and pastes |
| Quick single tap (under 0.4 s) | Ignored, so stray taps never record or paste |

- **Customizable shortcut:** Defaults to **Left Ctrl + Left Win** on Windows and **fn + Left Control** on macOS. Change it during the Welcome guide or in **Settings -> Dictation** to a single modifier (`Right Alt`, `Right Ctrl`, `Right Option`, `Right Command`, `Fn`) or a two-modifier combination. Wren passes other shortcuts through without swallowing keys.
- **Learns your vocabulary:** Fix a misspelled word right after Wren pastes it and Wren remembers the spelling next time (with a one-click Undo toast). Add custom words and replacements anytime in **Dictionary**.
- **Model picker:** Switch between **Cohere Transcribe 2 Nano**, **Parakeet TDT v2**, and **Whisper Large v3 Turbo** in **Settings -> Speech engine**.

### Meetings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/meetings-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/meetings-light-1200x800.png">
  <img alt="Wren Meetings page listing recorded calls with summaries and status" src="docs/screenshots/readme/meetings-dark-1200x800.png">
</picture>

Click **Start meeting notes** to transcribe both sides of a call locally alongside your own notes.

- Works with Zoom, Google Meet, Slack, Discord, Microsoft Teams, and browser calls using system audio capture (excluding Wren's own audio).
- When Microsoft Teams is active, **Smart** mode captures Teams directly and picks up participant names as speaker labels. A one-click switch lets you jump to **All system audio** mid-meeting if Teams sits idle during another call.

### Settings and optional AI

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/settings-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/settings-light-1200x800.png">
  <img alt="Wren Settings page showing General and Microphone options" src="docs/screenshots/readme/settings-dark-1200x800.png">
</picture>

- **100% local by default:** No API key is asked for during setup. Every dictation, meeting transcript, dictionary rule, and stat stays on your device.
- **Optional Claude features:** In **Settings -> AI features**, you can optionally add your own Anthropic API key to turn on AI dictation cleanup or enhanced meeting notes. Only text is sent to Anthropic, never audio, and only when you turn those switches on.

## Privacy and where data lives

- Audio recordings and dictation history are deleted automatically after 3 days; only anonymous daily word/time totals behind **Stats** are kept.
- Logs record timings and errors only, never what you say.
- All downloaded speech runtimes and models are pinned and SHA-256 verified against [`sidecar/runtime-manifest.json`](sidecar/runtime-manifest.json).

| Data | Windows | macOS |
| --- | --- | --- |
| App binary | `%LOCALAPPDATA%\Programs\Wren\` | `/Applications/Wren.app` |
| Settings | `%APPDATA%\Wren\settings.json` | `~/Library/Application Support/Wren/settings.json` |
| Database, audio, runtime, models, logs | `%LOCALAPPDATA%\Wren\` | `~/Library/Application Support/Wren/` |

## Updating and uninstalling

Wren checks GitHub Releases silently on start-up and every hour. When a new version is out, an **Update** button appears in the sidebar and **Settings -> History & Updates**. Every update package is verified against Wren's built-in Ed25519 public key before installing.

- **Uninstall on Windows:** Open **Settings -> Apps -> Installed apps -> Wren -> Uninstall** (or run `%LOCALAPPDATA%\Programs\Wren\uninstall.exe`). The "delete application data" checkbox clears WebView2's cache (`%LOCALAPPDATA%\io.github.kamo2323.wren`). Delete `%APPDATA%\Wren` and `%LOCALAPPDATA%\Wren` manually if you also want to remove your history, dictionary, settings, and downloaded models.
- **Uninstall on macOS:** Move `/Applications/Wren.app` to Trash. Delete `~/Library/Application Support/Wren` if you also want to remove your settings, history, and downloaded models.

## Developing

Wren is built with **Tauri 2** (Rust + React/TypeScript) and a local Python speech sidecar managed with `uv`. Architecture docs live in [`docs/design/SPEC.md`](docs/design/SPEC.md), [`GLOSSARY.md`](GLOSSARY.md), and [`docs/adr/`](docs/adr/). See [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

### Prerequisites

- Node.js 20+ and npm
- Rust stable toolchain (edition 2024)
- `uv` (for Python sidecar tests and local runtime builds)
- Platform Tauri 2 build tools (MSVC + WebView2 on Windows; Xcode Command Line Tools on macOS)

### Common commands

```bash
# Install JS dependencies
npm install

# Run the desktop app in dev mode
npx tauri dev

# Frontend typecheck, production build, unit tests, and browser page checks
npx tsc --noEmit
npm run build
node scripts/unit-tests.mjs
node scripts/check-pages.mjs

# Rust library tests
cargo test --manifest-path src-tauri/Cargo.toml --lib

# Python sidecar tests (use sidecar/cpu or sidecar/macos depending on platform)
uv run --project sidecar pytest sidecar/tests
```

### Screenshots and visual checks

```bash
# Build and capture every page (Mac layout, dark and light, 1200x800 and 960x640)
npm run shots

# Windows layout or specific pages
npm run shots -- --windows --pages home,welcome-start,settings
```

Screenshots render in browser mock mode (`?mock=c2`) into `.screens/` (git-ignored). Run `node scripts/shots.mjs --help` for all options, including `--compare` pixel diffs and the shared-parts gallery (`?mock=c2&gallery`).

### Building installers and releases

- **Windows local installer:** `powershell -ExecutionPolicy Bypass -File scripts\release.ps1` (also verifies `node scripts/nsis-template.mjs --check`).
- **GitHub Releases CI:** Pushing to `main` triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), building Windows and Apple Silicon releases, signing updater manifests, and publishing `latest.json`. See [`docs/RELEASING.md`](docs/RELEASING.md) for signing and fork update configuration (`WREN_UPDATE_REPO`, `WREN_UPDATE_PUBKEY`).

## License

MIT. See [LICENSE](LICENSE).
