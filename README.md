<p align="center">
  <img src="public/wren.svg" width="96" height="96" alt="Wren">
</p>

<h1 align="center">Wren</h1>

<p align="center">
  Free, open-source dictation for Mac and Windows. Speech recognition runs on your own computer.
</p>

<p align="center">
  <a href="https://github.com/Kamo2323/wren/releases/download/v0.1.21/Wren_0.1.21_aarch64.dmg"><b>Download for Mac</b></a> (Apple Silicon)
  &nbsp;·&nbsp;
  <a href="https://github.com/Kamo2323/wren/releases/download/v0.1.21/Wren_0.1.21_x64-setup.exe"><b>Download for Windows</b></a> (64-bit)
  &nbsp;·&nbsp;
  <a href="https://github.com/Kamo2323/wren/releases/latest">Latest release</a>
</p>

<p align="center">
  <img src="docs/media/wren-demo.gif" width="800" alt="Holding fn and Control in Wren: a spoken sentence appears as text, transcribed in 95 ms by Cohere Transcribe 2 Nano">
</p>

## What it does

Hold a key chord, speak, and let go. Wren types what you said into the app you were using.

The default speech model is Cohere Transcribe 2 Nano. It runs locally on Apple Silicon (MLX) or an NVIDIA graphics card (CUDA), and you can switch to Parakeet or Whisper in Settings.

Wren keeps a searchable history, learns how you spell names and terms, and can record and transcribe Microsoft Teams meetings.

It is English only for now.

## How to use it

| | Mac | Windows |
| --- | --- | --- |
| Hold to talk | Hold **fn + Control**, speak, let go | Hold **Left Ctrl + Left Win**, speak, let go |
| Hands-free | Double-tap **fn + Control** | Double-tap **Left Ctrl + Left Win** |
| Stop hands-free | Tap the chord once | Tap the chord once |

A tap shorter than 0.4 seconds never records or pastes. Other shortcuts that use the same keys keep working.

A small popup at the bottom of the screen shows when Wren is listening and when it is transcribing. It never takes focus from the app you are typing in. If nothing editable has focus when the text is ready, Wren copies it to the clipboard and the popup says so. Your own clipboard is put back after a paste.

Wren lives in the menu bar on a Mac and in the system tray on Windows. The main window has Home, Meetings, History (the last 3 days, with audio), Dictionary, Stats and Settings. The chord is fixed for now.

## Speech models

Settings has a model picker. Each model downloads when you pick it, and you can remove the ones you don't use.

| Model | Notes |
| --- | --- |
| Cohere Transcribe 2 Nano (default) | Drops "um" and "uh" from dictation. Meetings get a verbatim transcript. |
| Parakeet TDT v2 | NVIDIA's 0.6B model. |
| Whisper Large v3 Turbo | Slower. Uses your Dictionary as a text prompt. |

On a Mac the models run 8-bit on MLX (Whisper runs 4-bit). On Windows they run on CUDA. A Windows PC without a working NVIDIA GPU falls back to Whisper `small.en` on the CPU, which is much slower.

### What I measured

Cohere Transcribe 2 Nano against Parakeet TDT v2 on my 8 GB M2 Mac, both 8-bit on MLX, over 41 of my own dictations:

| | Parakeet TDT v2 | Cohere Transcribe 2 Nano |
| --- | --- | --- |
| Peak memory | 1.30 GB | 0.99 GB |
| Cold start (load and warm-up) | 1.64 s | 0.82 s |
| Word error rate | 3.58% to 4.10% | 2.89% to 3.24% |

With Cohere, the median time from letting go of the keys to text on screen was 95 ms.

The word error rates are ranges because I ran each model several times with different settings. On 41 clips the gap between the two is inside the margin of error, so I don't claim Cohere is more accurate. The Cohere runs, the head-to-head at the settings Wren ships, and the Windows numbers are in [`.scratch/cohere-transcribe-2/verification.md`](.scratch/cohere-transcribe-2/verification.md).

## Install

### Mac

Needs Apple Silicon and macOS 14.2 or later.

1. Download the `.dmg` and drag Wren to Applications.
2. The app is self-signed, not notarized, so macOS warns the first time you open it. Go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. Allow Accessibility (for the hotkey and pasting) and the microphone when Wren asks. Meetings also need System Audio Recording.

