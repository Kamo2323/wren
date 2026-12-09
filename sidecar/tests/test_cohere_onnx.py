"""Unit tests for the Windows Cohere Transcribe 2 Nano ONNX CUDA backend."""
from __future__ import annotations

import numpy as np
import pytest


def test_cohere_mel_extractor_shape_normalization_determinism_and_bucket_padding():
    from wren_sidecar import cohere_onnx_backend as cob

    mel = cob.CohereMelExtractor()

    # 1.0 s tone -> 16000 samples -> features_lengths = 16000 // 160 = 100.
    t = np.arange(16000, dtype=np.float32) / 16000.0
    wav = (0.25 * np.sin(2.0 * np.pi * 440.0 * t) + 0.1 * np.sin(2.0 * np.pi * 1760.0 * t)).astype(np.float32)

    feats1, lens1 = mel(wav)
    feats2, lens2 = mel(wav)

    assert feats1.dtype == np.float32
    assert lens1.dtype == np.int64
    assert lens1.shape == (1,)
    assert int(lens1[0]) == 100
    assert feats1.shape[0] == 1 and feats1.shape[2] == 128 and feats1.shape[1] >= 100
    assert np.isfinite(feats1).all()
    # Zero dither at inference -> bit-exact deterministic output.
    assert np.array_equal(feats1, feats2)
    assert np.array_equal(lens1, lens2)

    # Valid frames are per-feature zero-mean and ~unit-std; any trailing frame beyond feat_len is 0.
    valid = feats1[0, : int(lens1[0]), :]
    assert np.max(np.abs(valid.mean(axis=0))) < 1e-4
    stds = valid.std(axis=0, ddof=1)
    assert np.all(stds > 0.9) and np.all(stds <= 1.01)
    if feats1.shape[1] > int(lens1[0]):
        assert np.all(feats1[0, int(lens1[0]) :, :] == 0.0)

    # Pure silence produces finite outputs with no NaN/Inf.
    sil_feats, sil_lens = mel(np.zeros(16000, dtype=np.float32))
    assert int(sil_lens[0]) == 100
    assert np.isfinite(sil_feats).all()

    # Bucket padding pads axis 1 (time) with zeros while preserving exact input_lengths.
    padded, plens = cob.bucket_pad_features(feats1, lens1, buckets=(1024, 2048, 3584))
    assert padded.shape == (1, 1024, 128)
    assert int(plens[0]) == 100
    assert np.array_equal(padded[:, : feats1.shape[1], :], feats1)
    assert np.all(padded[:, feats1.shape[1] :, :] == 0.0)

    # Audio exceeding all buckets passes through untouched.
    big = np.ones((1, 4000, 128), dtype=np.float32)
    big_len = np.array([3900], dtype=np.int64)
    unpadded, ulen = cob.bucket_pad_features(big, big_len, buckets=(1024, 2048, 3584))
    assert unpadded.shape == (1, 4000, 128)
    assert int(ulen[0]) == 3900


def test_build_prompt_ids_switches_clean_and_verbatim():
    from wren_sidecar import cohere_onnx_backend as cob

    assert cob.build_prompt_ids("verbatim") == [13764, 7, 4, 5, 221, 62]
    assert cob.build_prompt_ids("clean") == [13764, 7, 4, 5, 222, 62]
    assert cob.EOS_TOKEN_ID == 3
    with pytest.raises(ValueError):
        cob.build_prompt_ids("invalid")


def test_split_audio_energy_boundaries_trough_and_multichunk():
    from wren_sidecar import cohere_onnx_backend as cob

    def split(x):
        return [x[s:e] for s, e in cob.split_audio_energy_spans(x)]

    sr = cob.SAMPLE_RATE
    # Empty returns [].
    assert split(np.zeros(0, dtype=np.float32)) == []

    # <= 35.0 s stays unsplit.
    exact_35s = np.ones(35 * sr, dtype=np.float32) * 0.2
    chunks_35 = split(exact_35s)
    assert len(chunks_35) == 1 and chunks_35[0].shape[0] == 35 * sr

    # 45 s loud audio with a 100 ms quiet trough at 32.3 s -> split lands at 32.3 s inside [30s, 35s].
    rng = np.random.default_rng(7)
    audio_45 = (rng.standard_normal(45 * sr) * 0.3).astype(np.float32)
    trough_start = int(32.3 * sr)
    audio_45[trough_start : trough_start + 1600] = 0.0
    chunks_45 = split(audio_45)
    assert len(chunks_45) == 2
    assert 30 * sr <= chunks_45[0].shape[0] <= 35 * sr
    assert abs(chunks_45[0].shape[0] - trough_start) <= 1600
    assert np.array_equal(np.concatenate(chunks_45), audio_45)

    # > 70 s audio splits into multiple <= 35 s chunks preserving every sample.
    audio_85 = (rng.standard_normal(85 * sr) * 0.25).astype(np.float32)
    audio_85[int(33.0 * sr) : int(33.0 * sr) + 1600] = 0.0
    audio_85[int(65.5 * sr) : int(65.5 * sr) + 1600] = 0.0
    chunks_85 = split(audio_85)
    assert len(chunks_85) == 3
    assert all(0 < c.shape[0] <= 35 * sr for c in chunks_85)
    assert np.array_equal(np.concatenate(chunks_85), audio_85)


