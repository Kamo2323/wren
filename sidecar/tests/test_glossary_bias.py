"""Unit tests for shared dictionary biasing (`GlossaryTrie` and `ConservativeGlossaryPostCorrector`)."""
from __future__ import annotations

import numpy as np
import pytest

from wren_sidecar import glossary_bias as gb, parakeet_onnx_backend as pob


def test_normalization_and_phonetic_helpers():
    assert gb.normalize_word("Eleven-Labs!") == "elevenlabs"
    assert gb.normalize_phrase("  T3-Code,   v2! ") == "t3 code v2"
    assert gb.levenshtein("kitten", "sitting") == 3
    assert gb.levenshtein("wren", "wren") == 0
    # General phonetic folding: silent leading k/w, ph -> f, digit expansion.
    assert gb.phonetic_key("knight") == gb.phonetic_key("night")
    assert gb.phonetic_key("wren") == gb.phonetic_key("ren")
    assert gb.phonetic_key("phone") == gb.phonetic_key("fone")
    assert gb.phonetic_key("11labs") == gb.phonetic_key("elevenlabs")
    assert gb.consonant_skeleton("Kubernetes") == gb.consonant_skeleton("kubernetis")


def test_post_corrector_matches_terms_and_preserves_common_english():
    post = gb.ConservativeGlossaryPostCorrector(
        ["Kubernetes", "PostgreSQL", "ElevenLabs", "T3 Code", "Antigravity", "Wren"]
    )

    # Single-word exact canonical casing and tight phonetic correction.
    assert post("we run wren on kubernetis and postgresql") == "we run Wren on Kubernetes and PostgreSQL"
    # Multi-word exact + (m - 1) anchor + phonetic neighbor.
    assert post("open t3 kode right now") == "open T3 Code right now"
    # Digit-word expansion and 2-word compound join.
    assert post("we tried 11 labs and anti gravity today") == "we tried ElevenLabs and Antigravity today"
    # Common English words and unrelated prose stay untouched.
    prose = "this is a normal sentence about coffee and cloud code on the web"
    assert post(prose) == prose


def test_parakeet_reexports_shared_glossary_classes():
    assert pob.ConservativeGlossaryPostCorrector is gb.ConservativeGlossaryPostCorrector
    assert pob.GlossaryTrie is gb.GlossaryTrie
    assert pob.bpe_encode is gb.bpe_encode


def _make_metaspace_bpe_tokenizer():
    """Real `tokenizers.Tokenizer` using SentencePiece-style Metaspace (`▁`) BPE pieces."""
    tokenizers = pytest.importorskip("tokenizers")
    from tokenizers import Tokenizer, pre_tokenizers
    from tokenizers.models import BPE

    vocab = {
        "<unk>": 0,
        "<|endoftext|>": 1,
        "\u2581": 2,
        "\u2581C": 3,
        "o": 4,
        "h": 5,
        "e": 6,
        "r": 7,
        "oh": 8,
        "er": 9,
        "ere": 10,
        "ohere": 11,
        "\u2581K": 12,
        "u": 13,
        "\u2581Ku": 14,
        "b": 15,
        "ber": 16,
        "n": 17,
        "t": 18,
        "net": 19,
        "s": 20,
        "es": 21,
        "\u2581c": 22,
        "\u2581k": 23,
        "\u2581ku": 24,
        "\u2581other": 25,
        "be": 26,
        "ne": 27,
        "C": 28,
        "K": 29,
        "c": 30,
        "k": 31,
    }
    merges = [
        ("\u2581", "C"),
        ("\u2581", "K"),
        ("\u2581", "c"),
        ("\u2581", "k"),
        ("b", "e"),
        ("be", "r"),
        ("o", "h"),
        ("e", "r"),
        ("er", "e"),
        ("oh", "ere"),
        ("\u2581K", "u"),
        ("\u2581k", "u"),
        ("n", "e"),
        ("ne", "t"),
        ("e", "s"),
    ]
    tok = Tokenizer(BPE(vocab=vocab, merges=merges, unk_token="<unk>"))
    tok.pre_tokenizer = pre_tokenizers.Metaspace()
    tok.add_special_tokens(["<unk>", "<|endoftext|>"])
    return tok


