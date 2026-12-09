# Ticket 06 review findings (for the fix pass)

The two reviews ran on `dd43e61` against `origin/main` (`71d0b63`): 06a covered standards and correctness, 06b covered conformance with the spec. The live checks are 06c (Windows) and 06d (Mac); their findings get added here when they report.

Status: fix pass done on `t3/fix-cohere-transcribe-findings` (from `d214837`), 2026-12-09. Not merged or pushed. The Mac checks are still open; see the checklist in `docs/HANDOFF.md`.

## Fix pass status

| # | Status | Commit |
|---|---|---|
| 1 | Fixed. First-run Setup keeps the manifest list. A Repair or a runtime-only run fetches the active picker model, small.en and the model the user asked for. `engine_files_missing` also checks the active catalog model. Five Rust tests cover first run, a Parakeet Repair, a runtime update for a picked model, a missing Parakeet folder and a custom model. | `4f3a935` |
| 2 | Fixed. Use and Remove are refused while Setup runs, in Rust and in the rows. | `363c18c` |
| 3 | Fixed. `speech_model_select` says whether a reload started; with no reload the row leaves Loading. | `501ade3` |
| 4 | Fixed. Both backends pin English. | `3c94e00` |
| 5 | Fixed. `cohere_guard.py` holds one token cap and repeat trim for ONNX and MLX. MLX tests are Mac-only. | `4d178de` |
| 6 | Fixed, wording for Maximilian to review: "Fewer errors than Parakeet in Wren's tests. Drops ums from dictation." | `f7dcb2d`, `76e939e` |
| 7 | Fixed. The dev script checks `decoder_static_fp16.onnx_data`; a unit test keeps both scripts in step with the manifest. | `fc95b44` |
| 8 | Fixed. The comment and Ticket 04 now give 6 to 12 s warm, median 7.9 s. | `faf2f84` |
| 9 | Fixed. The engine asks `resolve_cohere_model_dir`; a synced `-8bit` name with only `config.json` now uses the complete sibling. | `3580b87` |
| 10 | Fixed. The INTERNAL branch, `split_audio_energy` and the MLX VAD copy are gone. | `3580b87` |
| 11 | Fixed in Rust, with one `is_backup` that uses `BACKUP_MODEL`. `speechModels.ts` keeps its guard on purpose: it stops a stale list from offering Remove on small.en. | `29ff718` |
| 12 | Fixed. Without a picker, the row says "Set in settings. This computer can't switch speech models." | `29ff718` |
| 13 | Fixed. A switch's reload takes only the engine model, its compute type and the offer flag. | `fd61a95`, `b077b42` |
| 14 | Fixed. | `cad626a` |
| 15 | Fixed. Select and Remove clear a finished download status, and a done note shows only while it still describes its model. | `9f62c25` |
| 16 | Fixed by mechanism; not reproduced. The old code read 2109 MB in 4 of 4 runs here, after a clean exit and after a forced kill. The baseline now waits until the card's usage settles, for at most 2 s. | `f0dd96e` |
| 17 | Fixed. The row says "Checking…" while a file is hashed, both after the last byte and when a file already on disk is re-checked. | `af9ba51` |
| 18, 20 | Investigated; code left as it is. See below. | none |
| 19 | Fixed. A list reply sent before a newer download event can't overwrite it (`DownloadClock`). | `b77482a` |
| 21 | Fixed. A rejected request is answered with its own id when the line has one. | `ebe86a6` |
| 22 | Fixed. Tests pin bias 2.0 on both backends. | `496cc41` |
| 23 | Fixed for debug builds: sha2 now builds at opt-level 3 in dev, and hashing went from 46 MB/s to 1690 MB/s here. Release builds already compiled it at opt-level 3. | `b33dc10` |

