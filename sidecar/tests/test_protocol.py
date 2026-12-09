"""Protocol v1 (spec §5) and the request handler.

Pure message tests always run. The handler tests that transcribe need a model folder: they use
WREN_MODELS_DIR (default %LOCALAPPDATA%\\Wren\\models) and WREN_TEST_MODEL (default the shipped
default, large-v3-turbo), and are skipped if it is not there.
"""
import json
import os
import wave
from pathlib import Path

import pytest

from wren_sidecar import protocol
from wren_sidecar.protocol import ProtocolError

# ------------------------------------------------------------------------------------------ messages


def roundtrip(msg: dict) -> dict:
    line = protocol.encode(msg)
    assert line.endswith("\n") and line.count("\n") == 1, "one object per line"
    return protocol.parse(line)


def test_ready_roundtrip():
    msg = protocol.ready(model="large-v3-turbo", device="cuda", compute="int8_float16", vram_mb=1400)
    assert msg == {
        "v": 1,
        "type": "ready",
        "engine": "faster-whisper",
        "model": "large-v3-turbo",
        "device": "cuda",
        "compute": "int8_float16",
        "vram_mb": 1400,
        "caps": {"hotwords": False, "prompt": True, "vad": True, "streaming": True},
    }
    assert roundtrip(msg) == msg


def test_transcribe_parses():
    line = json.dumps(
        {"v": 1, "type": "transcribe", "id": "d1", "audio_path": "C:\\a.wav", "bias_terms": ["Wren"], "prompt": "Hi."}
    )
    msg = protocol.parse(line)
    assert msg["id"] == "d1" and msg["audio_path"] == "C:\\a.wav"
    assert msg["bias_terms"] == ["Wren"] and msg["prompt"] == "Hi."
    assert roundtrip(msg) == msg


def test_transcribe_defaults_optional_fields():
    msg = protocol.parse('{"v":1,"type":"transcribe","id":"d2","audio_path":"x.wav"}')
    assert msg["bias_terms"] == [] and msg["prompt"] == "" and msg["transcript_mode"] == "verbatim"


@pytest.mark.parametrize("kind", ["transcribe", "stream_start"])
@pytest.mark.parametrize("mode", ["clean", "verbatim"])
def test_transcript_mode_accepted_and_roundtrips(kind, mode):
    base = {"v": 1, "type": kind, "id": "m1", "transcript_mode": mode}
    if kind == "transcribe":
        base["audio_path"] = "clip.wav"
    msg = protocol.parse(json.dumps(base))
    assert msg["transcript_mode"] == mode
    assert roundtrip(msg) == msg


@pytest.mark.parametrize("kind", ["transcribe", "stream_start"])
@pytest.mark.parametrize("bad_mode", ["", "cleaned", "AUTO", 123, True, ["clean"]])
def test_transcript_mode_rejects_invalid_values_without_echoing_input(kind, bad_mode):
    base = {"v": 1, "type": kind, "id": "m1", "transcript_mode": bad_mode}
    if kind == "transcribe":
        base["audio_path"] = "clip.wav"
    with pytest.raises(ProtocolError) as exc_info:
        protocol.parse(json.dumps(base))
    if isinstance(bad_mode, str) and bad_mode:
        assert bad_mode not in str(exc_info.value)


@pytest.mark.parametrize("kind", ["transcribe", "stream_start"])
def test_a_rejected_request_is_answered_with_its_own_id(kind):
    """Finding 21: the error names the request it answers when the id can be read."""
    base = {"v": 1, "type": kind, "id": "m7", "transcript_mode": "summary"}
    if kind == "transcribe":
        base["audio_path"] = "clip.wav"
    with pytest.raises(ProtocolError) as exc_info:
        protocol.parse(json.dumps(base))
    reply = protocol.rejection(exc_info.value)
    assert reply["type"] == "error" and reply["id"] == "m7" and reply["code"] == "INTERNAL"
    assert "summary" not in reply["msg"]


