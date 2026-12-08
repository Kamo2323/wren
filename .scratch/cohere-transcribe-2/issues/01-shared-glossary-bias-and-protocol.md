# 01: Shared glossary bias module and transcript_mode protocol

Status: open
Type: task
Blocked by: None

## Context pointers

- Spec: `.scratch/cohere-transcribe-2/spec.md` (Locked decisions 6, 7; Stage 3 & Stage 4 protocol)
- Verification gates: `.scratch/cohere-transcribe-2/verification.md` (Gates V4, V5)
- Glossary: `GLOSSARY.md` (**Transcript mode**, **Dictionary biasing**)
- Sidecar files: `sidecar/wren_sidecar/parakeet_onnx_backend.py`, `sidecar/wren_sidecar/protocol.py`, `sidecar/wren_sidecar/engine.py`, `sidecar/wren_sidecar/vad_stream.py`, `sidecar/tests/`
- Rust files: `src-tauri/src/engine/protocol.rs`, `src-tauri/src/engine/mod.rs`, `src-tauri/src/engine/supervisor.rs`, `src-tauri/src/session.rs`, `src-tauri/src/meetings/session.rs`, `src-tauri/src/meetings/mod.rs`

## Scope

1. **Extract shared dictionary biasing module (`sidecar/wren_sidecar/glossary_bias.py`):**
   - Move `ConservativeGlossaryPostCorrector`, phonetic key helpers, and word/token normalization out of `sidecar/wren_sidecar/parakeet_onnx_backend.py` into `sidecar/wren_sidecar/glossary_bias.py`.
   - Implement a reusable token-ID `GlossaryTrie` class in `glossary_bias.py` (supporting depth-scaled logit biasing over any `tokenizers.Tokenizer` vocabulary, prefix tracking, max depth, and clean reset per utterance) so both `cohere_onnx_backend.py` and `cohere_mlx_backend.py` reuse one tested implementation.
   - Update `parakeet_onnx_backend.py` to import from `glossary_bias.py` without changing any Parakeet behavior or scores.
2. **Add optional `transcript_mode` (`"clean"` | `"verbatim"`) to sidecar protocol and engine:**
   - Update `sidecar/wren_sidecar/protocol.py`: accept optional `transcript_mode` on `transcribe` and `stream_start` (default `"verbatim"` when omitted; reject invalid values with a clear protocol error).
   - Update `sidecar/wren_sidecar/engine.py`: carry `transcript_mode` through `Handler._transcribe`, `_stream_start`, `_stream_audio`, and `_stream_finish`, passing it to transcriber methods when supported (using an explicit optional parameter or capability check so Parakeet and Whisper backends ignore it safely).
   - Also add the Cohere model-directory detector helper (`is_cohere_model_dir(path)` checking `config.json` `"model_type": "cohere_asr_v2"`) in `engine.py` so Tickets 02 and 03 hook cleanly into their platform branches with minimal overlap.
3. **Add `TranscriptMode` to Rust engine protocol and callers:**
   - Add `TranscriptMode` (`Clean`, `Verbatim`) to `src-tauri/src/engine/protocol.rs`, serialized as `"clean"` / `"verbatim"` on `transcribe` and `stream_start`.
   - Thread `TranscriptMode` through `src-tauri/src/engine/mod.rs` and `src-tauri/src/engine/supervisor.rs`.
   - Dictation (`src-tauri/src/session.rs`) sends `TranscriptMode::Clean`.
   - Meetings (`src-tauri/src/meetings/session.rs` and its transcriber adapter) send `TranscriptMode::Verbatim`.
4. **Tests (TDD):**
   - Add `sidecar/tests/test_glossary_bias.py` covering `GlossaryTrie` depth scaling, prefix matching, reset, and `ConservativeGlossaryPostCorrector` parity.
   - Extend `sidecar/tests/test_protocol.py` and `sidecar/tests/test_streaming.py` for `transcript_mode` routing and validation.
   - Add Rust unit tests covering `TranscriptMode` serialization and dictation (`Clean`) vs meeting (`Verbatim`) request construction.

## Done criteria

- Sidecar tests pass via `C:\Wren\bench\out\_win_final_venv\Scripts\python.exe -m pytest sidecar/tests -v`.
- Rust library tests pass via `cargo test --manifest-path src-tauri\Cargo.toml --lib`.
- No dictated text is logged in Rust tracing or sidecar stderr/log frames.