def _make_space_prefix_bpe_tokenizer():
    """Real `tokenizers.Tokenizer` where leading space produces a `Ġ`-prefixed first piece."""
    tokenizers = pytest.importorskip("tokenizers")
    from tokenizers import Tokenizer
    from tokenizers.models import BPE

    vocab = {
        "W": 0,
        "r": 1,
        "e": 2,
        "n": 3,
        "re": 4,
        "ren": 5,
        "\u0120": 6,
        "\u0120W": 7,
        " ": 8,
        "w": 9,
        "\u0120w": 10,
    }
    merges = [("r", "e"), ("re", "n"), ("\u0120", "W"), ("\u0120", "w")]
    tok = Tokenizer(BPE(vocab=vocab, merges=merges))
    # Map ASCII space to Ġ before BPE merges (matching ByteLevel BPE behavior).
    from tokenizers import normalizers

    tok.normalizer = normalizers.Replace(" ", "\u0120")
    return tok


def test_glossary_trie_from_tokenizer_depth_scaling_and_prefix_tracking():
    tok = _make_metaspace_bpe_tokenizer()
    assert tok.encode("Cohere", add_special_tokens=False).ids == [3, 11]
    assert tok.encode("Kubernetes", add_special_tokens=False).ids == [14, 16, 19, 21]

    trie = gb.GlossaryTrie.from_tokenizer(["Cohere", "Kubernetes"], tok, bias=2.0)
    assert trie.enabled is True
    assert trie.active_depth == 0

    # At root (depth 0): 1-char piece `▁C` gets 0.45 * 2.0 = 0.9; multi-char `▁Ku` gets 0.75 * 2.0 = 1.5.
    tids, deltas = trie.active_biases()
    bias_map = dict(zip(tids.tolist(), deltas.tolist()))
    assert bias_map[3] == pytest.approx(0.9)
    assert bias_map[14] == pytest.approx(1.5)
    assert 16 not in bias_map  # continuation `ber` not biased at root
    assert 1 not in bias_map  # special token never biased

    # Step into `▁Ku` (id 14): depth 1 continuation `ber` (id 16) gets full 1.0 * bias = 2.0.
    trie.step(14)
    assert trie.active_depth == 1
    tids1, deltas1 = trie.active_biases()
    bias_map1 = dict(zip(tids1.tolist(), deltas1.tolist()))
    assert bias_map1[16] == pytest.approx(2.0)
    assert bias_map1[3] == pytest.approx(0.9)  # root stays active for new term starts

    # apply_and_select uses tracked prefix state without mutating logits.
    logits = np.zeros(tok.get_vocab_size(), dtype=np.float32)
    logits[25] = 1.8  # unrelated token beats root biases (0.9, 1.5), loses to continuation bias (2.0)
    logits_copy = logits.copy()
    assert trie.apply_and_select(logits) == 16
    assert np.array_equal(logits, logits_copy)

    # apply_logits returns biased copy by default, or updates in place.
    biased = trie.apply_logits(logits)
    assert biased[16] == pytest.approx(2.0)
    assert logits[16] == pytest.approx(0.0)
    trie.apply_logits(logits, in_place=True)
    assert logits[16] == pytest.approx(2.0)

    # Finish remaining continuation tokens -> returns cleanly to root (depth 0).
    trie.step(16)
    assert trie.active_depth == 2
    trie.step(19)
    assert trie.active_depth == 3
    trie.step(21)
    assert trie.active_depth == 0


