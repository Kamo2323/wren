# Wren — handoff and decision log

## Wren v0.2.0 public open-source release: all 7 tickets resolved, verified on Windows & macOS, PR ready (2026-12-09)

- **Branch:** `feat/v0.2.0-public-release` (pushed to `origin`). Supersedes placeholder PR #16 (`plan/onboarding`).
- **Completed:**
  - Locked all 20 design decisions across 3 `grill-with-docs` rounds, updated [GLOSSARY.md](GLOSSARY.md), wrote [ADR-0003](docs/adr/0003-modifier-only-dictation-shortcuts.md) and [ADR-0004](docs/adr/0004-hardware-tiered-background-runtime-setup.md), spec `.scratch/public-release/spec.md`, and 7 tickets.
  - **Ticket 01 (`resolved`, `20fc57c`):** Hardware-tiered runtime setup (`gpu.rs`, `sidecar/cpu/pyproject.toml` + `uv.lock`, trimmed `AppleSilicon` / `WindowsGpu` plans, `WindowsCpu` tier, on-demand backup model, `gpuUpgradeAvailable`).
  - **Ticket 02 (`resolved`, `5fd2189`):** Customizable modifier-only **Dictation shortcut** (`DictationShortcut`, presets, validation, generalized `ChordMachine`, Windows `hook.rs` + macOS `macos.rs` live reload, `recorder.rs`, `useDictationShortcut.ts`).
  - **Ticket 03 (`resolved`, `b5ff821`):** General **Meeting audio source** (`Smart` -> `AllSound` fallback when Teams is absent, `AllSound` override, live `meeting_set_audio_source`, updated Meetings copy and status pill).
  - **Ticket 04 (`resolved`, `c42e2b0`):** Reorganized `Settings.tsx` into 8 sections (`General`, `Microphone`, `Dictation`, `Speech engine`, `Learning`, `AI features (optional)`, `Meeting notes`, `History & Updates`), built reusable `ShortcutPicker.tsx`, made `Other dictation apps` conditional, removed "Claude app's text box" copy (`watcher/mod.rs`), switched formatting to OS locale via `displayLocale()`.
  - **Ticket 05 (`resolved`, `db634ee`):** Built the full-window C2 **Welcome guide** (`WelcomeGuide.tsx`, `welcome.css`, `onboarding_completed` migration in `settings.rs` + `lib.rs`, background speech setup on Step 1, auto-skip Step 5 when ready, Settings replay).
  - **Ticket 06 (`resolved`, `3a92086`):** Switched bundle ID to `io.github.kamo2323.wren` (`tauri.conf.json`, `.github/workflows/release.yml`, `docs/RELEASING.md`), updated package metadata to `0.2.0` (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `tauri.conf.json`), rewrote `README.md` with fresh dark/light C2 `<picture>` screenshots in `docs/screenshots/readme/`, and added `CONTRIBUTING.md` plus `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.yml`.
  - **Ticket 07 (`resolved`, `5dffae3`..`7880d0d`):** Completed parallel Standards + Spec code reviews, fixed all findings (including interrupted-onboarding `has_completed_install`, macOS recorder atomic race, `App.tsx` startup race, `useDictationShortcut` cache recovery, `WelcomeGuide` double-write + low-disk-space + macOS mic focus re-poll, C2 dark-mode `--accent-ink` contrast, `tests/meeting_live.rs` compile fixes, cross-platform `venv_has_packages_for_tier`, and 0 new macOS Clippy warnings). Full raw results in `.scratch/public-release/verification.md`:
    - **Windows:** `cargo test --lib` `601 passed; 0 failed; 18 ignored`, `cargo clippy --all-targets` exit `0` (`0` new warnings), `pytest sidecar/tests` `116 passed, 25 skipped`, `tsc --noEmit` exit `0`, `npm run build` exit `0`, `unit-tests.mjs` passed, `check-pages.mjs` passed, `nsis-template.mjs --check` passed.
    - **macOS (Apple Silicon):** `cargo test --lib` `649 passed; 0 failed; 18 ignored`, `cargo clippy --lib --tests --bins` exit `0` (`0` warnings in `gpu.rs`, `hotkey/mod.rs`, `mac_tap.rs`, `tests/meeting_live.rs`), `pytest sidecar/tests` `140 passed, 1 skipped`.
    - **Visual & Live:** `44/44` Mac + `36/36` Windows dark/light screenshots clean and visually inspected; all 3 live Windows debug app scenarios passed in isolated `WREN_HOME` profiles (fresh + `WREN_FORCE_CPU_TIER=1`, full Welcome walkthrough + custom `Right Alt` shortcut + live `Capturing Teams` -> `Capturing system audio` switch, and existing v0.1.x updater skipping onboarding).
- **One-time note for Maximilian's existing Mac:** Switching the bundle identifier from `com.maximilian.wren` to `io.github.kamo2323.wren` means your existing Mac install will prompt you to click **Fix permissions** once after updating to `v0.2.0` (your `~/Library/Application Support/Wren` data, settings, history, dictionary, and models are untouched).
- **Not done:** Merging the PR to `main` (which triggers `.github/workflows/release.yml` for `v0.2.0`) and closing placeholder PR #16. Live real-hardware Mac UI walkthrough was not run (automated Rust + Python sidecar suites ran on Apple Silicon Mac).
- **Exact next step:** Review the PR on GitHub, wait for CI, merge to `main` to publish `v0.2.0`, and close PR #16.

## Cohere Transcribe 2 Nano default and Model picker: all 6 tickets resolved, ready to merge and release (2026-12-09)

- **Branch:** `feat/cohere-transcribe-2-and-model-picker` (52 commits ahead of `origin/main` `71d0b63`, 0 behind). All 6 tickets (`01` through `06`) are `resolved` and all raw outputs are logged in `.scratch/cohere-transcribe-2/verification.md`.
- **Completed verification (`06f` Mac + `06g` Windows on `52a5545`, Gemini 4 Neon High):**
  - **Windows (RTX 3060 Ti):** `pytest 116 passed, 25 skipped`, `cargo test --lib 564 passed; 0 failed; 18 ignored`, `npm run build`, `unit-tests.mjs`, `check-pages.mjs`, `nsis-template.mjs --check` passed. Head-to-head live dictation (32 clips x 3 passes, VAD + dictionary): Cohere `70.41 ms` vs Parakeet `60.59 ms` median release-to-text (short `56.89` vs `56.51 ms`; pause hits `5.74 ms`, 10/32 hits), lower WER (`9.91%` vs `10.47%` strict; `6.72%` vs `7.18%` lenient), `30/30` term recall, `0/10` silence FPs, `2,109 MiB` peak VRAM delta, static CUDA-graph decoder pinned at `Kamo23/cohere-transcribe-2.0-nano-wren-onnx` rev `6921adc6`.
  - **macOS (8 GB M2):** `pytest 140 passed, 1 skipped`, `cargo test --lib 618 passed; 0 failed; 18 ignored`, `41/41` bit-identical parity after the loop-guard fix, `6/6` Cancel race checks, `340 MB/s` debug SHA-256. Head-to-head live dictation (41 clips x 2 passes, VAD + dictionary): Cohere `96.0 ms` vs Parakeet `90.4 ms` median release-to-text (short `65.3` vs `86.2 ms`; pause hits `0.4 ms`, 18/41 hits), 21.1% fewer word errors (`3.24%` vs `4.10%`, lower in all 3 length buckets), `0.614 s` vs `0.984 s` load, `839.2 MB` vs `1,316.2 MB` peak unified memory, `0/6` silence FPs.
- **Cleanup:** Removed all 10 completed Windows Cohere worktrees (~31.5 GB reclaimed) and `/Users/maximilian/Code/Wren-cohere` on Mac (~5.8 GB reclaimed). Left Maximilian's installed Wren on both machines and `/Users/maximilian/Code/Wren` untouched.
- **Not tested live on real hardware:** real global keyboard + microphone dictation inside the packaged app on Mac (hotkey avoided during active session) and a live Teams call.
- **Next step:** Open PR to `main`, wait for `Windows frontend build` CI to pass, squash-merge to `main` to trigger `.github/workflows/release.yml`, and verify the unified Windows + macOS GitHub Release publishes.

## Cohere Ticket 06: fix pass merged, Mac verification and head-to-head timing next (2026-12-09)

- **State:** the branch `feat/cohere-transcribe-2-and-model-picker` is pushed, at `d214837`. Two code reviews (06a standards, 06b spec) and two live checks (06c Windows, 06d Mac) are done. Their 23 findings are in `.scratch/cohere-transcribe-2/review-findings.md`, the single list to work from.
- **Live results:** Windows passed Gate V7 and the real-app checks for Setup, the picker, the banner, the meeting lock and one dictation. The Mac passed pytest `115 passed, 1 skipped`, Rust `609 passed`, Gate V7 over MLX, a 0.84 GB peak footprint, and the real-app checks for Setup, the picker and the banner. Dictation inside the app on the Mac was not tested.
- **06e merged** into `feat/cohere-transcribe-2-and-model-picker` on 2026-12-09 at `24a4b8e`, pushed. Re-checked on Windows after the merge: pytest `116 passed, 25 skipped` (with `PYTHONPATH=sidecar`), cargo `564 passed; 0 failed; 18 ignored`, build OK, unit tests and check-pages pass. Its own section is below.
- **Stopped by Maximilian (2026-12-09), not finished. Restart both to resume:** 06f on the Mac (fix-pass checklist, then the timing run) in `/Users/maximilian/Code/Wren-cohere`, results to `.scratch/cohere-transcribe-2/mac-06f-results.md` there. 06g on Windows (timing run) in its own T3 worktree. Both are Opus 5.5 high.
- **Plan they carry out:** in parallel: a Mac agent verifies the MLX changes (the runaway guard keeps output bit-identical, the language pin) and runs the Parakeet vs Cohere head-to-head dictation timing; a Windows agent runs the same head-to-head. Maximilian asked for the head-to-head on 2026-12-09. Then record every gate in `verification.md`, resolve Ticket 06, and clean up worktrees, including the Mac's `/Users/maximilian/Code/Wren-cohere` (5.1 GB of `target`).
- **For Maximilian to review:** the model descriptions and the banner copy. "Most accurate." is being replaced with a measured statement.
- **Costly to rediscover:**
  - Set `PYTHONDONTWRITEBYTECODE=1` for every bench-venv run. Its base Python is in `%LOCALAPPDATA%\Wren\runtime\python`, and a profiling run left 3 stdlib `.pyc` files there. They are harmless and were left in place.
  - Seeded Windows test homes: `%TEMP%\wren-t06-live\homeA` and `homeC`.
  - On the Mac, the agent drives the app by serving `dist` on port 1420 and injecting DOM clicks. T3 Code runs full screen on another Space, so Accessibility can't see the window.
## Cohere review fix pass: findings 1 to 23 (2026-12-09)

- **Branch:** `t3/fix-cohere-transcribe-findings` (T3 worktree `t3-cd6f5438-06c30ee98f8aade8`), from `d214837`. Not merged or pushed. Each finding's status and commit is in `.scratch/cohere-transcribe-2/review-findings.md` under "Fix pass status".
- **Done:** 21 findings are fixed. Finding 16 is fixed by mechanism but did not reproduce here. Findings 18 and 20 were investigated and the code was left as it is (reasons in the findings file).
- **Checks on Windows, final HEAD:**
  - `pytest sidecar/tests`: 116 passed, 25 skipped. The skips are Mac-only MLX tests.
  - `cargo test --lib`: 564 passed, 0 failed, 18 ignored.
  - Clippy: 26 warnings, which is the cap.
  - `npm run build`, `node scripts/unit-tests.mjs` and `node scripts/check-pages.mjs` pass.
  - Gate V1: 4/4 exact, loaded from `%TEMP%\wren-t06-v7\models` with the static CUDA-graph decoder.
- **For Maximilian:**
  - The Cohere picker copy (finding 6) is a placeholder for you to review: "Fewer errors than Parakeet in Wren's tests. Drops ums from dictation." It has to stay under 80 characters, and a Rust test checks that.
  - Finding 16 did not reproduce. The old code read 2109 MB in 4 of 4 runs.
- **Not done:**
  - No real-app run of findings 15 or 19. The unit tests cover the logic.
  - Every Mac check (below).
- **Mac checklist, for the verification agent (8 GB M2, this branch):**
  1. `python -m pytest sidecar/tests` with the 8-bit MLX model present. These new Mac-only tests in `test_cohere_mlx.py` must run and pass:
     - `test_engine_language_is_pinned_to_english_whatever_settings_say` (finding 4)
     - `test_a_runaway_loop_is_trimmed_to_one_copy`, biased and unbiased (finding 5)
     - `test_the_token_budget_stops_a_decoder_that_never_repeats`, biased and unbiased (finding 5)
     - `test_each_chunk_gets_the_duration_budget` (finding 5)
     - `test_transcription_language_is_english` (runs anywhere)
     - `test_cohere_guard.py`: 6 tests
  2. Gate V1 plus the 41-clip corpus in both modes. The output must be bit-identical to the run before this fix (`d214837`). The MLX decode loop now calls `stop_decoding` after every token and caps each chunk at 12 tokens per second plus 24, so clips that don't loop must not change.
  3. `cargo test --manifest-path src-tauri/Cargo.toml --lib`: 0 failed.
  4. In the debug app, download Parakeet in the picker. Each large file should verify in seconds, not about 2 minutes, and the row should say "Checking…" while it does (findings 17 and 23).
  5. In the debug app, start Repair, then open Settings. Use and Remove must be disabled with the Setup note, and a Remove through the command must be refused (finding 2). Repair for a Parakeet user must not download Cohere (finding 1).
  6. Cancel a Parakeet download 6 times. The row must go back to Download every time (finding 19).
