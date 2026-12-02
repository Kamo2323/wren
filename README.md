# Wren

Wren is a free, local dictation app for Windows. Hold a key chord, speak, let go, and what you said
is typed into whatever app you were using. The speech recognition runs on your own graphics card
(faster-whisper `large-v3-turbo` on CUDA): nothing you say leaves the PC, and there is nothing to pay.

It is built with Tauri 2 (Rust + WebView2, React front end) and a small Python "sidecar" process
that runs the speech model. The design and every rule it follows are in
[`docs/design/SPEC.md`](docs/design/SPEC.md).

## Using it

| Do this | What happens |
| --- | --- |
| **Hold Left Ctrl + Left Win**, speak, let go | Wren records while you hold, then pastes the text where your cursor is |
| **Double-tap** Left Ctrl + Left Win | Hands-free: Wren keeps recording with nothing held down |
| **Tap once** (while hands-free) | Stops and pastes |
| Tap and let go quickly (under 0.4 s) | Nothing happens — taps never record or paste |

- A small popup at the bottom of the screen shows that Wren is listening, then transcribing. It never
  takes the focus away from the app you are typing in.
- If nothing editable has the focus when the text is ready, Wren copies it instead of pasting and the
  popup says so. Your own clipboard is put back afterwards, and Wren's text is kept out of the Win+V
  clipboard history.
- Other shortcuts that use those keys (Ctrl+Win+Left/Right, Win+Shift+S, Win+V) keep working, and the
  Start menu does not open when you let go of the chord.
- Wren lives in the system tray. Closing the main window hides it; **Quit** is in the tray icon's menu.
  Click the tray icon to open the main window:
  - **Home** — today's numbers and your recent dictations (click a card to copy it).
  - **History** — searchable list of everything from the last 3 days, with the audio.
  - **Dictionary** — words Wren should spell your way, and words it has learned from your
    corrections (fix a word straight after a paste and Wren learns it; a "Learned" toast lets you
    undo that).
  - **Stats** — time saved, words per minute, streak, busiest hour, daily use.
  - **Settings** — microphone; dictation (your typing speed for "time saved", sounds, start with
    Windows); learning from corrections; the optional AI clean-up; the speech engine; history.

## Installing and updating

### Updating from inside Wren

Wren checks GitHub Releases silently on start-up (after a short delay) and every hour:

- When a new release is available, a compact **Update · vX.Y.Z** button appears quietly at the bottom of
  the sidebar (and in **Settings → Updates** and the tray menu).
- Click it once to download the signed installer, verify its Ed25519 signature, install silently over
  `%LOCALAPPDATA%\Programs\Wren\`, and relaunch Wren. Your history, dictionary, settings and speech
  models stay untouched.
- Pushing changes to `main` on GitHub triggers [`.github/workflows/release.yml`](.github/workflows/release.yml),
  which builds the Windows NSIS installer and the Apple Silicon app, signs the update files with the
  `TAURI_SIGNING_PRIVATE_KEY` Actions secret, and publishes the GitHub Release (`latest.json` +
  installers + `.sig`). Authenticode and Developer ID signing/notarization are opt-in and fail closed:
  see [`docs/RELEASING.md`](docs/RELEASING.md).
- Update checks are anonymous: Wren reads the public `latest.json` and never uses a GitHub token or the
  `gh` CLI. Only in **private mode** (`WREN_UPDATE_PRIVATE=1`, in the environment Wren runs in or at
  build time — for the owner's own machines while the repository is private) does it fall back to the
  GitHub API with `WREN_GITHUB_TOKEN` / `GITHUB_TOKEN` / `gh auth token`.
- Forks and unofficial builds choose their update source at build time: `WREN_UPDATE_REPO=owner/repo`
  (with `WREN_UPDATE_PUBKEY` for their own signing key), or `WREN_UPDATE_REPO=none` to build without
  updates. `WREN_DISABLE_UPDATER=1` stops the background checks of any build.

### Building and installing locally

From a terminal in the repo:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release.ps1            # build, install, self-test
powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Launch    # ...and start Wren in the tray
powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -NoBuild   # reinstall the last build
```

`release.ps1` builds the front end and the release app, makes the NSIS installer, asks a running
Wren to quit, installs it silently for your user only (no admin prompt) and runs the installed
self-test. Running it again upgrades in place; your history, dictionary and settings stay. It prints
where everything went and ends with `RELEASE OK` or `RELEASE FAIL`.

