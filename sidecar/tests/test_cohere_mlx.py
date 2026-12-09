"""Tests for cohere_mlx_backend.py. Run: python -m pytest -v sidecar/tests/test_cohere_mlx.py

Needs Apple Silicon and the pinned 8-bit weights; the model-backed tests skip when either is missing.
Only the public FLEURS fixtures are transcribed, so no private dictation text is touched.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import sys
from pathlib import Path

import numpy as np
import pytest

from wren_sidecar import cohere_mlx_backend as cmb
from wren_sidecar.glossary_bias import GlossaryTrie

# The model-backed tests run on an Apple Silicon Mac with the pinned 8-bit weights and the upstream
# reference fixtures. Paths default to the Mac bench layout and can be overridden by env vars.
_REPO = Path(__file__).resolve().parents[2]
MODEL_DIR = Path(os.environ.get("WREN_COHERE_MLX_DIR", _REPO / "bench/out/cohere_t2/models/cohere-transcribe-2.0-nano-8bit"))
REF = Path(os.environ.get("WREN_COHERE_REF_DIR", _REPO / "bench/out/cohere_t2/wren_cohere_mlx_dev/ref_tests"))
FIX_SHORT = REF / "en_us-1671__row_000110.wav"
FIX_LONG = REF / "en_us-1852__row_000300.wav"

needs_model = pytest.mark.skipif(
    cmb.cohere_mlx_problem() is not None or not MODEL_DIR.is_dir() or not (REF / "samples.json").is_file(),
    reason="needs Apple Silicon MLX, the 8-bit weights and the upstream reference fixtures",
)


def upstream(wav: Path, mode: str) -> str:
    samples = json.loads((REF / "samples.json").read_text())["samples"]
    return next(s for s in samples if Path(s["audio"]).name == wav.name)["outputs"][mode]["transcript"]


@pytest.fixture(scope="module")
def tr():
    return cmb.CohereMlxTranscriber(MODEL_DIR, None, name="cohere-transcribe-2.0-nano-8bit", compute="q8")


# ---------------------------------------------------------------- no model needed


def test_is_cohere_mlx_dir(tmp_path):
    assert not cmb.is_cohere_mlx_dir(tmp_path)
    for f in ("model.safetensors", "tokenizer.json"):
        (tmp_path / f).write_bytes(b"")
    (tmp_path / "config.json").write_text(json.dumps({"model_type": "parakeet"}))
    assert not cmb.is_cohere_mlx_dir(tmp_path)
    (tmp_path / "config.json").write_text(json.dumps({"architectures": ["CohereAsrV2ForConditionalGeneration"]}))
    assert cmb.is_cohere_mlx_dir(tmp_path)
    (tmp_path / "config.json").write_text("not json")
    assert not cmb.is_cohere_mlx_dir(tmp_path)


def test_split_short_audio_is_one_chunk():
    x = np.ones(35 * 16000, dtype=np.float32)
    chunks = cmb.split_long_audio_energy(x)
    assert len(chunks) == 1 and chunks[0].shape[0] == x.shape[0]


def test_split_at_lowest_energy_window():
    rng = np.random.default_rng(0)
    x = (0.3 * rng.standard_normal(70 * 16000)).astype(np.float32)
    quiet = 32 * 16000 + 800  # a quiet stretch inside [30 s, 35 s]
    x[quiet : quiet + 4000] *= 1e-3
    chunks = cmb.split_long_audio_energy(x)
    assert np.array_equal(np.concatenate(chunks), x)
    first = chunks[0].shape[0]
    assert 30 * 16000 <= first <= 35 * 16000
    assert (first - 30 * 16000) % 1600 == 0  # 100 ms grid starting at end - 5 s
    assert quiet <= first + 1600 and first < quiet + 4000
    assert all(c.shape[0] <= 35 * 16000 for c in chunks)


def test_split_matches_reference_rule():
    """Same candidates and first-minimum rule as the reference extractor."""
    rng = np.random.default_rng(3)
    x = rng.standard_normal(80 * 16000).astype(np.float32)
    got = [c.shape[0] for c in cmb.split_long_audio_energy(x)]
    want, pos, n = [], 0, x.shape[0]
    while pos < n:
        end = min(pos + 35 * 16000, n)
        if end < n:
            start = end - 5 * 16000
            end = min(range(start, end - 1600, 1600), key=lambda i: float(np.mean(x[i : i + 1600] ** 2)))
        want.append(end - pos)
        pos = end
    assert got == want


# ---------------------------------------------------------------- model-backed


@needs_model
def test_problem_and_dir():
    assert cmb.cohere_mlx_problem() is None
    assert cmb.is_cohere_mlx_dir(MODEL_DIR)


@needs_model
def test_public_interface(tr):
    assert tr.name == "cohere-transcribe-2.0-nano-8bit"
    assert tr.device == "mlx" and tr.compute == "q8" and tr.engine == "cohere-mlx"
    assert tr.vram_mb > 0 and tr._mx is not None
    assert (tr.stream_speculative_pause_ms, tr.stream_speculative_min_speech_ms) == (256, 500)
    assert (tr.stream_min_speech_ms, tr.stream_pause_ms) == (24000, 750)
    assert tr.prompt_tokens("en", "verbatim") == (13764, 7, 4, 5, 221, 62)
    assert tr.prompt_tokens("en", "clean") == (13764, 7, 4, 5, 222, 62)
    with pytest.raises(ValueError):
        tr.prompt_tokens("en", "summary")


@needs_model
def test_alignment_heads_not_loaded(tr):
    from mlx.utils import tree_flatten

    names = [k for k, _ in tree_flatten(tr.model.parameters())]
    assert names and not any("word_boundary" in k or "word_timestamp" in k for k in names)


@needs_model
def test_cache_limit_is_32_mib(tr):
    mx = tr._mx
    prev = mx.set_cache_limit(32 * 1024 * 1024)
    assert prev == 32 * 1024 * 1024


@needs_model
def test_memory_limit_is_weights_plus_headroom(tr):
    resident_mb = tr.memory_limit_bytes - cmb.MLX_TRANSIENT_HEADROOM_BYTES
    assert abs(resident_mb / (1024 * 1024) - tr.vram_mb) <= 1
    prev = tr._mx.set_memory_limit(tr.memory_limit_bytes)
    assert prev == tr.memory_limit_bytes


@needs_model
def test_memory_limit_below_need_still_transcribes(tr):
    mx = tr._mx
    want = upstream(FIX_SHORT, "verbatim")
    mx.set_memory_limit(64 * 1024 * 1024)
    try:
        assert tr.transcribe_file(str(FIX_SHORT), [], "")["text"] == want
    finally:
        mx.set_memory_limit(tr.memory_limit_bytes)


@needs_model
def test_mel_extractor(tr):
    audio = np.sin(np.linspace(0, 2000, 16000 * 3)).astype(np.float32)
    mel, seq_len = tr.mel_extractor(audio)
    m = np.array(mel)
    assert m.shape == (16000 * 3 // 160 + 1, 128) and seq_len == 300
    assert np.isfinite(m).all() and np.all(m[seq_len:] == 0)
    assert np.abs(m[:seq_len].mean(axis=0)).max() < 1e-3


@needs_model
@pytest.mark.parametrize("mode", ["verbatim", "clean"])
def test_upstream_fixture_exact(tr, mode):
    assert tr.transcribe_file(FIX_SHORT, [], "", vad_filter=False, transcript_mode=mode)["text"] == upstream(FIX_SHORT, mode)


def test_transcription_language_is_english():
    """Finding 4 / spec decision 8: both backends pin English for this release."""
    assert cmb.TRANSCRIBE_LANGUAGE == "en"


@needs_model
def test_engine_language_is_pinned_to_english_whatever_settings_say(tr, monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(tr, "cfg", SimpleNamespace(language="fr", vad=False))
    seen = []
    real = tr.prompt_tokens
    monkeypatch.setattr(tr, "prompt_tokens", lambda lang="en", mode="verbatim": seen.append(lang) or real(lang, mode))
    for mode in ("verbatim", "clean"):
        assert tr.transcribe_file(FIX_SHORT, [], "", vad_filter=False, transcript_mode=mode)["text"] == upstream(FIX_SHORT, mode)
    assert seen == ["en", "en"]


@needs_model
def test_default_mode_is_verbatim(tr):
    a = tr.transcribe_file(FIX_SHORT, [], "", vad_filter=False)["text"]
    b = tr.transcribe_file(FIX_SHORT, [], "", vad_filter=False, transcript_mode="verbatim")["text"]
    assert a == b


@needs_model
def test_shapeless_graph_is_stable_across_lengths(tr):
    first = tr.transcribe_file(FIX_LONG, [], "", vad_filter=False)["text"]
    tr.transcribe_file(FIX_SHORT, [], "", vad_filter=False)
    tr.transcribe_array(np.zeros(16000, dtype=np.float32) + 1e-3, [], "", vad_filter=False)
    assert tr.transcribe_file(FIX_LONG, [], "", vad_filter=False)["text"] == first


@needs_model
def test_result_shape_and_short_input(tr):
    r = tr.transcribe_file(FIX_SHORT, [], "")
    assert set(r) == {"text", "speech_ms", "infer_ms", "segments"}
    assert r["speech_ms"] > 0 and r["segments"][0]["text"] == r["text"]
    assert tr.transcribe_array(np.zeros(100, dtype=np.float32), [], "") == {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}


@needs_model
def test_silence_gate(tr):
    r = tr.transcribe_array(np.zeros(16000 * 4, dtype=np.float32), [], "")
    assert r["text"] == "" and r["segments"] == []


@needs_model
def test_long_audio_splits_and_joins(tr):
    a = cmb._default_read_wav(FIX_LONG)
    both = np.concatenate([a, np.zeros(8000, dtype=np.float32), a])
    assert both.shape[0] > 35 * 16000
    one = tr.transcribe_array(a, [], "", vad_filter=False)["text"]
    two = tr.transcribe_array(both, [], "", vad_filter=False)["text"]
    assert len(cmb.split_long_audio_energy(both)) == 2
    assert two.count(one.split()[0]) >= 2 and len(two) > 1.5 * len(one)


@needs_model
def test_gpu_biased_select_matches_trie(tr):
    mx = tr._mx
    trie = GlossaryTrie.from_tokenizer(
        ["Wren", "Parakeet", "Supabase"], tr.tokenizer, bias=2.5, include_leading_space=False, excluded_ids=tr._excluded_trie_ids
    )
    ids, deltas = trie.active_biases()
    rng = np.random.default_rng(1)
    packed = tr.runner._pack_bias(np.asarray(ids), np.asarray(deltas))
    for _ in range(50):
        logits = rng.standard_normal(16384).astype(np.float32)
        logits[ids[rng.integers(len(ids))]] = logits.max() - rng.uniform(0, 3)
        got = int(tr.runner._select_biased(mx.array(logits), *packed).item())
        assert got == trie.apply_and_select(logits)


# ---------------------------------------------------------------- runaway guard (finding 5)
# The token cap and the repeat trim live in cohere_guard.py, shared with the Windows decoder. These
# check that both MLX loops (plain and glossary-biased) call them. They wrap the compiled step so it
# returns a chosen token instead of the model's, and restore it afterwards.

LOOP_TOKEN = 1000


def _forced_steps(tr, monkeypatch, attr, tokens):
    """Make runner.<attr> return the next token from `tokens` (an iterator), with the real KV cache."""
    mx = tr._mx
    real = getattr(tr.runner, attr)
    calls = {"n": 0}

    def forced(*args):
        out = real(*args)
        calls["n"] += 1
        return (mx.array([next(tokens)], dtype=mx.int32), *out[1:])

    monkeypatch.setattr(tr.runner, attr, forced)
    return calls


def _short_chunk():
    return cmb._default_read_wav(FIX_SHORT)[: 16000 * 3]


@needs_model
@pytest.mark.parametrize("biased", [False, True])
def test_a_runaway_loop_is_trimmed_to_one_copy(tr, monkeypatch, biased):
    import itertools

    attr = "step_biased_fn" if biased else "step_fn"
    calls = _forced_steps(tr, monkeypatch, attr, itertools.repeat(LOOP_TOKEN))
    trie, _ = tr._glossary(["Wren"] if biased else [])
    mel, seq_len = tr.mel_extractor(_short_chunk())
    ids = tr.runner.decode_chunk(mel, seq_len, tr.prompt_tokens("en", "verbatim"), trie=trie, max_tokens=400)
    assert ids[-1] == LOOP_TOKEN and ids.count(LOOP_TOKEN) == 1, ids
    assert calls["n"] < 40, "stopped by the repeat trim, not by the 400-token budget"


@needs_model
@pytest.mark.parametrize("biased", [False, True])
def test_the_token_budget_stops_a_decoder_that_never_repeats(tr, monkeypatch, biased):
    import itertools

    attr = "step_biased_fn" if biased else "step_fn"
    _forced_steps(tr, monkeypatch, attr, itertools.count(2000))
    trie, _ = tr._glossary(["Wren"] if biased else [])
    mel, seq_len = tr.mel_extractor(_short_chunk())
    ids = tr.runner.decode_chunk(mel, seq_len, tr.prompt_tokens("en", "verbatim"), trie=trie, max_tokens=37)
    assert len(ids) == 37


@needs_model
def test_each_chunk_gets_the_duration_budget(tr, monkeypatch):
    from wren_sidecar import cohere_guard

    seen = []
    real = tr.runner.decode_chunk
    monkeypatch.setattr(tr.runner, "decode_chunk", lambda *a, **kw: seen.append(kw.get("max_tokens")) or real(*a, **kw))
    chunk = _short_chunk()
    tr._decode_chunk(chunk, tr.prompt_tokens("en", "verbatim"), None)
    assert seen == [cohere_guard.max_tokens_for_duration(chunk.shape[0] / 16000)]


@needs_model
def test_trie_root_check_uses_contents_not_identity(tr):
    """The real glossary_bias module may return fresh arrays; decoding must not depend on identity."""

    class CopyingTrie:
        def __init__(self, inner):
            self.inner = inner
            self.enabled = inner.enabled

        def reset(self):
            self.inner.reset()

        def step(self, t):
            self.inner.step(t)

        def active_biases(self):
            ids, deltas = self.inner.active_biases()
            return np.array(ids, copy=True), np.array(deltas, copy=True)

    trie, _ = tr._glossary(["Obscenity", "Congress"])
    prompt = tr.prompt_tokens()
    mel, sl = tr.mel_extractor(cmb._default_read_wav(FIX_SHORT))
    assert tr.runner.decode_chunk(mel, sl, prompt, trie=trie) == tr.runner.decode_chunk(mel, sl, prompt, trie=CopyingTrie(trie))


@needs_model
def test_bias_terms_path_and_cache(tr):
    terms = ["Wren", "Parakeet"]
    r = tr.transcribe_file(FIX_SHORT, terms, "", vad_filter=False)
    assert r["text"]
    trie1, post1 = tr._glossary(terms)
    trie2, post2 = tr._glossary(terms)
    assert trie1 is trie2 and post1 is post2 and trie1.enabled
    assert not any(t in tr._excluded_trie_ids for t in trie1.root.children)


@needs_model
def test_no_transcript_in_logs_or_stdio(tr, capsys, caplog):
    caplog.set_level(logging.DEBUG)
    text = tr.transcribe_file(FIX_SHORT, ["Wren"], "")["text"]
    out = capsys.readouterr()
    words = [w for w in text.split() if len(w) > 4]
    blob = out.out + out.err + caplog.text
    assert words and not any(w in blob for w in words)


@needs_model
def test_engine_stream_handler(tr):
    from wren_sidecar import engine

    h = engine.Handler(tr)
    audio = cmb._default_read_wav(FIX_SHORT)
    pcm = np.clip(np.round(audio * 32768.0), -32768, 32767).astype("<i2")
    h.handle({"type": "stream_start", "id": "t1", "bias_terms": [], "prompt": ""})
    for j in range(0, len(pcm), 2560):
        for reply in h.handle({"type": "stream_audio", "id": "t1", "pcm_b64": base64.b64encode(pcm[j : j + 2560].tobytes()).decode()}):
            assert reply["type"] == "partial"
    res = h.handle({"type": "stream_finish", "id": "t1"})[0]
    assert res["type"] == "result" and res["text"]
    batch = h.handle({"type": "transcribe", "id": "t2", "audio_path": str(FIX_SHORT), "bias_terms": [], "prompt": ""})[0]
    assert batch["type"] == "result" and batch["text"] == upstream(FIX_SHORT, "verbatim")


# --------------------------------------------------------------------------- engine dispatch (runs anywhere)


def _make_stub_cohere_mlx_dir(root: Path, name: str = "cohere-transcribe-2.0-nano-8bit") -> Path:
    d = root / name
    d.mkdir(parents=True)
    (d / "config.json").write_text(json.dumps({"model_type": "cohere_asr_v2"}), encoding="utf-8")
    (d / "model.safetensors").write_bytes(b"\0")
    (d / "tokenizer.json").write_text("{}", encoding="utf-8")
    return d


def test_resolve_mlx_model_dir_finds_8bit_sibling(tmp_path):
    from wren_sidecar import mlx_backend

    d = _make_stub_cohere_mlx_dir(tmp_path)
    # A settings.json synced from Windows names the unsuffixed ONNX folder.
    assert mlx_backend.resolve_mlx_model_dir(tmp_path, "cohere-transcribe-2.0-nano") == d
    assert mlx_backend.resolve_mlx_model_dir(tmp_path, "cohere-transcribe-2.0-nano-8bit") == d


def test_engine_load_transcriber_dispatches_cohere_on_apple_silicon(tmp_path, monkeypatch):
    from wren_sidecar import engine

    model_dir = _make_stub_cohere_mlx_dir(tmp_path)
    monkeypatch.setattr(engine.mlx_backend, "is_apple_silicon", lambda: True)
    monkeypatch.setattr(cmb, "cohere_mlx_problem", lambda: None)
    created: list[tuple[Path, str]] = []

    class DummyCohereMlx:
        def __init__(self, folder, cfg, *, name, compute, read_wav_fn):
            created.append((folder, compute))
            self.name = name
            self.device = "mlx"
            self.compute = compute
            self.vram_mb = 0

            class _Mx:
                @staticmethod
                def get_active_memory():
                    return 500 * 1024 * 1024

            self._mx = _Mx()

        def transcribe_array(self, audio, bias_terms, prompt, **_kw):
            return {"text": "", "speech_ms": 0, "infer_ms": 1, "segments": []}

    monkeypatch.setattr(cmb, "CohereMlxTranscriber", DummyCohereMlx)
    logs: list[tuple[str, str]] = []
    cfg = engine.EngineConfig(models_dir=tmp_path, model="cohere-transcribe-2.0-nano-8bit", compute="q8")
    loaded = engine.load_transcriber(cfg, lambda lvl, msg: logs.append((lvl, msg)))

    assert isinstance(loaded, DummyCohereMlx)
    assert created == [(model_dir, "q8")]
    assert loaded.vram_mb == 500
    assert any("cohere-transcribe-2.0-nano-8bit" in m and "mlx" in m for _, m in logs)

    # When Cohere MLX cannot run and small.en is not installed, BackupModelMissing is raised so
    # Wren can offer an on-demand download; once small.en is present, it falls back cleanly to CPU.
    monkeypatch.setattr(cmb, "cohere_mlx_problem", lambda: "MLX is not installed (ImportError)")
    fallback_calls: list[tuple[str, str, str]] = []

    def fake_load(_cfg, name, device, compute):
        fallback_calls.append((name, device, compute))
        d = DummyCohereMlx(tmp_path, _cfg, name=name, compute=compute, read_wav_fn=None)
        d.device = device
        return d

    monkeypatch.setattr(engine, "_load", fake_load)
    logs.clear()
    with pytest.raises(engine.BackupModelMissing):
        engine.load_transcriber(cfg, lambda lvl, msg: logs.append((lvl, msg)))

    backup_dir = tmp_path / "small.en"
    backup_dir.mkdir(exist_ok=True)
    (backup_dir / "model.bin").write_bytes(b"stub")
    logs.clear()
    fb = engine.load_transcriber(cfg, lambda lvl, msg: logs.append((lvl, msg)))
    assert fb.device == "cpu"
    assert fallback_calls and fallback_calls[0][1] == "cpu"
    assert any(lvl == "warn" and "MLX is not installed" in m for lvl, m in logs)
