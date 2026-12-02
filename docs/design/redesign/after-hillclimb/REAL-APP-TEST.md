# Real-app test on Windows after the hill climb (2026-12-02, evening)

Release build of `redesign/c2-build` at `66d7eaf` (`npx tauri build --no-bundle`), run with its own data through
`scripts/live-check.ps1`. The installed Wren (0.1.15) was closed from 21:41 to 21:44 and started again. Nothing was installed.

## Passed
- **Page walk.** 40 real-window shots: ten views, dark and light, 1200x800 and 960x640. 0 console errors, no sideways scroll, and the title
  bar colour matches the page in all 40. At 1200 Stats has an element past the right edge. It is the hidden table for screen readers.
- **Meeting scrollbar.** The Transcript tab has the thin quiet bar, without arrow buttons (ticket 15 item 1).
- **Long meeting titles.** Seven titles from 22 to 154 characters, both themes, at 960, 1200 and 1800 wide. The band never reaches the
  title: the worst contrast is 16.48:1 in dark and 17.76:1 in light. Titles over two lines end in "...". A long title still hides
  much of the band, by design. This answers the contrast half of GPT Sol's flag 3. `check-pages` still doesn't measure it.
- **Audio playback.** A meeting line and a History recording both played, and Stop paused the meeting line.
- **Popup.** All 13 states showed, focus didn't change, and the popup hid again afterwards. The states were sent as events.
- **Maximised at 1920.** Home, Stats and Settings keep the 1320 px cap and don't scroll sideways.

## The one unexplained Rust failure
Not reproduced. `cargo test` ran 37 times, each `512 passed; 0 failed; 16 ignored`: 15 quiet, 10 beside a load script whose effect wasn't
measured, and 12 with the processor measured at 53 to 76 %. The original failure's name was never saved, so its cause is unknown.
Tests with tight time limits are the first suspects (unproven): `sleep_while_stops_early_when_cancelled` (100 ms),
`pause_excludes_time_and_audio` (50 ms) and the 200 ms dictation check in `meetings/session_tests.rs`. No test was changed. If it
comes back, save the full output.

## Maximilian's part (22:02 to 22:06, real microphone)
He reported that everything works: hold to talk, hands-free, amber dots when too loud, copying, meeting notes. The test Wren's log and database agree:
- 1 hold and 5 hands-free dictations, all pasted into T3 Code.
- One 14 second meeting, microphone only, 2 transcript lines. Claude's notes were saved 6 seconds after Stop and cost $0.013.
- The amber dots and copying leave nothing in the log, so those two rest on his word.

**Microphone warnings.** The log has 15 "A buffer underrun or overrun occurred." warnings during that meeting. The everyday Wren's logs have
the same warning on every day from 20 November, 3 to 676 a day, so the redesign didn't introduce it. Its two logged meetings had 1 and 0, so
15 in 14 seconds is high and unexplained. Whether sound is lost is unknown. Not looked into further.

## Not tested
- A Teams call, with the other side's audio and names. His meeting was microphone only, and 14 seconds long.
- The Mac.
- PR #10 (0.1.15, `watcher/track.rs`). It is on origin/main and not in this branch. A trial merge has no conflicts.

## Learned
- `live-check.ps1 -RealMic` uses the real microphone. It was added for Maximilian's part, and it worked.
- On Windows a test Wren reads the real Claude key. Ending a meeting sends its transcript to Claude, and deleting the key in Settings
  deletes the real one.

Evidence: `real-windows/`.