def test_glossary_trie_reset_clears_utterance_prefix():
    tok = _make_metaspace_bpe_tokenizer()
    trie = gb.GlossaryTrie.from_tokenizer(["Kubernetes"], tok, bias=2.0)

    trie.step(14)  # `▁Ku` -> active depth 1 (`ber` biased)
    assert trie.active_depth == 1
    assert 16 in trie.active_biases()[0].tolist()

    trie.reset()
    assert trie.active_depth == 0
    assert 16 not in trie.active_biases()[0].tolist()


def test_glossary_trie_max_depth_caps_prefix_depth():
    tok = _make_metaspace_bpe_tokenizer()
    trie = gb.GlossaryTrie.from_tokenizer(["Kubernetes"], tok, bias=2.0, max_depth=2)
    assert trie.enabled is True
    assert trie.max_depth == 2
    assert trie.depth == 2

    trie.step(14)  # `▁Ku` -> depth 1
    assert trie.active_depth == 1
    assert 16 in trie.active_biases()[0].tolist()

    trie.step(16)  # `ber` -> reached max_depth 2 leaf, no children -> back to root
    assert trie.active_depth == 0
    assert 19 not in trie.active_biases()[0].tolist()

    disabled = gb.GlossaryTrie.from_tokenizer(["Kubernetes"], tok, bias=2.0, max_depth=0)
    assert disabled.enabled is False
    with pytest.raises(ValueError):
        gb.GlossaryTrie.from_tokenizer(["Kubernetes"], tok, bias=2.0, max_depth=-1)


def test_glossary_trie_leading_space_variants_and_no_bare_space_bias():
    tok = _make_space_prefix_bpe_tokenizer()
    assert tok.encode("Wren", add_special_tokens=False).ids == [0, 5]
    assert tok.encode(" Wren", add_special_tokens=False).ids == [7, 5]

    trie = gb.GlossaryTrie.from_tokenizer(["Wren"], tok, bias=2.0)
    root_bias = dict(zip(*[a.tolist() for a in trie.active_biases()]))
    # Both start-of-utterance (`W` = 0) and mid-utterance (`ĠW` = 7) are biased with 1-char root weight.
    assert root_bias[0] == pytest.approx(0.9)
    assert root_bias[7] == pytest.approx(0.9)
    # Bare whitespace pieces (`Ġ` = 6, ` ` = 8) are never biased at root.
    assert 6 not in root_bias
    assert 8 not in root_bias


def test_glossary_trie_parakeet_stateless_api_parity():
    tok2id = {
        "<unk>": 0,
        "\u2581": 1,
        "\u2581W": 2,
        "r": 3,
        "e": 4,
        "n": 5,
        "re": 6,
        "ren": 7,
        "\u2581w": 8,
        "\u2581Wr": 9,
        "<blk>": 10,
    }
    id2tok = {v: k for k, v in tok2id.items()}
    trie = gb.GlossaryTrie(["Wren"], tok2id, id2tok, blank_idx=10, bias=1.5, mode="depth_scaled")
    assert trie.enabled is True
    # Parakeet encodes `▁Wren` via greedy lowest-ID merges: `▁W` (2) + `ren` (7) (since 6 < 7 < 9).
    assert gb.bpe_encode("Wren", tok2id) == [2, 7]

    active = [trie.root]
    logits = np.zeros(11, dtype=np.float32)
    logits[1] = 0.5  # loses to `▁W` root bias 0.45 * 1.5 = 0.675
    assert trie.apply_and_select(logits, active) == 2

    active = trie.advance(active, 2)
    assert len(active) == 2
    logits2 = np.zeros(11, dtype=np.float32)
    logits2[10] = 1.4  # blank loses to depth-1 continuation `ren` (id 7) bias 1.5
    assert trie.apply_and_select(logits2, active) == 7

    # After leaf `ren` (id 7), active returns to [root].
    active = trie.advance(active, 7)
    assert active == [trie.root]