@pytest.mark.parametrize("line", ["not json", "[1, 2]", '{"v": 2, "type": "ping"}', '{"v": 1, "type": "transcribe", "id": 5}'])
def test_a_request_whose_id_cannot_be_read_is_answered_with_no_id(line):
    with pytest.raises(ProtocolError) as exc_info:
        protocol.parse(line)
    assert protocol.rejection(exc_info.value)["id"] is None


def test_transcribe_requires_id_and_path():
    with pytest.raises(ProtocolError):
        protocol.parse('{"v":1,"type":"transcribe","audio_path":"x.wav"}')
    with pytest.raises(ProtocolError):
        protocol.parse('{"v":1,"type":"transcribe","id":"d3"}')


def test_result_roundtrip():
    seg = {"start": 0.0, "end": 1.5, "text": "Hello there.", "no_speech_prob": 0.01}
    msg = protocol.result("d1", text="Hello there.", speech_ms=1200, infer_ms=210, segments=[seg])
    assert msg == {
        "v": 1,
        "type": "result",
        "id": "d1",
        "text": "Hello there.",
        "speech_ms": 1200,
        "infer_ms": 210,
        "segments": [seg],
    }
    assert roundtrip(msg) == msg


@pytest.mark.parametrize("code", ["OOM", "BAD_AUDIO", "NOT_READY", "INTERNAL"])
def test_error_roundtrip(code):
    msg = protocol.error("d1", code, "something")
    assert msg == {"v": 1, "type": "error", "id": "d1", "code": code, "msg": "something"}
    assert roundtrip(msg) == msg


def test_error_with_null_id():
    msg = protocol.error(None, "INTERNAL", "bad line")
    assert protocol.encode(msg).strip() == '{"v":1,"type":"error","id":null,"code":"INTERNAL","msg":"bad line"}'
    assert roundtrip(msg) == msg


def test_error_rejects_unknown_code():
    with pytest.raises(ValueError):
        protocol.error("d1", "NOPE", "x")


@pytest.mark.parametrize("kind", ["ping", "pong", "shutdown"])
def test_bare_messages(kind):
    msg = {"v": 1, "type": kind}
    assert getattr(protocol, kind)() == msg
    assert protocol.encode(msg).strip() == '{"v":1,"type":"%s"}' % kind
    assert roundtrip(msg) == msg


@pytest.mark.parametrize("level", ["info", "warn", "error"])
def test_log_roundtrip(level):
    msg = protocol.log(level, "model loaded")
    assert msg == {"v": 1, "type": "log", "level": level, "msg": "model loaded"}
    assert roundtrip(msg) == msg


def test_encode_is_utf8_and_single_line():
    msg = protocol.result("d1", text="café\nnaïve", speech_ms=1, infer_ms=1, segments=[])
    line = protocol.encode(msg)
    assert "café" in line, "UTF-8, not \\u escapes"
    assert line.count("\n") == 1, "embedded newlines are escaped"


@pytest.mark.parametrize(
    "line",
    [
        "not json",
        "[1,2]",
        '{"type":"ping"}',
        '{"v":2,"type":"ping"}',
        '{"v":1,"type":"teleport"}',
        '{"v":1}',
    ],
)
def test_parse_rejects_bad_lines(line):
    with pytest.raises(ProtocolError):
        protocol.parse(line)


# ------------------------------------------------------------------------------------------ handler

from wren_sidecar.engine import Handler  # noqa: E402


def write_wav(path: Path, samples: list[int], rate: int = 16000) -> Path:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(int(s).to_bytes(2, "little", signed=True) for s in samples))
    return path


def test_ping_and_not_ready_before_model():
    h = Handler(transcriber=None)
    assert h.handle({"v": 1, "type": "ping"}) == [{"v": 1, "type": "pong"}]
    out = h.handle(protocol.parse('{"v":1,"type":"transcribe","id":"early","audio_path":"x.wav"}'))
    assert out == [protocol.error("early", "NOT_READY", "model is still loading")]


