"""Unit tests for Parakeet TDT MLX backend helpers (pure Python, run on all platforms)."""
from __future__ import annotations

import json
import numpy as np

from wren_sidecar import mlx_backend, parakeet_mlx_backend as pmb, parakeet_onnx_backend as pob


def test_is_parakeet_mlx_dir_distinguishes_parakeet_from_whisper(tmp_path):
    p_dir = tmp_path / "parakeet-tdt-v2-q8"
    p_dir.mkdir()
    (p_dir / "model.safetensors").write_bytes(b"stub")
    (p_dir / "config.json").write_text(json.dumps({"model_defaults": {"tdt_durations": [0, 1, 2, 3, 4]}}))
    assert pmb.is_parakeet_mlx_dir(p_dir) is True
    assert mlx_backend.has_mlx_weights(p_dir) is True
    assert mlx_backend.resolve_mlx_model_dir(tmp_path, "parakeet-tdt-v2") == p_dir

    w_dir = tmp_path / "large-v3-turbo-q4"
    w_dir.mkdir()
    (w_dir / "weights.npz").write_bytes(b"stub")
    (w_dir / "config.json").write_text(json.dumps({"n_mels": 128}))
    assert pmb.is_parakeet_mlx_dir(w_dir) is False
    assert mlx_backend.resolve_mlx_model_dir(tmp_path, "large-v3-turbo") == w_dir


def test_parakeet_onnx_dir_and_pure_numpy_components(tmp_path):
    o_dir = tmp_path / "parakeet-tdt-v2"
    o_dir.mkdir()
    for fname in pob.REQUIRED_MODEL_FILES:
        (o_dir / fname).write_bytes(b"stub")
    assert pob.has_parakeet_onnx_weights(o_dir) is True
    assert pob.resolve_parakeet_model_dir(tmp_path, "parakeet-tdt-v2") == o_dir
    assert pob.resolve_parakeet_model_dir(tmp_path, "parakeet-tdt-v2-q8") == o_dir

    # Pure-NumPy NeMo 128-bin mel extractor + bucket padding.
    mel = pob.Nemo128Mel()
    wav = (np.sin(2 * np.pi * 440.0 * np.arange(16000) / 16000.0) * 0.2).astype(np.float32)
    feats, flens = mel(wav)
    assert feats.shape[0] == 1 and feats.shape[1] == 128 and flens[0] > 90
    padded, plens = pob.bucket_pad_features(feats, flens, (3072, 6144))
    assert padded.shape == (1, 128, 3072) and int(plens[0]) == int(flens[0])

    # General conservative glossary post-corrector catches phonetic typos without harming normal prose.
    post = pob.ConservativeGlossaryPostCorrector(["Kubernetes", "PostgreSQL"])
    assert "Kubernetes" in post("we deployed it on kubernetis yesterday")
    assert post("this is a normal sentence about coffee") == "this is a normal sentence about coffee"


def test_find_rescore_spans_catches_homophones_and_skips_unrelated_common_words():
    # "ren" and "run" are phonetically close to "Wren" so "run" is dynamically un-skipped when "Wren" is active.
    spans = pmb.find_rescore_spans(["open", "ren", "and", "check", "the", "logs"], ["Wren", "Kubernetes"])
    assert len(spans) == 1
    lo, hi, terms = spans[0]
    assert lo == 0 and hi == 4 and "Wren" in terms and "Kubernetes" not in terms

    # Already-exact term does NOT trigger rescoring.
    assert pmb.find_rescore_spans(["open", "wren", "now"], ["Wren"]) == []

    # Bigram near-match catches split multi-word terms like "t3" + "code" or "anti" + "gravity".
    spans_bg = pmb.find_rescore_spans(["we", "use", "anti", "grafity", "daily"], ["Antigravity"])
    assert len(spans_bg) == 1 and "Antigravity" in spans_bg[0][2]

    # Common unrelated sentence with no phonetic near-match triggers zero spans.
    assert pmb.find_rescore_spans(["this", "is", "just", "a", "normal", "note"], ["Kubernetes", "PostgreSQL"]) == []


def test_split_long_audio_bounds_chunk_lengths():
    short = np.zeros((16000 * 10,), dtype=np.float32)
    assert len(pmb._split_long_audio(short)) == 1

    # 90 seconds of noise with a quiet dip at 50s -> splits cleanly near 50s into 2 chunks <= 60s each.
    rng = np.random.default_rng(0)
    long_audio = (rng.standard_normal(16000 * 90) * 0.2).astype(np.float32)
    long_audio[16000 * 50 : 16000 * 50 + 640] = 0.0
    chunks = pmb._split_long_audio(long_audio)
    assert len(chunks) == 2
    assert sum(c.shape[0] for c in chunks) == long_audio.shape[0]
    assert all(c.shape[0] <= pmb.MAX_SINGLE_CHUNK_SAMPLES for c in chunks)
