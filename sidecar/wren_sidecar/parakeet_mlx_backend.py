"""Apple Silicon MLX backend for NVIDIA Parakeet TDT 0.6B v2 (q8/fp16) with compiled greedy TDT
decoding and acoustic-verified local-window targeted beam rescoring for glossary bias terms.

Design:
- Strictly offline: loads `config.json`, optional `quantization.json`, and `model.safetensors`
  directly from the local model folder; never touches Hugging Face Hub.
- Memory safe on 8 GB unified memory Macs: caps MLX's Metal cache at 128 MB, chunks uninterrupted
  single-breath audio over 60 s, and calls `mx.clear_cache()` in `finally:` after every dictation.
- Fast path: pre-projects encoder features once (`enc_proj = model.joint.enc(features)[0]`), uses
  `@mx.compile` on the joint projection step, and caches `pred_proj` across blank steps.
- Glossary biasing: records lightweight per-word LSTM checkpoints during greedy decoding; ONLY when
  a non-common output word (or adjacent bigram) phonetically or closely edit-matches a missing
  `bias_term`, runs `model.decode(Beam(beam_size=4, booster=boost.words(...)))` on ONLY the local
  ±1..+2 word encoder slice initialized with the exact greedy LSTM state, accepting the rescored
  span only if the beam acoustically emits the boosted term without distorting word count.

Privacy: dictated text only ever leaves this module inside the return dict. Log/error strings never
include transcript words.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np

from . import mlx_backend, parakeet_onnx_backend

SAMPLE_RATE = 16000
MIN_SAMPLES = SAMPLE_RATE // 100
MAX_SINGLE_CHUNK_SAMPLES = 60 * SAMPLE_RATE

# High-frequency English words skipped during candidate span search UNLESS they share a phonetic
# skeleton or <=1 edit distance with an active `bias_term` (e.g. "run"/"ran" when "Wren" is active).
BASE_COMMON_WORDS = frozenset({
    "the", "and", "for", "that", "this", "with", "from", "have", "are", "was", "were", "will",
    "would", "could", "should", "can", "cant", "not", "but", "what", "when", "where", "which",
    "who", "how", "why", "all", "any", "some", "one", "two", "three", "four", "five", "just",
    "like", "into", "onto", "over", "under", "about", "after", "before", "between", "through",
    "then", "than", "them", "they", "their", "there", "here", "these", "those", "very", "more",
    "most", "much", "many", "also", "only", "even", "still", "back", "down", "good", "well",
    "make", "made", "take", "took", "give", "gave", "come", "came", "know", "knew", "think",
    "want", "need", "look", "work", "time", "year", "thing", "things", "really", "actually",
    "going", "doing", "being", "getting", "having", "using", "trying", "saying", "working",
    "right", "left", "first", "last", "next", "same", "other", "another", "every", "each",
    "both", "because", "while", "since", "until", "though", "although", "maybe", "probably",
    "sure", "fine", "okay", "yeah", "yes", "nope", "kind", "sort", "part", "whole",
    "start", "stop", "keep", "done", "does", "did", "dont", "didnt", "wont", "isnt", "arent",
    "been", "your", "yours", "mine", "ours", "myself", "itself", "mean", "means",
    "said", "tell", "told", "feel", "felt", "seem", "seems", "show", "shown", "check", "checked",
    "find", "found", "call", "called", "move", "moved", "turn", "turned", "open", "close",
    "write", "wrote", "read", "send", "sent", "test", "tests", "code", "file", "files",
    "run", "runs", "running", "set", "put", "get", "got", "let", "try", "use", "used", "add",
    "see", "saw", "seen", "way", "day", "now", "new", "old", "big", "few", "lot", "own", "off",
    "out", "too", "yet", "far", "bit", "end", "line", "side", "hand", "head", "point", "place",
    "case", "week", "home", "page", "name", "word", "words", "text", "list", "plan", "note",
    "real", "true", "full", "free", "fast", "slow", "long", "high", "hard", "easy", "nice",
    "best", "better", "worse", "less", "else", "ever", "never", "always", "often", "already",
    "again", "almost", "enough", "around", "without", "within", "during", "across",
    "behind", "along", "toward", "towards", "above", "below", "inside", "outside", "instead",
    "rather", "either", "neither", "whether", "however", "basically", "literally",
    "honestly", "obviously", "especially", "definitely", "currently", "usually",
})


def is_parakeet_mlx_dir(folder: Path) -> bool:
    """True when `folder` holds a local Parakeet MLX model (`model.safetensors` + NeMo/Parakeet `config.json`)."""
    cfg_path = folder / "config.json"
    weights_path = folder / "model.safetensors"
    if not (cfg_path.is_file() and weights_path.is_file()):
        return False
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    if not isinstance(cfg, dict):
        return False
    defaults = cfg.get("model_defaults")
    if isinstance(defaults, dict) and "tdt_durations" in defaults:
        return True
    return "joint" in cfg and "preprocessor" in cfg and "encoder" in cfg


def parakeet_mlx_problem() -> str | None:
    """Return a user-safe reason if `parakeet_mlx` or MLX Metal cannot be used, else None."""
    if not mlx_backend.is_apple_silicon():
        return "not running on Apple Silicon"
    try:
        import mlx.core as mx
    except Exception as e:  # noqa: BLE001
        return f"MLX is not installed ({type(e).__name__})"
    try:
        if hasattr(mx, "metal") and not mx.metal.is_available():
            return "Apple Metal GPU is not available"
    except Exception:  # noqa: BLE001
        pass
    try:
        import parakeet_mlx  # noqa: F401
    except Exception as e:  # noqa: BLE001
        return f"parakeet-mlx is not installed ({type(e).__name__})"
    return None


def _norm_phrase(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())


def _phonetic_key_strict(word: str) -> str:
    w = re.sub(r"[^a-z0-9]", "", word.lower())
    if not w:
        return ""
    for a, b in (
        ("wr", "r"), ("kn", "n"), ("gn", "n"), ("ps", "s"), ("wh", "w"),
        ("ph", "f"), ("gh", ""), ("ck", "k"), ("qu", "kw"), ("x", "ks"),
        ("ch", "x"), ("sh", "x"), ("th", "t"), ("ce", "se"), ("ci", "si"), ("cy", "sy"),
        ("c", "k"), ("z", "s"),
    ):
        w = w.replace(a, b)
    out = [w[0]]
    for ch in w[1:]:
        if ch in "aeiouy":
            continue
        if ch != out[-1]:
            out.append(ch)
    return "".join(out)


def _phonetic_key_loose(word: str) -> str:
    w = re.sub(r"[^a-z0-9]", "", word.lower())
    if not w:
        return ""
    for a, b in (
        ("wr", "r"), ("kn", "n"), ("gn", "n"), ("ps", "s"), ("wh", "w"),
        ("ph", "f"), ("gh", ""), ("ck", "k"), ("qu", "kw"), ("x", "ks"),
        ("ch", "x"), ("sh", "x"), ("th", "t"), ("ce", "se"), ("ci", "si"), ("cy", "sy"),
        ("c", "k"), ("z", "s"), ("v", "f"), ("d", "t"), ("b", "p"), ("g", "k"),
    ):
        w = w.replace(a, b)
    out = [w[0]]
    for ch in w[1:]:
        if ch in "aeiouy":
            continue
        if ch != out[-1]:
            out.append(ch)
    return "".join(out)


def _lev(a: str, b: str) -> int:
    if a == b:
        return 0
    if len(a) < len(b):
        a, b = b, a
    dp = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev = dp[0]
        dp[0] = i
        for j, cb in enumerate(b, 1):
            cur = dp[j]
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + (0 if ca == cb else 1))
            prev = cur
    return dp[-1]


def find_rescore_spans(words_clean: list[str], bias_terms: list[str]) -> list[tuple[int, int, set[str]]]:
    """Identify local `[lo_w, hi_w)` word spans that phonetically or closely edit-match an active
    missing `bias_term` (including adjacent bigrams like `"t3" + "code"`).
    """
    if not words_clean or not bias_terms:
        return []
    word_set = {w for w in words_clean if w}
    full_norm = " ".join(w for w in words_clean if w)

    # Exclude from BASE_COMMON_WORDS any word phonetically or <=1 edit from an active bias term.
    term_strict_keys: set[str] = set()
    term_parts_clean: set[str] = set()
    active_missing: list[tuple[str, list[tuple[str, str, str]]]] = []
    for term in bias_terms:
        tc = re.sub(r"[^a-z0-9 ]", "", term.lower()).strip()
        if not tc:
            continue
        parts = tc.split()
        for p in parts:
            if len(p) >= 3:
                term_parts_clean.add(p)
                term_strict_keys.add(_phonetic_key_strict(p))
        if (len(parts) == 1 and parts[0] in word_set) or (len(parts) > 1 and tc in full_norm):
            continue
        joined_term = "".join(parts)
        primary = parts[0] if len(parts) == 1 else max(parts, key=len)
        candidates = [primary] + ([joined_term] if len(parts) > 1 else [])
        keys = [
            (p, _phonetic_key_strict(p), _phonetic_key_loose(p))
            for p in dict.fromkeys(candidates)
            if len(p) >= 3
        ]
        if keys:
            active_missing.append((term, keys))

    if not active_missing:
        return []

    skip_common = frozenset(
        w
        for w in BASE_COMMON_WORDS
        if _phonetic_key_strict(w) not in term_strict_keys
        and not any(abs(len(w) - len(tp)) <= 1 and _lev(w, tp) <= 1 for tp in term_parts_clean)
    )

    spans: list[tuple[int, int, set[str]]] = []
    n_words = len(words_clean)
    for wi, wclean in enumerate(words_clean):
        if len(wclean) < 2 or wclean in skip_common:
            continue
        wpk_s = _phonetic_key_strict(wclean)
        wpk_l = _phonetic_key_loose(wclean)
        bigram = wclean + words_clean[wi + 1] if wi + 1 < n_words and words_clean[wi + 1] else ""
        bpk_s = _phonetic_key_strict(bigram) if bigram else ""
        matched_here: set[str] = set()
        for term, keys in active_missing:
            for p, tpk_s, tpk_l in keys:
                max_d = 1 if len(p) <= 5 else 2
                hit = False
                if tpk_s and wpk_s == tpk_s and abs(len(wclean) - len(p)) <= 2:
                    hit = True
                elif len(p) >= 5 and tpk_l and wpk_l == tpk_l and abs(len(wclean) - len(p)) <= 2:
                    hit = True
                elif abs(len(wclean) - len(p)) <= max_d and _lev(wclean, p) <= max_d:
                    hit = True
                elif bigram and len(p) >= 5 and (
                    (tpk_s and bpk_s == tpk_s and abs(len(bigram) - len(p)) <= 2)
                    or (abs(len(bigram) - len(p)) <= 2 and _lev(bigram, p) <= 2)
                ):
                    hit = True
                if hit:
                    matched_here.add(term)
                    break
        if matched_here:
            lo_w = max(0, wi - 1)
            hi_w = min(n_words, wi + 3)
            if spans and lo_w <= spans[-1][1]:
                spans[-1] = (spans[-1][0], max(spans[-1][1], hi_w), spans[-1][2] | matched_here)
            else:
                spans.append((lo_w, hi_w, matched_here))
    return spans


def _split_long_audio(speech: np.ndarray, max_samples: int = MAX_SINGLE_CHUNK_SAMPLES) -> list[np.ndarray]:
    """Split uninterrupted single-breath audio > 60 s at the quietest 20 ms frame near the target boundary."""
    n = speech.shape[0]
    if n <= max_samples:
        return [speech]
    chunks: list[np.ndarray] = []
    pos = 0
    win = 320  # 20 ms
    while pos < n:
        if n - pos <= max_samples:
            chunks.append(speech[pos:])
            break
        search_lo = pos + int(max_samples * 0.75)
        search_hi = min(n - win, pos + max_samples)
        seg = speech[search_lo:search_hi]
        n_wins = seg.shape[0] // win
        if n_wins > 0:
            energy = np.mean(seg[: n_wins * win].reshape(n_wins, win) ** 2, axis=1)
            cut = search_lo + int(np.argmin(energy)) * win + win // 2
        else:
            cut = pos + max_samples
        chunks.append(speech[pos:cut])
        pos = cut
    return chunks


def load_local_parakeet(folder: Path) -> Any:
    """Load Parakeet TDT MLX weights strictly from `folder` (supporting q8/q4 quantized & fp16)."""
    import mlx.core as mx
    import mlx.nn as nn
    from parakeet_mlx.utils import from_config

    cfg = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    qpath = folder / "quantization.json"
    qcfg = json.loads(qpath.read_text(encoding="utf-8")) if qpath.is_file() else None

    model = from_config(cfg)
    weights = mx.load(str(folder / "model.safetensors"))
    if qcfg:
        group_size = int(qcfg.get("group_size", 64))
        bits = int(qcfg.get("bits", 8))
        mode = str(qcfg.get("mode", "affine"))
        modules = qcfg.get("modules", ["encoder"])
        for mname in modules:
            sub = getattr(model, mname)
            prefix = f"{mname}."
            nn.quantize(
                sub,
                group_size=group_size,
                bits=bits,
                mode=mode,
                class_predicate=lambda p, m, pref=prefix: isinstance(m, (nn.Linear, nn.Embedding))
                and f"{pref}{p}.scales" in weights,
            )
    model.load_weights(list(weights.items()))
    mx.eval(model.parameters())
    model.eval()
    return model


class ParakeetMlxTranscriber:
    """Sidecar Transcriber backed by Apple Silicon MLX Parakeet TDT 0.6B v2."""

    def __init__(
        self,
        folder: Path,
        cfg: Any,
        *,
        name: str,
        compute: str,
        read_wav_fn: Callable[[str | Path], np.ndarray],
        boost_weight: float = 3.5,
        beam_size: int = 4,
    ):
        import mlx.core as mx
        from parakeet_mlx import Beam, DecodingConfig, boost, tokenizer as ptok
        from parakeet_mlx.audio import get_logmel

        # Keep MLX Metal buffer cache bounded on 8 GB Macs.
        mx.set_cache_limit(128 * 1024 * 1024)

        self.folder = folder
        self.cfg = cfg
        self.name = name
        self.device = "mlx"
        self.compute = compute
        self.engine_name = "parakeet-mlx"
        self.vram_mb = 0
        # Parakeet encodes arbitrary lengths in ~75 ms; natural-pause pre-transcription cuts
        # Medium & Long post-release latency by >90% while non-destructive speculative tail
        # snapshots hide STT & AI start latency during the final 256 ms before key-up.
        self.stream_min_speech_ms = 2500
        self.stream_pause_ms = 650
        self.stream_speculative_pause_ms = 256
        self.stream_speculative_min_speech_ms = 500

        self._read_wav = read_wav_fn
        self._mx = mx
        self._Beam = Beam
        self._DecodingConfig = DecodingConfig
        self._boost = boost
        self._ptok = ptok
        self._get_logmel = get_logmel
        self._boost_weight = float(boost_weight)
        self._beam_size = int(beam_size)

        self.model = load_local_parakeet(folder)
        self._vocab = self.model.vocabulary
        self._vocab_size = len(self._vocab)
        self._tok2id = {tok: i for i, tok in enumerate(self._vocab)}
        self.count_tokens: Callable[[str], int] = lambda text: len(
            parakeet_onnx_backend.bpe_encode(text, self._tok2id)
        )
        self._durations = list(self.model.durations)
        self._max_symbols = self.model.max_symbols or 10

        joint_act = self.model.joint.joint_net[0]
        joint_out_lin = self.model.joint.joint_net[-1]

        @mx.compile
        def _joint_step(enc_t: Any, pred_p: Any) -> Any:
            return joint_out_lin(joint_act(enc_t + pred_p))

        self._joint_step = _joint_step

        # Precompute initial blank decoder projection once.
        init_dec_out, (init_h, init_c) = self.model.decoder(None, None)
        init_dec_out = init_dec_out.astype(mx.bfloat16)
        self._init_hidden = (init_h.astype(mx.bfloat16), init_c.astype(mx.bfloat16))
        self._init_pred_proj = self.model.joint.pred(init_dec_out)[0, 0]
        mx.eval(self._init_pred_proj, self._init_hidden)

        try:
            active = int(mx.get_active_memory())
            if active > 0:
                self.vram_mb = max(1, int(round(active / (1024 * 1024))))
        except Exception:  # noqa: BLE001
            pass

    def _decode_chunk(self, speech: np.ndarray, bias_terms: list[str]) -> str:
        mx = self._mx
        vocab = self._vocab
        vocab_size = self._vocab_size
        durations = self._durations
        max_symbols = self._max_symbols

        mel = self._get_logmel(mx.array(speech, dtype=mx.float32), self.model.preprocessor_config).astype(mx.bfloat16)
        features, lengths = self.model.encoder(mel)
        enc_proj = self.model.joint.enc(features)[0]
        mx.eval(enc_proj, lengths)

        length = int(lengths[0].item())
        step = 0
        new_symbols = 0
        pred_proj = self._init_pred_proj
        dec_hidden = self._init_hidden
        last_tok: int | None = None
        out_tokens: list[int] = []
        word_starts: list[tuple[int, int, int | None, tuple[Any, Any]]] = []

        while step < length:
            logits = self._joint_step(enc_proj[step], pred_proj)
            pred_tok_mx = mx.argmax(logits[: vocab_size + 1])
            dur_idx_mx = mx.argmax(logits[vocab_size + 1 :])
            mx.eval(pred_tok_mx, dur_idx_mx)
            pred_token = int(pred_tok_mx.item())
            dur = durations[int(dur_idx_mx.item())]
            if pred_token != vocab_size:
                piece = vocab[pred_token]
                if not out_tokens or piece.startswith("▁"):
                    word_starts.append((len(out_tokens), step, last_tok, dec_hidden))
                out_tokens.append(pred_token)
                last_tok = pred_token
                dec_out, (h, c) = self.model.decoder(mx.array([[pred_token]]), dec_hidden)
                dec_out = dec_out.astype(enc_proj.dtype)
                dec_hidden = (h.astype(enc_proj.dtype), c.astype(enc_proj.dtype))
                pred_proj = self.model.joint.pred(dec_out)[0, 0]
            step += dur
            new_symbols += 1
            if dur != 0:
                new_symbols = 0
            elif new_symbols >= max_symbols:
                step += 1
                new_symbols = 0

        if not out_tokens:
            return ""

        if not bias_terms:
            return self._ptok.decode(out_tokens, vocab).strip()

        words_info: list[tuple[int, int, int, int, int | None, tuple[Any, Any], str]] = []
        for wi, (ti, st_step, prev_tok, prev_hid) in enumerate(word_starts):
            end_ti = word_starts[wi + 1][0] if wi + 1 < len(word_starts) else len(out_tokens)
            end_step = word_starts[wi + 1][1] if wi + 1 < len(word_starts) else length
            wtxt = self._ptok.decode(out_tokens[ti:end_ti], vocab).strip()
            wclean = re.sub(r"[^a-z0-9]", "", wtxt.lower())
            words_info.append((ti, end_ti, st_step, end_step, prev_tok, prev_hid, wclean))

        spans = find_rescore_spans([w[6] for w in words_info], bias_terms)
        if not spans:
            return self._ptok.decode(out_tokens, vocab).strip()

        final_tokens: list[int] = []
        cursor_ti = 0
        n_words = len(words_info)
        for lo_w, hi_w, terms_here in spans:
            w_lo = words_info[lo_w]
            w_hi_prev = words_info[hi_w - 1]
            ti_start = w_lo[0]
            ti_end = w_hi_prev[1]
            f_start = w_lo[2]
            f_end = min(length, w_hi_prev[3] + (1 if hi_w < n_words else 0))
            prev_tok = w_lo[4]
            prev_hid = (*w_lo[5], None) if prev_tok is not None else None

            final_tokens.extend(out_tokens[cursor_ti:ti_start])
            wdict = {t.lower(): self._boost_weight for t in terms_here}
            bm = self._boost.lift(self._boost.premap(str.lower, self._boost.words(wdict)), vocab)
            dcfg = self._DecodingConfig(decoding=self._Beam(beam_size=self._beam_size, booster=bm))
            sub_feat = features[:, f_start:f_end, :]
            sub_len = mx.array([f_end - f_start])
            toks_list, _ = self.model.decode(sub_feat, sub_len, [prev_tok], [prev_hid], config=dcfg)
            cand_ids = [t.id for t in toks_list[0]]
            cand_txt_norm = _norm_phrase(self._ptok.decode(cand_ids, vocab))
            orig_txt_norm = _norm_phrase(self._ptok.decode(out_tokens[ti_start:ti_end], vocab))
            emitted_term = any(f" {_norm_phrase(t)} " in f" {cand_txt_norm} " for t in terms_here)
            if emitted_term and abs(len(cand_txt_norm.split()) - len(orig_txt_norm.split())) <= 2:
                final_tokens.extend(cand_ids)
            else:
                final_tokens.extend(out_tokens[ti_start:ti_end])
            cursor_ti = ti_end

        final_tokens.extend(out_tokens[cursor_ti:])
        return self._ptok.decode(final_tokens, vocab).strip()

    def transcribe_array(
        self,
        audio: np.ndarray,
        bias_terms: list[str],
        prompt: str,
        *,
        vad_filter: bool | None = None,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        del prompt, transcript_mode  # Parakeet ignores Whisper prompt and transcript_mode
        t0 = time.perf_counter()
        if audio.shape[0] < MIN_SAMPLES:
            return {"text": "", "speech_ms": 0, "infer_ms": 0, "segments": []}

        use_vad = self.cfg.vad if vad_filter is None else bool(vad_filter)
        if use_vad:
            speech, speech_ms = mlx_backend._run_silero_vad(audio)
            if speech.shape[0] < MIN_SAMPLES:
                infer_ms = int((time.perf_counter() - t0) * 1000)
                return {"text": "", "speech_ms": 0, "infer_ms": infer_ms, "segments": []}
        else:
            speech = audio.astype(np.float32, copy=False)
            speech_ms = int(round(audio.shape[0] * 1000.0 / SAMPLE_RATE))

        try:
            parts: list[str] = []
            for chunk in _split_long_audio(speech):
                if chunk.shape[0] < MIN_SAMPLES:
                    continue
                txt = self._decode_chunk(chunk, bias_terms)
                if txt:
                    parts.append(txt)
            text = " ".join(parts).strip()
        finally:
            try:
                self._mx.clear_cache()
            except Exception:  # noqa: BLE001
                pass

        infer_ms = int((time.perf_counter() - t0) * 1000)
        segments = (
            [{"start": 0.0, "end": round(speech_ms / 1000.0, 3), "text": text, "no_speech_prob": 0.0}]
            if text
            else []
        )
        return {"text": text, "speech_ms": speech_ms, "infer_ms": infer_ms, "segments": segments}

    def transcribe_file(
        self,
        path: str | Path,
        bias_terms: list[str],
        prompt: str,
        *,
        transcript_mode: str = "verbatim",
    ) -> dict[str, Any]:
        return self.transcribe_array(self._read_wav(path), bias_terms, prompt, transcript_mode=transcript_mode)