def test_offline_model_discovery_and_missing_files_errors(tmp_path, monkeypatch):
    import json
    from wren_sidecar import cohere_onnx_backend as cob

    monkeypatch.setenv("HF_HUB_OFFLINE", "1")

    model_dir = tmp_path / "cohere-transcribe-2.0-nano"
    model_dir.mkdir()
    (model_dir / "config.json").write_text(json.dumps({"model_type": "cohere_asr_v2"}), encoding="utf-8")
    (model_dir / "tokenizer.json").write_text("{}", encoding="utf-8")
    (model_dir / "encoder_model_fp16.onnx").write_bytes(b"stub")
    (model_dir / "encoder_model_fp16.onnx_data").write_bytes(b"stub")

    # Missing decoder ONNX -> not ready and raises FileNotFoundError offline.
    assert cob.has_cohere_onnx_weights(model_dir) is False
    with pytest.raises(FileNotFoundError):
        cob.resolve_cohere_model_dir(tmp_path, "cohere-transcribe-2.0-nano")
    with pytest.raises(FileNotFoundError):
        cob.CohereOnnxTranscriber(model_dir)

    # Adding decoder_model_merged.onnx WITHOUT _data still counts as incomplete.
    (model_dir / "decoder_model_merged.onnx").write_bytes(b"stub")
    assert cob.has_cohere_onnx_weights(model_dir) is False

    # Adding decoder_model_merged.onnx_data completes the flat folder.
    (model_dir / "decoder_model_merged.onnx_data").write_bytes(b"stub")
    assert cob.has_cohere_onnx_weights(model_dir) is True
    assert cob.find_decoder_onnx(model_dir) == model_dir / "decoder_model_merged.onnx"
    assert cob.resolve_cohere_model_dir(tmp_path, "cohere-transcribe-2.0-nano") == model_dir
    # Synced macOS `-8bit` name falls back to the unsuffixed Windows folder.
    assert cob.resolve_cohere_model_dir(tmp_path, "cohere-transcribe-2.0-nano-8bit") == model_dir

    # Non-Cohere config.json is rejected even if files exist.
    other = tmp_path / "whisper-dir"
    other.mkdir()
    (other / "config.json").write_text(json.dumps({"model_type": "whisper"}), encoding="utf-8")
    assert cob.has_cohere_onnx_weights(other) is False


def _make_stub_cohere_tokenizer():
    """Real `tokenizers.Tokenizer` using SentencePiece Metaspace pieces matching Cohere's prompt IDs."""
    from tokenizers import Tokenizer, decoders, pre_tokenizers
    from tokenizers.models import BPE

    vocab = {
        "<unk>": 0,
        "<|nospeech|>": 1,
        "<pad>": 2,
        "<|endoftext|>": 3,
        "<|startoftranscript|>": 4,
        "<|pnc|>": 5,
        "<|startofcontext|>": 7,
        "<|en|>": 62,
        "<|verbatim|>": 221,
        "<|clean|>": 222,
        "\u2581": 100,
        "\u2581um": 101,
        "\u2581hello": 102,
        "\u2581C": 103,
        "o": 104,
        "h": 105,
        "e": 106,
        "r": 107,
        "ohere": 108,
        "\u2581kubernetis": 109,
        "\u2581world": 110,
        "\u2581c": 111,
        "oh": 112,
        "er": 113,
        "ere": 114,
        "C": 115,
        "c": 116,
    }
    merges = [
        ("\u2581", "C"),
        ("\u2581", "c"),
        ("o", "h"),
        ("e", "r"),
        ("er", "e"),
        ("oh", "ere"),
    ]
    tok = Tokenizer(BPE(vocab=vocab, merges=merges, unk_token="<unk>"))
    tok.pre_tokenizer = pre_tokenizers.Metaspace()
    tok.decoder = decoders.Metaspace()
    tok.add_special_tokens(
        [
            "<unk>",
            "<|nospeech|>",
            "<pad>",
            "<|endoftext|>",
            "<|startoftranscript|>",
            "<|pnc|>",
            "<|startofcontext|>",
            "<|en|>",
            "<|verbatim|>",
            "<|clean|>",
        ]
    )
    return tok