- **Costly to rediscover:**
  - Model-backed tests in `test_protocol.py` default to `%LOCALAPPDATA%\Wren\models`. Run pytest with `WREN_MODELS_DIR=%TEMP%\wren-t06-v7\models WREN_TEST_MODEL=small.en`. Earlier full runs in this pass may have read that folder; nothing was written to it.
  - `check-pages.mjs` serves `dist/`, so run `npm run build` first or it fails with `ERR_HTTP_RESPONSE_CODE_FAILURE`.
  - Release builds already compile every crate at opt-level 3. Only debug builds hashed slowly.
- **Next step:** the Mac verification agent runs the checklist above. Then merge into `feat/cohere-transcribe-2-and-model-picker` and run the queued head-to-head dictation timing.

## Cohere Ticket 04 landed: manifest, Model picker commands, settings migration (2026-12-08)

- **Branch:** `t3/cohere-manifest-model-settings` (T3 worktree `t3-a5f2b790-085961c6b631dae8`), based on `458cd0b`. Fast-forward merged into `feat/cohere-transcribe-2-and-model-picker` at `c31cf74`; not pushed. Re-checked on the integration branch: `cargo test` `554 passed; 0 failed; 17 ignored`, `node scripts/unit-tests.mjs` passed, `tsc --noEmit` exit 0.
- **Decided by Maximilian (2026-12-08):** push the branch (done, `origin/feat/cohere-transcribe-2-and-model-picker`), accept the slow Cohere load on Windows, and publish the static decoder himself via Claude. It was published to `Kamo23/cohere-transcribe-2.0-nano-wren-onnx` at rev `6921adc6fb75f31880f7eacfd3ce5060b70bfa72` and pinned in `c84c80d`. The token was used once from a T3 secret file, and the file was deleted. A real load from the manifest's file set took 10.8 s, with 95 ms per 10 s clip.
- **Ticket 05 merged (2026-12-09, `c5f4eab`).** The picker, the Cohere banner and friendly names were checked in the browser mock only; there is no live Tauri run yet. After the merge I corrected the Windows Cohere download size in the mock and page checks from 1.1 GB to 921 MB, since the static decoder is 185 MB instead of 369 MB (`288abe4`). Re-checked: `npm run build` OK, `node scripts/unit-tests.mjs` passed, `node scripts/check-pages.mjs` "all checks passed". The model descriptions ("Most accurate.", "Fastest. English only.", "Slower. Takes your Dictionary as a text prompt.") and the banner copy wait for Maximilian's review. "Most accurate" and "Fastest" have not been measured against all three models.
- **Ticket 05 running (2026-12-08):** an Opus 5.5 high delegate in its own worktree from `c31cf74`. The brief tells it not to use the ticket's unmeasured banner claim ("15% fewer errors and half the memory"), and to use only numbers from `verification.md`.
- **Done:** Cohere Nano is the default and the first Setup model on both platforms. The manifest has `remotePath`, per-file `repo` and `revision`, and a three-row `catalog`. The `0d57cb6` venv check is ported and applies to Cohere Nano and Parakeet. There are six new IPC commands with TypeScript bindings. `cohereOfferResolved` is in settings, and updaters keep their model. The full answer, with command shapes and the static-decoder snippet, is in `.scratch/cohere-transcribe-2/issues/04-manifest-model-manager-and-settings.md`.
- **Results:** `cargo test` 554 passed and 0 failed. Clippy shows 26 warnings against the baseline 27, with 0 new in touched files. Node unit tests and `tsc` pass.
- **Not done:** the Mac `cargo test` (Ticket 06), the UI (Ticket 05), and a live Hugging Face download.
- **Costly to rediscover:**
  - Picker downloads stage in `model-downloads/`, never `setup-cache/`. Any `setup-cache/` folder makes `unfinished()` reopen Setup, and a finished Setup deletes that folder.
  - A user who never saved a setting has no `settings.json`. `adopt_installed_prior_default` in `lib.rs` keeps the Parakeet or Whisper model already on disk, so they don't land on Cohere Nano and Setup.
  - `save_settings` keeps Rust's engine model, compute type and offer flag (`keep_picker_state`). A page copy loaded before a switch can't revert the switch.
- **Next step:** Ticket 05 (UI), building on the commands in the Ticket 04 answer.

## Cohere Transcribe 2 Nano default and Model picker: Ticket 01 landed, paused for usage reset (2026-12-08)

- **Branch:** `feat/cohere-transcribe-2-and-model-picker`, cut cleanly from `origin/main` (`71d0b63`). Not pushed; no PR opened.
- **Completed:**
  - Locked all 12 design decisions across 2 `grill-with-docs` rounds with Maximilian in `GLOSSARY.md`, `docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md`, `.scratch/cohere-transcribe-2/spec.md`, `.scratch/cohere-transcribe-2/verification.md` (7 empirical gates V1 to V7), and 6 task-graph tickets `.scratch/cohere-transcribe-2/issues/01..06-*.md` (commit `3eb4e68`).
  - Completed and fast-forward merged **Ticket 01** (`f9f34a4`): extracted `GlossaryTrie` and `ConservativeGlossaryPostCorrector` into `sidecar/wren_sidecar/glossary_bias.py`, added optional `transcript_mode` (`"clean"` | `"verbatim"`) and `is_cohere_model_dir` across Python sidecar and Rust engine protocol (dictation sends `Clean`, meetings send `Verbatim`). Verified raw output: `pytest sidecar/tests -v` (`75 passed in 9.97s`), `cargo test --manifest-path src-tauri\Cargo.toml --lib` (`533 passed; 0 failed; 17 ignored` in 21.45s), 0 Clippy warnings in touched code.
  - Pre-fetched and SHA-256 hashed Windows ONNX graphs (`Masterx/cohere-transcribe-2.0-nano-ONNX` rev `631c0c4e`) and upstream English reference fixtures (`CohereLabs/cohere-transcribe-2.0-nano` rev `5c711e69`) into `C:\Wren\bench\models\` (untracked, `%LOCALAPPDATA%\Wren` untouched).
  - Completed read-only Mac recon on linked 8 GB M2 Mac (`environmentId: 8dfac4df-75fb-4822-b848-6862dc31548a`, project `mcp:d3caf284-6f2f-4c2b-b32c-2f34c1a2d7f1`): verified cached 8-bit MLX weights (`a672c2ff`), 41-clip Mac corpus, 7 custom words, 6 silence clips, `mlx 0.32.5` + `pytest 9.2.0` venv, and `cargo 1.95.0`. All exact paths and hashes are logged in `.scratch/cohere-transcribe-2/verification.md`.
- **Not done:**
  - **Ticket 02** (`02-cohere-windows-onnx-backend-and-bench.md`): Windows `cohere_onnx_backend.py` + RTX 3060 Ti benchmark (Gates V1, V2).
  - **Ticket 03** (`03-cohere-mac-mlx-backend-and-bench.md`): macOS `cohere_mlx_backend.py` + 8 GB M2 Mac benchmark (Gates V1, V3).
  - **Ticket 04** (`04-manifest-model-manager-and-settings.md`): `runtime-manifest.json` (`remotePath`, picker catalog, Cohere default), `onnxruntime-gpu` venv guard from `0d57cb6`, on-demand model download/cancel/remove, non-blocking upgrade banner state, `MeetingService::is_active()` switch guard, setup script pins (Gate V5).
  - **Ticket 05** (`05-frontend-model-picker-and-upgrade-banner.md`): 3-row Model picker UI in Settings, top upgrade banner, friendly display names, unit/page/screenshot checks (Gate V6).
  - **Ticket 06** (`06-code-review-and-end-to-end-verification.md`): two-axis `code-review` + fixes + Gate V7 live sidecar smoke checks on Windows and Mac.
  - Note: Ticket 01's T3 worktree (`t3/shared-glossary-transcript-mode` at `C:\Users\maxha\.t3\worktrees\Wren\t3-c78ff57f-991e5784f8ec2580`) still exists on disk and can be cleaned up when finishing the feature.
- **Costly to rediscover:**
  - `Masterx/cohere-transcribe-2.0-nano-ONNX` `decoder_model_merged.onnx` already outputs `log_softmax` logits of shape `(1, 1, 16384)` and accepts hoisted `cross_attn.{0..3}.encoder.{key,value}` from `encoder_model_fp16.onnx`. Its `decoder_model_merged_fp16.onnx` is actually a duplicate of the INT8 CPU decoder (see `quantize.py` line 55); testing a true FP16 CUDA decoder only requires running `quantize.py`'s `make_fp16` transform on `decoder_model_merged.onnx` keeping `rotary_emb` in FP32.
  - Local `main` (`f3743b8`) is 5 commits behind `origin/main` (`71d0b63`); always diff/base against `origin/main` (`71d0b63`).
  - Rust 1.98 Clippy reports 27 pre-existing lints on untouched baseline files, so check for 0 new warnings in modified files rather than assuming `-D warnings` is clean on baseline.
  - `%LOCALAPPDATA%\Wren\runtime\.venv` is a pre-v0.1.20 venv without `onnxruntime-gpu`; use `C:\Wren\bench\out\_win_final_venv\Scripts\python.exe` (`onnxruntime-gpu 1.23.2`, `tokenizers 0.23.3`, `pytest 9.2.0`) for all Windows tests and benchmarks and never touch `%LOCALAPPDATA%\Wren`.
- **Model switch (Maximilian, 2026-12-08 21:20):** from Ticket 02 on, every delegate runs on Claude Opus 5.5 at effort high (provider `claudeAgent`), not Gemini on Antigravity. The first Gemini runs of Tickets 02 and 03 stalled at 20:17 when the Antigravity quota ran out and were cancelled. The Opus delegates resume their partial work: Ticket 02 in worktree `C:\Users\maxha\.t3\worktrees\Wren\t3-2e676436-4e658d39956cb04e` (branch `t3/cohere-windows-onnx-backend`, uncommitted `cohere_onnx_backend.py`, `test_cohere_onnx.py`, `engine.py`), Ticket 03 on the Mac in `bench/out/cohere_t2/wren_cohere_mlx_dev/` (encoder bf16 BatchNorm folding drift was being fixed).
- **Ticket 03 landed (2026-12-08, `545cf7a`).** The Mac MLX backend is on the integration branch but not yet wired into `engine.py`. Gate numbers are in `verification.md` under "Ticket 03 checkpoint". Two misses are open: clean-mode WER is 55 errors against a 53 target, and the process footprint is 1.10 to 1.21 GB against 1.00 GB. Ticket 03b on the Mac is working on both. The trie bias default is 3.0, above the 2.5 sweep the spec asked for.
- **Tickets 02 and 03 resolved (2026-12-08).** The Windows ONNX backend was merged in `40ba834`. The Mac MLX backend is wired into `engine.py` (`5b158c4`). The Mac memory cap and bias 2.0 on both backends landed in `55c2d51`. Sidecar suite on Windows: `97 passed, 19 skipped`. Everything is in `verification.md` under the Ticket 02 and 03b checkpoints. Open items for Maximilian: (1) publish `decoder_static_fp16.onnx` and its `_data` file, built by `C:\Wren\bench\out\cohere_win_bench\make_static_decoder.py`, to his Hugging Face account; until then Windows falls back to Masterx's FP32 decoder at about 460 ms for 10 s; (2) push the branch so the Mac can run Ticket 06; (3) Windows load plus warm-up takes 5.9 to 7.4 s because of CUDA graph capture. The Ticket 03b agent warned that `engine.Handler` never passes `transcript_mode`; that is true only of the Mac's older branch. On this branch Rust sends Clean for dictation (`session.rs:938`).
- **Exact next step (after usage resets):**
  - Read `.scratch/cohere-transcribe-2/spec.md`, `.scratch/cohere-transcribe-2/verification.md`, and `.scratch/cohere-transcribe-2/issues/02-cohere-windows-onnx-backend-and-bench.md` + `03-cohere-mac-mlx-backend-and-bench.md`.
  - Launch **Ticket 02** (Windows ONNX backend + RTX 3060 Ti benchmark) and **Ticket 03** (macOS MLX backend + remote 8 GB M2 Mac benchmark) in parallel on `feat/cohere-transcribe-2-and-model-picker`, then continue through Tickets 04, 05, and 06.

## PR #13 built: Windows has no title bar (2026-12-04, night)

- **Decided (Maximilian, 2026-12-05):** the Snap Layouts flyout check is waived. PR #13 ships with the speed work.

- **Branch:** `plan/windows-no-title-bar`, pushed, PR #13 (no longer a placeholder). Not merged, not released.
  `main` is merged in.
- **Done:** the window buttons in the page, Snap Layouts hit area, top-corner resize fix, the review's fixes.
  Ticket with every check and number: `.scratch/windows-no-title-bar/issues/01-buttons-in-the-page.md`.
- **Not done:** the Snap Layouts flyout hasn't been seen (off on Maximilian's PC; see "Left for Maximilian" in
  the ticket). Not run on a Mac: the Mac code path is unchanged and its 64 shots match main.
- **For PR #15:** a new flaky-test suspect, `meetings::session::tests::backlog_is_capped_and_marked_not_transcribed`
  (sleeps 300 ms, then wants 5 dropped clips). It failed once in a full `cargo test` right after a screenshot
  run, then passed 20 of 20 alone and in the next full run.
- **Costly to rediscover:**
  - Windows PowerShell 5.1 strips double quotes from arguments to `node`, so live scripts pass page
    JavaScript to `scripts/lib/cdp-eval.mjs` as a file. `cdp-eval.mjs` now has `--press <key>`.
  - Posted mouse messages can't test the maximise hit area's hover or click: `TrackMouseEvent` checks the real
    cursor and sends the leave at once. `.live-test/pr13/pr13-snap.ps1` uses the real mouse, only when the PC
    has been idle 2 minutes, and puts the cursor and the Snap setting back.
  - Writing `EnableSnapAssistFlyout` in the registry doesn't reach a running Explorer.
- **Decided (Maximilian, 2026-12-04):** the look is approved as built, the logo row stays 6 px below the page
  name, and PR #13 is not merged yet.
- **Next step:** when Maximilian says so, merge PR #13 (a push to `main` releases). Seeing the Snap Layouts
  flyout once is still open, his to do or to waive.

## PR #15 merged: microphone audio loss fixed, timing-sensitive tests fixed (2026-12-04, early morning)

- **Merged 2026-12-04** as `b763d58` (squash), after Maximilian said to merge it. CI "Type-check and build" passed on `29782cc`. Not released.
- **Maximilian said to tackle PR #15**, so its two tickets were built on `plan/mic-overruns-and-rust-tests`.
- **Microphone (ticket 01).** Under CPU load the installed Wren loses audio: 110, 149 and 111 ms in three 2 minute runs with every core
  busy. Cause: cpal was built without its `realtime` feature, so its WASAPI capture thread ran at normal priority and whole 10 ms packets
  were dropped. Fix: `cpal = { version = "0.18.2", features = ["realtime"] }`, 0 ms lost in every run after. An xrun on its own loses
  nothing (5 xruns, 0 ms lost on a quiet PC). Each mic stream now logs one `microphone stream stopped` line with xruns, gaps and `lost_ms`
  instead of one warning per xrun. Details and numbers: `.scratch/mic-and-tests/issues/01-microphone-overruns.md`.
- **Rust tests (ticket 02).** Sets of 100 `cargo test` runs with every core busy named 11 tests that fail under load; all are fixed.
  `backlog_is_capped_and_marked_not_transcribed` failed every loaded run and is the likely failure of 2 December. One was a real bug:
  a tap made while a slow mic opened flashed the popup (`Session::run` now reads queued key events before `tick()`). The session test
  waits now fail at 10 times their quiet-machine time, since they only guard against hangs. The last set, at `6a95f96`, passed 100 of
  100. Plain `cargo test` at `e61c332`: Windows 519 passed, 0 failed; Mac 573 passed, 0 failed. Details: `.scratch/mic-and-tests/issues/02-rust-tests.md`.
- **Tools added.** `examples/mic_probe.rs` (xruns, gaps, lost ms, wall clock, digital-silence runs). The load loop is described in
  ticket 02; its scripts lived in `%TEMP%\wren-flaky` (`loop.sh`, `spin.mjs`) and are not in the repo.
- **Not done, needs Maximilian:**
  - A real meeting with the fix (the done-when of ticket 01).
  - The Mac microphone under load: the T3 terminal on the Mac has no microphone permission, so `mic_probe` got only zeros. Either grant
    it to T3 Code in System Settings, Privacy, Microphone, or read the new `microphone stream stopped` lines in the Mac logs after he
    uses a build with this branch. The Mac logs show 35 xruns from 24 November to 4 December.
- **Costly to rediscover:**
  - On Windows cpal's xrun is `AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY`; on the Mac it is `kAudioDeviceProcessorOverload`. The audio
    timeline is the measure: compare each block's capture time with where the last one ended (`GapTracker`).
  - A crate-level `#![cfg(windows)]` cannot switch off an example: rustc then reports a missing `main`. Examples that call the Windows
    API need a folder with a stub `main.rs`.
  - `backlog_is_capped_and_marked_not_transcribed` failed every run with the CPU full. Run the loaded loop before calling a test fixed.
