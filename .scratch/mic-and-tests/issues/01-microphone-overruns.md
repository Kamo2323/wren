# 01: Microphone "buffer overrun" warnings: find out whether sound is lost

**Status:** needs-triage (parked. Maximilian starts this when he wants it. Don't pick it up before that.)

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

- [ ] A measurement says whether audio is lost, with numbers.
- [ ] If it is lost: fixed, with a test that fails before the fix, and checked in a real meeting.
- [ ] Checked on Windows and on the Mac.

## Comments

- 2026-12-04: ticket written from the logs. Nothing built, nothing tested.
