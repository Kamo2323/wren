"""Shared dictionary biasing for Wren speech backends (Parakeet and Cohere).

Contains:
- Word/phrase normalization, Levenshtein distance, and general English phonetic key helpers.
- `bpe_encode`: SentencePiece BPE merge simulation over a `tok2id` map (used by Parakeet).
- `GlossaryTrie`: depth-scaled subword Trie for logit biasing during greedy decoding.
- `ConservativeGlossaryPostCorrector`: general three-pass phonetic/compound post-corrector
  driven purely by the active dictionary terms.

Privacy: dictated text only ever enters `ConservativeGlossaryPostCorrector.__call__` and leaves
as its return value. Nothing in this module logs or formats transcript text into errors.
"""
from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np

# --------------------------------------------------------------------------- Normalization & Phonetic Helpers

_DIGIT_TO_WORD: dict[str, str] = {
    "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four",
    "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine",
    "10": "ten", "11": "eleven", "12": "twelve", "13": "thirteen",
    "14": "fourteen", "15": "fifteen", "16": "sixteen", "17": "seventeen",
    "18": "eighteen", "19": "nineteen", "20": "twenty",
}

# Standard high-frequency English words that must never be overwritten by a standalone 1-word phonetic match.
_COMMON_ENGLISH_GUARD: frozenset[str] = frozenset({
    "a", "about", "above", "across", "after", "again", "against", "all", "almost", "alone", "along",
    "already", "also", "always", "am", "among", "an", "and", "another", "any", "anyone", "anything",
    "are", "area", "around", "as", "ask", "asked", "at", "away",
    "back", "bad", "be", "became", "because", "become", "been", "before", "began", "begin", "behind",
    "being", "believe", "below", "best", "better", "between", "big", "bit", "black", "block", "board",
    "body", "book", "both", "box", "boy", "boys", "bring", "broad", "build", "built", "business", "but", "by",
    "call", "called", "came", "can", "cannot", "car", "card", "care", "case", "cause", "center",
    "certain", "change", "check", "child", "choice", "city", "class", "clear", "close", "closed",
    "cloud", "clouds", "club", "code", "coded", "codes", "coding", "cold", "color", "come", "comes",
    "coming", "common", "company", "complete", "consider", "context", "control", "copy", "cost",
    "could", "country", "course", "cover", "create", "crowd", "cut",
    "data", "day", "days", "deal", "decent", "decide", "deep", "design", "detail", "did", "different",
    "do", "does", "doing", "done", "door", "down", "draw", "drive", "drop", "during",
    "each", "early", "earth", "east", "easy", "eat", "edge", "effect", "either", "electric", "eleven",
    "else", "end", "energy", "enough", "enter", "entire", "equal", "even", "ever", "every", "everyone",
    "everything", "example", "expect", "experience", "eye", "eyes",
    "face", "fact", "fair", "fall", "family", "far", "fast", "father", "feel", "feet", "fellow", "felt",
    "few", "field", "figure", "file", "files", "fill", "final", "finally", "find", "fine", "fire",
    "first", "five", "fix", "floor", "flow", "focus", "follow", "food", "foot", "for", "force", "form",
    "forward", "found", "four", "free", "friend", "from", "front", "full", "fun", "future",
    "game", "gave", "general", "get", "gets", "getting", "girl", "give", "given", "glass", "go", "goes",
    "going", "gold", "gone", "good", "got", "grade", "great", "green", "ground", "group", "grow", "guess",
    "had", "half", "hand", "happen", "happy", "hard", "has", "have", "having", "he", "head", "health",
    "hear", "heard", "heart", "heat", "heavy", "held", "hello", "help", "her", "here", "herself",
    "high", "hill", "him", "himself", "his", "history", "hit", "hold", "home", "hope", "hot", "hour",
    "house", "how", "however", "huge", "human", "hundred",
    "i", "idea", "if", "image", "imagine", "important", "in", "include", "increase", "indeed", "index",
    "inside", "instead", "interest", "into", "is", "issue", "it", "item", "its", "itself",
    "job", "join", "just",
    "keep", "kept", "key", "kid", "kill", "kind", "knew", "know", "known", "knows",
    "land", "language", "large", "last", "late", "later", "laugh", "launch", "law", "lay", "lead",
    "learn", "least", "leave", "left", "leg", "less", "let", "letter", "level", "life", "light", "like",
    "likely", "line", "list", "listen", "little", "live", "load", "local", "lock", "long", "look",
    "lord", "lose", "loss", "lost", "lot", "loud", "love", "low",
    "machine", "made", "main", "major", "make", "makes", "making", "man", "manage", "many", "map",
    "mark", "market", "match", "matter", "may", "maybe", "me", "mean", "means", "meant", "measure",
    "media", "meet", "member", "memory", "men", "mention", "message", "met", "method", "middle", "might",
    "mile", "million", "mind", "mine", "minute", "miss", "model", "modern", "moment", "money", "month",
    "more", "morning", "most", "mother", "motion", "move", "movie", "much", "music", "must", "my", "myself",
    "name", "nation", "natural", "nature", "near", "nearly", "need", "needs", "neither", "network",
    "never", "new", "news", "next", "nice", "night", "nine", "no", "noise", "none", "nor", "normal",
    "north", "not", "note", "nothing", "notice", "now", "number",
    "object", "occur", "of", "off", "offer", "office", "often", "oh", "oil", "ok", "okay", "old", "on",
    "once", "one", "only", "onto", "open", "opened", "option", "or", "order", "other", "others", "our",
    "out", "outside", "over", "own", "owner",
    "pack", "page", "paid", "pain", "pair", "paper", "parent", "park", "part", "party", "pass", "past",
    "path", "pattern", "pay", "peace", "people", "per", "percent", "perfect", "perform", "perhaps",
    "period", "person", "personal", "phone", "photo", "pick", "picture", "piece", "place", "plan",
    "plane", "planet", "plant", "play", "player", "please", "plus", "pocket", "point", "police",
    "policy", "poor", "popular", "position", "positive", "possible", "post", "power", "practice",
    "prepare", "present", "press", "pretty", "prevent", "price", "print", "private", "probably",
    "problem", "process", "produce", "product", "program", "project", "promise", "proper", "protect",
    "proud", "prove", "provide", "public", "pull", "purpose", "push", "put",
    "quality", "quarter", "question", "quick", "quickly", "quiet", "quite",
    "race", "radio", "rain", "raise", "ran", "range", "rate", "rather", "rating", "reach", "read",
    "ready", "real", "reality", "realize", "really", "reason", "receive", "recent", "record", "red",
    "reduce", "reflect", "region", "relate", "release", "remain", "remember", "remove", "rent",
    "repeat", "replace", "reply", "report", "require", "research", "resource", "respond", "response",
    "rest", "result", "return", "reveal", "review", "rich", "ride", "right", "ring", "rise", "risk",
    "river", "road", "rock", "role", "roll", "room", "root", "round", "route", "row", "rule", "run",
    "running",
    "safe", "said", "sale", "same", "sample", "save", "saw", "say", "saying", "says", "scale", "scene",
    "school", "science", "score", "screen", "sea", "search", "season", "seat", "second", "secret",
    "section", "security", "see", "seek", "seem", "seems", "seen", "select", "self", "sell", "send",
    "sending", "senior", "sense", "sent", "separate", "series", "serious", "serve", "server", "service",
    "session", "set", "setting", "seven", "several", "shade", "shake", "shall", "shape", "share", "sharp",
    "she", "sheet", "shell", "shift", "shine", "ship", "shirt", "shock", "shoe", "shoot", "shop", "short",
    "shot", "should", "shoulder", "show", "shown", "shut", "sick", "side", "sign", "signal", "silence",
    "silent", "silver", "similar", "simple", "simply", "since", "sing", "single", "sister", "sit", "site",
    "situation", "six", "size", "skill", "skin", "sky", "sleep", "slide", "slight", "slip", "slow",
    "small", "smart", "smell", "smile", "smoke", "smooth", "snap", "snow", "so", "social", "society",
    "soft", "software", "soil", "sold", "soldier", "solid", "solution", "solve", "some", "somebody",
    "somehow", "someone", "something", "sometimes", "somewhat", "somewhere", "son", "song", "soon",
    "sorry", "sort", "soul", "sound", "source", "south", "space", "speak", "special", "specific",
    "speech", "speed", "spend", "spent", "spin", "spirit", "split", "spoke", "sport", "spot", "spread",
    "spring", "square", "stable", "staff", "stage", "stand", "standard", "star", "stare", "start",
    "state", "statement", "station", "status", "stay", "steady", "steal", "steam", "steel", "step",
    "stick", "still", "stock", "stomach", "stone", "stood", "stop", "storage", "store", "storm", "story",
    "straight", "strange", "strategy", "stream", "street", "strength", "stress", "stretch", "strike",
    "string", "strip", "strong", "structure", "struggle", "student", "studio", "study", "stuff", "style",
    "subject", "submit", "such", "sudden", "suddenly", "suffer", "sugar", "suggest", "suit", "summer",
    "sun", "super", "supply", "support", "suppose", "sure", "surface", "surprise", "surround", "survey",
    "survive", "suspect", "swap", "sweet", "swim", "swing", "switch", "symbol", "system",
    "table", "tackle", "tail", "take", "taken", "takes", "taking", "tale", "talent", "talk", "talking",
    "tall", "tank", "tap", "tape", "target", "task", "taste", "tax", "tea", "teach", "teacher", "team",
    "tear", "tech", "technical", "technology", "teen", "telephone", "tell", "ten", "tend", "tennis",
    "tension", "tent", "term", "terms", "terrible", "test", "testing", "text", "than", "thank", "thanks",
    "that", "the", "theater", "their", "them", "theme", "themselves", "then", "theory", "there",
    "therefore", "these", "they", "thick", "thin", "thing", "things", "think", "thinking", "third",
    "thirty", "this", "those", "though", "thought", "thousand", "threat", "three", "throat", "through",
    "throughout", "throw", "thus", "ticket", "tie", "tight", "till", "time", "times", "tiny", "tip",
    "tire", "tired", "title", "to", "today", "toe", "together", "told", "tomorrow", "tone", "tongue",
    "tonight", "too", "took", "tool", "tooth", "top", "topic", "total", "touch", "tough", "tour",
    "toward", "towards", "tower", "town", "toy", "track", "trade", "tradition", "traffic", "trail",
    "train", "training", "transfer", "transform", "transition", "translate", "transport", "trap",
    "travel", "treat", "treatment", "tree", "trend", "trial", "tribe", "trick", "tried", "tries",
    "trigger", "trip", "trio", "troop", "trouble", "truck", "true", "truly", "trust", "truth", "try",
    "trying", "tube", "turn", "twelve", "twenty", "twice", "twin", "twins", "twist", "two", "type",
    "typical",
    "ugly", "ultimate", "unable", "uncle", "under", "understand", "unit", "united", "units", "unity",
    "universal", "universe", "university", "unknown", "unless", "unlike", "unlikely", "until",
    "unusual", "up", "update", "upon", "upper", "upset", "urban", "urge", "us", "use", "used", "useful",
    "user", "users", "using", "usual", "usually", "utility",
    "vacation", "valid", "valley", "valuable", "value", "van", "variety", "various", "vary", "vast",
    "vegetable", "vehicle", "venture", "version", "versus", "very", "vessel", "veteran", "via", "victim",
    "victory", "video", "view", "viewer", "village", "violate", "violence", "violent", "virtual",
    "virtue", "virus", "visible", "vision", "visit", "visitor", "visual", "vital", "voice", "voices",
    "volume", "volunteer", "vote", "voter",
    "wage", "wait", "waiting", "wake", "walk", "wall", "wander", "want", "wanted", "wants", "war",
    "warm", "warn", "warning", "was", "wash", "waste", "watch", "water", "wave", "way", "ways", "we",
    "weak", "wealth", "weapon", "wear", "weather", "web", "website", "wedding", "week", "weekend",
    "weekly", "weeks", "weigh", "weight", "weird", "welcome", "welfare", "well", "went", "were", "west",
    "western", "wet", "what", "whatever", "wheel", "when", "whenever", "where", "whereas", "wherever",
    "whether", "which", "while", "whisper", "white", "who", "whoever", "whole", "whom", "whose", "why",
    "wide", "widely", "wife", "wild", "will", "willing", "win", "wind", "window", "wine", "wing",
    "winner", "winter", "wipe", "wire", "wise", "wish", "with", "withdraw", "within", "without",
    "witness", "woman", "women", "wonder", "wonderful", "wood", "wooden", "word", "words", "work",
    "worked", "worker", "working", "works", "workshop", "world", "worry", "worse", "worst", "worth",
    "would", "wound", "wrap", "wrapped", "write", "writer", "writing", "written", "wrong", "wrote",
    "yard", "yeah", "year", "years", "yell", "yellow", "yes", "yesterday", "yet", "yield", "you",
    "young", "your", "yours", "yourself", "youth", "zero", "zone",
})