class _FakeArg:
    def __init__(self, name: str, typ: str = "tensor(float)", shape=None):
        self.name = name
        self.type = typ
        self.shape = shape or []


class _FakeEncoderSession:
    def __init__(self, n_layers: int = 4):
        self.n_layers = n_layers
        self.calls: list[tuple[tuple[int, ...], int]] = []
        self._outputs = [_FakeArg("last_hidden_state")]
        for i in range(n_layers):
            self._outputs.append(_FakeArg(f"cross_attn.{i}.encoder.key"))
            self._outputs.append(_FakeArg(f"cross_attn.{i}.encoder.value"))

    def get_outputs(self):
        return self._outputs

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def run(self, output_names, feed):
        feats = feed["input_features"]
        in_len = int(feed["input_lengths"][0])
        self.calls.append((tuple(feats.shape), in_len))
        s = feats.shape[1]
        for _ in range(3):
            s = (s - 1) // 2 + 1
        by_name = {"last_hidden_state": np.zeros((1, s, 768), dtype=np.float32)}
        for i in range(self.n_layers):
            by_name[f"cross_attn.{i}.encoder.key"] = np.zeros((1, 8, s, 128), dtype=np.float32)
            by_name[f"cross_attn.{i}.encoder.value"] = np.zeros((1, 8, s, 128), dtype=np.float32)
        names = output_names if output_names is not None else [o.name for o in self._outputs]
        return [by_name[n] for n in names]


class _FakeDecoderSession:
    """Deterministic stub decoder recording prompt IDs, cross_bias, and emitting scripted logits."""

    def __init__(self, step_logits_fn, vocab_size: int = 256, n_layers: int = 4):
        self.step_logits_fn = step_logits_fn
        self.vocab_size = vocab_size
        self.n_layers = n_layers
        self.seen_prompts: list[list[int]] = []
        self.seen_cross_bias: list[np.ndarray] = []
        self._step = 0
        self._inputs = [
            _FakeArg("input_ids", "tensor(int64)", [1, "seq"]),
            _FakeArg("position_ids", "tensor(int64)", [1, "seq"]),
            _FakeArg("cross_bias", "tensor(float)", [1, 1, 1, "enc_frames"]),
        ]
        for i in range(n_layers):
            self._inputs.append(_FakeArg(f"cross_attn.{i}.encoder.key"))
            self._inputs.append(_FakeArg(f"cross_attn.{i}.encoder.value"))
        for i in range(n_layers):
            self._inputs.append(_FakeArg(f"past_key_values.{i}.decoder.key", "tensor(float)", [1, 4, "past", 128]))
            self._inputs.append(_FakeArg(f"past_key_values.{i}.decoder.value", "tensor(float)", [1, 4, "past", 128]))
        self._outputs = [_FakeArg("logits", "tensor(float)", [1, 1, vocab_size])]
        for i in range(n_layers):
            self._outputs.append(_FakeArg(f"present.{i}.decoder.key"))
            self._outputs.append(_FakeArg(f"present.{i}.decoder.value"))

    def get_inputs(self):
        return self._inputs

    def get_outputs(self):
        return self._outputs

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def run(self, output_names, feed):
        ids = feed["input_ids"][0].tolist()
        past_len = int(feed["past_key_values.0.decoder.key"].shape[2])
        if past_len == 0:
            self._step = 0
            self.seen_prompts.append(ids)
            self.seen_cross_bias.append(feed["cross_bias"].copy())
        logits = self.step_logits_fn(self._step, ids, self.seen_prompts[-1], self.vocab_size)
        self._step += 1
        new_len = past_len + len(ids)
        outs = [logits.reshape(1, 1, self.vocab_size).astype(np.float32)]
        for _ in range(self.n_layers):
            outs.append(np.zeros((1, 4, new_len, 128), dtype=np.float32))
            outs.append(np.zeros((1, 4, new_len, 128), dtype=np.float32))
        return outs


def _make_stub_model_dir(tmp_path):
    import json

    d = tmp_path / "cohere-transcribe-2.0-nano"
    d.mkdir(exist_ok=True)
    (d / "config.json").write_text(json.dumps({"model_type": "cohere_asr_v2"}), encoding="utf-8")
    (d / "tokenizer.json").write_text("{}", encoding="utf-8")
    (d / "encoder_model_fp16.onnx").write_bytes(b"stub")
    (d / "encoder_model_fp16.onnx_data").write_bytes(b"stub")
    (d / "decoder_model_merged.onnx").write_bytes(b"stub")
    (d / "decoder_model_merged.onnx_data").write_bytes(b"stub")
    return d


