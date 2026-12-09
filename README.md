<p align="center">
  <img src="public/wren.svg" width="96" height="96" alt="Wren">
</p>

<h1 align="center">Wren</h1>

<p align="center">
  Free, open-source dictation and meeting transcription for Mac and Windows. Speech recognition runs locally on your own computer.
</p>

<p align="center">
  <a href="https://github.com/Kamo2323/wren/releases/latest"><b>Download for Mac</b></a> (Apple Silicon, <code>.dmg</code>)
  &nbsp;·&nbsp;
  <a href="https://github.com/Kamo2323/wren/releases/latest"><b>Download for Windows</b></a> (64-bit, <code>-setup.exe</code>)
  &nbsp;·&nbsp;
  <a href="https://github.com/Kamo2323/wren/releases/latest">Latest release</a>
</p>

<p align="center">
  <img src="docs/media/wren-demo.gif" width="800" alt="Holding fn and Control in Wren: a spoken sentence appears as text, transcribed in 95 ms by Cohere Transcribe 2 Nano">
</p>

## What it does

Hold your dictation shortcut, speak, and let go. Wren types what you said into the app you were using. No account, no subscription, and no audio sent to the cloud.

The default speech model is **Cohere Transcribe 2 Nano**. It runs locally on Apple Silicon (MLX) or an NVIDIA graphics card (CUDA), and you can switch to Parakeet or Whisper in Settings. Windows PCs without an NVIDIA graphics card automatically get a lightweight CPU-only install (`small.en`).

Wren keeps a searchable 3-day history, learns how you spell names and terms when you fix a paste, and transcribes meetings from Zoom, Google Meet, Slack, Discord, Microsoft Teams, and browser calls.

It is English first for now.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/home-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/home-light-1200x800.png">
  <img alt="Wren Home screen showing today's dictation stats, daily word chart, recent meetings, and recent dictations" src="docs/screenshots/readme/home-dark-1200x800.png">
</picture>

## How to use it

| | Mac (default) | Windows (default) |
| --- | --- | --- |
| Hold to talk | Hold **fn + Left Control**, speak, let go | Hold **Left Ctrl + Left Win**, speak, let go |
| Hands-free | Double-tap **fn + Left Control** | Double-tap **Left Ctrl + Left Win** |
| Stop hands-free | Tap the shortcut once | Tap the shortcut once |

A tap shorter than 0.4 seconds never records or pastes. Other shortcuts that use the same keys keep working without swallowed keys.

- **Customizable shortcut:** Change your dictation shortcut during the **Welcome guide** or in **Settings -> Dictation** to a single modifier (`Right Alt`, `Right Ctrl`, `Right Option`, `Right Command`, `Fn`) or a two-modifier combination. Changes take effect immediately without restarting Wren.
- **Zero focus stealing:** A small popup at the bottom of the screen shows when Wren is listening and transcribing. If nothing editable has focus when the text is ready, Wren copies it to the clipboard and says so. Your own clipboard is restored after pasting.
- **Learns your vocabulary:** Fix a misspelled name or term right after Wren pastes it and Wren remembers the spelling next time (with a one-click Undo toast). Manage words and replacements anytime in **Dictionary**.
- **Meetings for any call app:** Click **Start meeting notes** to transcribe both sides of a call locally alongside your own notes. In **Smart** mode, Wren isolates Microsoft Teams and pulls participant names when Teams is active, and captures all system audio (excluding Wren) for Zoom, Google Meet, Slack, Discord, and browser calls. A one-click switch pill lets you jump to **All system audio** mid-meeting if Teams sits idle during another call.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/meetings-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/meetings-light-1200x800.png">
  <img alt="Wren Meetings page listing recorded calls with summaries and status" src="docs/screenshots/readme/meetings-dark-1200x800.png">
</picture>

## Speech models

**Settings -> Speech engine** has a model picker. Each model downloads when you pick it, and you can remove the ones you don't use.