- **Next step:** Maximilian does a real meeting on a build from `main` and says whether to release.


## PR #14 built: Mac checks, two banners, bold spacing (2026-12-04)

- **Done, on the MacBook, on `plan/c2-ui-polish`:** with two banners at 960 x 640, an open meeting no longer scrolls the page.
  Under a banner the meeting's minimum height is 340 px instead of 440. The bold spacing has a known cause: WebKit's fast text path
  with Inter's variable font. The 0.001 px letter-spacing stays, and now covers My notes and the transcript as well, which had the
  same narrow space. The traffic lights were confirmed in the released 0.1.16. "Undo", one banner and the starfield's clear area
  were confirmed in the Mac's WKWebView. Results: the comments in `.scratch/c2-ui-polish/issues/01-mac-checks-and-banner-scroll.md`.
- **Tests:** build, unit tests and page checks pass, and Home is pixel-identical. The `gallery-home` chart tooltip shot is flaky
  even with no change.
- **Costly to rediscover:** the Mac's full-screen T3 hides Wren's window from Accessibility, but `screencapture -l <id>` still captures
  it. `.scratch/c2-ui-polish/tools/wk.swift` measures pages in the system WebKit without showing a window. It needs animations
  switched off, and a non-persistent data store, or it measures a cached build.
- **Not done:** a `tauri dev` run, and seeing two banners in the released app (it needs Accessibility switched off).
- **Next step:** Maximilian's yes to merge (squash locally with the noreply address, then fast-forward `main`). A release is a separate yes.


## Parked: three more placeholder PRs, and the Mac clean-up (2026-12-04)

- **Maximilian confirmed on 0.1.16:** the Mac updated, dictation and hands-free work on the Mac, and a Teams call works.
- **Parked, tickets only, don't start or merge before he says so:**
  - PR #14 `plan/c2-ui-polish`: the last Mac checks, two banners at 960x640, the bold spacing cause.
  - PR #15 `plan/mic-overruns-and-rust-tests`: whether the overrun warnings lose sound, the unnamed Rust failure, `hotkey_probe` on the Mac.
  - PR #16 `plan/onboarding`: a spec for a first-run flow. Grill it with him before cutting tickets.
- **Mac clean-up, done:** a T3 subagent deleted the Mac's `.live-test/` (2.7 GB) and found no test-app folders in `~/Library`. Wren Test
  wasn't running. `tccutil reset` refused all three test IDs ("No such bundle identifier", the apps were never registered), so any leftover
  "Wren Test" permission row has to be removed by hand. It left `com.maximilian.wren.prooftest` in `~/Library/WebKit` and `Caches` (under 1 MB),
  origin unknown. The real Wren was untouched and passes `codesign --verify`.

## Parked: Windows window buttons inside the app, PR #13 (2026-12-03)

- **Done:** PR #13 (`plan/windows-no-title-bar`) holds a ticket only: `.scratch/windows-no-title-bar/issues/01-buttons-in-the-page.md`.
- **Not done:** the fix. Maximilian wants to come back to it himself, so don't start it or merge the PR before he says so.
- **Decided:** it replaces title bar decision 8 in `docs/design/redesign/DECISIONS.md` (native frame on Windows, kept for Snap Layouts).
- **Uncertain:** the reference. His message was read as "T3 screenshot", and that screenshot didn't arrive.
- **Next step:** when he asks, confirm T3 Code is the reference, then build on that branch.

## C2 redesign released as v0.1.16 (2026-12-03, just after midnight)

- **Released:** Maximilian said to merge and push it live without more testing. PR #12 was merged, `main` is `34c1cf3`, and the release run 46992098387
  passed all 4 jobs. `latest.json` points at 0.1.16 for Windows and the Mac.
- **How it was merged:** one squashed commit, made locally with the noreply address, then a plain fast-forward push to `main`. GitHub's merge button
  puts his personal email on the commit, and the pre-push hook in `.git/hooks` refuses commits with it. A normal merge would also have put about
  170 commits in the release notes. The full history is on `redesign/c2-build` (GitHub). Don't delete that branch, the docs cite its commits.
- **Not tested:** a real dictation or meeting in the redesigned Mac app, a Teams call on either system, and the last Mac fixes on a Mac.
  v0.1.16 itself hasn't been installed or opened by an agent.
- **Open, not urgent:** microphone overrun warnings (15 in a 14 second meeting, older than the redesign), the unnamed Rust test failure of
  2 December, `examples/hotkey_probe.rs` not compiling on the Mac, two banners at 960x640 still scroll an open meeting.
- **Wren Test on the Mac:** `.live-test/mac-real/` in the Mac's Wren folder. Maximilian has the clean-up steps.
- **Next step:** he updates both computers and tells us about anything that looks or works wrong.

## Hill climb finished: pass 2 stopped after round 5 (2026-12-02, evening)

- **Branch:** `redesign/c2-build`, pushed to GitHub at `c0a0be0` with Maximilian's yes (2026-12-02). No PR, merge or release. The installed Wren is untouched.
- **Done:** Home approved as finished. Pass 2 rounds 0 to 5: 8.4412, 8.7486, 9.0231, 9.0769, 9.2653, 9.1519. Round 5 is kept. After it, the
  "In short" box was made as wide as the text (`d0cd990`). That fix wasn't scored.
- **Decided:** see "Maximilian's decisions" at the top of `docs/design/redesign/hillclimb/MORNING.md`.
- **Not done:** the 9.5 target, a Teams call in the real app, and the Mac half of ticket 15.
- **Uncertain:** GPT Sol's open flags 1 and 3 in MORNING.md (how judges read the gates, very long meeting titles).
- **Costly to rediscover:**
  - `check-pages` fails its load-in and recording-timer checks while builders run. Run it on a quiet PC.
  - T3 returns judge answers through `task_status`. `collect.mjs` reads them from the session transcript.
  - Judges reverse earlier requests, and can score identical pixels 0.12 apart.
- **Design questions:** none open. The "Hands-free" pill, the behaviour changes and the 1320 px cap all stay (Maximilian, 2026-12-02).
- **Real-app test on Windows:** passed, both halves. Results: `docs/design/redesign/after-hillclimb/REAL-APP-TEST.md`. The Rust failure didn't come back
  in 37 runs, and its cause is unknown. Microphone overrun warnings are older than the redesign, and 15 in a 14 second meeting is unexplained.
- **Mac half of ticket 15:** the subagent's part is done, see the top comment in `.scratch/wren-c2-redesign/issues/15-live-check.md`. Five display
  problems are fixed in `6f6bd69`, pushed.
- **Maximilian's Mac dictations (2026-12-02, 22:19) went through the installed 0.1.15,** so the redesign is untested by him there.
- **Permissions cleanup:** Maximilian ran the `tccutil` command, and his installed Mac Wren still pastes (he confirmed both, 2026-12-02).
- **Wren Test is ready on the Mac** (`.live-test/mac-real/`, never launched by an agent). Maximilian has the steps for his dictations and a Teams call.
- **Not pushed:** the second round of Mac fixes (top comment in ticket 15). Not looked at on a Mac yet, except the bold spacing and `y` 26.
- **Next step:** Maximilian's result from Wren Test, then the clean-up. Then, each with his yes: push, a PR into main with PR #10 brought in, a release.

## C2 build done, hill climb paused after pass 1 round 6 (2026-12-02, afternoon)

- **Branch:** `redesign/c2-build`. Nothing pushed, merged or released. The installed Wren is untouched.
- **Done:** tickets 01 to 14 and the Windows half of 15, the code review and its fixes, and hill climb pass 1
  rounds 0 to 6. Home went from 8.1167 to 8.9458. Round 4 was reverted.
- **Read first:** `docs/design/redesign/hillclimb/MORNING.md` (scores, open questions, what is below standard), then
  `hillclimb/decisions.tsv` and `HILLCLIMB.md`.
- **His rules now:** don't revert a lower round unless he says so, and builders run at high effort. Council unchanged.
- **Not done:** pass 2, the Mac half of ticket 15, and the SPEC/DECISIONS update for where Home left the mock-up.
- **Costly to rediscover:** `hillclimb/collect.mjs` copies judge answers from the session transcript. Pass the exact
  average to `score.mjs`, because two decimals can flip keep and revert. Merging two branches that both append to
  `scripts/unit-tests.mjs` can drop a closing line.
- **Next step:** Maximilian answers the open questions and says: more pass 1 rounds, or pass 2.

## Redesign: hill climb set up, not run (2026-12-02, late)

- **Written.**
  - `docs/design/redesign/SCORING.md`: 8 gates (pass or fail, from DECISIONS.md), 8 criteria scored 1 to 10,
    and the four references with Maximilian's notes.
  - `docs/design/redesign/HILLCLIMB.md`: the overnight rules.
- **His correction.** The C2 mock-up does NOT outrank the references. Judges never see it. Home is judged
  against the references and SCORING.md like every other page.
- **Council seats.** All three answered a test task on 2026-12-02: Claude Opus 5.5, GPT 6.2 Sol and
  Gemini 4 Neon at xhigh.
- **My additions.** Maximilian removed all of them except one: after a revert, rounds compare with the
  last kept round. Gone are the round caps, the plateau stop, the 06:00 cut-off, the per-round change limits,
  Home frozen in pass 2, and "a failed gate reverts the round". The only stop rule left is every criterion
  at 9.5.
- **Council check.** HILLCLIMB.md was lined up with the tstack council skill:
  - known issues on ticket 15's Windows list get fixed before the baseline
  - models are resolved with `orchestrator_capabilities` at the start of each run
  - the judges' brief makes the review read-only
  - nothing in the repo is edited while a judge runs, and answers are checked as they arrive
  - `summary.md` records findings, disagreements and the next changes
  - a failed seat just runs without it, and an unreadable answer counts as "no score"
  - the council review table goes in MORNING.md and the final reply
- **Not done.** The build (tickets 01 to 15) and the hill climb itself.
- **Next step.** Maximilian reviews SCORING.md and HILLCLIMB.md. Then start the build at ticket 01.

## Redesign: 15 build tickets published (2026-12-02, night)

- **Setup.** The Matt Pocock skills are set up for Wren. `CLAUDE.md` is new and has an "Agent skills" section.
  `docs/agents/` holds the issue tracker (local markdown in `.scratch/`), the default triage labels and the
  single-context domain docs.