def test_transcriber_modes_trie_bias_post_correct_vad_loop_guard_and_privacy(tmp_path, capsys):
    from wren_sidecar import cohere_onnx_backend as cob

    tok = _make_stub_cohere_tokenizer()
    model_dir = _make_stub_model_dir(tmp_path)
    enc = _FakeEncoderSession()

    # Step 0: clean mode emits "hello", verbatim mode emits "um" then "hello".
    # Step after "hello": near-tie between "▁world" (110, logit -0.5) and "▁C" (103, logit -1.0);
    # with GlossaryTrie bias=2.0, "▁C" gets +0.9 -> -0.1 > -0.5, then continuation "ohere" (108) wins!
    # Final token before EOS: "▁kubernetis" (109) -> ConservativeGlossaryPostCorrector fixes to "Kubernetes".
    def scripted_logits(step, _ids, prompt_ids, vsz):
        lv = np.full(vsz, -20.0, dtype=np.float32)
        is_clean = prompt_ids[4] == 222
        seq_clean = [
            {102: -0.1},            # ▁hello
            {110: -0.5, 103: -1.0}, # ▁world vs ▁C (flipped by Trie root bias)
            {110: -0.5, 108: -1.8}, # continuation ohere (flipped by Trie depth-1 bias)
            {109: -0.1},            # ▁kubernetis (fixed by post-corrector)
            {3: -0.1},              # EOS
        ]
        seq_verbatim = [{101: -0.1}] + seq_clean
        seq = seq_clean if is_clean else seq_verbatim
        spec = seq[step] if step < len(seq) else {3: -0.1}
        for tid, val in spec.items():
            lv[tid] = val
        return lv

    dec = _FakeDecoderSession(scripted_logits, vocab_size=256)
    speech_audio = np.ones(16000 * 2, dtype=np.float32) * 0.1

    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512,),
        decoder_device="cpu",
        trie_bias=2.0,
        enable_post_correct=True,
        enc_session=enc,
        dec_session=dec,
        tokenizer=tok,
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}] if np.max(np.abs(a)) > 0.01 else [],
    )

    # Streaming thresholds match spec Locked decision 5.
    assert t.stream_speculative_pause_ms == 256
    assert t.stream_speculative_min_speech_ms == 500
    assert t.stream_min_speech_ms == 24000
    assert t.stream_pause_ms == 750

    # 1. Clean mode + bias_terms: uses clean prompt [13764,7,4,5,222,62], Trie flips to Cohere, post-corrector fixes Kubernetes.
    res_clean = t.transcribe_array(speech_audio, bias_terms=["Cohere", "Kubernetes"], transcript_mode="clean")
    assert dec.seen_prompts[-1] == [13764, 7, 4, 5, 222, 62]
    assert res_clean["text"] == "hello Cohere Kubernetes"
    assert res_clean["speech_ms"] == 2000
    # Cross-attention mask marks padded frames past encoder valid length with -1e4.
    cb = dec.seen_cross_bias[-1]
    assert cb.shape == (1, 1, 1, 64)  # 512 -> 256 -> 128 -> 64
    assert np.all(cb[0, 0, 0, :25] == 0.0)  # 200 -> 100 -> 50 -> 25
    assert np.all(cb[0, 0, 0, 25:] == -1.0e4)

    # 2. Verbatim mode without bias_terms: uses verbatim prompt [13764,7,4,5,221,62] and leaves unbiased words alone.
    res_verb = t.transcribe_array(speech_audio, bias_terms=[], transcript_mode="verbatim")
    assert dec.seen_prompts[-1] == [13764, 7, 4, 5, 221, 62]
    assert res_verb["text"] == "um hello world world kubernetis"

    # 3. Silero VAD silence gate returns empty without calling encoder or decoder.
    calls_before = len(enc.calls)
    res_sil = t.transcribe_array(np.zeros(16000 * 3, dtype=np.float32), bias_terms=["Cohere"])
    assert res_sil["text"] == "" and res_sil["speech_ms"] == 0 and res_sil["segments"] == []
    assert len(enc.calls) == calls_before

    # 4. Repetition loop guard stops a looping decoder well before max_new_tokens.
    def looping_logits(step, _ids, _prompt, vsz):
        lv = np.full(vsz, -20.0, dtype=np.float32)
        lv[102 if step % 2 == 0 else 110] = -0.1  # loops "hello world" forever
        return lv

    dec_loop = _FakeDecoderSession(looping_logits, vocab_size=256)
    t_loop = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512,),
        decoder_device="cpu",
        max_new_tokens=100,
        enc_session=enc,
        dec_session=dec_loop,
        tokenizer=tok,
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    res_loop = t_loop.transcribe_array(speech_audio)
    assert dec_loop._step < 20  # terminated by repetition guard, not max_new_tokens=100
    assert res_loop["text"] == "hello world"

    # 5. Privacy invariant: zero transcript text written to stdout/stderr.
    captured = capsys.readouterr()
    for secret in ("hello", "Cohere", "Kubernetes", "kubernetis"):
        assert secret not in captured.out
        assert secret not in captured.err


