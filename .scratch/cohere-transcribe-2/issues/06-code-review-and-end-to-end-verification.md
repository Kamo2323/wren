# 06: Two-axis code review, live end-to-end verification, and handoff

Status: resolved
Type: task
Blocked by: 05

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md`
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gates V1 through V7)
- Glossary: `GLOSSARY.md`
- ADR: `docs/adr/0002-custom-cohere-mlx-and-onnx-backends.md`
- Handoff doc: `docs/HANDOFF.md`

## Scope

1. **Two-axis code review on `feat/cohere-transcribe-2-and-model-picker`:**
   - Run parallel Standards review (Fowler code smell baseline + repo conventions + privacy/offline invariants) and Spec review (checking every locked decision in `.scratch/cohere-transcribe-2/spec.md`) against `origin/main` (`71d0b63`).
   - Fix all valid issues raised by both reviews in one fresh implementer subagent and re-run affected tests.
2. **Live end-to-end verification (Gate V7) and final regression sweep (Gates V4, V5, V6):**
   - Run real sidecar stdio smoke check with real Cohere Transcribe 2 Nano weights on Windows (and linked 8 GB M2 Mac), verifying `ready`, dictation `stream_start(clean)` with speculative tail, meeting `transcribe(verbatim)`, model switch to Parakeet and back, offline enforcement, and zero transcript logging on stderr.
   - Re-run final `pytest`, `cargo test --lib`, `cargo clippy --lib --tests -- -D warnings` (Windows + Mac `cargo test`), `npm run build`, `node scripts/unit-tests.mjs`, and `node scripts/check-pages.mjs`.
3. **Record raw results, resolve tickets, clean up worktrees, and write handoff:**
   - Append raw outputs for every gate (V1 through V7) into `.scratch/cohere-transcribe-2/verification.md`.
   - Mark all tickets `resolved` with concise `## Answer` summaries.
   - Update `docs/HANDOFF.md` with completed work, decisions, verified metrics, and exact next steps.
   - Clean up all temporary implementer worktrees and verify `git status` is clean on `feat/cohere-transcribe-2-and-model-picker`.

## Done criteria

- All 7 gates in `.scratch/cohere-transcribe-2/verification.md` are green with raw output logged.
- Two-axis code review findings are resolved.
- Clean commits on `feat/cohere-transcribe-2-and-model-picker`, `docs/HANDOFF.md` updated, temporary worktrees removed.

## Answer

Completed across both Windows (RTX 3060 Ti) and macOS (8 GB M2 Mac):

- **Two-axis code review (`06a` standards, `06b` spec) and live checks (`06c` Windows, `06d` Mac):** Identified 23 findings logged in `.scratch/cohere-transcribe-2/review-findings.md`.
- **Fix pass (`06e`, merged at `24a4b8e`):** Fixed 21 findings with tests (finding 16 fixed by mechanism and did not reproduce; findings 18 and 20 investigated and left unchanged because trailing silence padding hurt real-clip agreement).
- **Final verification (`06f` Mac + `06g` Windows at `52a5545`):**
  - Windows: `pytest 116 passed, 25 skipped`, `cargo test --lib 564 passed; 0 failed; 18 ignored`, `npm run build` + `unit-tests.mjs` + `check-pages.mjs` + `nsis-template.mjs --check` passed; head-to-head streaming replay shows Cohere `70.41 ms` vs Parakeet `60.59 ms` median release-to-text (`56.89` vs `56.51 ms` short; `5.74 ms` pause hits), lower WER (`9.91%` vs `10.47%` strict; `6.72%` vs `7.18%` lenient), `30/30` term recall, `0/10` silence FPs, `2,109 MiB` peak VRAM delta.
  - macOS: `pytest 140 passed, 1 skipped`, `cargo test --lib 618 passed; 0 failed; 18 ignored`, `41/41` bit-identical parity after the loop-guard fix, `6/6` Cancel race checks, `340 MB/s` debug SHA-256; head-to-head streaming replay shows Cohere `96.0 ms` vs Parakeet `90.4 ms` median release-to-text (`65.3` vs `86.2 ms` short; `18/41` `0.4 ms` pause hits), 21.1% fewer errors (`3.24%` vs `4.10%` WER, lower in all 3 buckets), `0.614 s` vs `0.984 s` load, `839.2 MB` vs `1,316.2 MB` peak unified memory, `0/6` silence FPs.
- **Cleanup:** Removed all 10 completed Windows Cohere worktrees (~31.5 GB reclaimed) and `/Users/maximilian/Code/Wren-cohere` on Mac (~5.8 GB reclaimed).