- **Tickets.** `.scratch/wren-c2-redesign/`: `spec.md` has the sources and rules, including the rules for the
  parallel page tickets. The tickets are in `issues/01` to `issues/15`:
  - 01 screenshot tool
  - 02 split page styles
  - 03 colours, fonts and themes
  - 04 window frame
  - 05 shared parts
  - 06 to 12 pages (Home, Meetings, History, Dictionary, Stats, Settings, Setup), built in parallel with one
    subagent each
  - 13 load-in
  - 14 Starfield setting
  - 15 live check
- **Ticket 04** is done after a Windows run. All Mac checks moved to ticket 15's Mac half, which waits for
  Maximilian and doesn't gate the council hill climb. Maximilian asked for this.
- **Not started.** No app code has changed.
- **Next step.** Ticket 01. The frontier after it is 02 and 03, then 04 and 05, then 06 to 12 in parallel.

## Redesign: design fully locked in, C2 with stats row D (2026-12-02, night)

- **The pick.** Maximilian picked **stats row D, lead stat**. Everything is now locked in, and the
  review bar's stats default is D.
- **Docs.**
  - SPEC §11 "Look" and "Home" are rewritten as the C2 design rules. The old Willow light-theme rule is replaced.
  - New decision record: `docs/adr/0001-dark-first-c2-design.md`.
  - DECISIONS.md says "Everything is locked in".
- **The design reference** is `docs/design/redesign/directions/c2/home.html`, with these defaults: dark,
  Inter for both fonts, A's dotted tiles, dither band on, starfield off, stats row D.
- **Not started.** Building C2 into the app. No app source has changed on this branch.
- **Next step.** Plan and build every main-window page in C2: Home, Meetings and the open-meeting view,
  History, Dictionary, Stats, Settings, Setup. The popup gets the new accent, and the starfield becomes a
  real setting. After that, run Maximilian's council hill climb on the result.
  - The scope is DECISIONS §7. The title bar decision is §8.
  - SPEC §11 says what the pages hold.
  - The C2 mock-up's `home.css` has the colour values to copy into `src/styles/tokens.css`.

## Redesign: C2 options locked in, four stats-row versions built (2026-12-02, evening)

- **Locked in** (DECISIONS.md, "Locked in after reviewing C2"):
  - Direction C2, dark theme.
  - Inter for headings and body. The font question is closed.
  - A's dotted tiles, and the dither band on.
  - The starfield is off in the mock-up. It becomes a real Wren setting, off by default.
- **Stats row.** Maximilian found the four stat tiles too bloated. C2 now has four stats-row versions on the review
  bar's "Stats row" switch, or with `?stats=a|b|c|d`:
  - **A.** Today's version.
  - **B.** Trimmed tiles: label, number and context line only.
  - **C.** One line, 56 px tall. Hovering a stat shows its details.
  - **D.** Time saved as a large lead number, with the other three small beside it.

  The comparison image is `directions/compare/stats-row-all.png`, and the full set of shots is in
  `c2/shots/stats-row/`. The Tiles switch only affects stats row A.
- **Next step.** Maximilian picks a stats-row version. Then build every main-window page in C2 and run the
  council hill climb.

## Redesign: C picked, C2 mock-up built (2026-12-02, later)

- **The pick.** Maximilian picked direction C for its layout, spacing, font sizes and look. He wants three
  things taken from A: the purple colour, the round-dot charts and the starfield. A second grilling round
  settled the details, which are in DECISIONS.md under "Pick". C2 is in `docs/design/redesign/directions/c2/`.
  C is unchanged.
- **Review bar.** `shared/review-bar.js` has a C2 button and opt-in switches. A page opts in with
  `data-review-switches`. The C2 page uses Starfield (on/off), Dither band (on/off) and Tiles (A dots or C strips).
  URL parameters: `?starfield=off&dither=off&tiles=c`.
- **Screenshots.** `directions/compare/c2-*.png`, plus the builder's own in `c2/shots/`.
- **Choices the builder made.** The dot scale fits the card height. The streak uses two rows of 7 round dots,
  because one row of 14 doesn't fit at 960. On the tallest days the hover label sits beside the dots.
- **Open.**
  - Tiles: A style or C style. He wants to decide this himself with the review bar switch.
  - Whether the starfield becomes a real setting in the app.
  - The font question is still open.
- **Next step.** Maximilian reviews C2, possibly over more grilling rounds. Then build every main-window page in
  C2 and run the council hill climb he asked for.

## Redesign: Home mock-ups A to D built, waiting for Maximilian's pick (2026-12-02)

Branch `design/home-directions`. Maximilian isn't happy with Wren's UI. We ran a grill-with-docs
session using five references from his vault and T3 Code. Everything decided is in
`docs/design/redesign/DECISIONS.md`. The words are in `GLOSSARY.md` (new, repo root).

- **Done**
  - Four Home page mock-ups, each a standalone HTML page in `docs/design/redesign/directions/{a,b,c,d}/home.html`.
    Four parallel Opus 5.5 subagents built them at extra-high effort from `directions/BRIEF.md`.
  - Every page shares `directions/shared/`: the same fake data (`data.js`), all candidate fonts (`fonts.css`),
    and a review bar (`review-bar.js`). The bar switches direction, Mac or Windows frame, 1200×800 or 960×640,
    heading and body font, and replays the load-in. URL parameters `?noanim=1&bar=0&theme=light&os=windows&size=960`
    are there for screenshots.
  - Comparison screenshots and the script that made them are in `directions/compare/` (`node docs/design/redesign/directions/compare/screenshot-all.mjs`).
  - All 8 pages (4 directions × 2 themes) render with no console errors.
  - Reference images are in `docs/design/redesign/references/`. That folder is git-ignored because the images are
    third-party.
- **Directions**
  - **A, Main.** Inter, lavender, Quarra-style dense grid.
  - **B, Quiet.** Geist Serif with Geist, lavender, mostly empty black, one huge number.
  - **C, Dither.** Instrument Sans, lime, a Nightshift-style dithered band. The logo is recoloured lime.
  - **D, Warm frame.** Hedvig Letters Serif with Sans, orange, warm charcoal, page inset in a rounded frame.
    The logo is recoloured orange.
- **Not done (on purpose)**
  - No self-scoring loop. Maximilian said to pick a direction first, then build it out fully, then run a
    council hill climb on it.
  - The app source is untouched. SPEC §11 is not rewritten yet. That happens after the pick.
- **Open**
  - The font. He disliked Fulcrum's large-text font, which may be close to Inter. The review bar lets him try
    any font on any direction.
  - The logo colour in C and D.
- **Next step.** Maximilian picks a direction, possibly mixing parts from several. Then build out every
  main-window page in that direction (scope in DECISIONS §7), rewrite SPEC §11, and write a decision record
  for the switch from Willow's light theme to dark.

## Released: v0.1.14 (2026-11-26, afternoon)

Maximilian approved PR #9 ("merge it and release the update"). PR #9 (`plan/mac-claude-key-file`) merged into
`main` with a merge commit (`44a0e4281eccccdcf4afe9bc6bfde17291a2fe61`), with `WREN_RELEASE_PLATFORMS=both` and
`WREN_SIGN_MACOS=self-signed`. Release run `45819513129` succeeded (all 4 jobs): **Wren v0.1.14** is live with
the Mac `.dmg` + `.app.tar.gz` + `.sig`, the Windows `x64-setup.exe` + `.sig`, and `latest.json`, so installed
copies on both platforms will offer the update.

- **What shipped:** macOS stores the Claude API key in a private `0600` file in Wren's roaming folder, moves any
  existing Keychain entry once (and drops `claude-api-key.moved-from-keychain` so the Keychain is never read
  again), both platforms cache the key per launch under a lock (`KeyCache`), Windows stays on Credential Manager,
  and macOS Settings copy explains the private file.
- **What still needs Maximilian:** after updating the Mac to **v0.1.14**, click **Allow** one last time (the
  one-time move out of Keychain), then confirm the next update doesn't prompt. Still open: **PR #8**
  (`followup/needs-maximilian`) and the **Pill idea** below. Local worktree `C:\Wren-keyfile` and superseded
  draft branch `fix/mac-claude-key-file` can be cleaned up whenever convenient.

## Released: v0.1.13 (2026-11-26, morning)

Maximilian reviewed and said "merge and push it live". `WREN_RELEASE_PLATFORMS` set to `both`, PR #7 merged
with a merge commit (`9fcf627`; #1, #4, #5, #6 show as merged). Release run 45778588228 succeeded (all 4 jobs):
**Wren v0.1.13** has the Mac `.dmg` + updater `.app.tar.gz`, the Windows `x64-setup.exe`, and `latest.json`,
so installed copies on both platforms will offer the update. Still open: PR #8 (the checks that need
Maximilian, in `docs/superpowers/plans/2026-11-27-needs-maximilian.md` on that branch). After updating, the Claude
clean-up switch starts **off** for anyone who had Ollama clean-up on; switch it on in Settings first.

### Open after the release (2026-11-26)
- **Pill idea** (not filed yet): with Tidy Text on, show the target app's icon in the recording pill. Open question
  to Maximilian: for websites in a browser, show (A) the browser icon, (B) built-in icons for known sites, or
  (C) downloaded favicons. My pick is B. He said "a couple of features" for PR #8; the second one hasn't been named yet.
- AI clean-up confirmed working live on Windows 0.1.13 (log: coding category, 802 ms, Claude's text pasted).

## Status (2026-11-27, overnight "full stop") — one update combining PRs #1, #4, #5, #6 (branch `update/wren-four-prs`)

Built overnight 26→27 Nov under **full stop**: everything built, tested on Windows and the MacBook, reviewed,
and left as **one open PR for Maximilian to merge**. Nothing was merged or released. What needs him is in a
separate docs PR (branch `followup/needs-maximilian`, brief `docs/superpowers/plans/2026-11-27-needs-maximilian.md`).

### What's in the update
1. **#1 Mute gap** (`meetings/speakers.rs` `muted_during`): a slow Teams read no longer turns a muted gap
   into "unknown"; the clip walks reading by reading with the last known state (≤ 60 s). Test fails before
   (`left: None, right: Some(true)`), passes after.
2. **#4 Windows notes export**: Save as PDF (hidden WebView2 `PrintToPdf`, A4/Letter by region, one at a
   time, window never shown) and an **Email** button (decision: brief's option B — `.eml` draft, `X-Unsent: 1`,
   opens in the default mail app). Windows toolbar: Copy · Email · PDF · Word · Regenerate. Mac unchanged.
3. **#6 Claude clean-up**: Ollama removed; Haiku 5.5 default (Sonnet 5.5 option) using the Meeting-notes key;
   per-app styling (Coding / Email / Messaging / General from app name + window/tab title); coding style
   Rewrite (default) or Tidy; spoken slash commands in coding apps; own spend counter in "This month".
4. **#5 Speaker accuracy groundwork**: "Save call diagnostics" switch (off by default; JSONL next to the
   meeting audio, deleted with it after 24 h); replay benchmark `cargo run --example speaker_replay`;
   synthetic fixtures (five-person 14/15 = 93.3%, one-person 6/6); test-call guide
   `docs/meetings-speaker-test-call.md`. **Line splitting not built** (Mac transcriber timestamps drift).

### Decisions made overnight (for Maximilian to know)
- #5 built without the brainstorm (he said "get as much done without me"): only measurement tools that change
  no behaviour; the brainstorm + improvements are in the follow-up brief.
- #4 Share on Windows = Email (.eml) button, per the brief's recommendation.
- Old Ollama clean-up settings migrate to Haiku **with the switch off** (review S2): clean-up used to stay on
  the computer and now sends text to Anthropic, so the user opts in again from the card that says so.
- Clean-up safety checks gained three guards (review): a Rewrite reply must keep ≥ 40% of the dictation's
  words; replies opening "Sure / Okay / I'll / Here's / Of course / Got it" (not said) fall back to the plain
  text; a spoken what/why/how question (or "tell me what…") answered without a "?" falls back too.
- Combined branch merges the four PR branches, so **merging it with "Create a merge commit"** marks #1, #4,
  #5, #6 as merged too (a squash wouldn't).
- `WREN_RELEASE_PLATFORMS` left at `mac` — **set it to `both` just before merging**
  (`gh variable set WREN_RELEASE_PLATFORMS --body both`), or the release skips Windows.

### Proof (raw numbers, final head)
- Windows: `cargo test --lib` 493 passed / 0 failed; clippy 20/24 warnings = same as main; `npm run build` ok;
  unit tests 38 passed; page checks 170 passed.
- MacBook: `cargo test --lib` 546 passed / 0 failed at 0a4c732 (610dedc after it only changes platform-independent
  clean-up checks, tested on Windows); release build
  `npx tauri build --no-bundle` compiles (0 warnings); page checks 170 passed; live app detection via
  `examples/foreground_probe.rs` (Claude/T3/Terminal → coding, Mail/Gmail → email, Messages → messaging).
- Real Claude API (Haiku 5.5, key from Credential Manager, never printed): 8 cases, every reply used, median
  ~510 ms, ~$0.0004 per 8 clean-ups.
- Live real debug app on Windows: clean-up in Notepad / "Claude" / Gmail / WhatsApp windows (380–510 ms
  Claude), `/compact`, no-key state; PDF (A4, `%PDF-`, Unicode OK; second PDF refused while one runs);
  `.eml` written and opened in new Outlook (sign-in wall); diagnostics switch persists; JSONL written.
- Review: Opus 5.5 at high effort (Maximilian swapped it in for GPT in the loop), 3 rounds → APPROVE.
  Fixed S1–S5, N1–N3, M1; declined M2 (a misfire only pastes the plain tidied text).
- UX polish pass: long toasts wrap and stay 7 s for export errors; "Windows Settings → Apps → Default apps"
  wording; spend line without "~$0.00 across 0 notes"; plainer diagnostics help.

