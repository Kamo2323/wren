# 01: Microphone "buffer overrun" warnings: find out whether sound is lost

**Status:** ready-for-human (fixed and measured on Windows. The Mac measurement and a real meeting need Maximilian.)

**Where this comes from:** the real-app test after the redesign (2026-12-02) found the microphone logging
`microphone stream error` with `A buffer underrun or overrun occurred.` It is older than the redesign.

## What is known

- Maximilian's everyday Wren on Windows logs it every day since 20 November: from 3 to 676 a day, 16 on 3 December.
- A 14 second meeting in a test build logged 15 of them. His two logged meetings before that had 1 and 0.
- Most dictations log one right after `microphone stream started`.
- The microphone stream is opened in `src-tauri/src/audio.rs` (`open_mono_input`) with the device's default config and
  cpal's default buffer size. The error callback only logs. Meetings open it through `src-tauri/src/meetings/capture/mic.rs`.
- Nobody knows yet whether audio is dropped, or whether the warning is harmless.

## What to do

1. Measure first. Record a known clip (`src-tauri/tests/fixtures/*.wav` played through speakers, or a loopback device) and
   compare the samples Wren receives with the clip's length, with and without overruns. Count the overruns per recording.
2. Find what makes them: the work done in the callback (`to_mono`, the `on_mono` closure), the buffer size, the
   device's shared mode, or another app holding the device. Check what happens at stream start.
3. Fix it if sound is lost. If it is harmless, log it once per recording with a count instead of once per event.

## Done when

- [x] A measurement says whether audio is lost, with numbers.
- [ ] If it is lost: fixed, with a test that fails before the fix, and checked in a real meeting. (Fixed and tested. The real meeting is not done.)
- [ ] Checked on Windows and on the Mac. (Windows done. The Mac probe got only zeros: the T3 terminal has no microphone permission.)

## Comments

- 2026-12-04: ticket written from the logs. Nothing built, nothing tested.
- 2026-12-04, later: built and measured. Raw outputs are in `../measurements/`.
  - **What the warning is.** cpal's `ErrorKind::Xrun`. On Windows it is WASAPI's `AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY` flag
    (`cpal-0.18.2/src/host/wasapi/stream.rs:821`). On the Mac it is Core Audio's `kAudioDeviceProcessorOverload`.
  - **How loss is measured.** `GapTracker` in `src-tauri/src/audio.rs` checks each block's capture time (from WASAPI or Core Audio)
    against where the previous block ended. A later start, by over 1 ms, is a gap. `examples/mic_probe.rs` also compares the audio
    delivered with the wall clock, and looks for runs of exact digital zero (silence the system inserted).
  - **Windows, quiet PC, 60 s, twice:** 5 and 0 xruns, 0 gaps, 0 ms lost. The wall clock matched to within 5 ms. No zero runs.
    So an xrun on its own loses nothing.
  - **Windows, 24 busy threads on 12 cores, 120 s, three runs each, alternating:**

    | cpal build | xruns | gaps | lost |
    |---|---|---|---|
    | as shipped (no `realtime` feature) | 9, 10, 10 | 5, 5, 5 | 110, 149, 111 ms |
    | `features = ["realtime"]` | 0, 9, 0 | 0, 0, 0 | 0, 0, 0 ms |

    The wall clock agreed with the gap count (81 to 108 ms short without the feature, 1 to 3 ms with it). The gaps were 8, 18, 28,
    38 and 48 ms: whole 10 ms WASAPI packets dropped.
  - **Cause.** Without the `realtime` feature cpal's WASAPI capture thread runs at normal priority. When the CPU is busy, Windows
    leaves it unscheduled for 20 to 40 ms and the shared buffer overflows. A meeting runs the speech engine beside the mic, which is
    how a 14 second meeting got 15 xruns.
  - **Fix.** `cpal = { version = "0.18.2", features = ["realtime"] }`. cpal then promotes its capture thread with MMCSS
    (`audio_thread_priority`). On the Mac the feature adds nothing: Core Audio already calls cpal on its own real-time thread.
  - **Tests.** `audio::tests::gap_tracker_*` (4, the gap arithmetic). `cpal_capture_thread_runs_at_realtime_priority` fails if the
    feature is removed from `Cargo.toml`. `mic_loses_nothing_under_cpu_load` is `#[ignore]` (needs a microphone, 60 s). Without the
    feature it failed (10 xruns, 2 gaps, 2688 frames = 56 ms lost, longest 48 ms). With it, it passed (0, 0, 0).
  - **Logging.** Xruns now log at debug level. Each microphone stream logs one line when it stops: `microphone stream stopped` with
    xruns, gaps and `lost_ms`, at warn level and with "audio was lost" when there was a gap. The installed app's logs will then
    show real loss from real use, on both systems.
  - **Mac.** Plain `cargo test` passed (572 passed, 0 failed, 17 ignored). The probe received only zeros: no microphone permission
    for the T3 terminal. Wren's Mac logs show 35 xruns from 24 November to 4 December (13 the most in a day).
  - **Not done.** A real meeting with the fix. The Mac probe under load.
