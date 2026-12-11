"""Tests for safe_arabic_shaper.

Run from the repo root:  python -m pytest toolkit/tests -q
"""
import glob
import json
import os
import sys
import unicodedata

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLKIT = os.path.dirname(HERE)
REPO = os.path.dirname(TOOLKIT)
sys.path.insert(0, TOOLKIT)

from safe_arabic_shaper import SENTINEL_POOL, shape_arabic_text, shape_line  # noqa: E402

CORPUS_GLOB = os.path.join(REPO, "examples", "over-the-hill", "translations", "*_ar.json")


def _corpus():
    strings = []
    for path in sorted(glob.glob(CORPUS_GLOB)):
        with open(path, encoding="utf-8") as f:
            strings.extend(json.load(f).values())
    return strings


# ---- the sentinel pool itself -------------------------------------------------

def test_pool_is_all_strong_rtl():
    assert len(SENTINEL_POOL) >= 300
    assert all(unicodedata.bidirectional(c) == "R" for c in SENTINEL_POOL)


def test_pool_has_no_private_use_chars():
    # PUA is bidi class L and would break token placement in RTL lines.
    assert not any(0xE000 <= ord(c) <= 0xF8FF for c in SENTINEL_POOL)


# ---- regression: bug 1, real text colliding with a sentinel --------------------

def test_hebrew_in_text_is_not_mistaken_for_token():
    out = shape_line("اسم {name} و א")
    assert "א" in out
    assert out.count("{name}") == 1


def test_mende_in_text_is_not_mistaken_for_token():
    first = SENTINEL_POOL[0]
    out = shape_line(f"نص {{a}} {first}")
    assert first in out
    assert out.count("{a}") == 1


# ---- regression: bug 2, more than 27 tokens -----------------------------------

@pytest.mark.parametrize("n", [27, 28, 30, 100])
def test_many_tokens_are_all_preserved(n):
    toks = [f"{{v{i}}}" for i in range(n)]
    out = shape_line("نص " + " ".join(toks))
    for t in toks:
        assert out.count(t) == 1, t
    assert not any(c in SENTINEL_POOL for c in out)


def test_too_many_tokens_fails_loudly():
    toks = " ".join(f"{{v{i}}}" for i in range(len(SENTINEL_POOL) + 1))
    with pytest.raises(ValueError):
        shape_line("نص " + toks)


# ---- behaviour kept -------------------------------------------------------------

def test_non_arabic_untouched():
    assert shape_line("Hello {name}") == "Hello {name}"
    assert shape_arabic_text("Press <b>X</b>") == "Press <b>X</b>"


def test_tags_and_plural_preserved():
    out = shape_line("لديك {count:plural:عنصر|عناصر} <color=red>جديد</color>")
    assert "<color=red>" in out and "</color>" in out
    assert out.count("{count:plural:") == 1


def test_no_sentinel_leaks_on_corpus():
    for s in _corpus():
        out = shape_arabic_text(s)
        assert not any(c in SENTINEL_POOL for c in out if c not in s), s


# ---- zero-change baseline against the original implementation -------------------

def _load_original():
    """Original shaper (pre-fix), kept as a frozen baseline next to this test."""
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "shaper_baseline", os.path.join(HERE, "baseline_safe_arabic_shaper.py")
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_identical_output_to_original_on_full_corpus():
    orig = _load_original()
    corpus = _corpus()
    assert len(corpus) == 1499
    diffs = [s for s in corpus if orig.shape_arabic_text(s) != shape_arabic_text(s)]
    assert diffs == []