**Findings 18 and 20, what was found.** On the 25.68 s fixture `en_us-1852`, the stream reuses its speculative tail. That tail is 23.34 s of VAD speech segments joined together, ending at the last speech frame plus 300 ms. Decoding it gives "... Oroctive 2002." Batch decodes the whole clip as one energy span and gives "... Oroctive 2002". The finalize path, with a 400 ms pad and 24.83 s of audio, gives "... Proactive 2002.", which is a different word too. Adding 0.3 s or more of digital silence after the speculative tail makes the stream match batch exactly, on both upstream fixtures. Across 60 of the bench's real dictation clips in clean mode, though, the same pad made agreement worse. Stream equal to batch went from 31 to 29. The last character agreeing went from 57 to 56. The pad also changed words in 13 clips. The stream decodes different audio from batch: VAD-trimmed segments joined with short pads, against contiguous spans. The final punctuation follows that audio. No single missing piece of trailing context explains it, so the code is unchanged. The experiment scripts were throwaway scratch files.


## Bugs

1. **Setup and Repair fetch Cohere for people who don't use it, and never check the active model.** Raised by 06a #2 and 06b #1. The cause: `src-tauri/src/runtime_setup/mod.rs:652-658` takes its list from `pins.models` only, and `engine_files_missing` (`mod.rs:217`) checks only those folders.
   - A Parakeet updater who presses Repair downloads 921 MB of Cohere on Windows or 567 MB on the Mac.
   - A pre-v0.1.20 Whisper user who clicks Download on Parakeet goes through Setup, which also fetches Cohere.
   - A Parakeet user whose folder is missing falls back to `small.en` on the CPU without a word and never sees Setup. On `main` they got Setup.
   - **Fix.** Keep the manifest list for first-run Setup. A repair, or a run started only to update the runtime, fetches the active picker model, `small.en`, and the model the user asked for. `engine_files_missing` also checks the active model when it is a catalog model, using `catalog_entry_for_folder` plus `present_in`.
2. **Switch and Remove are allowed while Setup runs.** Raised by 06a #1. `apply_model_choice` (`commands.rs:484`) and `speech_model_remove` (`commands.rs:566`) don't check `setup.is_running()`; download does (`commands.rs:535`). If the user starts a repair and then clicks Use in Settings, a new sidecar locks the venv and model files that Setup is replacing, and on Windows the repair fails. Remove can delete a folder that Setup is re-verifying.
   - **Fix.** Return `SetupRunning` from both commands, and disable Use and Remove in the UI while Setup runs.
3. **Use on a model that is already active leaves the row on Loading for 60 s.** Raised by 06a #3. `src/lib/useSpeechModels.ts:120` sets `switching` before Rust answers. When `select_model` returns `changed == false`, the engine never reports Starting. A stale row or `afterSetup` can trigger it.
   - **Fix.** Clear `switching` when the returned list shows the model already active and no reload started.

## Platform

4. **The two backends treat `engine.language` differently.** Raised by 06a #4 and 06b #6. Windows ONNX always uses the English prompt (`cohere_onnx_backend.py:1036`). Mac MLX uses `cfg.language` (`cohere_mlx_backend.py:972`).
   - **Fix.** Pin both to English for this release (decision 8), with a test on each side.
5. **The Mac decode loop has no guard against runaway loops.** Raised by 06a #5. Windows caps tokens at 12 per second plus 24 and trims repeats (`max_tokens_for_duration`, `_detect_repetition_trim`). MLX `decode_chunk` (`cohere_mlx_backend.py:753`) allows 506 tokens with no repeat check.
   - **Fix.** Share both guards with the MLX loop, so the logic lives in one place, and test it. Keep the Mac's Gate V1 output bit-identical on the 41 clips; the Mac agent has to verify this.

## Copy and scripts

6. **"Most accurate." was never measured against Whisper.** Raised by 06b #3. It is at `sidecar/runtime-manifest.json:290`. Measured so far: Windows clean WER is 9.99% for Cohere against 10.23% for Parakeet. Whisper Turbo was not measured. Maximilian decides the wording; until then, use a measured statement.
7. **The dev script's `Required` for Cohere disagrees with the manifest.** Raised by 06a #6 and 06b #4. `scripts/setup-runtime.ps1:40` uses `encoder_model_fp16.onnx_data`; the manifest uses `decoder_static_fp16.onnx_data`.
   - **Fix.** Change the script, and add a check of `required` to `scripts/unit-tests.mjs` (`:514-524`).