def test_engine_language_is_pinned_to_english_whatever_settings_say(tmp_path):
    """Finding 4 / spec decision 8: this release always sends the English language token (62)."""
    from types import SimpleNamespace

    from wren_sidecar import cohere_onnx_backend as cob

    def eos_logits(_step, _ids, _prompt, vsz):
        lv = np.full(vsz, -20.0, dtype=np.float32)
        lv[3] = -0.1
        return lv

    dec = _FakeDecoderSession(eos_logits, vocab_size=256)
    t = cob.CohereOnnxTranscriber(
        _make_stub_model_dir(tmp_path),
        SimpleNamespace(language="fr", vad=False),
        pad_buckets=(512,),
        decoder_device="cpu",
        enc_session=_FakeEncoderSession(),
        dec_session=dec,
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    for mode in ("clean", "verbatim"):
        t.transcribe_array(np.ones(16000, dtype=np.float32) * 0.1, transcript_mode=mode)
        assert dec.seen_prompts[-1][-1] == cob.ENGLISH_TOKEN_ID == 62, mode


def test_dictionary_bias_defaults_to_2_on_both_backends(tmp_path):
    """Finding 22: 2.0 is the bias the Ticket 03b sweep picked for both platforms. The engine builds both
    transcribers without a bias argument, so the default is what users get."""
    import inspect

    from wren_sidecar import cohere_mlx_backend as cmb, cohere_onnx_backend as cob

    for cls in (cob.CohereOnnxTranscriber, cmb.CohereMlxTranscriber):
        assert inspect.signature(cls).parameters["trie_bias"].default == 2.0, cls.__name__
    t = cob.CohereOnnxTranscriber(
        _make_stub_model_dir(tmp_path),
        pad_buckets=(512,),
        decoder_device="cpu",
        enc_session=_FakeEncoderSession(),
        dec_session=_FakeDecoderSession(lambda *_a: np.zeros(256, dtype=np.float32), vocab_size=256),
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    assert t.trie_bias == 2.0


def test_cohere_streaming_thresholds_prevent_mid_speech_splits_on_short_and_medium_clips():
    from wren_sidecar import cohere_onnx_backend as cob
    from wren_sidecar.vad_stream import IncrementalVad

    iv = IncrementalVad.__new__(IncrementalVad)
    sr = cob.SAMPLE_RATE
    # 18 s speech (~563 frames of 512 samples) + 600 ms pause (~19 frames)
    iv._chunks = [np.ones((sr * 19,), dtype=np.float32) * 0.1]
    iv._total_samples = sr * 19
    iv._probs = [0.9] * 563 + [0.05] * 19
    iv._flushed = False
    iv._cursor_frame = 0
    iv._cursor_sample = 0
    iv._last_spec_frame = -1

    # No destructive mid-speech split under Cohere's 24000 ms / 750 ms thresholds.
    assert (
        iv.pop_ready_phrase(
            min_speech_ms=cob.CohereOnnxTranscriber.stream_min_speech_ms,
            pause_ms=cob.CohereOnnxTranscriber.stream_pause_ms,
            speech_pad_ms=300,
        )
        is None
    )
    # Non-destructive 256 ms speculative tail still fires without advancing cursor.
    spec = iv.peek_speculative_tail(
        min_speech_ms=cob.CohereOnnxTranscriber.stream_speculative_min_speech_ms,
        pause_ms=cob.CohereOnnxTranscriber.stream_speculative_pause_ms,
        speech_pad_ms=300,
    )
    assert spec is not None and iv._cursor_frame == 0


def test_engine_load_transcriber_dispatches_cohere_on_windows_cuda(tmp_path, monkeypatch):
    from wren_sidecar import cohere_onnx_backend as cob, engine

    model_dir = _make_stub_model_dir(tmp_path)
    monkeypatch.setattr(engine.mlx_backend, "is_apple_silicon", lambda: False)
    monkeypatch.setattr(engine.cuda, "cuda_problem", lambda: None)
    monkeypatch.setattr(engine.cuda, "gpu_used_mb", lambda: 1000)
    monkeypatch.setattr(cob, "cohere_onnx_problem", lambda: None)

    created: list[tuple[object, str]] = []

    class DummyCohere:
        def __init__(self, folder, cfg, *, name, compute, read_wav_fn, warmup=True):
            created.append((folder, compute))
            self.name = name
            self.device = "cuda"
            self.compute = compute
            self.engine_name = "cohere-onnx"
            self.vram_mb = 0

        def transcribe_array(self, audio, bias_terms, prompt, **_kw):
            return {"text": "", "speech_ms": 0, "infer_ms": 1, "segments": []}

    monkeypatch.setattr(cob, "CohereOnnxTranscriber", DummyCohere)
    logs: list[tuple[str, str]] = []
    cfg = engine.EngineConfig(models_dir=tmp_path, model="cohere-transcribe-2.0-nano", compute="fp16")
    loaded = engine.load_transcriber(cfg, lambda lvl, msg: logs.append((lvl, msg)))

    assert isinstance(loaded, DummyCohere)
    assert created == [(model_dir, "fp16")]
    assert any("cohere-transcribe-2.0-nano" in m and "cuda" in m for _, m in logs)

    # If ONNX CUDA is unavailable and small.en is not installed, BackupModelMissing is raised so
    # Wren can offer an on-demand download; once small.en is present, it falls back cleanly to CPU.
    monkeypatch.setattr(cob, "cohere_onnx_problem", lambda: "CUDAExecutionProvider unavailable")
    fallback_calls: list[tuple[str, str, str]] = []

    def fake_load(_cfg, name, device, compute):
        fallback_calls.append((name, device, compute))
        d = DummyCohere(tmp_path, _cfg, name=name, compute=compute, read_wav_fn=None)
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
    assert fallback_calls == [("small.en", "cpu", "int8")]
    assert any(lvl == "warn" and "CUDAExecutionProvider unavailable" in m for lvl, m in logs)


# --------------------------------------------------------------------------- splitter parity with upstream


def _upstream_split_spans(x, sr=16000, max_clip_s=35.0, overlap_s=5.0, win=1600):
    """Line-for-line NumPy port of transformers 5.27 `CohereAsrFeatureExtractor._split_audio_chunks_energy`."""
    chunk = max(1, int(round(max_clip_s * sr)))
    ctx = max(1, int(round(overlap_s * sr)))
    total = x.shape[0]
    if total <= chunk:
        return [(0, total)]
    spans, idx = [], 0
    while idx < total:
        if idx + chunk >= total:
            spans.append((idx, total))
            break
        s0 = max(idx, idx + chunk - ctx)
        s1 = min(idx + chunk, total)
        if s1 <= s0:
            split = idx + chunk
        else:
            seg = x[s0:s1]
            if seg.shape[0] <= win:
                split = (s0 + s1) // 2
            else:
                best, split = float("inf"), s0
                for i in range(0, seg.shape[0] - win, win):
                    w = seg[i : i + win].astype(np.float64)
                    e = float(np.sqrt(np.mean(w * w)))
                    if e < best:
                        best, split = e, s0 + i
        split = max(idx + 1, min(split, total))
        spans.append((idx, split))
        idx = split
    return [(a, b) for a, b in spans if b > a]


def test_split_matches_upstream_reference_including_last_window_edge():
    from wren_sidecar import cohere_onnx_backend as cob

    sr = cob.SAMPLE_RATE
    rng = np.random.default_rng(3)
    a = (rng.standard_normal(50 * sr) * 0.3).astype(np.float32)
    # The quietest 100 ms sits in the LAST full window of the [30 s, 35 s] search range, which upstream never
    # inspects (its loop stops one window short), so upstream splits at the second-quietest window instead.
    a[int(34.9 * sr) : 35 * sr] = 0.0
    a[31 * sr : 31 * sr + 1600] *= 0.2
    spans = cob.split_audio_energy_spans(a)
    assert spans == _upstream_split_spans(a)
    assert spans[0] == (0, 31 * sr)

    for seed in range(6):
        r = np.random.default_rng(100 + seed)
        n = int(r.integers(36 * sr, 110 * sr))
        x = (r.standard_normal(n) * r.uniform(0.05, 0.5)).astype(np.float32)
        assert cob.split_audio_energy_spans(x) == _upstream_split_spans(x)


# --------------------------------------------------------------------------- loop guards


# The repeat trim and the token budget are tested in test_cohere_guard.py (shared with the Mac backend).


# --------------------------------------------------------------------------- decoder file selection


def test_decoder_selection_prefers_static_then_fp32_and_never_picks_masterx_fp16_alias(tmp_path):
    import json
    from wren_sidecar import cohere_onnx_backend as cob

    d = tmp_path / "cohere-transcribe-2.0-nano"
    d.mkdir()
    (d / "config.json").write_text(json.dumps({"model_type": "cohere_asr_v2"}), encoding="utf-8")
    for f in ("tokenizer.json", "encoder_model_fp16.onnx", "encoder_model_fp16.onnx_data"):
        (d / f).write_bytes(b"stub")

    def add(name):
        (d / name).write_bytes(b"stub")
        (d / f"{name}_data").write_bytes(b"stub")

    # Masterx ships `decoder_model_merged_fp16.onnx` as a copy of its INT8 CPU decoder: never auto-pick it.
    add("decoder_model_merged_fp16.onnx")
    assert cob.find_decoder_onnx(d) is None
    assert cob.has_cohere_onnx_weights(d) is False
    add("decoder_model_merged_int8.onnx")
    assert cob.find_decoder_onnx(d) == d / "decoder_model_merged_int8.onnx"
    add("decoder_model_merged.onnx")
    assert cob.find_decoder_onnx(d) == d / "decoder_model_merged.onnx"
    add("decoder_static_fp32.onnx")
    assert cob.find_decoder_onnx(d) == d / "decoder_static_fp32.onnx"
    add("decoder_static_fp16.onnx")
    assert cob.find_decoder_onnx(d) == d / "decoder_static_fp16.onnx"
    # An explicit choice still wins.
    assert cob.find_decoder_onnx(d, preferred="decoder_model_merged.onnx") == d / "decoder_model_merged.onnx"


# --------------------------------------------------------------------------- static-KV decoder


class _FakeStaticDecoderSession:
    """Single-token decoder over fixed (1, 4, MAX, 128) K/V buffers, like `decoder_static_*.onnx`.

    Writes `position + 1` into slot `position` of every present buffer and checks that all earlier
    slots still hold their markers, so a broken ping-pong or position stream fails loudly."""

    def __init__(self, script, max_pos=64, vocab_size=256, n_layers=4):
        self.script = script
        self.max_pos = max_pos
        self.vocab_size = vocab_size
        self.n_layers = n_layers
        self.fed: list[tuple[int, int]] = []
        self._inputs = [
            _FakeArg("input_ids", "tensor(int64)", [1, 1]),
            _FakeArg("position_ids", "tensor(int64)", [1, 1]),
            _FakeArg("cross_bias", "tensor(float)", [1, 1, 1, "enc_frames"]),
        ]
        for i in range(n_layers):
            self._inputs.append(_FakeArg(f"cross_attn.{i}.encoder.key", "tensor(float)", [1, 8, "enc_frames", 128]))
            self._inputs.append(_FakeArg(f"cross_attn.{i}.encoder.value", "tensor(float)", [1, 8, "enc_frames", 128]))
        for i in range(n_layers):
            for kv in ("key", "value"):
                self._inputs.append(_FakeArg(f"past_key_values.{i}.decoder.{kv}", "tensor(float)", [1, 4, max_pos, 128]))
        self._outputs = [_FakeArg("logits", "tensor(float)", [1, 1, vocab_size])]
        for i in range(n_layers):
            for kv in ("key", "value"):
                self._outputs.append(_FakeArg(f"present.{i}.decoder.{kv}", "tensor(float)", [1, 4, max_pos, 128]))

    def get_inputs(self):
        return self._inputs

    def get_outputs(self):
        return self._outputs

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def run(self, output_names, feed):
        ids, pos = feed["input_ids"], feed["position_ids"]
        assert ids.shape == (1, 1) and pos.shape == (1, 1)
        p = int(pos[0, 0])
        past = feed["past_key_values.0.decoder.key"]
        assert past.shape == (1, 4, self.max_pos, 128)
        if p > 0:
            assert np.all(past[0, 0, :p, 0] == np.arange(1, p + 1)), "K/V cache lost earlier slots"
        self.fed.append((int(ids[0, 0]), p))
        logits = self.script(p, self.vocab_size)
        outs = [logits.reshape(1, 1, self.vocab_size).astype(np.float32)]
        for _ in range(2 * self.n_layers):
            cur = feed["past_key_values.0.decoder.key"].copy()
            cur[0, :, p, :] = p + 1
            outs.append(cur)
        return outs


def test_static_kv_decoder_feeds_prompt_token_by_token_and_keeps_cache(tmp_path):
    from wren_sidecar import cohere_onnx_backend as cob

    tok = _make_stub_cohere_tokenizer()
    model_dir = _make_stub_model_dir(tmp_path)
    enc = _FakeEncoderSession()
    n_prompt = 6
    words = [102, 110, 3]  # hello world <eos>

    def script(p, vsz):
        lv = np.full(vsz, -20.0, dtype=np.float32)
        if p >= n_prompt - 1:
            lv[words[min(p - (n_prompt - 1), len(words) - 1)]] = -0.1
        else:
            lv[0] = -0.1  # predictions inside the prompt are ignored
        return lv

    dec = _FakeStaticDecoderSession(script, max_pos=64)
    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512,),
        enc_session=enc,
        dec_session=dec,
        tokenizer=tok,
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    assert t.decoder_kind == "static"
    out = t.transcribe_array(np.ones(16000 * 2, dtype=np.float32) * 0.1, transcript_mode="clean")
    assert out["text"] == "hello world"
    assert dec.fed[:n_prompt] == [(tid, i) for i, tid in enumerate([13764, 7, 4, 5, 222, 62])]
    assert dec.fed[n_prompt:] == [(102, 6), (110, 7)]


def test_static_kv_decoder_stops_at_cache_capacity(tmp_path):
    from wren_sidecar import cohere_onnx_backend as cob

    model_dir = _make_stub_model_dir(tmp_path)

    def script(p, vsz):  # never emits EOS, never loops
        lv = np.full(vsz, -20.0, dtype=np.float32)
        lv[100 + (p * 7) % 150] = -0.1
        return lv

    dec = _FakeStaticDecoderSession(script, max_pos=16)
    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512,),
        enc_session=_FakeEncoderSession(),
        dec_session=dec,
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    t.transcribe_array(np.ones(16000 * 30, dtype=np.float32) * 0.1)
    # 16 slots = 6 prompt + 10 generated tokens; the last generated token is never fed back.
    assert max(p for _, p in dec.fed) == 14
    assert len(dec.fed) == 6 + 9


