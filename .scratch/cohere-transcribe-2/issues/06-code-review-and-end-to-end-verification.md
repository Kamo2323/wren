# 06: Two-axis code review, live end-to-end verification, and handoff

Status: open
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