def normalize_word(word: str) -> str:
    """Lowercase alphanumeric word form with punctuation stripped."""
    return re.sub(r"[^a-z0-9]", "", word.lower())


def normalize_phrase(text: str) -> str:
    """Lowercase space-separated alphanumeric phrase form."""
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())


def levenshtein(a: str, b: str) -> int:
    """Zero-dependency pure-Python Levenshtein edit distance."""
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if la == 0:
        return lb
    if lb == 0:
        return la
    if la < lb:
        a, b = b, a
        la, lb = lb, la
    prev = list(range(lb + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * lb
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[lb]


def phonetic_key(word: str) -> str:
    """General English grapheme-to-phoneme key (zero domain-specific rules)."""
    w = normalize_word(word)
    if not w:
        return ""
    m = re.match(r"^(\d+)([a-z]*)$", w)
    if m and m.group(1) in _DIGIT_TO_WORD:
        w = _DIGIT_TO_WORD[m.group(1)] + m.group(2)
    w = re.sub(r"(.)\1+", r"\1", w)
    if w.startswith(("kn", "gn", "pn")):
        w = w[1:]
    elif w.startswith("wr"):
        w = w[1:]
    elif w.startswith("wh"):
        w = "w" + w[2:]
    elif w.startswith("x"):
        w = "z" + w[1:]
    w = w.replace("ph", "f")
    w = w.replace("tch", "ch")
    w = w.replace("dge", "j").replace("dg", "j")
    w = w.replace("ck", "k")
    w = w.replace("qu", "kw")
    w = w.replace("sh", "S").replace("ch", "C").replace("th", "T")
    w = w.replace("ght", "t").replace("gh", "")
    w = re.sub(r"c([eiy])", r"s\1", w)
    w = w.replace("c", "k")
    w = w.replace("x", "ks")
    w = re.sub(r"(aw|au|augh|ough|oa|o)", "o", w)
    w = re.sub(r"(ee|ea|ie|ei|ey|y)", "i", w)
    w = re.sub(r"(oo|ou|ew|ue|u)", "u", w)
    w = re.sub(r"(ai|ay|ae|a)", "a", w)
    w = re.sub(r"e+", "e", w)
    if len(w) > 3 and w.endswith("ed") and w[-3] not in "td":
        w = w[:-2] + "d"
    if len(w) > 3 and w.endswith("e"):
        w = w[:-1]
    w = re.sub(r"(.)\1+", r"\1", w)
    return w


def consonant_skeleton(word: str) -> str:
    """First phonetic character followed by remaining non-vowel phonetic characters."""
    pk = phonetic_key(word)
    return (pk[0] + re.sub(r"[aeiou]", "", pk[1:])) if pk else ""


# Backward-compatible private aliases for existing callers.
_levenshtein = levenshtein
_phonetic_key = phonetic_key
_consonant_skeleton = consonant_skeleton


# --------------------------------------------------------------------------- BPE Helper & Depth-Scaled Trie


def bpe_encode(text: str, tok2id: dict[str, int]) -> list[int]:
    """SentencePiece BPE merge simulation using vocabulary ID as merge priority rank."""
    pieces = list("\u2581" + text.replace(" ", "\u2581"))
    while len(pieces) > 1:
        best_rank: int | None = None
        best_i: int | None = None
        for i in range(len(pieces) - 1):
            r = tok2id.get(pieces[i] + pieces[i + 1])
            if r is not None and (best_rank is None or r < best_rank):
                best_rank = r
                best_i = i
        if best_i is None:
            break
        pieces[best_i : best_i + 2] = [pieces[best_i] + pieces[best_i + 1]]
    ids = [tok2id[p] for p in pieces if p in tok2id]
    return ids if len(ids) == len(pieces) else []


@dataclass
class _TrieNode:
    node_id: int
    depth: int
    children: dict[int, "_TrieNode"] = field(default_factory=dict)
    is_terminal: bool = False


_SPACE_MARKERS = " \u2581\u0120"


def _is_bare_space_piece(piece: str | None) -> bool:
    return piece is not None and piece != "" and piece.strip(_SPACE_MARKERS) == ""


def _tokenizer_special_ids(tokenizer: Any) -> set[int]:
    special: set[int] = set()
    getter = getattr(tokenizer, "get_added_tokens_decoder", None)
    if callable(getter):
        try:
            for tid, added in getter().items():
                if getattr(added, "special", False):
                    special.add(int(tid))
        except Exception:  # noqa: BLE001
            pass
    return special


class GlossaryTrie:
    """Depth-scaled subword Trie for greedy-decoder dictionary biasing.

    Supports both:
    - Parakeet TDT vocabularies (`GlossaryTrie(terms, tok2id, id2tok, blank_idx, ...)`), and
    - Any Hugging Face `tokenizers.Tokenizer` (`GlossaryTrie.from_tokenizer(terms, tokenizer, ...)`),
      used by Cohere ONNX and Cohere MLX backends.

    Root edges (depth == 0) receive gentler weight (`root_scale_1char * bias` for 1-char pieces
    like `▁C` or `ĠC`, `root_scale_multi * bias` for multi-char pieces like `▁cl`), while
    continuation edges (depth >= 1) receive full `1.0 * bias`.
    """

    def __init__(
        self,
        terms: Sequence[str],
        tok2id: dict[str, int] | None = None,
        id2tok: dict[int, str] | None = None,
        blank_idx: int | None = None,
        bias: float = 1.5,
        mode: str = "depth_scaled",
        root_scale_1char: float = 0.45,
        root_scale_multi: float = 0.75,
        include_lowercase: bool = True,
        *,
        tokenizer: Any | None = None,
        encode_fn: Callable[[str], Sequence[int]] | None = None,
        include_leading_space: bool = True,
        max_depth: int | None = None,
        excluded_ids: Iterable[int] | None = None,
        token_sequences: Sequence[Sequence[int]] | None = None,
    ) -> None:
        if max_depth is not None and max_depth < 0:
            raise ValueError("max_depth must be non-negative")

        self.bias = float(bias)
        self.mode = mode
        self.blank_idx = blank_idx
        self.max_depth = max_depth
        self.root = _TrieNode(node_id=0, depth=0)
        self._nodes: list[_TrieNode] = [self.root]
        self._active_nodes: list[_TrieNode] = [self.root]

        excluded: set[int] = set(int(i) for i in excluded_ids) if excluded_ids is not None else set()
        if blank_idx is not None:
            excluded.add(int(blank_idx))

        id_lookup: Callable[[int], str | None]
        if tokenizer is not None:
            excluded.update(_tokenizer_special_ids(tokenizer))
            id_lookup = tokenizer.id_to_token
        elif id2tok is not None:
            id_lookup = id2tok.get
        else:
            id_lookup = lambda _tid: None  # noqa: E731

        sequences_to_insert: list[list[int]] = []
        if token_sequences is not None:
            for seq in token_sequences:
                ids = [int(i) for i in seq]
                if ids:
                    sequences_to_insert.append(ids)
        else:
            variants: set[str] = set()
            for t in terms:
                t = t.strip()
                if not t:
                    continue
                variants.add(t)
                if include_lowercase:
                    variants.add(t.lower())

            if tokenizer is not None:
                for v in sorted(variants):
                    base_ids = [int(i) for i in tokenizer.encode(v, add_special_tokens=False).ids]
                    if base_ids and not _is_bare_space_piece(id_lookup(base_ids[0])):
                        sequences_to_insert.append(base_ids)
                    if include_leading_space:
                        sp_ids = [int(i) for i in tokenizer.encode(" " + v, add_special_tokens=False).ids]
                        if sp_ids and sp_ids != base_ids and not _is_bare_space_piece(id_lookup(sp_ids[0])):
                            sequences_to_insert.append(sp_ids)
            elif encode_fn is not None:
                for v in sorted(variants):
                    ids = [int(i) for i in encode_fn(v)]
                    if ids and not _is_bare_space_piece(id_lookup(ids[0])):
                        sequences_to_insert.append(ids)
            elif tok2id is not None:
                # Parakeet SentencePiece BPE merge simulation: ID 0 is `<unk>` and skipped.
                excluded.add(0)
                for v in sorted(variants):
                    ids = bpe_encode(v, tok2id)
                    if ids:
                        sequences_to_insert.append(ids)
            else:
                raise ValueError("GlossaryTrie requires `tokenizer`, `tok2id`, `encode_fn`, or `token_sequences`")

        for ids in sequences_to_insert:
            if max_depth is not None:
                ids = ids[:max_depth]
            if not ids or any(i in excluded for i in ids):
                continue
            cur = self.root
            for tok_id in ids:
                nxt = cur.children.get(tok_id)
                if nxt is None:
                    nxt = _TrieNode(node_id=len(self._nodes), depth=cur.depth + 1)
                    self._nodes.append(nxt)
                    cur.children[tok_id] = nxt
                cur = nxt
            cur.is_terminal = True

        self._node_edges: list[tuple[np.ndarray, np.ndarray]] = []
        max_tid = -1
        for node in self._nodes:
            if not node.children or self.bias <= 0.0:
                self._node_edges.append((np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)))
                continue
            tids: list[int] = []
            deltas: list[float] = []
            for tid in node.children:
                if tid in excluded:
                    continue
                if mode == "uniform" or node.depth >= 1:
                    w = self.bias
                else:
                    piece = id_lookup(tid)
                    if piece is None:
                        w = self.bias * root_scale_multi
                    else:
                        char_len = len(piece.lstrip(_SPACE_MARKERS))
                        w = self.bias * (root_scale_1char if char_len <= 1 else root_scale_multi)
                tids.append(tid)
                deltas.append(w)
                if tid > max_tid:
                    max_tid = tid
            self._node_edges.append((np.array(tids, dtype=np.int32), np.array(deltas, dtype=np.float32)))
        self._max_tid = max_tid
        self._depth = max(n.depth for n in self._nodes)

    @classmethod
    def from_tokenizer(
        cls,
        terms: Sequence[str],
        tokenizer: Any,
        *,
        bias: float = 1.5,
        mode: str = "depth_scaled",
        root_scale_1char: float = 0.45,
        root_scale_multi: float = 0.75,
        include_lowercase: bool = True,
        include_leading_space: bool = True,
        max_depth: int | None = None,
        excluded_ids: Iterable[int] | None = None,
    ) -> "GlossaryTrie":
        """Build a token-ID `GlossaryTrie` over any Hugging Face `tokenizers.Tokenizer`."""
        return cls(
            terms=terms,
            tokenizer=tokenizer,
            bias=bias,
            mode=mode,
            root_scale_1char=root_scale_1char,
            root_scale_multi=root_scale_multi,
            include_lowercase=include_lowercase,
            include_leading_space=include_leading_space,
            max_depth=max_depth,
            excluded_ids=excluded_ids,
        )

    @classmethod
    def from_token_sequences(
        cls,
        sequences: Sequence[Sequence[int]],
        id2tok: dict[int, str] | None = None,
        *,
        bias: float = 1.5,
        mode: str = "depth_scaled",
        root_scale_1char: float = 0.45,
        root_scale_multi: float = 0.75,
        max_depth: int | None = None,
        excluded_ids: Iterable[int] | None = None,
    ) -> "GlossaryTrie":
        """Build a `GlossaryTrie` directly from pre-encoded token ID sequences."""
        return cls(
            terms=(),
            id2tok=id2tok,
            token_sequences=sequences,
            bias=bias,
            mode=mode,
            root_scale_1char=root_scale_1char,
            root_scale_multi=root_scale_multi,
            max_depth=max_depth,
            excluded_ids=excluded_ids,
        )

    @property
    def enabled(self) -> bool:
        return self.bias > 0.0 and len(self.root.children) > 0

    @property
    def depth(self) -> int:
        """Maximum node depth currently present in the trie."""
        return self._depth

    @property
    def active_depth(self) -> int:
        """Deepest tracked prefix depth in the current utterance state."""
        return max((n.depth for n in self._active_nodes), default=0)

    def reset(self) -> None:
        """Reset tracked utterance prefix state back to the trie root."""
        self._active_nodes = [self.root]

    def active_biases(self, active_nodes: list[_TrieNode] | None = None) -> tuple[np.ndarray, np.ndarray]:
        """Return `(token_ids, deltas)` to add to vocabulary logits for the active trie nodes."""
        if not self.enabled:
            return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)
        nodes = self._active_nodes if active_nodes is None else active_nodes
        if not nodes:
            return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)
        if len(nodes) == 1:
            return self._node_edges[nodes[0].node_id]

        best_delta: dict[int, float] = {}
        for node in nodes:
            tids, deltas = self._node_edges[node.node_id]
            for i in range(tids.size):
                tid = int(tids[i])
                d = float(deltas[i])
                prev = best_delta.get(tid)
                if prev is None or d > prev:
                    best_delta[tid] = d
        if not best_delta:
            return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)
        return (
            np.fromiter(best_delta.keys(), dtype=np.int32, count=len(best_delta)),
            np.fromiter(best_delta.values(), dtype=np.float32, count=len(best_delta)),
        )

    def apply_logits(
        self,
        logits_vocab: np.ndarray,
        active_nodes: list[_TrieNode] | None = None,
        *,
        in_place: bool = False,
    ) -> np.ndarray:
        """Return vocabulary logits with active trie biases added (copying unless `in_place=True`)."""
        out = logits_vocab if in_place else np.array(logits_vocab, copy=True)
        if not self.enabled:
            return out
        tids, deltas = self.active_biases(active_nodes)
        if tids.size == 0:
            return out
        vocab_len = out.shape[-1]
        if self._max_tid >= vocab_len:
            mask = tids < vocab_len
            tids = tids[mask]
            deltas = deltas[mask]
        if tids.size > 0:
            out[..., tids] += deltas
        return out

    def apply_and_select(self, logits_vocab: np.ndarray, active_nodes: list[_TrieNode] | None = None) -> int:
        if not self.enabled:
            return int(np.argmax(logits_vocab))
        nodes = self._active_nodes if active_nodes is None else active_nodes
        if not nodes:
            return int(np.argmax(logits_vocab))
        vocab_len = logits_vocab.shape[0]
        if len(nodes) == 1:
            tids, deltas = self._node_edges[nodes[0].node_id]
            if self._max_tid >= vocab_len and tids.size > 0:
                mask = tids < vocab_len
                tids = tids[mask]
                deltas = deltas[mask]
            if tids.size == 0:
                return int(np.argmax(logits_vocab))
            base_idx = int(np.argmax(logits_vocab))
            base_val = float(logits_vocab[base_idx])
            cand_vals = logits_vocab[tids] + deltas
            best_c = int(np.argmax(cand_vals))
            return int(tids[best_c]) if float(cand_vals[best_c]) > base_val else base_idx

        tids, deltas = self.active_biases(nodes)
        if self._max_tid >= vocab_len and tids.size > 0:
            mask = tids < vocab_len
            tids = tids[mask]
            deltas = deltas[mask]
        if tids.size == 0:
            return int(np.argmax(logits_vocab))
        base_idx = int(np.argmax(logits_vocab))
        base_val = float(logits_vocab[base_idx])
        cand_vals = logits_vocab[tids] + deltas
        best_c = int(np.argmax(cand_vals))
        return int(tids[best_c]) if float(cand_vals[best_c]) > base_val else base_idx

    def advance(self, active_nodes: list[_TrieNode], emitted_tok: int) -> list[_TrieNode]:
        nxt: list[_TrieNode] = [self.root]
        seen = {0}
        for node in active_nodes:
            child = node.children.get(emitted_tok)
            if child is not None and child.node_id not in seen and child.children:
                seen.add(child.node_id)
                nxt.append(child)
        return nxt

    def step(self, emitted_tok: int) -> list[_TrieNode]:
        """Advance tracked utterance prefix state with `emitted_tok`."""
        self._active_nodes = self.advance(self._active_nodes, emitted_tok)
        return self._active_nodes


