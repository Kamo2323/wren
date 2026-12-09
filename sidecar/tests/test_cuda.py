"""The VRAM baseline (finding 16): read the card's usage only once a closing process has freed its memory."""
from __future__ import annotations

from wren_sidecar import cuda


class FakeCard:
    """Replays NVML readings; the last one repeats. Sleeping moves a fake clock."""

    def __init__(self, readings):
        self.readings = list(readings)
        self.reads = 0
        self.now = 0.0

    def read(self):
        value = self.readings[min(self.reads, len(self.readings) - 1)]
        self.reads += 1
        return value

    def sleep(self, s):
        self.now += s

    def clock(self):
        return self.now


def settle(card, **kw):
    return cuda.settled_gpu_used_mb(read=card.read, sleep=card.sleep, clock=card.clock, **kw)


def test_the_baseline_waits_while_the_previous_sidecar_frees_its_memory():
    # The old engine still holds 1.2 GB when the new one starts (06c: 886 MB reported, 2108 expected).
    card = FakeCard([3300, 2900, 2500, 2100, 2092, 2090])
    assert settle(card) == 2092
    assert card.reads == 5


def test_a_quiet_card_costs_one_extra_read():
    card = FakeCard([2100, 2098])
    assert settle(card) == 2098
    assert card.reads == 2
    assert card.now <= 0.11


def test_a_card_that_keeps_falling_is_read_until_the_cap():
    card = FakeCard([4000 - 100 * i for i in range(100)])
    settle(card, max_wait_s=1.0)
    assert card.now <= 1.0 + 0.1 + 1e-9, "at most one interval past the cap"


def test_no_nvml_gives_no_baseline():
    assert settle(FakeCard([None])) is None
    # NVML going away between reads keeps the last good reading.
    assert settle(FakeCard([2100, None])) == 2100


def test_cohere_on_cuda_reports_the_rise_over_the_settled_baseline(tmp_path, monkeypatch):
    from wren_sidecar import cohere_onnx_backend as cob, engine

    cfg_json = '{"model_type": "cohere_asr_v2"}'
    folder = tmp_path / "cohere-transcribe-2.0-nano"
    folder.mkdir()
    (folder / "config.json").write_text(cfg_json, encoding="utf-8")
    monkeypatch.setattr(cob, "has_cohere_onnx_weights", lambda _f: True)
    monkeypatch.setattr(engine.mlx_backend, "is_apple_silicon", lambda: False)
    monkeypatch.setattr(engine.cuda, "cuda_problem", lambda: None)
    monkeypatch.setattr(cob, "cohere_onnx_problem", lambda: None)
    # Unsettled the card reads 3300 MB; settled 2100 MB; after the load 4200 MB.
    monkeypatch.setattr(engine.cuda, "settled_gpu_used_mb", lambda: 2100)
    monkeypatch.setattr(engine.cuda, "gpu_used_mb", lambda: 4200)
    monkeypatch.setattr(engine, "warmup", lambda _t, _w: 0)

    class DummyCohere:
        def __init__(self, folder, cfg, *, name, compute, read_wav_fn, warmup=True):
            self.name = name
            self.vram_mb = 0

    monkeypatch.setattr(cob, "CohereOnnxTranscriber", DummyCohere)
    cfg = engine.EngineConfig(models_dir=tmp_path, model=folder.name, compute="fp16")
    loaded = engine.load_transcriber(cfg, lambda _lvl, _msg: None)
    assert loaded.vram_mb == 2100