def test_warmup_runs_every_encoder_bucket(tmp_path):
    from wren_sidecar import cohere_onnx_backend as cob

    model_dir = _make_stub_model_dir(tmp_path)
    enc = _FakeEncoderSession()
    dec = _FakeDecoderSession(lambda s, i, p, v: np.eye(v, dtype=np.float32)[3], vocab_size=256)
    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512, 1024, 2048),
        enc_session=enc,
        dec_session=dec,
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    t.warmup()
    assert sorted({shape[1] for shape, _ in enc.calls}) == [512, 1024, 2048]


def test_long_audio_is_split_and_chunks_are_joined_with_spaces(tmp_path):
    from wren_sidecar import cohere_onnx_backend as cob

    model_dir = _make_stub_model_dir(tmp_path)
    enc = _FakeEncoderSession()

    def logits(step, _ids, _prompt, vsz):
        lv = np.full(vsz, -20.0, dtype=np.float32)
        lv[102 if step == 0 else 3] = -0.1
        return lv

    dec = _FakeDecoderSession(logits, vocab_size=256)
    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(3584,),
        enc_session=enc,
        dec_session=dec,
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
    )
    sr = cob.SAMPLE_RATE
    audio = np.full(60 * sr, 0.1, dtype=np.float32)
    out = t.transcribe_array(audio)
    assert out["text"] == "hello hello"
    # Flat energy: upstream picks the first window of [30 s, 35 s], so 60 s -> 30 s + 30 s.
    assert [in_len for _, in_len in enc.calls] == [3000, 3000]


