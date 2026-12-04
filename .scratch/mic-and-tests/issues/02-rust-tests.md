# 02: Rust tests: an unnamed failure, and `cargo test` doesn't build on the Mac

**Status:** ready-for-human (built and tested; waiting for Maximilian's review of PR #15)

## 1. The failure nobody named

On 2 December one `cargo test` run on Windows had `511 passed; 1 failed`, straight after a screenshot run. The
output that would have named the test was filtered away. Since then it didn't come back in 37 runs: 15 on a quiet PC,
10 beside a load script whose effect wasn't measured, and 12 with the processor at 53 to 76 %
(`docs/design/redesign/after-hillclimb/REAL-APP-TEST.md`).

First suspects, unproven: tests with tight time limits.
- `watcher::tests::sleep_while_stops_early_when_cancelled` (`src-tauri/src/watcher/mod.rs`, under 100 ms)
- `pause_excludes_time_and_audio` in `src-tauri/src/meetings/session_tests.rs` (under 50 ms)
- the 200 ms dictation check in `src-tauri/src/meetings/session_tests.rs`

What to do: run the suite many times under heavy load that is measured, save every full output, and name the test.
Then make it independent of timing rather than raising its limit.

## 2. `cargo test` on the Mac

`src-tauri/examples/hotkey_probe.rs` uses the `windows` crate and Windows-only parts of `wren_lib::hotkey`, so
`cargo test` on the Mac stops with `could not compile wren (example "hotkey_probe")`. `cargo test --lib --bins --tests`
works (566 passed on 2 December). Give the example a Windows-only body and a Mac `main` that says so, or mark it
Windows-only in `Cargo.toml`, and check the other examples the same way.

## Done when

- [x] The flaky test is named and fixed, or 100 loaded runs pass with every output saved. (Both: see the comment below.)
- [x] Plain `cargo test` builds and passes on the Mac and on Windows.

## Comments

- 2026-12-04: ticket written from the test records. Nothing built, nothing tested.
- 2026-12-04, later: built and measured. Every output is in `../test-runs-*/` (`summary.txt`, `cpu.csv` sampled every 5 s by
  `typeperf`, and `outputs.tar.gz` with each run's full `cargo test --lib --bins --tests` output). Load: 12 node worker threads
  spinning on 12 logical cores. CPU was 100 % in every sample of every set.
  - **Before the fixes, 20 runs** (`test-runs-before/`, set stopped after 20): every run failed.

    | Test | Failed |
    |---|---|
    | `meetings::session::tests::backlog_is_capped_and_marked_not_transcribed` | 20 of 20 |
    | `session::tests::a_quick_tap_is_discarded_and_never_flashes_the_popup` | 2 |
    | `engine::supervisor::tests::killed_interpreter_is_restarted_after_backoff` | 1 |
    | `engine::supervisor::tests::repeated_failures_give_up_until_restart` | 1 |
    | `meetings::session::tests::many_queued_clips_keep_sequence_numbers_small` | 1 |

    The backlog test is the likely failure of 2 December: it fails every time the CPU is full, and the 2 December run came
    straight after a screenshot run. It slept a fixed 300 ms before counting dropped clips.
  - **Fixes** (`bbadba3`, `3b147dc`, `28bd06c`, `e1becc3`, `d36fbe7`, `6a95f96`), none of them a raised limit on what a test checks:
    - backlog: waits until 5 clips are dropped. `wait_for_count` fails only when the count stops moving for 10 s.
    - many queued clips: the same `wait_for_count`.
    - repeated failures: `wait_for_progress` bounds the wait for each status (20 s), not the whole 40 s, and gives up
      after 100 statuses.
    - killed interpreter: the clock for "Starting came before the back-off" starts after `taskkill` returns, not before
      it is launched. The lower bound on the back-off still uses the time before the kill.
    - quick tap: a real bug. The session loop checked the popup delay before reading a key event already queued, so a tap
      made while a slow mic opened flashed the popup. `Session::run` now handles queued key events before `tick()`. New test
      `a_quick_tap_during_a_slow_mic_open_never_flashes_the_popup` (mic open 270 ms) fails without the fix with
      `[Listening { cpu: false }, Hidden]`, the same trace as the flaky failure. Both tap tests queue their keys before the
      session starts.
    - quit while starting (found in set 1 below): quits once `start()` is making its sources, not after a fixed 100 ms.
    - session waits (found in set 2): `wait_until` and the meetings `wait_for` check that something happens. The value at each
      call is now its quiet-machine time and the wait fails at 10 times that (`HANG_FACTOR`).
    - ready too late (found in sets 2 and 3): the app measures the 5 s warm-up grace from when the session handles the release;
      the test slept 5.2 s from when it sent it. Under load Ready landed inside the grace and the dictation pasted. The test now
      waits for the recorder to stop before it sleeps.
    - warm-up grace measured to the paste (found in set 4): set Ready 300 ms after sending the second chord; when the session
      had not started that recording yet, the first dictation pasted. Now waits for the second recorder start.
    - audio seam (found in set 4): stopped after a fixed 1.7 s while the test-audio feeder ran 300 ms behind (1.22 s recorded of
      1.5 s). Now stops once the feeder has sent the whole file.
    - mic reopen (found in set 5): wanted 5.0 s of audio after a fixed 5.5 s; got 4.96 s because the capture thread last ran
      late. Now measures how long it really ran and allows under 1 s missing. That is looser than the old 0.5 s margin, but the
      failure it guards against, an unpadded dead mic, loses 2 s; with padding switched off the test still fails.
  - **After, set 1, 100 runs** (`test-runs-after-1/`): 99 passed. Run 47 failed
    `quitting_while_a_meeting_is_starting_saves_it` (fixed in `3b147dc`).
  - **After, set 2, 17 runs** (`test-runs-after-2/`, stopped to fix): 15 passed. Run 8: Windows could not start three test
    programs (`0xc0000142` STATUS_DLL_INIT_FAILED, around the time the T3 server restarted), no test failed. Run 14 (46 s against
    25 normally): two 1 s waits timed out, fixed in `28bd06c`.
  - **After, set 3, 3 runs** (`test-runs-after-3/`, stopped to fix): run 1 failed
    `ready_too_late_after_release_saves_with_a_notice_instead_of_pasting` even with the 10x wait, so the cause was not slowness
    (fixed in `e1becc3`).
  - **After, set 4, 100 runs** (`test-runs-after-4/`): 96 passed. `the_warm_up_grace_is_measured_to_the_moment_of_pasting`
    failed runs 16 and 38, `test_audio_seam_streams_file_to_16k_wav_in_real_time` runs 24 and 35 (fixed in `d36fbe7`).
  - **After, set 5, 100 runs** (`test-runs-after-5/`): 99 passed. Run 16 failed
    `meetings::capture::mic::tests::a_mic_that_goes_quiet_is_reopened` (fixed in `6a95f96`).
  - **After, set 6, 100 runs** (`test-runs-after-6/`, at `6a95f96`): **100 passed**, 519 passed and 0 failed in every run. CPU
    100 % in all 536 samples. Each run took 24 to 35 s.
  - **Plain `cargo test` at `e61c332`.** Windows: 519 passed, 0 failed, 17 ignored. Mac (M2): 573 passed, 0 failed, 17 ignored,
    no warnings (also 572 passed at `85dedb9`). The four examples that call the Windows API
    (`hotkey_probe`, `live_test`, `paste_probe`, `uia_probe`) are now `examples/<name>/main.rs` with the tool in
    `windows_only.rs`. On the Mac each prints "<name> runs on Windows only." and exits 2. The Mac has not run the loaded loop.
  - **Left alone.** Some tests still sleep a fixed time and then assume (for example `sleep(500); // the first is transcribed
    by now` in `session/tests.rs`, and `sound_resets_silence_counter` in `audio.rs`, which fails if the writer falls 200 ms
    behind). None failed in these runs.