| Model | Notes |
| --- | --- |
| **Cohere Transcribe 2 Nano** (default) | Drops "um" and "uh" from dictation. Meetings get a verbatim transcript. |
| **Parakeet TDT v2** | NVIDIA's 0.6B model. |
| **Whisper Large v3 Turbo** | Slower. Uses your Dictionary as a text prompt. |

On a Mac the models run 8-bit on MLX (Whisper runs 4-bit). On Windows with an NVIDIA GPU they run on CUDA. A Windows PC without an NVIDIA GPU installs a lightweight CPU-only runtime with Whisper `small.en` (~600 MB) and lets you upgrade to the GPU runtime in Settings if your hardware changes.

### What I measured

Cohere Transcribe 2 Nano against Parakeet TDT v2 on an 8 GB M2 Mac, both 8-bit on MLX, over 41 dictations:

| | Parakeet TDT v2 | Cohere Transcribe 2 Nano |
| --- | --- | --- |
| Peak memory | 1.30 GB | 0.99 GB |
| Cold start (load and warm-up) | 1.64 s | 0.82 s |
| Word error rate | 3.58% to 4.10% | 2.89% to 3.24% |

With Cohere, the median time from letting go of the keys to text on screen was 95 ms.

The word error rates are ranges because each model was run several times with different settings. On 41 clips the gap between the two is inside the margin of error. Full runs and Windows numbers are in [`.scratch/cohere-transcribe-2/verification.md`](.scratch/cohere-transcribe-2/verification.md).

## Install

### Mac

Needs Apple Silicon (M1/M2/M3/M4) and macOS 14.2 or later. Intel Macs are not supported by automatic speech setup yet.

