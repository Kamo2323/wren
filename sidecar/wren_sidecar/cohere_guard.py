"""Runaway-loop guards for Cohere Transcribe 2 greedy decoding, shared by the Windows ONNX and the Mac
MLX decoders so the rule lives in one place.

A decoder that falls into a loop ("hello world hello world ...") would otherwise run to the model's
512-position limit, 506 new tokens, which on a short clip is seconds of wasted decode and a garbage
transcript. Two guards stop it:
- a token budget that scales with the audio's length (`max_tokens_for_duration`);
- a repeat trim that cuts a looping tail back to one copy (`repetition_trim`).
On a clip that doesn't loop, neither fires and the tokens are exactly what the decoder produced.
"""
from __future__ import annotations

import math

MAX_SEQUENCE_LENGTH = 512  # generation_config max_length: prompt + generated tokens
MAX_NEW_TOKENS = MAX_SEQUENCE_LENGTH - 6
# Token budget per chunk. Wren's 349 corpus references run at 3.4 tokens per second of audio (median),
# 5.6 (p99) and 6.8 (max); 12 tok/s + 24 leaves 1.75x headroom over the fastest clip and stops a runaway
# loop on a short clip after a few dozen tokens instead of 506.
TOKENS_PER_SECOND_CAP = 12.0
TOKEN_CAP_SLACK = 24
# A loop is one token repeated 16 times, or a 2..10-token pattern repeated 8 times back to back.
SAME_TOKEN_RUN = 16
PATTERN_REPEATS = 8
MAX_PATTERN = 10


def max_tokens_for_duration(duration_s: float) -> int:
    """Greedy token budget for a chunk of `duration_s` seconds (never above 506)."""
    return int(min(MAX_NEW_TOKENS, math.ceil(max(0.0, duration_s) * TOKENS_PER_SECOND_CAP) + TOKEN_CAP_SLACK))


def repetition_trim(tokens: list[int], max_ngram: int = MAX_PATTERN) -> int | None:
    """Trimmed length when the tail is a runaway loop, else None.

    Real speech repeats ("ha ha ha ha", "no, no, no, no") stay well under both thresholds; the trim
    keeps one copy of the loop."""
    n_tok = len(tokens)
    run = SAME_TOKEN_RUN
    if n_tok >= run and len(set(tokens[-run:])) == 1:
        return n_tok - run + 1
    reps = PATTERN_REPEATS
    for ng in range(2, max_ngram + 1):
        need = ng * reps
        if n_tok < need:
            break
        pat = tokens[n_tok - ng :]
        if all(tokens[n_tok - (k + 1) * ng : n_tok - k * ng] == pat for k in range(1, reps)):
            return n_tok - (reps - 1) * ng
    return None


def stop_decoding(tokens: list[int], budget: int) -> bool:
    """Call after appending each generated token. Trims a looping tail in place and returns True, or
    returns True once `budget` tokens are out. Otherwise False, and `tokens` is untouched."""
    trim_to = repetition_trim(tokens)
    if trim_to is not None:
        del tokens[trim_to:]
        return True
    return len(tokens) >= budget