# --------------------------------------------------------------------------- General Conservative Glossary Post-Corrector


class ConservativeGlossaryPostCorrector:
    """100% general, non-hardcoded glossary post-corrector driven purely by active `vocab`.

    Three conservative passes:
      1. Multi-word terms: exact match or (m - 1) exact anchor words + phonetic neighbor.
      2. Compound / 2-3 word joins: digit-word expansion (e.g. "11 labs" -> "ElevenLabs"),
         exact compound join, exact phonetic join, and guarded fuzzy phonetic join.
      3. Single-word tokens: canonical casing, digit+word join, unique exact phonetic key
         match (len >= 5), and tight fuzzy phonetic match (len >= 6, same first phonetic char,
         pk_dist <= 2, skel_dist <= 1, char_sim >= 0.71) guarded against common English words.
    """

    def __init__(
        self,
        vocab: list[str],
        *,
        fuzzy_min_term_len: int = 6,
        fuzzy_min_char_sim: float = 0.71,
        fuzzy_max_pk_dist_1w: int = 2,
        fuzzy_max_pk_dist_2w: int = 1,
        exact_pk_min_len: int = 5,
    ) -> None:
        self.fuzzy_min_term_len = fuzzy_min_term_len
        self.fuzzy_min_char_sim = fuzzy_min_char_sim
        self.fuzzy_max_pk_dist_1w = fuzzy_max_pk_dist_1w
        self.fuzzy_max_pk_dist_2w = fuzzy_max_pk_dist_2w
        self.exact_pk_min_len = exact_pk_min_len

        self.single_terms: dict[str, str] = {}
        self.single_pk: dict[str, str] = {}
        self.single_fuzzy_meta: list[tuple[str, str, str, str]] = []
        self.multi_terms: list[tuple[list[str], list[str], str]] = []

        pk_collisions: set[str] = set()
        for raw in vocab:
            t = raw.strip()
            if not t:
                continue
            parts = t.split()
            if len(parts) == 1:
                low = normalize_word(t)
                if not low:
                    continue
                self.single_terms[low] = t
                pk = phonetic_key(low)
                if pk and len(low) >= exact_pk_min_len:
                    if pk in self.single_pk and self.single_pk[pk] != t:
                        pk_collisions.add(pk)
                    else:
                        self.single_pk[pk] = t
                if pk and len(low) >= fuzzy_min_term_len:
                    self.single_fuzzy_meta.append((t, low, pk, consonant_skeleton(low)))
            else:
                lows = [normalize_word(p) for p in parts]
                pks = [phonetic_key(p) for p in lows]
                self.multi_terms.append((lows, pks, t))

        for k in pk_collisions:
            self.single_pk.pop(k, None)

        self.multi_terms.sort(key=lambda x: len(x[0]), reverse=True)
        self._tok_re = re.compile(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?|[^A-Za-z0-9\s]+|\s+")

    def _fuzzy_match_single(self, cand_low: str, cand_pk: str, is_joined_2w: bool) -> str | None:
        max_pk = self.fuzzy_max_pk_dist_2w if is_joined_2w else self.fuzzy_max_pk_dist_1w
        if max_pk <= 0 or len(cand_low) < self.fuzzy_min_term_len - 1 or not cand_pk:
            return None
        cand_skel = consonant_skeleton(cand_low)
        best_canon: str | None = None
        best_score = -1.0
        min_sim = self.fuzzy_min_char_sim - (0.04 if is_joined_2w else 0.0)
        for canon, t_low, t_pk, t_skel in self.single_fuzzy_meta:
            if cand_low == t_low:
                return canon
            if cand_pk[0] != t_pk[0]:
                continue
            if abs(len(cand_low) - len(t_low)) > 2:
                continue
            pk_dist = levenshtein(cand_pk, t_pk)
            if pk_dist > max_pk:
                continue
            skel_dist = levenshtein(cand_skel, t_skel)
            if skel_dist > 1:
                continue
            char_sim = 1.0 - (levenshtein(cand_low, t_low) / max(len(cand_low), len(t_low)))
            if char_sim < min_sim:
                continue
            score = char_sim - 0.15 * pk_dist - 0.10 * skel_dist
            if score > best_score:
                best_score = score
                best_canon = canon
        return best_canon

    def __call__(self, text: str) -> str:
        if not text or (not self.single_terms and not self.multi_terms):
            return text
        tokens = self._tok_re.findall(text)
        word_pos = [i for i, tok in enumerate(tokens) if tok and tok[0].isalnum()]
        if not word_pos:
            return text

        out_tokens = list(tokens)
        consumed = [False] * len(word_pos)
        n = len(word_pos)

        def _clean_sep(wi_a: int, wi_b: int) -> bool:
            for k in range(word_pos[wi_a] + 1, word_pos[wi_b]):
                if not re.fullmatch(r"[\s-]+", tokens[k]):
                    return False
            return True

        def _replace_span(wi_start: int, wi_end: int, replacement: str) -> None:
            p0, p1 = word_pos[wi_start], word_pos[wi_end]
            out_tokens[p0] = replacement
            for k in range(p0 + 1, p1 + 1):
                out_tokens[k] = ""
            for wi in range(wi_start, wi_end + 1):
                consumed[wi] = True

        # Pass 1: Multi-word glossary terms (exact or 1 phonetic neighbor alongside m - 1 exact anchors)
        for i in range(n):
            if consumed[i]:
                continue
            for lows, pks, canon in self.multi_terms:
                m = len(lows)
                if i + m > n or any(consumed[i + j] for j in range(m)) or not _clean_sep(i, i + m - 1):
                    continue
                span_lows = [normalize_word(out_tokens[word_pos[i + j]]) for j in range(m)]
                if span_lows == lows:
                    _replace_span(i, i + m - 1, canon)
                    break
                if sum(1 for a, b in zip(span_lows, lows) if a == b) == m - 1:
                    ok = True
                    for a, b, pb in zip(span_lows, lows, pks):
                        if a == b:
                            continue
                        pa = phonetic_key(a)
                        if pa == pb and len(a) >= 3:
                            continue
                        if pa and pb and pa[0] == pb[0] and levenshtein(pa, pb) <= 1 and len(a) >= 4:
                            if 1.0 - levenshtein(a, b) / max(len(a), len(b)) >= 0.50:
                                continue
                        ok = False
                        break
                    if ok:
                        _replace_span(i, i + m - 1, canon)
                        break

        # Pass 2: 3-word and 2-word compound / phonetic joins
        for span_len in (3, 2):
            for i in range(n - span_len + 1):
                if any(consumed[i + j] for j in range(span_len)) or not _clean_sep(i, i + span_len - 1):
                    continue
                raw_parts = [normalize_word(out_tokens[word_pos[i + j]]) for j in range(span_len)]
                if any(not p for p in raw_parts) or all(p in self.single_terms for p in raw_parts):
                    continue
                joined = "".join(_DIGIT_TO_WORD.get(p, p) for p in raw_parts)
                if len(joined) < 6:
                    continue
                if joined in self.single_terms:
                    _replace_span(i, i + span_len - 1, self.single_terms[joined])
                    continue
                if span_len == 2:
                    if all(len(p) <= 3 and p in _COMMON_ENGLISH_GUARD for p in raw_parts):
                        continue
                    pk = phonetic_key(joined)
                    canon = self.single_pk.get(pk)
                    if canon is not None:
                        t_low = normalize_word(canon)
                        sim = 1.0 - levenshtein(joined, t_low) / max(len(joined), len(t_low))
                        if sim >= 0.65 and joined[0] == t_low[0]:
                            _replace_span(i, i + span_len - 1, canon)
                            continue
                    canon = self._fuzzy_match_single(joined, pk, is_joined_2w=True)
                    if canon is not None:
                        both_common = all(p in _COMMON_ENGLISH_GUARD for p in raw_parts)
                        t_low = normalize_word(canon)
                        sim = 1.0 - levenshtein(joined, t_low) / max(len(joined), len(t_low))
                        if not both_common or sim >= 0.80:
                            _replace_span(i, i + span_len - 1, canon)
                            continue

        # Pass 3: Single-word exact canonical, digit+word, exact phonetic, and tight fuzzy phonetic
        for i in range(n):
            if consumed[i]:
                continue
            low = normalize_word(out_tokens[word_pos[i]])
            if not low:
                continue
            if low in self.single_terms:
                out_tokens[word_pos[i]] = self.single_terms[low]
                continue
            if low in _COMMON_ENGLISH_GUARD:
                continue
            exp_low = re.sub(
                r"^(\d+)([a-z]+)$",
                lambda m: _DIGIT_TO_WORD.get(m.group(1), m.group(1)) + m.group(2),
                low,
            )
            if exp_low in self.single_terms:
                out_tokens[word_pos[i]] = self.single_terms[exp_low]
                continue
            pk = phonetic_key(exp_low)
            if len(exp_low) >= self.exact_pk_min_len:
                canon = self.single_pk.get(pk)
                if canon is not None:
                    t_low = normalize_word(canon)
                    if 1.0 - levenshtein(exp_low, t_low) / max(len(exp_low), len(t_low)) >= 0.50:
                        out_tokens[word_pos[i]] = canon
                        continue
            canon = self._fuzzy_match_single(exp_low, pk, is_joined_2w=False)
            if canon is not None:
                out_tokens[word_pos[i]] = canon

        return "".join(out_tokens)