def models_dir() -> Path:
    env = os.environ.get("WREN_MODELS_DIR")
    if env:
        return Path(env)
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", ".")) / "Wren" / "models"
    return Path.home() / "Library" / "Application Support" / "Wren" / "models"


@pytest.fixture(scope="module")
def handler():
    from wren_sidecar import mlx_backend, parakeet_onnx_backend
    from wren_sidecar.engine import EngineConfig, load_transcriber

    mdir = models_dir()
    if mlx_backend.is_apple_silicon():
        env_model = os.environ.get("WREN_TEST_MODEL")
        candidates = [(env_model, "q8" if "parakeet" in env_model else "q4")] if env_model else [
            ("parakeet-tdt-v2-q8", "q8"),
            ("large-v3-turbo-q4", "q4"),
        ]
        chosen = next(((n, c) for n, c in candidates if mlx_backend.has_mlx_weights(mdir / n)), None)
        if chosen is None:
            pytest.skip(f"no MLX model found under {mdir}")
        cfg = EngineConfig(models_dir=mdir, model=chosen[0], compute=chosen[1])
    else:
        env_model = os.environ.get("WREN_TEST_MODEL")
        candidates = [env_model] if env_model else ["parakeet-tdt-v2", "large-v3-turbo"]
        chosen = next(
            (
                n
                for n in candidates
                if parakeet_onnx_backend.has_parakeet_onnx_weights(mdir / n) or (mdir / n / "model.bin").is_file()
            ),
            None,
        )
        if chosen is None:
            pytest.skip(f"no CUDA model found under {mdir}")
        compute = "fp16" if parakeet_onnx_backend.has_parakeet_onnx_weights(mdir / chosen) else "int8_float16"
        cfg = EngineConfig(models_dir=mdir, model=chosen, compute=compute)
    transcriber = load_transcriber(cfg, log=lambda level, msg: None)
    return Handler(transcriber=transcriber)


def test_missing_file_is_bad_audio(handler, tmp_path):
    out = handler.handle(
        protocol.parse(json.dumps({"v": 1, "type": "transcribe", "id": "m1", "audio_path": str(tmp_path / "nope.wav")}))
    )
    assert len(out) == 1
    assert out[0]["type"] == "error" and out[0]["id"] == "m1" and out[0]["code"] == "BAD_AUDIO"


def test_garbage_file_is_bad_audio(handler, tmp_path):
    bad = tmp_path / "bad.wav"
    bad.write_bytes(b"this is not audio at all")
    out = handler.handle({"v": 1, "type": "transcribe", "id": "g1", "audio_path": str(bad), "bias_terms": [], "prompt": ""})
    assert out[0]["type"] == "error" and out[0]["code"] == "BAD_AUDIO"


def test_silent_wav_gives_empty_result(handler, tmp_path):
    silent = write_wav(tmp_path / "silent.wav", [0] * 16000 * 3)
    out = handler.handle({"v": 1, "type": "transcribe", "id": "s1", "audio_path": str(silent), "bias_terms": [], "prompt": ""})
    assert len(out) == 1
    res = out[0]
    assert res["type"] == "result" and res["id"] == "s1"
    assert res["text"] == ""
    assert res["speech_ms"] < 300
    assert isinstance(res["infer_ms"], int) and res["infer_ms"] >= 0


def test_empty_wav_gives_empty_result(handler, tmp_path):
    empty = write_wav(tmp_path / "empty.wav", [])
    out = handler.handle({"v": 1, "type": "transcribe", "id": "e1", "audio_path": str(empty), "bias_terms": [], "prompt": ""})
    assert out[0]["type"] == "result" and out[0]["text"] == "" and out[0]["speech_ms"] == 0