def test_cuda_graph_capture_failure_rebuilds_without_graphs(tmp_path, monkeypatch):
    from wren_sidecar import cohere_onnx_backend as cob

    model_dir = _make_stub_model_dir(tmp_path)
    builds: list[bool] = []

    def fake_build(self):
        builds.append(self.use_cuda_graph)
        self._ort = object()
        self.enc = _FakeEncoderSession()
        self.dec = _FakeDecoderSession(lambda s, i, p, v: np.eye(v, dtype=np.float32)[3], vocab_size=256)
        self._build_numpy_pipeline()

    real_warmup = cob.CohereOnnxTranscriber.warmup
    warmups: list[bool] = []

    def flaky_warmup(self):
        warmups.append(self.use_cuda_graph)
        if self.use_cuda_graph:
            raise RuntimeError("CUDA graph capture failed")
        real_warmup(self)

    monkeypatch.setattr(cob.CohereOnnxTranscriber, "_build_cuda_pipeline", fake_build)
    monkeypatch.setattr(cob.CohereOnnxTranscriber, "warmup", flaky_warmup)
    t = cob.CohereOnnxTranscriber(
        model_dir,
        pad_buckets=(512, 3584),
        tokenizer=_make_stub_cohere_tokenizer(),
        vad_fn=lambda a: [{"start": 0, "end": a.shape[0]}],
        warmup=True,
    )
    assert builds == [True, False]
    assert warmups == [True, False]
    assert t.use_cuda_graph is False