The installer itself is `Wren_0.1.0_x64-setup.exe` (copied to `.release-out\` in the checkout, or
`-StageDir` / `WREN_STAGE_DIR`); double-clicking it does the same install with a normal setup window.
It puts a **Wren** shortcut in the Start menu. Builds go to `.cargo-target\` in the checkout unless
`CARGO_TARGET_DIR` is set. Nothing in a local build needs the release signing keys.

### First run: speech setup inside the app

The installer is small; the speech engine is not in it. On first launch Wren opens **Set up speech
recognition**, which lists what it will download and how big it is (on Windows about 3.6 GB: a private
Python, the engine's packages and two models; about 6 GB free needed while installing), checks free
space, and installs everything into `%LOCALAPPDATA%\Wren` (macOS: `~/Library/Application Support/Wren`)
with no admin rights, terminal, Python or uv needed. Every download is pinned and checksum-verified
([`sidecar/runtime-manifest.json`](sidecar/runtime-manifest.json)). It can be paused, and after a pause,
a dropped connection or a crash it carries on where it stopped. Setup only says ready once the real
speech engine has loaded and transcribed its test clip; it then offers a microphone check and a box to
try a dictation in. **Settings → Speech engine → Repair speech setup** re-checks every file and fixes
what is broken without touching a working install. Each run is logged to
`%LOCALAPPDATA%\Wren\logs\runtime-setup.log`.

Developers can still build the same runtime from a terminal (needs uv):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\check-prereqs.ps1
powershell -ExecutionPolicy Bypass -File scripts\setup-runtime.ps1
```

**Start with Windows** is off by default. Turn it on in Settings once Willow and Glaido are no longer
starting with Windows (all three react to the same chord).

## Where things live

| What | Where |
| --- | --- |
| The program | `%LOCALAPPDATA%\Programs\Wren\` (`wren.exe`, the speech engine's Python code under `_up_\sidecar\`) |
| Settings | `%APPDATA%\Wren\settings.json` |
| History database (text, dictionary, daily totals) | `%LOCALAPPDATA%\Wren\db\wren.db` |
| Recordings (deleted with their text after 3 days) | `%LOCALAPPDATA%\Wren\audio\` |
| Speech engine (Python venv) and models | `%LOCALAPPDATA%\Wren\runtime\`, `%LOCALAPPDATA%\Wren\models\` |
| Unfinished speech-setup downloads (removed once setup succeeds) | `%LOCALAPPDATA%\Wren\setup-cache\` |
| Logs (timings only, never your words) | `%LOCALAPPDATA%\Wren\logs\` |
| Last self-test result | `%LOCALAPPDATA%\Wren\logs\selftest.txt` |

The program and the data are in different folders on purpose: reinstalling or uninstalling the
program can never touch the data.

## Checking it works

```powershell
& "$env:LOCALAPPDATA\Programs\Wren\wren.exe" --selftest | Out-Host   # prints each check, exit code 0 = pass
& "$env:LOCALAPPDATA\Programs\Wren\wren.exe" --quit                   # asks a running Wren to quit
```

The self-test checks the keyboard hook installs, a microphone records, the database is writable, and
the speech engine starts on CUDA and transcribes a bundled clip correctly. It ends with
`SELFTEST PASS` or `SELFTEST FAIL <reasons>` and also writes that to `logs\selftest.txt`.

The live end-to-end test drives the real app with injected key chords and a test recording instead
of the microphone, pasting into a test page (`scripts/test-page.html`) in an Edge window — never into
your own apps. It refuses to run if the PC is locked, if Willow or Glaido is running, or if Wren is
already running (quit it from the tray first):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\live-test.ps1                       # builds a debug Wren and tests it
powershell -ExecutionPolicy Bypass -File scripts\live-test.ps1 -Wren "$env:LOCALAPPDATA\Programs\Wren\wren.exe"
powershell -ExecutionPolicy Bypass -File scripts\live-test.ps1 -Wren "$env:LOCALAPPDATA\Programs\Wren\wren.exe" -Task9
```

It writes `docs/live-test-report.md`. The test uses its own temporary data folder, so it never adds
anything to your history.

Screenshots of the real installed app (from test recordings, not real dictations) are in
`docs/screenshots/real/`; `scripts/real-screens.ps1 -TestHome <live-test work folder>\home` takes
them again after a live test.

Developer checks: `cd src-tauri; cargo test` (Rust; `WREN_ALLOW_NO_RUNTIME=1` skips the few tests that
need an installed speech runtime), `node scripts/unit-tests.mjs`, `npm run build; node
scripts/check-pages.mjs` (UI checks in a browser), `cd sidecar; uv run pytest` (speech sidecar),
`npm run dev` / `npx tauri dev` (run from source).

## Screenshots of every page

```powershell
npm run shots                                         # build, then shoot every page into .screens\mac\
npm run shots -- --pages home,stats                   # only some pages
npm run shots -- --out docs\design\redesign\before    # choose the output folder
npm run shots -- --windows                            # Windows layout, into .screens\windows\
npm run shots -- --starfield                          # Starfield switched on, into .screens\mac-starfield\
npm run shots -- --no-build --compare .screens\last   # shoot again and compare pixel by pixel
```

One command builds the app and photographs every main-window page of the real front end in a browser
(Microsoft Edge, no Tauri), in dark and light at 1200×800 and 960×640. It takes about 40 seconds.

- **Same pixels every run.** The data is the C2 mock-up's (`docs/design/redesign/directions/shared/data.js`):
  Maximilian, 23,820 words in 30 days, 9h 42m saved, 141 wpm, a 9-day streak, busiest at 3 pm, the same
  four meetings and six recent dictations. It comes from `src/lib/mockC2.ts`, switched on by `?mock=c2`
  in the URL. The page clock is fixed at Wednesday 2 December 2026, 09:30 in London. Every animation has
  finished before a shot.
- **Mac layout by default.** A browser can't draw the macOS window buttons, so mock mode draws stand-in
  traffic lights at the top left of the sidebar (`src/styles/mock.css`). The real app never shows them.
  `--windows` shoots the Windows layout (Windows wording, no traffic lights).
- **Starfield off by default**, as on a new install. `--starfield` shoots with Settings → Appearance →
  Starfield switched on (`?starfield=on` in mock mode), into `.screens\mac-starfield\` (or
  `.screens\windows-starfield\` with `--windows`), so it never mixes with the default shots.
- **Pages** (ids for `--pages`): `home`, `meetings`, `meeting-notes`, `meeting-transcript`,
  `meeting-enhanced` (the open meeting "Weekly sync with Sarah" on each tab), `history`, `dictionary`,
  `stats`, `settings`, `setup` (first-run speech setup), and the shared-parts gallery: `gallery-home`,
  `gallery-charts`, `gallery-tiles`, `gallery-controls`, `gallery-inputs`, `gallery-lists`.
- **Shared-parts gallery.** Every C2 part (panel, stats row D, stat tiles, dot chart, sparkline, dot row,
  dither band, page header, list rows, buttons, tabs, toggles, chips, inputs, search box, empty states,
  toasts) in its states, with the mock-up's data. Open it in a browser with `npm run dev` and
  `http://localhost:1420/?mock=c2&gallery` (or `&gallery=charts` and so on). It exists in browser mock
  mode only, never in the app. The tool shoots each gallery section at its full height and forces the
  hover, focus and pressed cells through Edge's DevTools protocol, so those shots show the real states.
- **Output**, in `.screens\mac\` (git-ignored) unless `--out` says otherwise:
  - `<page>-<theme>-<size>.png` for every shot, for example `home-dark-1200x800.png`
  - `contact-sheet.png`: every shot, labelled by page, theme and size
  - `sheet-dark.png`, `sheet-light.png`: one theme, both sizes
  - `sheet-1200.png`, `sheet-960.png`: one size, both themes
  - `shots.json`: the list of shots, the layout, the starfield switch, the clock and the commit
- **Other flags:** `--themes dark`, `--sizes 1200x800`, `--full` (also `<name>-full.png` at the page's
  full scroll height), `--scale 2` (device pixel ratio), `--compare <folder>` (writes `diff\<name>.png`
  for any shot that changed), `--no-build`, `--list`, `--help`.
- **Exit code** 1 if any page logs an error, a request fails, a page never settles, or (with
  `--compare`) a shot differs. Each problem is printed by name.

The C2 redesign's "before" set (today's look, Mac layout) is kept in `docs/design/redesign/before/`.
The older `npm run screens` (`scripts/screens.mjs`) still shoots the interaction states (hover, copied,
fix a word, empty, errors, every popup state) into `docs/screenshots/` with the everyday mock data.

## Uninstalling

Settings > Apps > Installed apps > **Wren** > Uninstall (or run
`%LOCALAPPDATA%\Programs\Wren\uninstall.exe`). That removes the program, the Start menu shortcut and
the start-with-Windows entry. The "delete the application data" tick box only removes WebView2's
cache (`%LOCALAPPDATA%\com.maximilian.wren`). Your history, dictionary, settings, the speech engine
and the models stay in `%APPDATA%\Wren` and `%LOCALAPPDATA%\Wren`; delete those two folders by hand
if you want them gone too.

## Known limits

- English only, tuned for a British accent.
- Needs an NVIDIA graphics card for full speed. Without CUDA the engine falls back to the CPU, which
  is much slower (the self-test reports this as a failure).
- The chord is fixed to Left Ctrl + Left Win.
- Willow and Glaido use the same chord: if either is running, both apps react. Close them (and take
  them out of start-up) before relying on Wren.
- History and recordings are kept for 3 days; only the daily totals behind Stats are kept for good.
- Learning from corrections needs the app to expose its text to Windows UI Automation. It works in
  normal text boxes, browsers and the Claude desktop app's composer; some apps do not expose their
  text, and then nothing is learned.
- The AI clean-up switch (off by default) uses Claude with the API key saved under Settings →
  Meeting notes. Only the text is sent to Anthropic (never the audio), billed to that key (Haiku 5.5:
  a fraction of a cent a dictation). It shapes the text for the app you're in (email, chat, a clear
  prompt for coding agents) and adds about half a second; if Claude is slow or offline, the plain
  text is pasted. In coding apps, saying "slash compact" types `/compact` whether or not it is on.
- Unless a release is built with Authenticode signing turned on (`docs/RELEASING.md`), the installer
  is not code-signed, so Windows SmartScreen may warn the first time you run it.

## License

MIT. See [LICENSE](LICENSE).