def test_speech_fixture_transcribes(handler):
    fixture = Path(__file__).resolve().parents[2] / "src-tauri" / "tests" / "fixtures" / "weather.wav"
    if not fixture.is_file():
        pytest.skip("run scripts/make-test-wavs.ps1 first")
    out = handler.handle(
        {"v": 1, "type": "transcribe", "id": "w1", "audio_path": str(fixture), "bias_terms": ["Wren"], "prompt": "Hello."}
    )
    res = out[0]
    assert res["type"] == "result", res
    assert "weather" in res["text"].lower()
    assert res["speech_ms"] > 300
    assert res["segments"] and all(set(s) == {"start", "end", "text", "no_speech_prob"} for s in res["segments"])


# ------------------------------------------------------------------------------------------ fallback + process


def test_cuda_failure_falls_back_to_cpu_model(monkeypatch, tmp_path):
    from wren_sidecar import cuda, mlx_backend
    from wren_sidecar.engine import EngineConfig, load_transcriber

    if not (models_dir() / "small.en" / "model.bin").is_file():
        pytest.skip("small.en not installed")
    if mlx_backend.is_apple_silicon():
        monkeypatch.setattr(mlx_backend, "mlx_problem", lambda: "Metal GPU unavailable")
        expected_reason = "Metal GPU unavailable"
    else:
        monkeypatch.setattr(cuda, "cuda_problem", lambda: "no CUDA GPU found")
        expected_reason = "no CUDA GPU found"
    logs = []
    t = load_transcriber(EngineConfig(models_dir=models_dir()), log=lambda lvl, msg: logs.append((lvl, msg)))
    assert (t.name, t.device, t.compute) == ("small.en", "cpu", "int8")
    assert any(lvl == "warn" and "CPU" in msg and expected_reason in msg for lvl, msg in logs)
    silent = write_wav(tmp_path / "s.wav", [0] * 16000)
    res = Handler(t).handle({"v": 1, "type": "transcribe", "id": "c1", "audio_path": str(silent), "bias_terms": [], "prompt": ""})[0]
    assert res["type"] == "result" and res["text"] == ""