### Windows

Needs 64-bit Windows. An NVIDIA graphics card gives full speed.

Run the `-setup.exe`. It installs for your user only, with no admin prompt. The installer is not code-signed, so SmartScreen may warn the first time.

### First run

The installer is small. On first launch Wren opens **Set up speech recognition**, which shows what it will download and how big it is: about 1.4 GB on a Mac and about 3.3 GB on Windows, for a private copy of Python, its packages and the models. Every file is pinned and checked against a SHA-256 hash ([`sidecar/runtime-manifest.json`](sidecar/runtime-manifest.json)). The download can be paused and picks up where it stopped. Setup only reports ready after the engine has transcribed a test clip.

**Settings → Speech engine → Repair speech setup** re-checks every file and fixes what is broken.

### Updates

Wren checks GitHub Releases on start-up and every hour. When an update is ready, an **Update** button appears in the sidebar. Click it to download the update, check its signature, install it and restart. Your history, dictionary, settings and models stay.

### Where your data lives

On a Mac everything is in `~/Library/Application Support/Wren`. On Windows, settings are in `%APPDATA%\Wren` and the history, audio, models and logs are in `%LOCALAPPDATA%\Wren`.

Uninstalling Wren leaves these folders in place. Delete them by hand if you want your data gone too.

## Build from source

Wren is a Tauri 2 app: Rust with a React front end, plus a Python sidecar process that runs the speech model. You need Node, Rust and [uv](https://docs.astral.sh/uv/).

```bash
npm install

# Mac: build the speech runtime, then build, sign, install to /Applications and self-test
bash scripts/setup-runtime.sh        # optional: the app's first-run setup does the same
bash scripts/release.sh              # add --launch to start it afterwards
```

```powershell
# Windows: check prerequisites, build the speech runtime, then build, install and self-test
powershell -ExecutionPolicy Bypass -File scripts\check-prereqs.ps1
powershell -ExecutionPolicy Bypass -File scripts\setup-runtime.ps1   # optional, as on the Mac
powershell -ExecutionPolicy Bypass -File scripts\release.ps1        # add -Launch to start it afterwards
```

Both release scripts end with `RELEASE OK` or `RELEASE FAIL`. A local build doesn't need the release signing keys. `npx tauri dev` runs Wren from source.

Tests:

```bash
cd src-tauri && cargo test                  # Rust
node scripts/unit-tests.mjs                 # front end
npm run build && node scripts/check-pages.mjs   # UI checks in a browser
cd sidecar && uv run pytest                 # speech sidecar
```

The installed app's `--selftest` flag checks the hotkey, the microphone, the database and the speech engine, and prints `SELFTEST PASS` or `SELFTEST FAIL`. Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml); signing and publishing are in [`docs/RELEASING.md`](docs/RELEASING.md).

## Privacy

Your audio stays on your computer. Speech recognition runs locally, and Wren needs no account.

Wren uses the network in these cases:

- First-run setup and the model picker download Python, its packages and the model files. Models come from Hugging Face at pinned revisions.
- The updater reads the public `latest.json` from this repo's GitHub Releases. `WREN_DISABLE_UPDATER=1` turns that off.
- AI clean-up is off by default. If you turn it on and add your own Anthropic API key, the transcribed text (never the audio) goes to Claude Haiku 5.5 to be shaped for the app you are typing in. Sonnet 5.5 is also an option. If Claude is slow or offline, the plain text is pasted.
- Meeting notes also use Claude with that key. When a key is saved, Wren sends the meeting transcript text to Claude when the meeting ends and writes notes from it. Without a key, meetings stay on your computer.

Logs hold timings and counts, never your words. Dictations and their audio are deleted after 3 days. Meeting audio is deleted 24 hours after the meeting ends. Stats keep only daily totals.

## More

- [`docs/design/SPEC.md`](docs/design/SPEC.md): the design and the rules Wren follows
- [`docs/adr/`](docs/adr/): architecture decisions, including the custom Cohere MLX and ONNX backends
- [`docs/superpowers/specs/2026-11-24-meetings-design.md`](docs/superpowers/specs/2026-11-24-meetings-design.md): how meetings work
- [`GLOSSARY.md`](GLOSSARY.md): the words used in the code and docs

## License

MIT. See [LICENSE](LICENSE).
