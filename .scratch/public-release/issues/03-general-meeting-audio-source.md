# Ticket 03: General Meeting audio source beyond Teams

**Status:** resolved
**Type:** task
**Spec:** `.scratch/public-release/spec.md` (Decision 6)
**Blocked by:** none

## Goal

Make Meetings capture any call or meeting audio (Zoom, Google Meet, Slack, Discord, browser calls, and Teams) out of the box using a smart automatic **Meeting audio source**, with a one-click override to `All system audio`.

## Scope

1. **Settings & domain model (`src-tauri/src/settings.rs`, `src-tauri/src/meetings/`):**
   - Add `meeting_audio_source` (`"smart"` | `"all_sound"`, default `"smart"`) in `Settings` (serialized as `meetingAudioSource`).
   - Existing `settings.json` files without this field default to `"smart"`.
2. **Capture behavior (`win_loopback.rs`, `mac_tap.rs`, `meetings/session.rs`):**
   - In `Smart` mode:
     - When Microsoft Teams is active (running and/or in a call), isolate Teams audio (`CaptureMode::TeamsOnly`) and attach the Teams participant/speaker tracker as before.
     - When Teams is not running (instead of dropping to `MicOnly`), capture `AllSound` (everything playing on the system except Wren's own process tree) so Zoom, Google Meet, Slack, Discord, and browser calls transcribe immediately.
     - If Teams starts later while recording in `AllSound` and `Smart` mode is active, keep audio seamless (only upgrade to `TeamsOnly` if Teams is actually playing audio or in a call, so background Teams doesn't mute a Zoom call).
   - In `All system audio` mode:
     - Always capture `AllSound` immediately (never narrowing to Teams).
   - Add an IPC command (`meeting_set_audio_source`) to switch an active meeting between `Smart` / `Teams` and `All system audio` live with one click (for example, if Teams is open in the background during a Zoom call).
3. **Meetings UI copy & status pill (`src/pages/Meetings.tsx`, `src/pages/meeting/`, `src/lib/meetings.ts`):**
   - Show a quiet status pill on the active meeting header (`Capturing Teams` or `Capturing system audio`) with a one-click switch to `All system audio` when capturing Teams.
   - Update Meetings page empty state, System Audio permission card, and tooltips so they refer to calls/meetings in general (mentioning automatic speaker names as a Teams bonus rather than saying Meetings only works in Teams).

## Acceptance criteria

- `cargo test --manifest-path src-tauri/Cargo.toml --lib` passes with tests for `Smart` mode falling back to `AllSound` when Teams is absent, `AllSound` override mode, and live switching.
- Meetings UI compiles cleanly, `node scripts/unit-tests.mjs` and `node scripts/check-pages.mjs` pass, and no Meetings UI copy implies Teams-only capture.
- Zero new Clippy warnings in touched files.

## Answer

Implemented and merged into `feat/v0.2.0-public-release` (`b5ff821`, merged at `8e34ac5`):
- `MeetingAudioSource` (`smart` | `allSound`) in `src-tauri/src/settings.rs`, general `AllSound` capture fallback in `win_loopback.rs` and `mac_tap.rs`, and live `meeting_set_audio_source` switching in `meetings/session.rs` and `meetings/commands.rs`.
- Updated `Meetings.tsx`, `MeetingHeader.tsx`, and Meetings copy to support any call app with a live audio-source pill and one-click override.
- Combined verification on `8e34ac5`: `cargo test --lib` `599 passed; 0 failed; 18 ignored`, `tsc --noEmit` exit `0`, `npm run build` exit `0`, `node scripts/unit-tests.mjs` exit `0`, `node scripts/check-pages.mjs` exit `0`.

## Comments