1. Download the `.dmg` from [GitHub Releases](https://github.com/Kamo2323/wren/releases/latest) and drag `Wren.app` to Applications.
2. The app is self-signed, not notarized, so macOS warns the first time you open it. Go to **System Settings -> Privacy & Security** and click **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/Wren.app` once in Terminal). Official releases use a stable self-signed certificate so permissions stay intact across in-app updates.
3. Follow the **Welcome guide** to allow **Microphone** and **Accessibility**. Meetings also ask for **System Audio Recording**.

### Windows

Needs 64-bit Windows (`x64`). An NVIDIA graphics card gives full speed; CPU-only PCs are supported with a smaller download. Windows on ARM is not supported by automatic speech setup yet.

1. Download and run `Wren_X.Y.Z_x64-setup.exe` from [GitHub Releases](https://github.com/Kamo2323/wren/releases/latest). It installs for your user only, with no admin prompt.
2. Because the installer is not signed with a paid Authenticode certificate yet, Windows SmartScreen warns on first launch: click **More info**, then click **Run anyway**.

### First run (Welcome guide)

The installer is about 10 MB. On first launch, Wren's **Welcome guide** walks you through your name, dictation shortcut, permissions, and microphone while downloading only the local speech runtime your machine can run in the background:

| Platform | Local speech engine | One-time download |
| --- | --- | --- |
| **macOS Apple Silicon** | Cohere Transcribe 2 Nano on MLX | ~950 MB |
| **Windows x64 + NVIDIA GPU** | Cohere Transcribe 2 Nano on CUDA | ~2.9 GB |
| **Windows x64 (CPU only)** | Whisper `small.en` on CPU | ~600 MB |

Every file is pinned and checked against a SHA-256 hash ([`sidecar/runtime-manifest.json`](sidecar/runtime-manifest.json)). Downloads pause and resume cleanly across restarts, and setup only reports ready after the engine transcribes a test clip.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/welcome-start-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/welcome-start-light-1200x800.png">
  <img alt="Wren Welcome guide first-run screen" src="docs/screenshots/readme/welcome-start-dark-1200x800.png">
</picture>

**Settings -> Speech engine -> Repair speech setup** re-checks every file and fixes anything broken. You can also replay the guide anytime from **Settings -> General -> Run welcome guide**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/settings-dark-1200x800.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/readme/settings-light-1200x800.png">
  <img alt="Wren Settings page showing General and Microphone options" src="docs/screenshots/readme/settings-dark-1200x800.png">
</picture>

### Updates

Wren checks GitHub Releases on start-up and every hour. When an update is ready, an **Update** button appears in the sidebar and **Settings -> History & Updates**. Click it to download the update, verify its Ed25519 signature, install it, and restart. Your history, dictionary, settings, and models stay intact.

### Where your data lives and uninstalling

- **macOS:** `~/Library/Application Support/Wren` (move `/Applications/Wren.app` to Trash to uninstall; delete that folder manually to wipe data and models).
- **Windows:** settings in `%APPDATA%\Wren`; database, audio, runtime, models, and logs in `%LOCALAPPDATA%\Wren`. Uninstall via **Settings -> Apps -> Installed apps -> Wren -> Uninstall** (the "delete application data" checkbox clears WebView2's cache `%LOCALAPPDATA%\io.github.kamo2323.wren` only; delete `%APPDATA%\Wren` and `%LOCALAPPDATA%\Wren` manually to wipe your data and models).

## Privacy

Your audio stays on your computer. Speech recognition runs locally, and Wren needs no account or API key.

Wren uses the network only in these cases:

- First-run setup and the model picker download Python, its packages, and pinned model files from Hugging Face.
- The updater reads `latest.json` from this repo's GitHub Releases (`WREN_DISABLE_UPDATER=1` turns that off).
- **Optional Claude features** (**Settings -> AI features**) are off by default and never requested during onboarding. If you add your own Anthropic API key and turn them on, only text (never audio) is sent to Anthropic for AI dictation clean-up or enhanced meeting notes. If Claude is slow or offline, plain local text is kept.

Logs hold timings and errors only, never your words. Dictations and their audio are deleted after 3 days. Meeting audio is deleted 24 hours after the meeting ends. Stats keep only daily totals.

## Build from source

Wren is a Tauri 2 app: Rust with a React/TypeScript front end, plus a Python speech sidecar managed with [uv](https://docs.astral.sh/uv/). See [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

```bash
npm install

# Run in development mode (point WREN_HOME at a temp folder to test a fresh first-run profile)
npx tauri dev

# Mac: build the speech runtime, then build, sign, install to /Applications and self-test
bash scripts/setup-runtime.sh        # optional: the Welcome guide does the same
bash scripts/release.sh              # add --launch to start it afterwards
```

```powershell
# Windows: check prerequisites, build the speech runtime, then build, install and self-test
powershell -ExecutionPolicy Bypass -File scripts\check-prereqs.ps1
powershell -ExecutionPolicy Bypass -File scripts\setup-runtime.ps1   # optional, as on the Mac
powershell -ExecutionPolicy Bypass -File scripts\release.ps1        # add -Launch to start it afterwards
```

Tests and visual checks:

```bash
npx tsc --noEmit
npm run build
node scripts/unit-tests.mjs
node scripts/check-pages.mjs
cargo test --manifest-path src-tauri/Cargo.toml --lib
uv run --project sidecar pytest sidecar/tests
npm run shots                        # or: npm run shots -- --windows
```

The installed app's `--selftest` flag checks the shortcut, microphone, database, and speech engine, printing `SELFTEST PASS` or `SELFTEST FAIL`. Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml); signing and publishing are in [`docs/RELEASING.md`](docs/RELEASING.md).

## More

- [`CONTRIBUTING.md`](CONTRIBUTING.md): local checks, C2 token rules, and PR guidelines
- [`docs/design/SPEC.md`](docs/design/SPEC.md): the design and rules Wren follows
- [`docs/adr/`](docs/adr/): architecture decisions (Cohere MLX/ONNX backends, modifier-only shortcuts, hardware-tiered background runtime setup)
- [`GLOSSARY.md`](GLOSSARY.md): exact product terms used in the UI, code, and docs

## License

MIT. See [LICENSE](LICENSE).
