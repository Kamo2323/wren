# Dictation accuracy follow-ups after the speed work

**Status:** needs-triage (parked. Talk it through with Maximilian before any tickets are cut. Don't build before that.)

## The problem

The speed work (PR #17, released as v0.1.20) met the speed target, but two things were left over.

1. **Long dictations got less accurate.** The final checks on commit 6f67a97 failed the accuracy gate. Short and medium
   dictations are about as accurate as before.
   - Mac, 41 clips: word error rate rose from 2.89% to 4.10%. On the 8 long clips it rose by 2.9 points, from 19 to 44
     errors, and 6 of the 8 got worse. The 95% interval for the long-clip rise is +1.17 to +5.48 points, so this is a
     real regression and not noise.
   - Windows, 32 clips: word error rate is 10.62%, 0.74 points worse than before. It follows the same pattern but is
     smaller.
2. **People who update don't get the speed.** `engine.model` is saved in settings.json and nothing changes it on update.
   Anyone who installed before v0.1.20 stays on Whisper (for example `large-v3-turbo-q4`). Only new installs get
   Parakeet. On the Mac that is about 1,200 ms against 170 ms from release to paste.

## What caused the accuracy drop (Mac, measured)

- **Parakeet makes 18 more errors than Whisper**, 16 of them on long clips. Both were run as batch on the same code.
- **Phrase splits make 9 more errors**, 8 of them on long clips. The streaming code cuts the audio for good at every
  pause of 650 ms or more (`stream_pause_ms = 650` in both Parakeet backends). It transcribes each piece on its own, so
  words at a cut lose the context on either side.
- **The speculative tail (Wave 6) makes no errors.** Removing it gave identical text on all 41 clips.
- Parakeet with VAD on and no phrase splits gives the same text as batch on all 41 clips.

## Proposals, to grill

### A. Fix long clips without losing much speed

1. **Re-transcribe across the last cuts.** At release, transcribe the last two pieces again as one, so the words at the
   final cut get their context back. It costs one extra Parakeet call on the tail only.
2. **Raise the pause threshold.** Cut less often, for example at 900 or 1,200 ms instead of 650 ms. Then measure what it
   does to error rate and speed.
3. **Skip phrase splits on Parakeet.** Parakeet with VAD off scored 3.24% overall and 3.83% on long clips, at a median
   of 218 ms. That is better than now and still fast, but long clips then wait about 860 ms.

### B. An accuracy mode

Add a setting that uses Whisper Turbo q4 with incremental VAD and decodes the full text only at release. On the Mac it
scored 2.54% overall and 2.32% on long clips, better than the old baseline, with a median of 935 ms to the sidecar
result. That is about as slow as before the speed work. It could be a choice in Settings: "Fastest" (Parakeet) or "Most
accurate" (Whisper).

### C. Move people who update to Parakeet

On load, if `engine.model` is still an old default Whisper model, switch it to the platform's Parakeet default once and
save a flag so it doesn't happen again. Someone who picked a model on purpose keeps it. The Parakeet model has to be
downloaded first, so this probably goes through the Setup page or a banner rather than happening silently.

## Open questions for Maximilian

- Fix long clips first (A), or ship the accuracy mode (B) and let people choose?
- For C: move everyone, or only people still on the old default? Ask first, or switch and tell them?
- Is Windows held to the same accuracy gate as the Mac?

## Where to look

- `sidecar/wren_sidecar/parakeet_mlx_backend.py` and `parakeet_onnx_backend.py` (phrase splits, `stream_pause_ms`).
- `src-tauri/src/settings.rs` (`EngineSettings::default`, `Settings::load`, where a one-time migration would go).
- `sidecar/runtime-manifest.json` (which models each platform downloads).
- Measurements: `bench/out/final_verify_mac.json` (`accuracy_diagnosis`, `config_and_recommendation`) and
  `bench/speed-dashboard.html`. They are only on Maximilian's Mac, in the main checkout, and not committed. The Windows
  report is `C:\Wren\bench\out\win_final_ab_6f67a97.json` on the Windows PC.

## Comments

- 2026-12-05: spec written from the final checks on 6f67a97 (Mac and Windows) after v0.1.20 shipped. Nothing built.