### Not done / not proven (also in the follow-up brief)
- Speaker test call with real people/devices; Email draft in a signed-in Outlook; clean-up in the installed
  Mac app (Keychain); Copy in Outlook/Gmail; PDF on a Letter-region PC.
- `C:\Wren-live.lock` (empty folder at C:\ root) couldn't be deleted by agents — delete by hand.

### Next step
Maximilian reviews the update PR → sets `WREN_RELEASE_PLATFORMS=both` → merges with a merge commit → watches
the release run (rerun `--failed` if the macOS runner isn't acquired) → does the checks in the follow-up brief.

## Status (2026-11-25) — Mac update: permissions survive updates; notes select/copy/export (branch `feat/notes-export`)

Spec: `docs/superpowers/specs/2026-11-25-notes-export-design.md` (builder-checked; notes part not yet approved
by Maximilian). Maximilian's priorities: **Mac first**, **Mac-only release** (Windows update later), and the
permissions bug first because it stops his dad using Wren at all.

### The permissions bug (dad's Mac after v0.1.9: "needs Accessibility / audio recording" though both are on)
- Cause: no Apple signing secrets, so CI shipped **ad-hoc** signed apps. TCC ties permissions to the signature's
  designated requirement; ad-hoc = this build's cdhash, so each update is a "new app". Toggling the switch doesn't
  help (it belongs to the old signature); `tccutil reset` or remove (−) + re-add does.
- Maximilian's MacBook was unaffected because the old update helper re-signs non-Developer-ID updates with a local
  "Apple Development" identity (it has one; dad's Mac has none).
- Fix (option A, Maximilian's choice; B = $99 Developer ID declined for now):
  - Self-signed cert "Wren Self-Signed Code Signing" (20 yr). Backup: `%USERPROFILE%\Documents\Wren signing\`
    (.p12 + password + README). Secrets `MAC_SELF_SIGNED_P12`, `MAC_SELF_SIGNED_P12_PASSWORD` set on Kamo2323/wren.
  - CI `WREN_SIGN_MACOS=self-signed` (variable set) signs like the ad-hoc path with that identity and fails unless
    the designated requirement names the certificate. Untrusted cert is fine; its keychain must be on the search
    list (`--keychain` alone fails — tested on macOS 26.4).
  - Updater helper keeps builds signed by that cert as shipped (`MAC_RELEASE_SIGNING_IDENTITY`).
  - Updater: a release without this platform's entry = "up to date" (was an error).
  - **Fix permissions** button (banner, Setup, Meetings card, Settings row) → `tccutil reset Accessibility|
    Microphone|AudioCapture com.maximilian.wren` (no password needed) then the Accessibility prompt.
  - CI `WREN_RELEASE_PLATFORMS=mac` (variable set) + `dry_run` input. Docs: `docs/RELEASING.md`.
- Also done: enhanced notes are drag-selectable (`.md { user-select: text }`) + page check (fails without the fix).

### Verified
- Windows: Rust lib 443 passed / 0 failed, 0 build warnings; JS unit tests passed; page checks all passed.
- MacBook (T3 child): 0 warnings, lib 498 passed; helper test with dummy bundles: self-signed update logged
  "Keeping the published Wren release signature" and kept its Authority; ad-hoc control re-signed with Apple
  Development; designated requirement identical across rebuilds (certificate leaf, no cdhash); `tccutil reset`
  for an app in ~/Applications exit 0, no password; screenshots fine (hint since shortened).
- CI dry run 45628440589 (branch, Mac only, nothing published): success. `designated => identifier "com.maximilian.wren" and certificate root = H"fcac734a…"`; update signature verified with the app key.

- **Released v0.1.11 (Mac only)** at 2026-11-25 14:17 UTC from `main` 309e58e (run 45630553676; Windows job
  skipped; `latest.json` lists only `darwin-aarch64`). v0.1.10 was the dry run's number (never published).

### Not done / next
1. Confirm on dad's Mac and Maximilian's Mac: update to v0.1.11, press Fix permissions, allow, dictation and a
   meeting work; then the next update keeps permissions with no clicks.
   After updating, each Mac needs **one** last reset (signature changes from ad-hoc/Apple Development to the
   cert): press Fix permissions and allow. On Maximilian's Mac the v0.1.9 helper may re-sign the first
   self-signed update with Apple Development, so his one reset may come one update later.
2. **Notes export (update 2) — built under "full send", PR from `feat/notes-export`.** Copy (HTML + plain on
   Windows via CF_HTML; HTML + RTF + plain on macOS), Save as Word (`docx` 9.6.1, built in `src/lib/notesExport.ts`,
   saved via tauri-plugin-dialog in `src-tauri/src/notes_export/mod.rs`), Save as PDF + Share (macOS only,
   `notes_export/macos.rs`: off-screen WKWebView → NSPrintOperation; NSSharingServicePicker). Windows shows
   Copy · Word · Regenerate; macOS adds Share · PDF. Decisions: direct buttons instead of an Export ▾ menu
   (one click each); notes Copy is NOT excluded from clipboard history (a deliberate document copy); save
   dialogs run in Rust so the page never picks a writable path; .docx bytes must start with `PK`.
   Proof: unit tests (unzip the .docx), page checks click every button, live Windows end-to-end on the real
   debug app (CDP + temp WREN_HOME: Copy → clipboard HTML Format + clean text; Word → native Save As → file),
   live Mac example `src-tauri/examples/notes_export_proof.rs` (pasteboard types, 4-page A4 PDF, Share picker,
   two PDFs at once → one refused). Review: Gemini 4 Neon xhigh (GPT usage unavailable), 2 rounds, approved;
   S8 (doubled margins) declined with the Mac measurement. Not proven: Mail compose subject (Mail not set up on
   the MacBook), clicking the buttons inside the installed Mac app (needs Automation permission for T3 Code).
   Pre-existing flaky test: `meetings::session::tests::backlog_is_capped_and_marked_not_transcribed` (300 ms sleep).
   **Merged as PR #3 (squash f8e7fd6) and released v0.1.12 Mac-only** on 2026-11-25 18:54 UTC (run 45675231813;
   attempt 1 was cancelled by GitHub — "job was not acquired by Runner of type hosted", macOS capacity — and the
   rerun passed). Signed by the same certificate as v0.1.11 (`certificate root = H"fcac734a…"`), so Macs already
   on v0.1.11 keep their permissions through this update.
3. **Windows update: draft PR #4** (`feat/windows-notes-export`), brief at
   `docs/superpowers/plans/2026-11-26-windows-notes-export.md`. Set `WREN_RELEASE_PLATFORMS=both` before merging it.
4. **Speaker accuracy on big calls: draft PR #5** (`feat/transcript-speaker-accuracy`), brief at
   `docs/superpowers/plans/2026-11-26-transcript-speaker-accuracy.md`. Maximilian: the plan is NOT fixed —
   brainstorm it with him via `/egm:egm-brainstorm` before building anything.
5. **AI clean-up through Claude, app-aware (Wispr Flow style): PR #6** (`feat/claude-ai-cleanup`), brief at
   `docs/superpowers/plans/2026-11-26-claude-ai-cleanup.md`. Brief only, nothing built. Maximilian's
   decisions are in the brief (Haiku 5.5 default + Sonnet toggle, Ollama removed, browser tab titles,
   coding apps toggle Rewrite/Tidy); settle its open questions with him before building.

## Status (2026-11-25) — Public readiness: in-app speech setup, portability, updater, signing

Branch `t3/speech-onboarding-portability`, based on `origin/main` 09c8cfd (the two unrelated Teams
commits fb41104/d3988fb were dropped from this branch). Not merged, no PR yet (parent agent files it).
Teams/Meetings capture, transcripts and Claude notes are untouched.

### Completed
- **First-run speech setup in the app** (`src-tauri/src/runtime_setup/`, `src/pages/Setup.tsx`): pinned
  manifest `sidecar/runtime-manifest.json` (uv 0.12.13 + SHA-256, Python 3.12, every model file with
  size + SHA-256). Downloads resume with HTTP Range; venv built in `runtime/.venv.staging` and swapped
  in only after `import` works; Wren-made model folders replaced, others moved aside; `setup-cache/`
  removed on success (uv's package cache freed right after the swap). Engine waits in a new
  `NeedsSetup` state instead of crash-looping; setup is Done only when the real engine says Ready.
  UI: sizes/free space, step progress, Pause/Continue, errors + Try again, ready check (mic meter,
  macOS Accessibility row, try-it box). Settings → Speech engine → Repair speech setup.
- **Profile portability**: default name is now empty (meeting lines say "Me", Home says "Hi there.");
  a saved `meetingName` is kept (Maximilian's settings.json has it saved). Settings label "Your name".
- **Build portability**: release/live-test default to `<checkout>\.cargo-target`, `.release-out`,
  `.live-test` (git-ignored); `release.sh` → `.release-out-macos`. No owner paths in script defaults.
- **Updater**: anonymous by default; token/`gh` fallback only with `WREN_UPDATE_PRIVATE=1` (build or run
  time). Build-time `WREN_UPDATE_REPO=owner/repo|none` + `WREN_UPDATE_PUBKEY` for forks. macOS update
  helper no longer re-signs a Developer ID build.
- **Release workflow**: `WREN_SIGN_WINDOWS` / `WREN_SIGN_MACOS` variables request Authenticode or
  Developer ID + notarization; fail closed (missing secrets, failed verify, publish-time proof file).
  Details: `docs/RELEASING.md`. `scripts/sign-windows.ps1` (import / Tauri overlay / verify).
- Test seam `WREN_TEST_NO_HOTKEY=1` (like `WREN_TEST_AUDIO`).
- Windows: WebView2 microphone permission auto-allowed for Wren's own page only (fresh profiles got
  a "tauri.localhost wants to use your microphones" bubble).

### Proof (raw numbers; screenshots and logs in `C:\Users\maxha\.t3\proof\wren-speech-onboarding\`)
- `cargo test --lib`: 431 passed, 0 failed, 15 ignored; 0 build warnings. `node scripts/unit-tests.mjs`:
  30 PASS. `npm run build` ok. `node scripts/check-pages.mjs`: 144 PASS. `nsis-template.mjs --check` ok.
- Real app, empty profile: offline error → online setup (uv, Python, packages in ~3 min, models) →
  pause → continue → hard kill mid-download → relaunch resumes → warm-up → Ready.
  `wren --selftest` on that runtime: SELFTEST PASS, large-v3-turbo on CUDA, warm-up clip 277 ms.
- Existing runtime (read-only via `WREN_RUNTIME_ROOT`): no setup shown, engine Ready, files unchanged.
- Installer payload: wren.exe + `_up_/sidecar` (py, both uv.lock files, warmup.wav), no Python/models.
- Authenticode wiring with a throwaway self-signed cert: installer, packaged wren.exe, uninstaller and
  NSIS plugins signed + timestamped; `-RequireTrusted` and the unsigned build correctly fail.

### Found by the real run and fixed (6178cca, a5306e5)
- Pause after the runtime swap left the engine "Speech stopped" → now restarts into needs-setup.
- Kill during the backup-model download reported setup finished → stays open until complete.
- WebView2 mic prompt blocked the ready check (and the Settings mic test on fresh installs).
- CI verify pointed at `target\release\wren.exe` (unsigned leftover) → now verifies the payload.

### NOT done / needs Maximilian or other hardware
- **macOS not run** (no Mac here): setup flow (MLX, `/usr/bin/tar`, statvfs), mac UI rows, the
  `macos_apply_script` change (syntax-checked with `sh -n` only), Developer ID/notarization steps.
- **No trusted publisher certificate / Apple Developer account**: real Authenticode `-RequireTrusted`
  and notarization are unproven; the workflow has never run with signing on.
- **Chord dictate → paste not run live**: his Wren was running and both would react to the chord.
  Engine transcription was proven by the self-test. To finish: quit Wren, then
  `scripts\live-test.ps1 -Wren <proof exe>` with the proof profile (`WREN_RUNTIME_ROOT`).
- Resume offset (Range) is proven by unit tests; the live log doesn't record byte offsets.
- **Decision for Maximilian**: while the repo is private, his installs no longer update anonymously.
  Set repo variable `WREN_UPDATE_PRIVATE=1` (CI builds keep the gh fallback) or user env
  `WREN_UPDATE_PRIVATE=1` on his PCs; remove before going public.
- App identifier `com.maximilian.wren` kept on purpose (changing it breaks upgrades, WebView2 data
  and macOS permissions). Sidecar pytest not run (no sidecar Python changed).

### Review round 1 (Sol) — disposition (commits eac58fc, 2eb6250)
- **S1 fixed.** Engine status events carry the engine's generation (`session::app::tagged_status`);
  stale engines' events reach neither the UI nor setup; setup completes on the Ready of the engine it
  started (set under the status lock, so no race). Test `a_no_change_repair_waits_for_the_new_engine…`;
  live: no-change repair on a complete profile → Done (log: gen 0 "shut down" `current:false`, gen 1 Ready).
- **S2 fixed.** `setup-repair-pending` marker written before anything changes, cleared only on the new
  engine's Ready; a pause, plain retry (`repair=false`) or relaunch repairs again. Tests
  `repair_intent_survives_pause_retry_and_relaunch…`, `a_readable_but_corrupt_model_fails_the_repair_check`.
  Live: same-size zeroed `tokenizer.json` → repair → app killed → relaunch reopens setup ("A speech
  repair didn't finish") → plain retry ran `repair: true` → only that file re-fetched, pinned hash restored.
- **S3 fixed.** Plan, preflight (`space_needed`, one function for both) and progress count only what is
  left (`.part` + staged files). Percent labelled "overall", detail "models: x of y". Test
  `a_partial_download_only_counts_what_is_left`; live: after pause, main model 1.1 GB left (532 MB kept),
  needs 1.9 GB instead of 2.4 GB.
- **S4 fixed.** `examples/verify_update.rs` runs the app's `verify_signature` with the key built into the
  same build; both release jobs run it after signing; update-signing exit codes checked. Local: official
  key vs throwaway-signed file → FAIL; matching fork key → OK; wrong version → FAIL.
- **S5 fixed.** uv only runs when unpacked this run from the re-hashed archive; cleanup only deletes files.
  Live: a planted fake `uv.exe` in `setup-cache` was replaced, never run.
- **Self-test CPU fallback fixed.** Passes when the clip transcribes, names the device. Live:
  CUDA → `large-v3-turbo ready on cuda … 272 ms` PASS; `CUDA_VISIBLE_DEVICES=-1` + unreachable proxy →
  `small.en ready on cpu (processor fallback, no CUDA: slower) … 1547 ms` PASS.
- **Found in the live proofs and fixed (2eb6250):** a reopened setup didn't say why and offered "Download
  about 1 MB"; now it shows the reason and labels the button Check and repair / Continue setup.
- A real network drop happened during the round-2 run: the clear "connection dropped… try again" error,
  partial kept, retry finished the download.
- Checks at eac58fc: Rust lib 435 passed, 0 failed, 15 ignored, 0 warnings (lib + examples); 30 JS unit
  tests, 144 page checks, frontend build OK; workflow YAML valid. 2eb6250 (UI only): tsc + 144 page checks.
- Round-2 screenshots: `C:\Users\maxha\.t3\proof\wren-speech-onboarding\screenshots\r2-01-first-run-setup-screen.png`,
  `r2-02-progress-packages-overall.png`, `r2-03-progress-models-overall.png`,
  `r2-04-resume-counts-only-what-is-left.png`, `12-repair-reopens-after-crash.png` (before the 2eb6250 wording).
  Self-test logs: `selftest-cuda.txt`, `selftest-cpu-fallback.txt` in the same folder.

### Review round 2 — disposition (commit afc923b; S4/S5 handled by the parent in its own worktree)
- **S3 (staged files) fixed.** `download::fetch` deletes a finished staged file that fails its pinned
  checksum or size before downloading its replacement (never installed models: only the setup cache).
  `staged_bytes` credits exact-size finished files and `.part` files no bigger than the file; wrong-size
  finished files and oversized `.part` files count nothing. Tests:
  `a_damaged_finished_file_is_removed_before_its_replacement_downloads` (full-size corrupt, oversized,
  short; fails with the fix disabled), `a_damaged_finished_file_next_to_a_partial_one_resumes_the_partial`
  (Range resume kept), `staged_bytes_count_only_what_a_resume_keeps`.
- **R2-1 (engine swap order) fixed.** `EngineSwap` takes the generation inside the swap turn, so
  generation order is install order and the installed engine is always current. `replace_engine`
  returns a floor; setup completes on the first Ready of any engine installed after it (settings saves
  and manual restarts converge; no gating needed). Callers reviewed: `save_settings` (floor ignored),
  setup's `installed` hook (floor awaited), `engine_restart` (same engine, same generation). Tests:
  `generations_follow_install_order_under_overlapping_replacements` (8 overlapping swaps),
  `a_settings_change_that_overtakes_setups_engine_still_completes_setup`. Live: repair → setup's engine
  (gen 1) overtaken by a beam-size save (gen 2) → gen 1 events `current:false` → Done on gen 2's Ready
  in 6 s; setting restored (gen 3 Ready). Script: `C:\Users\maxha\.t3\proof\wren-speech-onboarding\tools\overlap.mjs`.
- Checks at afc923b: Rust lib 440 passed, 0 failed, 15 ignored; 0 warnings (lib + examples); JS unit
  tests pass. One run saw `meetings::session::tests::backlog_is_capped_and_marked_not_transcribed` fail
  (pre-existing fixed 300 ms sleep under load); 5/5 alone and the next full run passed. Not touched.

### Remaining gaps (exact)
- macOS: nothing run here (parent has a Mac for independent proof).
- Trusted Authenticode / Developer ID / notarization: no credentials; never run with signing on.
- The CI `verify_update` step was proven locally in debug only, not in Actions.
- Chord dictate → paste not run live (his Wren running); engine transcription proven by self-test.
- No live low-disk test; the space check for a resume is unit-tested.

### Next step
Parent: independent review, then PR from `t3/speech-onboarding-portability` to `main`.

## Status (2026-11-24, building) — Meetings feature on branch `feat/meetings`

- Plan: `docs/superpowers/plans/2026-11-24-meetings.md` (native execution). Ledger with every ruling:
  `.superpowers/sdd/2026-11-24-meetings/progress.md` (git-ignored) — read it first when resuming.
- Done: Tasks 1–5, 7, 8 (storage/retention, segmenter, speaker attribution, Teams UIA reader + probe,
  Windows Teams process-loopback capture via the `wasapi` crate, recorder service, commands/tray/quit guard).
- Task 6 (macOS tap + AX reader) is delegated to a T3 thread on the MacBook; on macOS the Teams source is a
  `Silence` placeholder until that work is merged into `meetings/commands.rs::make_sources`.
- Done since: Tasks 9 (Claude client), 10 (enhanced notes), 11 (UI + Settings), 13 (Windows live).
- Windows live (`WREN_LIVE=1 cargo test --test meeting_live -- --ignored --nocapture`): 3/3 clips via system audio,
  dictation p50 219 → 224 ms with a meeting running, WAVs aligned, Medium note via Opus 5.5 in 8.3 s (~$0.02).
- Installed on this PC: local build `rel-20261124-210444-b3c728e4` (v0.1.0 + Meetings). Don't click the sidebar
  Update pill until the Meetings release ships (it would install CI v0.1.3, which has no Meetings).
- Claude API key is saved in Windows Credential Manager (service "Wren", account "anthropic-api-key").
- Task 12 (macOS build + live) is running in a T3 thread on the MacBook.
- Waiting on Maximilian: Task 14 — a real Teams call with ≥ 1 other person on each machine, while
  `scripts/teams-call-probe.ps1` captures accessibility dumps (Windows; the Mac thread does the same there).
- Task 14 (Windows): one-person Teams call — 75 dumps; parser now reads the real self tile, mute button, title.
  Remote "speaking" label still unconfirmed (no second person).
- Task 15 council round 1: GPT Sol 4/10, Claude Opus 6/10, Gemini 4 Neon 6/10. All shared/Windows/UI fixes done
  (commits 5065cc7 … 14fb0d2); macOS-only fixes + a Mac Teams call running in a T3 thread on the MacBook.
  Maximilian's request: richer note formatting — done (headline box, action table, bold facts).
- Maximilian: the Mac app matters most (most meetings there); both apps must be bug-free.
- Council round 2 (on 627dc87): Opus 7/10, Sol 5/10, Gemini 7/10. Shared/Windows/UI fixes done (4d1434b, 9a0a848);
  macOS round-2 fixes running in a T3 thread on the MacBook.
- Council round 3 (on 0ec68be): Opus 8/10, Sol 5/10, Gemini 8/10. Shared/Windows/UI fixes done in d7751ea
  (mute fails closed before the first Teams read, the dictation record is kept for the whole meeting, quit waits
  for a starting meeting and cuts a long Stop short, the watcher is joined on stop, Windows reads every queued
  packet, notes flush on quit, auto notes wait 1.5 s). Verified: lib 396 passed, 0 warnings, 106 page checks,
  live Windows 3/3, p50 229→227 ms. macOS round-3 fixes running in a T3 thread on the MacBook (2026-11-25).
- Page check "day groups" was time-of-day flaky after midnight: it now accepts Today or Yesterday.
- Mac round-3 fixes merged (8af40b6), Windows re-verified. Council round 4 (at 8af40b6): Opus 8/10, Sol 5/10,
  Gemini 8/10. All three flag one shared privacy hole: a Me clip can be saved unmuted when the first Teams reads
  can't see the mute state. See the local ledger for the complete findings and rulings.
- **R4 shared, Windows and UI fixes complete (fb3e868, af85ec5, cc80e1f).** Me clips wait for a known mute read,
  saved Me rows in the 30 s before the first known read are reconciled and re-emitted, and unknown reads carry the
  last known mute state for 60 s. Stop drains the current Teams read before generating notes, and manual generation
  waits until the meeting ends. Confirmed quit stays latched through exit so an overdue start finishes as Ended
  without publishing live events. Terminal note events clear the generation snapshot first. Failed My notes drafts
  survive navigation and quit retries, tray Stop flushes immediately, and WASAPI drops its clients before leaving COM.
- **Windows verification:** Rust lib 402 passed, 15 ignored, 0 build warnings. npm build, JS unit and 114 page checks
  passed. Live 3/3 clips heard, dictation p50 220 ms idle → 228 ms recording. The live run used AllSound playback.
  The mute regressions used a fake Teams reader with SQLite, and the tray test simulated a throttled debounce.
  A real two-participant Teams call and native hidden-webview timing still need live confirmation.
- **R4 Mac fixes done by Sol (1dc8a7d, 248786c):** Mac lib 457 passed, 0 warnings, mac_tap live 8/8, live meeting
  3/3 with p50 1078→1085 ms (the Claude step was not run on the Mac: blocked by the approval check).
- **FINAL council round 5 (at 248786c): Opus 8/10, Sol 5/10, Gemini 8/10.** Still open: the 60 s mute carry-over
  only covers time inside a Teams reading (each ≤ 1 s), so a reading gap of over ~1 s while muted can save a line as
  unmuted (Sol critical, Gemini important; verified in `speakers.rs::muted_during`). Other open items are in the
  ledger ("Council R5 …"): ordinary Quit dropping a failed notes draft, Mac held-audio flush at a guessed rate,
  unbounded WASAPI activation wait, a 3 s wait for every Me line after a call ends, a double 15 s wait on quit.
- **Released (2026-11-25):** Maximilian chose to ship with the mute-gap bug open. `feat/meetings` was merged to `main`
  (09c8cfd) and pushed, and CI "Build and release Wren" run 45523315058 started.
- **Open: draft PR #2 https://github.com/Kamo2323/wren/pull/2** (branch `fix/meetings-mute-gap`): "Meetings: muted
  speech can leak when Teams readings pause". It holds a failing test
  (`speakers.rs::mute_state_carries_across_a_gap_between_readings`). Next step: fix `muted_during` to carry the last
  known mute state across gaps between readings (no 1 s cap, up to `MUTE_CARRY_MS`), make the test pass, re-run the
  session tests, then a live check on the Mac.
- Other open council items (ledger "Council R5 …"): ordinary Quit drops a failed notes draft; Mac held-audio flush
  at a guessed rate; unbounded WASAPI activation wait; a 3 s wait for each Me line after a call ends; a double 15 s
  wait on quit during a stuck start. Still needs Maximilian: a two-person Teams call (remote names, own tile).

## Status (2026-11-24) — Meetings feature: spec APPROVED (history)

### Completed
- Reverse-engineered Granola (static only; couldn't log in) and Notion AI Meeting Notes (static, no recording started):
  `docs/research/granola-teardown.md`, `docs/research/notion-meeting-notes-teardown.md`.
- Key takeaways: both capture mic and system audio as two separate 16 kHz streams (mic = "Me", system = "Them");
  both detect calls by "a known call app is holding the mic"; both get real names from the call app's UI
  (Granola reads Teams' active speaker via UI Automation on Windows / Accessibility on macOS); both do
  enhancement server-side (prompt text not in their bundles). Granola keeps "My notes" and "Enhanced notes" as separate tabs.

### Decisions so far (Maximilian, 2026-11-24)
- Council at the end: **regular** (Claude Opus 5.5, GPT Sol, Gemini 4 Neon, effort high), reviewing for Windows + macOS bugs; Mac testing via a T3 thread on "Lord's MacBook Pro" (project `/Users/maximilian/Code/Wren`).
- Meetings to support: **Teams desktop app only**.
- Enhancement uses his Anthropic API credit (Claude API, default model `claude-opus-5-5`; Rust has no official SDK, so raw HTTPS via reqwest).

### Next step
- Spec: `docs/superpowers/specs/2026-11-24-meetings-design.md` (builder-checked). His answers: manual start only (no auto-detect), local Whisper, Teams active-speaker names, keep audio 24 h, Short/Medium/Long enhanced notes. Then: muted-in-Teams lines excluded from notes (1a); no transcription notice (2a). Spec approved. Then approval → writing-plans → build on a feature branch → council → release.

Wren is Maximilian's free, local dictation app for Windows and macOS Apple Silicon (a Willow / Glaido replacement).

## Status (2026-11-24) — macOS Apple Silicon Port Verified Live & Released

### Completed
- **Full macOS Apple Silicon (`aarch64-apple-darwin`) port** matching Windows `v0.1.3` with zero Windows regressions:
  - **Local MLX speech engine (`sidecar/wren_sidecar/mlx_backend.py`, `sidecar/macos/{pyproject.toml,uv.lock}`, `scripts/setup-runtime.sh`):** Private Python 3.12 runtime under `~/Library/Application Support/Wren/runtime/` running `whisper-large-v3-turbo-q4` on Apple Silicon GPU (`mlx`, ~452 MB unified memory) with `small.en` fallback, glossary prompt biasing, temperature fallback, and `BrokenPipeError` clean exit.
  - **Global `Fn + Control` hotkey (`src-tauri/src/hotkey/macos.rs`):** CoreGraphics `CGEventTap` (`kCGEventTapOptionDefault`, Accessibility-gated) feeding the shared `ChordMachine` for hold-to-talk, double-tap hands-free, and window-tiling cancellation. Ignores Apple Silicon Globe/Fn/Control `KeyDown`/`KeyUp` keycodes (`59`, `63`, `179`) and gates device-specific Control flag bits on `MASK_CONTROL`.
  - **Non-activating floating popup (`src-tauri/src/popup.rs`):** Runtime-verified `WrenPopupPanel : NSPanel` (`NonactivatingPanel`, `NSStatusWindowLevel`, `CanJoinAllSpaces | FullScreenAuxiliary`) with `LSUIElement = true` in `Info.plist` and active-window display placement so the pill never steals keyboard focus.
  - **Clipboard backup, delayed-render read receipts & `⌘V` paste (`src-tauri/src/paste/clipboard_macos.rs`, `src-tauri/src/paste/mod.rs`):** `NSPasteboardItemDataProvider` with `TransientType` / `ConcealedType` / `AutoGeneratedType` privacy markers, serialized clipboard transactions, `changeCount`-guarded restore, and main-thread-cached keyboard-layout `'v'` keycode resolution (`CACHED_V_KEYCODE`).
  - **Accessibility pre-paste check & correction watcher (`src-tauri/src/watcher/ax_macos.rs`):** `AXUIElement` focus inspection with `AXManualAccessibility` hydration for Electron/Chromium apps and `AXNumberOfCharacters` guard for huge documents.
  - **App icons, menu bar tray, themes, and macOS self-updater (`src-tauri/src/{app_icons.rs,tray.rs,lib.rs,updater.rs}`):** `NSWorkspace` `.icns` rasterisation on the main thread, menu bar tray + `RunEvent::Reopen`, macOS `NSWindow` light/dark appearance sync, and atomic `.app.tar.gz` self-update staging with rollback.
  - **Frontend parity & dual-OS CI (`.github/workflows/release.yml`, `scripts/ci-release-meta.mjs`, `scripts/release.sh`):** Platform-aware `Fn + Control` / `⌘F` / `Start at login` / `Apple Silicon (MLX)` UI copy, Accessibility onboarding banner, signed local `scripts/release.sh`, and unified GitHub Actions builds publishing both `windows-x86_64` and `darwin-aarch64` in `latest.json`.

### Live macOS fixes caught & verified with Maximilian
1. **Global tap outside Wren (`9cc7bba`):** Removed the `kCGEventTapOptionListenOnly` fallback in `hotkey/macos.rs` so a missing Accessibility grant surfaces clearly instead of creating a self-only tap.
2. **Paste-time Carbon HIToolbox crash (`08f5b08`):** Moved `TISCopyCurrentKeyboardLayoutInputSource` / `TISGetInputSourceProperty` / `LMGetKbdType` strictly onto the main thread (`paste::refresh_v_keycode()`), eliminating `EXC_BREAKPOINT` (`_dispatch_assert_queue_fail`) on `wren-finisher`.
3. **Double-tap hands-free latching (`f6eaa71`):** Ignored Apple Silicon Globe `KeyDown` (`keycode 179`, observed live in `wren.log`) plus `59`/`63` in `hotkey/macos.rs` so tapping `Fn + Control` twice reliably enters `HandsFree` without cancelling the first tap or clearing `AwaitDouble`.

### Verification
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`: `259 passed; 0 failed; 1 ignored`.
- `WREN_LIVE=1 cargo test --manifest-path src-tauri/Cargo.toml --test engine_roundtrip`: `3 passed` (`large-v3-turbo-q4` on `mlx`, `452 MB`, p50 `1069 ms`, glossary biasing, crash recovery, orphan cleanup, zero dictated words in `sidecar.log`).
- `pytest sidecar/tests`: `38 passed`; `node scripts/unit-tests.mjs`: `20/20 PASS`; `node scripts/check-pages.mjs`: all passed; `--popup-check`: passed.
- Live verification on `/Applications/Wren.app` (`rel-20261124-142511-8d868e82`, signed with Apple Development cert): hold-to-talk, double-tap hands-free (3/3 after `keycode 179` filter), `⌘V` paste with `NSPasteboardItemDataProvider` read receipts (`25–57 ms`), and menu-bar background operation all verified live in T3 Code.

## Status (2026-11-23) — In-app updater silent no-op bug fixed & verified live (`v0.1.3`)

### Root cause
- Clicking **Update** in the sidebar downloaded and verified the signed NSIS installer, logged `update verified; exiting so the installer can finish`, and quit Wren — but `apply-update.ps1` never ran, `%LOCALAPPDATA%\Wren\logs\updater.log` was never created, and the installer + script stayed stranded in `%LOCALAPPDATA%\Wren\updates\`. Reopening Wren launched the unchanged `0.1.0` binary, which kept showing the Update button in an endless loop.
- **Why:** `spawn_install_helper` in `src-tauri/src/updater.rs` passed `CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP` (`0x0800_0208`) to `powershell.exe`. Per Win32 `CreateProcessW` semantics, `CREATE_NO_WINDOW` is ignored whenever `DETACHED_PROCESS` is set; Windows PowerShell 5.1 launched consoleless under `DETACHED_PROCESS` with null stdio exits immediately with status `0` without executing `-File`.
- Reproduced directly on Windows 11: `0x08000208` → `rc=0, log_exists=False, script_exists=True`; `0x08000200` (`CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`) → `rc=0, log_exists=True, script_exists=False` (survives parent process exit 150 ms later).

### Completed
- **Fixed `spawn_install_helper` (`src-tauri/src/updater.rs`, commit `fe80a97`):** Removed `DETACHED_PROCESS` so `powershell.exe` runs with `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP` (`0x0800_0200`).
- **Hardened `apply-update.ps1` & `UpdaterService::install` (`src-tauri/src/updater.rs`):**
  - Added early guard in `install()` against re-entry while `Downloading` or `Installing`.
  - Guarded `Wait-Process` with `if ($ParentPid -gt 0)` (so PID `0` never waits on Windows Idle) and added a post-timeout `Stop-Process -Force` fallback if the old `wren.exe` hangs past `UPDATE_WAIT_PARENT_SECS`.
  - Cached `$null = $proc.Handle` before `$proc.WaitForExit()` so `$proc.ExitCode` is never `$null` in Windows PowerShell 5.1, and launched the installer with `-WindowStyle Hidden`.
  - Added a post-install relaunch check: if the installer exits `0` but `wren` hasn't reappeared within 3 s via NSIS `/R`, `apply-update.ps1` starts `$FallbackExe` directly.
- **Added live integration test:** `updater::tests::spawn_install_helper_executes_installer_logs_and_cleans_up` spawns a real dummy parent + `spawn_install_helper` against a temp `.cmd` installer and asserts `updater.log` records exit code `0`, `/S /UPDATE /R` were passed, and both the installer and `apply-update.ps1` are cleaned up.
- **Released & verified live:** Pushed `fe80a97` to `main`, waited for CI to publish signed **`v0.1.3`**, installed the fixed local build via `scripts\release.ps1 -Launch`, and executed the full live update from `0.1.0` → signed `v0.1.3` using the exact `apply-update.ps1` + `0x08000200` spawn flags.

### Explicitly NOT changed
- No frontend, NSIS template, or floating popup changes were needed (`installer.nsi` `/S /UPDATE /R` and `RunAsUser` worked cleanly once `apply-update.ps1` actually ran).
- Local `scripts/release.ps1` still builds `0.1.0` from `tauri.conf.json`, so any future local `release.ps1` install will again offer the latest CI `0.1.<run>` version in-app until you update onto the CI build.

### Verification (raw output)
- `cargo test --offline --manifest-path src-tauri\Cargo.toml --lib`:
  `test result: ok. 259 passed; 0 failed; 11 ignored; 0 measured; 0 filtered out; finished in 17.58s` (including `updater::tests::spawn_install_helper_executes_installer_logs_and_cleans_up ... ok`).
- GitHub Actions on `fe80a97`:
  - `Windows frontend build` (`45193333112`): `completed success` (`47s`).
  - `Build and release Wren` (`45193333192`): `completed success` (`7m41s`), published **`Wren v0.1.3`** (`2026-11-23T14:29:04Z`).
- `scripts\release.ps1 -Launch`: built `rel-20261123-152148-79b5c0e5`, `SELFTEST PASS` (`large-v3-turbo ready on cuda in 10405 ms (963 MB VRAM); warm-up clip transcribed in 355 ms`), `RELEASE OK`.
- Live end-to-end self-update test (`0.1.0` → signed `v0.1.3` via `0x08000200` + `apply-update.ps1`):
  - `%LOCALAPPDATA%\Wren\logs\updater.log`: `Starting silent installer: C:\Users\maxha\AppData\Local\Wren\updates\Wren_0.1.3_x64-setup.exe /S /UPDATE /R` → `Installer finished with exit code 0`.
  - `%LOCALAPPDATA%\Wren\updates\` remaining files: `0`.
  - Installed binary `FileVersion`: `0.1.3`; Registry `DisplayVersion`: `0.1.3`.
  - Relaunched automatically (`wren.exe` pid `37328`): `Wren starting` (`version="0.1.3"`, `build="wren-build-id:ci-0.1.3-fe80a97"`), `speech engine ready` (`large-v3-turbo`, `cuda`, `1585 MB VRAM`), followed 15 s later by `Wren is up to date` (`current="0.1.3"`).

### Next step
- Maximilian's PC is now running signed **`Wren v0.1.3`** (both the Light/Dark UI redesign and the working self-updater), up to date with no stuck Update pill in the sidebar. Future pushes to `main` will update cleanly in one click.

## Status (2026-11-23) — Complete Light & Dark UI/UX Redesign Shipped

### Completed
- Implemented Maximilian's approved UI/UX overhaul across all five main-window screens in both **Dark Mode** (slate-navy `#1c232d` ground, soft gradient sidebar `#222e3b → #202630`) and **Light Mode** (`#fbfcff` ground, misty `#e9f0f6 → #f0f2f7` sidebar) with semantic violet, teal and amber accents throughout (`src/styles/tokens.css`, `src/styles/base.css`, `src/styles/components.css`, `src/styles/pages.css`).
- **Dynamic Light / Dark / System theme + Windows 11 titlebar sync:**
  - Persisted `theme?: "dark" | "light" | null` in `settings.json` (`src-tauri/src/settings.rs`), with an anti-flash pre-paint script in `index.html`, `src/lib/theme.ts`, top-right quick `Dark | Light` toggle in `src/App.tsx`, and `Appearance` (`Dark | Light | System`) in `src/pages/Settings.tsx`.
  - Replaced hardcoded `light_caption` with dynamic `apply_window_theme` in `src-tauri/src/lib.rs` and `set_window_theme` command in `src-tauri/src/commands.rs` (sets `DWMWA_USE_IMMERSIVE_DARK_MODE`, `DWMWA_CAPTION_COLOR`, `DWMWA_BORDER_COLOR`, `DWMWA_TEXT_COLOR` + Tauri window theme on startup and immediately when toggled).
- **Real Windows app icons + inline WAV playback:**
  - Added `src-tauri/src/app_icons.rs` (`app_icon` command) using Win32 `SHGetFileInfoW` + `GetIconInfo` + `GetDIBits` and a pure-Rust zero-dependency PNG encoder (verified with `tauri::image::Image::from_bytes`) to extract and cache authentic 32×32 icons for any Windows executable, paired with bundled crisp PNG/SVG brand artwork in `src/lib/appIcons.ts` and `src/lib/appIconPngs.json`.
  - Added `history_audio_ids` and `history_audio` commands (`src-tauri/src/store/mod.rs`, `src-tauri/src/commands.rs`) so History transcript cards display an inline play/pause seek bar whenever a local WAV recording exists on disk.
- **Redesigned screens:**
  - **Home (`src/pages/Home.tsx`, `src/components/WaveHero.tsx`):** Calm `Hi, Maximilian.` greeting, full-width waveform `Dictation activity` hero showing live **Time saved** (last 7 days, reactive to Settings typing speed), **Speaking speed**, and **Current streak**, followed by **Recent dictations** in softly tinted hairline cards with real app icons and a `View history →` link. Removed legacy unused `StatTile.tsx`, `DayStrip.tsx`, and `Card.tsx`.
  - **History (`src/pages/History.tsx`, `src/components/TranscriptCard.tsx`):** Search bar (`Ctrl+F` / `/`, `Escape` clears, violet search icon) + day filter dropdown (`All days`, `Today`, `Yesterday`, …), teal retention label, day-grouped hairline cards with real app icons, search `<mark>` highlights in both app names and text, Rust-safe click-to-copy, Fix a word, Delete confirm, and inline audio playback.
  - **Dictionary (`src/pages/Dictionary.tsx`):** Per-tab semantic accent colours (`Words` teal, `Replacements` violet, `Learned` amber), icon tabs with keyboard arrow navigation, tinted add forms, and tinted gradient list cards with `.tinted-icon` wells while preserving duplicate validation, toggle switches, candidate Keep/Undo, and Delete confirm.
  - **Stats (`src/pages/Stats.tsx`, `src/components/BarChart.tsx`, `src/components/LineChart.tsx`):** 3 pastel-tinted semantic summary tiles (`Words dictated` teal, `Time saved` violet, `Current streak` amber), violet `Words per day` chart with `7 days | 30 days` range toggle and dashed average line, amber `Time of day` bar chart, and teal `Speaking speed` trend chart with typing baseline — sized to fit cleanly above the fold at `1200×800` with `0 px` horizontal overflow.
  - **Settings (`src/pages/Settings.tsx`):** Quick section jump bar (`Appearance · Microphone · Dictation · Learning · AI clean-up · Speech engine · History · Updates`), new `Appearance` group, semantic tinted icon wells and gradient cards, teal 28-segment live VU meter, and all existing real settings preserved (mic test, typing speed validation, correction watcher, Ollama AI clean-up, engine specs & restart, delete history confirm, other dictation apps, GitHub updater).
  - **Sidebar (`src/components/Sidebar.tsx`):** Soft gradient rail, semantic active page icon accents, theme-adaptive `Update · vX.Y.Z` pill, and preserved `Ready` / `Speech stopped` engine footer.

### Explicitly NOT changed
- **Floating recording popup pill (`src/popup/`, `popup.html`):** Left 100% untouched per Maximilian's instruction (zero diff).
- **Deferred glitches 1 & 2** listed further down remain intentionally deferred.
- Temporary prototype directory `docs/design/proposals/` was removed before committing so `main` stays lean.

### Decisions & lessons learned
- Added `"Win32_Storage_FileSystem"` to `windows` crate features in `src-tauri/Cargo.toml` (required by `SHGetFileInfoW`, already in local offline registry cache).
- Fixed a subtle CSS overflow bug where `table.sr-only` inside charts ignored `width: 1px` due to `display: table` and inflated `.panel.scrollWidth` by 58–178 px; setting `display: block; clip-path: inset(50%); top: 0; left: 0;` on `.sr-only` and `position: relative;` on `.chart` brought horizontal overflow to `0 px` on every page and viewport.
- Wired Settings → Appearance directly to `AppShell.switchTheme` so changing Light/Dark/System updates the UI and Windows caption bar in 0 ms while persisting `settings.json` in the background.

### Verification (raw output)
- `cargo test --offline --manifest-path src-tauri\Cargo.toml --lib`: `258 passed; 0 failed; 11 ignored; 0 measured; 0 filtered out` (includes 3 new `app_icons` tests + `settings::theme` round-trip/default tests).
- `npm run build` (`tsc && vite build`): `✓ built in 819ms`.
- `node scripts/unit-tests.mjs`: `20/20 PASS` (`all unit tests passed`, including `theme`, `computeTimeSavedMs`, `appName`, and Rust-only clipboard guard).
- `node scripts/nsis-template.mjs --check`: `NSIS template up to date`.
- `node scripts/check-pages.mjs`: `57/57 PASS` (`all checks passed`, including 10 new checks covering waveform hero, real app icons, Dark/Light/Appearance theme switching, Home → History link, History day filter, and Stats 7d/30d toggle).
- Playwright visual + overflow sweep (`1200×800` & `960×640`, Dark & Light): `16/16 checks`, `overflowIssues=0`, visually inspected every screen in both themes.
- `powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Launch`: built `Wren_0.1.0_x64-setup.exe` (`4.1 MB`, `rel-20261123-145812-745e1949`), installed to `%LOCALAPPDATA%\Programs\Wren\wren.exe`, `SELFTEST PASS` (`large-v3-turbo ready on cuda in 12790 ms (1235 MB VRAM); warm-up clip transcribed in 453 ms`), relaunched in tray (`pid 24356`), `RELEASE OK`.

### Next step
- Maximilian can click the Wren tray icon right now to open the newly installed build and try Dark/Light mode, real Windows app icons, History audio playback, and the redesigned screens live.
- Push to `origin/main` triggers `.github/workflows/release.yml` to publish the signed GitHub Release for this redesign.

## Status (2026-11-02, overnight build in progress)

- Brainstorm finished in chat with Maximilian (egm-brainstorm). Concept: `docs/design/concept-input.md`.
- He approved an unattended overnight build: "I approve anything to make this app; just tell me everything
  that happened afterwards."
- Running now: Goldfish concept review, Willow teardown, Glaido teardown, speech-model benchmark.

## Decisions made with Maximilian (brainstorm, 2026-11-02)

- Hotkey: Left Ctrl + Left Win only. Hold to talk; double-tap for hands-free. No other global hotkeys.
- Speech-to-text runs locally on his RTX 3060 Ti. Completely free. English only (British accent).
- Standalone app, unrelated to Overseer.
- Always-on instant tidy-up (fillers, stray "i"). AI clean-up is a switch, off by default.
- No agent commands, no custom tools, no snippets, no per-app styles, no "longest dictation" stat.
- Dictionary that learns from corrected words; must work in the Claude desktop app if possible.
- History searchable, text + audio deleted after 3 days; daily totals kept forever for stats.
- Stats: time saved, WPM, streak, busiest hour, daily-use chart.
- Home: big stats on top, recent transcriptions as cards; click a card = copy to clipboard.
- Look: Glaido's layout (big, uncluttered) + Willow's light theme and finish. Popup sized like Glaido's.
- Name: Wren (picked by Claude; he can veto).
- OK to use his ~1,100 Willow recordings to benchmark models.

## Decisions made by Claude (and why)

- Tauri 2 (Rust + WebView2) + Python sidecar for speech. Rust gives a reliable low-level keyboard hook and
  small footprint (Glaido is Tauri); Python faster-whisper on CUDA is already proven on this PC (Overseer).

## Status (2026-11-02 ~10:10 UTC) — BUILT, INSTALLED, RUNNING

- All 11 plan tasks done, each reviewed (spec + quality) with fix rounds; UX polish pass; final whole-branch
  review (ready with fixes) → one fix wave → scoped re-review. Main = merge of `final-fixes`.
- Installed at `%LOCALAPPDATA%\Programs\Wren\wren.exe` (NOT `%LOCALAPPDATA%\Wren`, which is the data root —
  Tauri's per-user default would have put it there; uninstall would have deleted the data). Running in the tray.
- Verified on the installed build: self-test PASS; live test PASS (holds 10/10, hands-free, composer, focus never
  stolen, Start 0/50, release→paste p50 ~324 ms, Win+V history untouched, graceful quit, no orphan python);
  Task 9 live (learning 0.17 s, not-editable → copy); popup click rounds (copy / Undo / ×).
- Tests: cargo lib 248 pass; sidecar pytest 39; page checks 42; unit 11.
- Morning note for Maximilian: `docs/MORNING.md`. Every ruling: `.superpowers/sdd/PLAN/progress.md` (git-ignored
  ledger) — the morning note lists the ones that matter to him.

## Left / follow-ups

Maximilian, 2026-11-02 morning: using Wren, "working perfectly well"; **don't fix the two engine-failure glitches
for now — just keep them noted.** Start with Windows is on in Wren; he took Willow/Glaido out of startup.

- **Deferred glitch 1 — GPU out of memory (final review M-4):** an `Oom` from the sidecar is retried once on the
  same, still-Ready engine (`session.rs` ~1008-1029), then saved without text. With Unity or a big Ollama model
  filling VRAM, every dictation fails until Settings → Restart engine. Proposed fix: restart the engine (it falls
  back to CPU small.en if the card is still full) before the retry, and say "graphics card is full" in the error.
- **Deferred glitch 2 — lingering invisible popup (fix-wave re-review):** when the engine is Failed, the
  engine-stopped error shown during a hold has no hide time; if the recording then ends via the discard path (tap,
  Ctrl+Win+→, Cancel, Pause, quiet save — `session.rs` ~504-509) the window stays shown and clickable after the
  page fades it: an invisible pill-sized area at the bottom centre swallows clicks (opens Wren) until the next popup
  state. Proposed fix: in `recording_ended()`, also hide when the current state is an error with no hide time.
- Fix-a-word Undo leaves that dictation's corrected text in History (needs a `history_set_text` command).
- Not verifiable by automation (he checks): real-keyboard Start menu, Win+Shift+S / Win+V passthrough, first-word
  clipping with the real mic, accent accuracy live in Claude.
- Rebuild/reinstall: `powershell -ExecutionPolicy Bypass -File scripts
elease.ps1` (runs every step via WMI,
  outside the Claude app's MSIX sandbox). Don't run `cargo fmt` on the crate (reformats ~40 files).

## Status (2026-11-23) — In-app GitHub updater added

### Completed
- Added a full in-app updater backed by GitHub Releases (`src-tauri/src/updater.rs`, `src-tauri/src/commands.rs`,
  `src-tauri/src/tray.rs`, `src-tauri/src/constants.rs`, `src-tauri/src/paths.rs`, `src-tauri/src/lib.rs`).
- **Private repo today, public repo later with zero changes:** checks the unauthenticated public
  `releases/latest/download/latest.json` endpoint first (zero API rate limit once open-sourced); on 404 it
  automatically falls back to the GitHub REST API using `WREN_GITHUB_TOKEN`, `GITHUB_TOKEN`, or `gh auth token`
  (run silently with `CREATE_NO_WINDOW`) and strips the `Authorization` header on cross-host blob redirects.
- **Cryptographic verification + clean silent install:** every downloaded NSIS installer is verified with
  Ed25519 minisign (`minisign-verify`, matching `tauri signer sign --app-version <ver>` version binding) against
  `UPDATE_PUBLIC_KEY` before anything executes. Installing writes a small detached PowerShell helper under
  `%LOCALAPPDATA%\Wren\updates\apply-update.ps1` that waits for `wren.exe` to shut down cleanly (unhooking the
  keyboard and stopping the Python sidecar), runs `/S /UPDATE /R` (preserving `%LOCALAPPDATA%\Programs\Wren` and
  all user data), logs to `%LOCALAPPDATA%\Wren\logs\updater.log`, and relaunches Wren automatically.
- **Non-intrusive UI (similar to T3 Code):**
  - Sidebar (`src/components/Sidebar.tsx`, `src/styles/components.css`): completely hidden when up to date;
    shows a compact soft-indigo `Update · vX.Y.Z` button when a newer GitHub release is available. One click
    downloads with in-place progress fill (`Updating · 42%`), verifies, and restarts into the new version.
  - Settings (`src/pages/Settings.tsx`, `src/styles/pages.css`): dedicated `Updates` section with current
    version, manual `Check for updates`, release notes, progress bar, and error/retry controls. Also added
    `scroll-margin-top: 24px` to `.setgroup__title` so focus-scrolling into Settings groups never clips.
  - System tray (`src-tauri/src/tray.rs`): `Check for updates` item updates live to `Update available (vX.Y.Z)` /
    progress and jumps straight to Settings → Updates.
- **GitHub Actions CI release pipeline (`.github/workflows/release.yml`, `scripts/ci-release-meta.mjs`):**
  - Triggers on pushes to `main` (ignoring `docs/**` and `README.md`) and `workflow_dispatch`.
  - Auto-stamps `0.1.<run_number>` (or explicit manual version), builds the NSIS installer with
    `CARGO_TARGET_DIR` overriding `.cargo/config.toml`, signs with `npx tauri signer sign --app-version`, writes
    `latest.json`, and publishes the GitHub Release via `gh release create`.
- Generated the Ed25519 minisign keypair, uploaded `TAURI_SIGNING_PRIVATE_KEY` to GitHub Actions secrets on
  `Kamo2323/wren`, and backed up the keypair outside the repo at `%USERPROFILE%\.wren\updater.key` (`.pub`).
- Fast-forwarded local `main` to `origin/main` (`b4787a6`) before committing.

### Verification (raw counts)
- `npm run build`: succeeded cleanly (2.35s).
- `node scripts/unit-tests.mjs`: 18/18 passed (`all unit tests passed`).
- `node scripts/nsis-template.mjs --check`: `NSIS template up to date`.
- `node scripts/check-pages.mjs`: 47/47 passed (`all checks passed`, including 5 new updater UI checks).
- `cargo test --offline --manifest-path src-tauri\Cargo.toml --lib`: `255 passed; 0 failed; 11 ignored`
  (including 7 new updater tests covering semver, minisign + version binding, HTTPS validation, apply script,
  public download, private API fallback with auth-stripped redirect, and no-releases-yet handling).
- `scripts\release.ps1`: built `Wren_0.1.0_x64-setup.exe` (4.1 MB, `rel-20261123-035944-795d0c9a`), installed to
  `%LOCALAPPDATA%\Programs\Wren\wren.exe`, `SELFTEST PASS` (CUDA `large-v3-turbo`, 452 ms), `RELEASE OK`,
  restarted Wren in tray.

### Status / next steps
- Pushed to `origin/main` to trigger the first `.github/workflows/release.yml` Windows build & GitHub Release.
- Once that GitHub Actions run publishes `v0.1.<run_number>`, the installed Wren (v0.1.0) will detect it
  automatically (or immediately via Settings → Updates → Check for updates) so Maximilian can test the
  one-click self-update end to end.

### Decisions & lessons learned
- Built a custom Rust updater module (`reqwest` + `minisign-verify` + `semver`) instead of `tauri-plugin-updater`
  because `tauri-plugin-updater` cannot download assets from private GitHub repos (where `github.com/.../download`
  returns 404 and the GitHub REST API asset endpoint requires `Accept: application/octet-stream` + stripping
  `Authorization` on redirect). Using the exact Tauri `latest.json` + minisign format gives full compatibility
  plus seamless private→public transition.
- `.cargo/config.toml` is tracked and pins `target-dir = "C:/Wren/.cargo-target"`, so `.github/workflows/release.yml`
  sets `CARGO_TARGET_DIR: ${{ github.workspace }}\src-tauri\target` to keep builds inside the runner workspace and
  aligned with `Swatinem/rust-cache`.
- Do NOT put `createUpdaterArtifacts: true` permanently in `tauri.conf.json`, or local `scripts/release.ps1`
  would fail without the private signing key; CI runs `npx tauri signer sign --app-version` explicitly instead.

## Things to tell Maximilian (all in docs/MORNING.md)

- Glaido closed (not uninstalled); Willow wasn't running; both should come out of Windows startup before he turns
  on Wren's "Start with Windows".
- Win+V history lost ~12 older unpinned entries during Task 5's first tests (root-fixed).
- Notepad reopened his FILM5-DESIGN.md tab (unchanged); someone pressed real keys at 03:07 Prague; two OpenWith
  pickers closed; the Glaido study sent 5 silent clips to Glaido's servers.
- Downloads: models 2.0 GB, runtime 2.3 GB, Ollama qwen2.5:3b 1.9 GB, Handy source (MIT) for reference.
