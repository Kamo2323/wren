"""The runaway-loop guards both Cohere decoders share (finding 5). Pure Python: runs everywhere."""
from __future__ import annotations

from wren_sidecar import cohere_guard as g


def test_repeat_trim_keeps_short_real_repeats_and_trims_runaway_loops():
    # Real speech: "ha ha ha ha ha ha ha ha" is one token x8; "no, no, no, no" is a 2-gram x4.
    assert g.repetition_trim([605] * 8) is None
    assert g.repetition_trim([697, 13784] * 4 + [697]) is None
    assert g.repetition_trim([7, 8, 9] + [102, 110, 120] * 5) is None
    # Runaway loops: keep one copy of the loop, drop the rest.
    assert g.repetition_trim([1, 2, 3] + [605] * 16) == 4
    assert g.repetition_trim([9] + [102, 110] * 8) == 3
    assert g.repetition_trim([5] + [102, 110, 120, 130] * 8) == 5


def test_token_budget_scales_with_audio_duration():
    caps = [g.max_tokens_for_duration(s) for s in (0.5, 1.0, 5.0, 10.0, 35.0)]
    assert caps == sorted(caps)
    assert caps[1] < 64
    assert caps[-1] <= 506
    assert g.max_tokens_for_duration(1000.0) == g.MAX_NEW_TOKENS == 506


def test_stop_decoding_trims_a_loop_in_place_and_stops():
    tokens = [1, 2, 3]
    stops = []
    for _ in range(40):
        tokens.append(605)
        if g.stop_decoding(tokens, budget=100):
            stops.append(len(tokens))
            break
    assert tokens == [1, 2, 3, 605], "one copy of the loop is kept"
    assert stops == [4]


def test_stop_decoding_stops_at_the_budget_without_touching_the_tokens():
    tokens = []
    for i in range(1000):
        tokens.append(1000 + i)  # never repeats
        if g.stop_decoding(tokens, budget=37):
            break
    assert tokens == list(range(1000, 1037))


def test_a_clip_that_does_not_loop_is_left_exactly_as_decoded():
    real = [13, 470, 22, 605, 605, 605, 9, 3001, 17, 697, 13784, 697, 13784, 2]
    tokens = []
    for t in real:
        tokens.append(t)
        assert not g.stop_decoding(tokens, budget=g.max_tokens_for_duration(4.0))
    assert tokens == real


def test_both_backends_use_the_shared_guard():
    """One implementation: the ONNX backend's names are the shared module's, not a copy."""
    from wren_sidecar import cohere_mlx_backend as cmb, cohere_onnx_backend as cob

    assert cob.max_tokens_for_duration is g.max_tokens_for_duration
    assert cob.MAX_NEW_TOKENS == g.MAX_NEW_TOKENS
    assert cmb.stop_decoding is g.stop_decoding and cob.stop_decoding is g.stop_decoding
    assert cmb.max_tokens_for_duration is g.max_tokens_for_duration