8. **The load-time comment is stale.** Raised by 06b #5. `commands.rs` near line 481 and the Ticket 04 answer say 5.9 to 7.4 s. The measured range is 6 to 11 s.

## Clean-ups (nits)

9. **Duplicated Cohere folder detection.** `engine.py:75` `is_cohere_model_dir` and `engine.py:87` `cohere_cuda_model_dir` duplicate `cohere_onnx_backend.py:341` and `:371`, and the copies differ: the engine version accepts a folder with only `config.json` and never tries the `-8bit` sibling. Keep one, based on the weights check.
10. **Dead or test-only code.** `engine.py:496` `_resolve_transcript_mode` has an INTERNAL error branch that `protocol.parse` already covers, so it can't run. `cohere_onnx_backend.py:303` `split_audio_energy` is used only by tests. `cohere_mlx_backend.py:135-155` has an ImportError fallback that copies `mlx_backend._run_silero_vad`.
11. **The `small.en` check is repeated in three places**: `models.rs:202` and `:270`, and `speechModels.ts:122`. `small.en` is never a catalog row.
12. **Misleading custom row on unsupported platforms.** On an Intel Mac or Linux, the default Cohere model shows as "Your own model, set in settings.json." (`models.rs:165`).
13. **A model switch can overwrite a settings save in flight.** The `reloadKey` effect in `Settings.tsx` replaces `latest.current`, so a field save that is in flight during an automatic switch is lost on the next page save.
14. **Leftover blank lines** at `Setup.tsx:46-48`.

## From the Windows live check (06c, 2026-12-09)

The full report and screenshots are in worktree `t3-d7f6a5c9-30b527d1b1a1fc79`, under `bench/out/ticket06-windows/` (`REPORT.md`, `shots/`). Gate V7 passed on Windows, and so did the real-app checks for Setup, the picker, the banner, the meeting lock and dictation.

15. **An old download note stays in the picker.** Download Parakeet, let it switch to Parakeet on its own, then click Use on Cohere. "Switched to Parakeet TDT v2." stays visible while Cohere loads and after Cohere is active. The cause: `speech_model_select` (`commands.rs:512-520`) never resets the download status, and `Settings.tsx:888` together with `speechModels.ts:78-82` show any finished status. This is the same issue Ticket 05 flagged as "a stale result line can reappear".
    - **Fix.** Reset the download status to idle on a successful select and on Remove. Show a finished note only for the model it names.
16. **The sidecar reports too little graphics memory right after another sidecar exits.** It reported `vram_mb` 886 where about 2108 was expected, in 2 of 2 direct runs. In-app switches reported 2039 to 2086 MB. The cause: `engine.py` around lines 326-347 reads the whole card's usage before loading, while the old process is still freeing its memory.
    - **Fix.** Measure the process's own usage, or re-read once memory settles.
17. **No "Checking" text while a download is verified.** The progress bar sat between 92% and 100% for 37 s during the hash check.
    - **Fix.** Show "Checking..." once the bytes have arrived.
18. **Streaming clean mode adds a trailing "." on a 25.7 s clip**, where batch mode and upstream do not. Low priority; note it in the ledger.

**Load times measured (Cohere, Windows).** Warm loads took 6.1 to 12.1 s with a 7.9 s median. Cold loads took 8.0 and 8.9 s. In the app: 10.0 s on the first load, 5.5 s on a relaunch, 5.9 s after a switch. One load took 27.3 s, straight after a Parakeet process exited, and it did not happen again. Warm-up after loading takes 107 to 126 ms.

**For later agents.** The bench venv's base Python lives in `%LOCALAPPDATA%\Wren\runtime\python`. Set `PYTHONDONTWRITEBYTECODE=1` for every bench-venv run, or Python writes `.pyc` files into Maximilian's install. 06c left `cProfile`, `profile` and `pstats` `.pyc` files in that install's `Lib\__pycache__`; they are stdlib caches and harmless, and were left in place. Seeded test homes with the runtime, Cohere and small.en already downloaded are in `%TEMP%\wren-t06-live\homeA`, alongside `homeC` and `%TEMP%\wren-t06-v7\models`. Reuse them to skip the 3.4 GB Setup.