def test_process_speaks_only_protocol_on_stdout(tmp_path):
    """The real entry point: ready, ping/pong, NOT_READY never after ready, result, shutdown -> exit 0."""
    import subprocess
    import sys

    if not (models_dir() / "small.en" / "model.bin").is_file():
        pytest.skip("small.en not installed")
    silent = write_wav(tmp_path / "s.wav", [0] * 16000)
    proc = subprocess.Popen(
        [sys.executable, "-m", "wren_sidecar", "--models-dir", str(models_dir()), "--model", "small.en",
         "--compute", "int8", "--beam", "1", "--cpu-fallback", "small.en", "--device", "cpu"],
        cwd=Path(__file__).resolve().parents[1], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, encoding="utf-8",
    )
    try:
        lines = []
        while True:
            line = proc.stdout.readline()
            assert line, "sidecar exited before ready"
            msg = protocol.parse(line)  # every stdout line must be a valid message
            lines.append(msg)
            if msg["type"] == "ready":
                break
        assert lines[-1]["device"] == "cpu" and lines[-1]["model"] == "small.en"
        proc.stdin.write(protocol.encode(protocol.ping()))
        proc.stdin.write(protocol.encode({"v": 1, "type": "transcribe", "id": "p1", "audio_path": str(silent)}))
        proc.stdin.write("garbage\n")
        proc.stdin.flush()
        got = [protocol.parse(proc.stdout.readline()) for _ in range(3)]
        kinds = sorted(m["type"] for m in got)
        assert kinds == ["error", "pong", "result"], got
        assert next(m for m in got if m["type"] == "error")["id"] is None
        assert next(m for m in got if m["type"] == "result")["text"] == ""
        proc.stdin.write(protocol.encode(protocol.shutdown()))
        proc.stdin.flush()
        assert proc.wait(timeout=20) == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_process_exits_when_stdin_closes():
    import subprocess
    import sys

    proc = subprocess.Popen(
        [sys.executable, "-m", "wren_sidecar", "--models-dir", str(models_dir()), "--model", "small.en",
         "--compute", "int8", "--device", "cpu"],
        cwd=Path(__file__).resolve().parents[1], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    proc.stdin.close()  # Wren gone, even mid-load
    assert proc.wait(timeout=20) == 0


# ------------------------------------------------------------------------------------------ bias prompt


def test_build_prompt_glossary_only():
    from wren_sidecar.engine import build_prompt

    assert build_prompt([], "") is None
    assert build_prompt(["Wren", "Glaido"], "") == "Glossary: Wren, Glaido."
    assert build_prompt(["Wren"], "Notes for Maximilian.") == "Notes for Maximilian. Glossary: Wren."
    assert build_prompt([], "  Hello.  ") == "Hello."
    assert build_prompt(["", "  ", "Wren"], "") == "Glossary: Wren."


def test_build_prompt_estimate_budget_drops_lowest_ranked_terms():
    from wren_sidecar.engine import PROMPT_TOKEN_BUDGET, build_prompt, estimate_tokens

    terms = [f"Term{i:03d}" for i in range(200)]
    p = build_prompt(terms, "A sentence.")
    assert estimate_tokens(p) <= PROMPT_TOKEN_BUDGET
    assert p.startswith("A sentence. Glossary: Term000, Term001,") and p.endswith(".")
    kept = p[len("A sentence. Glossary: "):-1].split(", ")
    assert kept == terms[: len(kept)], "a prefix of the ranked list: only the lowest-ranked go"


LONG_NAMES = [
    "Anastasia Wolfenbarger-Pettigrew", "Bartholomew Oyelaran-Fitzgerald", "Cressida Montgomery-Whitlock",
    "Dmitri Vasilievich Rachmaninov", "Evangeline Thistlethwaite", "Fitzwilliam Abernathy-Coates",
    "Guinevere Kowalczyk-Lindqvist", "Hieronymus Featherstonehaugh", "Isadora Szczepanski-Moreau",
    "Jedediah Okonkwo-Hargreaves", "Konstantinos Papadopoulos", "Leopoldina Castellanos-Urquhart",
    "Maximilian Haskell-Brightwater", "Nebuchadnezzar Quigley", "Ottoline Venkataraman-Shaw",
    "Peregrine Wojciechowski", "Quentin Achterberg-Delacroix", "Rosalind Nakamura-Ellsworth",
    "Sebastiano Giordano-Pemberton", "Theodosia Ravenscroft", "Ulysses Bjornstad-Okafor",
    "Valentina Hrabovsky-Carmichael", "Wilhelmina Zuckerberg-Ashdown", "Xenophon Lindqvist-Barrington",
    "Yevgenia Tchaikovskaya", "Zebedee Fairweather-Mbeki", "Aurelio Bustamante-Holloway",
    "Bronwen Llewellyn-Prendergast", "Cornelius Vanderbilt-Oyelowo", "Delphine Marchetti-Rothschild",
    "Ezekiel Abernethy-Nakashima", "Florentyna Grzybowski", "Gwendolyn Featherby-Okonjo",
    "Horatio Wainwright-Szabo", "Ingeborg Halvorsen-Mackintosh", "Jacquetta Pemberton-Oduya",
    "Kristoffer Sandvik-Albuquerque", "Ludovica Brambilla-Kensington", "Montgomery Ashworth-Ferreira",
    "Nathaniel Okwuosa-Pendlebury", "Octavia Rutherford-Yamamoto", "Ptolemy Cavendish-Adeyemi",
    "Rasmus Kierkegaard-Whitfield", "Seraphina Dubrovnik-Hale", "Tobias Fenwick-Oyelaran",
    "Ursula Krzyzanowski-Bell", "Vivienne Hollingsworth-Tanaka", "Wolfgang Oberhauser-Quaye",
    "Ximena Valderrama-Hughes", "Zachariah Pennington-Okoro",
]


def test_fifty_long_names_fit_the_real_token_window():
    """Review r1: 50 realistic names overflowed faster-whisper's window and lost the front. Counted
    with the model's own tokenizer, the prompt stays <= PROMPT_TOKEN_BUDGET and keeps the label and
    the best-ranked terms; only the lowest-ranked are dropped."""
    tokenizers = pytest.importorskip("tokenizers")
    from wren_sidecar.engine import PROMPT_TOKEN_BUDGET, build_prompt

    tok_file = models_dir() / os.environ.get("WREN_TEST_MODEL", "large-v3-turbo") / "tokenizer.json"
    if not tok_file.is_file():
        pytest.skip(f"no tokenizer at {tok_file}")
    tok = tokenizers.Tokenizer.from_file(str(tok_file))

    def count(text):
        return len(tok.encode(" " + text.strip(), add_special_tokens=False).ids)

    assert len(LONG_NAMES) == 50
    sentence = "Dictation by Maximilian, in British English."
    untrimmed = sentence + " Glossary: " + ", ".join(LONG_NAMES) + "."
    assert count(untrimmed) > 223, "the case the review measured: too long for the window"
    p = build_prompt(LONG_NAMES, sentence, count)
    n = count(p)
    assert n <= PROMPT_TOKEN_BUDGET, n
    assert p.startswith(sentence + " Glossary: " + LONG_NAMES[0] + ", " + LONG_NAMES[1])
    kept = p[len(sentence + " Glossary: "):-1].split(", ")
    assert kept == LONG_NAMES[: len(kept)] and 0 < len(kept) < 50
    # The next-ranked term really would not have fitted.
    assert count(sentence + " Glossary: " + ", ".join(LONG_NAMES[: len(kept) + 1]) + ".") > PROMPT_TOKEN_BUDGET


def test_transcriber_counts_with_the_model_tokenizer(handler):
    from wren_sidecar.engine import estimate_tokens

    t = handler.transcriber
    assert t.count_tokens is not estimate_tokens
    assert 0 < t.count_tokens("Glossary: Wren, Glaido.") <= 20


def test_oom_markers():
    from wren_sidecar.engine import is_oom

    for msg in [
        "CUDA failed with error out of memory",
        "CUDA error: out of memory",
        "cuBLAS failed with status CUBLAS_STATUS_ALLOC_FAILED",
        "cuDNN failed with status CUDNN_STATUS_ALLOC_FAILED",
    ]:
        assert is_oom(RuntimeError(msg)), msg
    assert not is_oom(RuntimeError("some other failure"))


def test_bias_terms_never_become_hotwords():
    import numpy as np
    from wren_sidecar.engine import EngineConfig, Transcriber

    seen = {}

    class FakeModel:
        def transcribe(self, audio, **kw):
            seen.update(kw)

            class Info:
                duration = 1.0
                duration_after_vad = 0.0

            return iter(()), Info()

    t = Transcriber(FakeModel(), EngineConfig(models_dir=Path(".")), name="m", device="cpu", compute="int8")
    t.transcribe_array(np.zeros(16000, dtype=np.float32), ["Zorvath Quillby"], "", transcript_mode="clean")
    assert "hotwords" not in seen
    assert "transcript_mode" not in seen
    assert seen["initial_prompt"] == "Glossary: Zorvath Quillby."
    assert seen["vad_filter"] is True and seen["beam_size"] == 1 and seen["condition_on_previous_text"] is False


def test_handler_routes_transcript_mode_and_ignores_safely_on_legacy_backend():
    class ModeAwareTranscriber:
        def __init__(self):
            self.modes: list[str] = []

        def transcribe_file(self, path, bias_terms, prompt, *, transcript_mode="verbatim"):
            self.modes.append(transcript_mode)
            return {"text": "ok", "speech_ms": 500, "infer_ms": 5, "segments": []}

    class LegacyTranscriber:
        def __init__(self):
            self.calls = 0

        def transcribe_file(self, path, bias_terms, prompt):
            self.calls += 1
            return {"text": "legacy", "speech_ms": 500, "infer_ms": 5, "segments": []}

    aware = ModeAwareTranscriber()
    h_aware = Handler(aware)
    for mode in ("clean", "verbatim"):
        msg = protocol.parse(json.dumps({
            "v": 1, "type": "transcribe", "id": f"r-{mode}", "audio_path": "a.wav", "transcript_mode": mode,
        }))
        out = h_aware.handle(msg)
        assert out[0]["type"] == "result" and out[0]["text"] == "ok"
    # Omitted transcript_mode defaults to verbatim.
    out_default = h_aware.handle(protocol.parse('{"v":1,"type":"transcribe","id":"r-def","audio_path":"a.wav"}'))
    assert out_default[0]["type"] == "result"
    assert aware.modes == ["clean", "verbatim", "verbatim"]

    legacy = LegacyTranscriber()
    h_legacy = Handler(legacy)
    msg_clean = protocol.parse(json.dumps({
        "v": 1, "type": "transcribe", "id": "l1", "audio_path": "a.wav", "transcript_mode": "clean",
    }))
    out_legacy = h_legacy.handle(msg_clean)
    assert out_legacy[0]["type"] == "result" and out_legacy[0]["text"] == "legacy"
    assert legacy.calls == 1


def _cohere_folder(folder, *, weights=True):
    folder.mkdir()
    (folder / "config.json").write_text(json.dumps({"model_type": "cohere_asr_v2"}), encoding="utf-8")
    if weights:
        for name in ("tokenizer.json", "encoder_model_fp16.onnx", "encoder_model_fp16.onnx_data",
                     "decoder_static_fp16.onnx", "decoder_static_fp16.onnx_data"):
            (folder / name).write_bytes(b"stub")


def test_is_cohere_config(tmp_path):
    from wren_sidecar.cohere_onnx_backend import is_cohere_config

    cohere_dir = tmp_path / "cohere-transcribe-2.0-nano"
    _cohere_folder(cohere_dir, weights=False)
    assert is_cohere_config(cohere_dir) is True

    whisper_dir = tmp_path / "large-v3-turbo"
    whisper_dir.mkdir()
    (whisper_dir / "config.json").write_text(json.dumps({"model_type": "whisper"}), encoding="utf-8")
    assert is_cohere_config(whisper_dir) is False

    bad_json_dir = tmp_path / "bad-json"
    bad_json_dir.mkdir()
    (bad_json_dir / "config.json").write_text("{not json", encoding="utf-8")
    assert is_cohere_config(bad_json_dir) is False

    list_json_dir = tmp_path / "list-json"
    list_json_dir.mkdir()
    (list_json_dir / "config.json").write_text("[1, 2, 3]", encoding="utf-8")
    assert is_cohere_config(list_json_dir) is False

    assert is_cohere_config(tmp_path / "missing") is False


def test_the_engine_finds_cohere_by_its_weights_like_the_backend(tmp_path):
    """Finding 9: one detection. A synced Mac name whose own folder holds only config.json uses the
    complete unsuffixed sibling; a folder with no weights is not a Cohere folder to load."""
    from wren_sidecar.engine import cohere_cuda_model_dir

    _cohere_folder(tmp_path / "cohere-transcribe-2.0-nano")
    _cohere_folder(tmp_path / "cohere-transcribe-2.0-nano-8bit", weights=False)
    assert cohere_cuda_model_dir(tmp_path, "cohere-transcribe-2.0-nano") == tmp_path / "cohere-transcribe-2.0-nano"
    assert cohere_cuda_model_dir(tmp_path, "cohere-transcribe-2.0-nano-8bit") == tmp_path / "cohere-transcribe-2.0-nano"

    _cohere_folder(tmp_path / "only-config", weights=False)
    assert cohere_cuda_model_dir(tmp_path, "only-config") is None
    assert cohere_cuda_model_dir(tmp_path, "missing") is None