## From the Mac live check (06d, 2026-12-09)

Passed on the 8 GB M2:
- Sidecar pytest: `115 passed, 1 skipped`. All 25 Cohere MLX tests ran.
- Rust tests: `609 passed; 0 failed; 17 ignored`.
- Live Rust engine round trip: 3 passed, and the engine was ready in 1023 ms.
- Gate V7 over stdio. The speculative tail was reused on 18 of 41 clips, with 2.4 ms from release to text. Clips without a reusable tail took 230 ms.
- No network inside `sandbox-exec (deny network*)`, and no transcript text in any log.
- Peak footprint 0.84 GB over 41 clips plus 6 silence clips.
- In the real app (debug build): first-run Setup, the picker, and the banner's Keep and Download-and-switch.

Not done on the Mac: dictation inside the app. Sending the hotkey would have taken over Maximilian's keyboard.

19. **Medium: Cancel can leave a download stuck on screen.** In Settings, click Download on Parakeet and then Cancel. In 2 of 6 tries the row stays at "0% · 3 MB of 737 MB | Cancel" and the other Download button stays off, while the backend already reports idle. The cause is probably in `src/lib/useSpeechModels.ts:71`. `refresh()` applies `next.download` from a `speech_models_list` reply that left before the cancel. That reply arrives after the `idle` event and overwrites it. `cancel()` calls `refresh()` at `:164`. The banner uses the same state, so it can likely stick too.
    - **Fix.** Never let a list reply overwrite a newer download event. Use a sequence number, or take the download state from events only. Add a test for this race.
20. **Low: a streamed dictation can end with the wrong punctuation.**
    - Mac, clean mode: clip `47179998` ends "set it up," in the stream and "set it up." in batch. It happened only when the speculative tail was reused.
    - Windows (finding 18): a trailing "." appears in the stream that batch doesn't have.
    - The suspected cause is the speculative tail cut, `peek_speculative_tail(..., speech_pad_ms=300)` in `engine.py:615`. Investigate. Fix it if the cause is clear, for example a final punctuation step that agrees with batch. Otherwise record it.
21. **Low: an invalid `transcript_mode` is answered with `id: null`.** `protocol.parse` rejects the frame before the handler sees it (`__main__.py:82-85`, `protocol.py:52`). Wren never sends a bad mode, so this only matters for clean code.
    - **Fix.** Answer with the request's id when it can be read.
22. **Nit: no test checks the bias default of 2.0** on either backend.
23. **Hash checking is slow in the Mac debug build.** Progress held at 97 to 100% for about 2 minutes per large file. Finding 17's "Checking..." text covers the user-facing part. Check that release builds hash quickly. If the hashing runs on a slow path, for example small reads, fix that.

## Gates still open or missed (record these; nothing to fix)

- **Not run yet:** Gate V7 live on both platforms, the Mac pytest of the integration copy, and the Mac `cargo test`. These are in progress in 06c and 06d.
- **Clippy:** `-D warnings` still fails on 26 lints that predate this work. None of them are new.
- **Mac latency:** 210 ms median at shipping settings, against the 190 ms aim.
- **Mac custom words:** 4/7 at bias 2.0, against the 6/7 target. This is the accepted trade-off from the bias decision.
- **Windows WER:** verbatim is 10.11%, against the 10.1% figure, while still beating Parakeet's 10.23%.

## Queued after the fix pass: head-to-head dictation timing (Maximilian said yes, 2026-12-09)

Time Parakeet and Cohere through the same live-dictation replay, using `engine.Handler` stream_start, real-time-sized stream_audio chunks and stream_finish, on the same clips, with VAD and the glossary on. Report the time from key release to text, as median and p90, by short, medium and long clips and for clips that end on a pause. Also report WER from the same run. Run it on Windows (RTX 3060 Ti, the 200-clip corpus or its 32-clip sample) and on the Mac (8 GB M2, the 41 clips), one Opus 5.5 high agent per machine, in parallel, on the final fixed code. Neither run may share its GPU with another job.
