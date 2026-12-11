#!/usr/bin/env python3
"""PS5 Arabic localization simulator: predict on-console rendering before install.
Engines: unity_tmp_static, unity_tmp_dynamic, unity_legacy_dynamic, ue.
Reverse-engineered rules from PAC-MAN (pass), Silksong (boxes/garble), MOUSE (boxes), Lies of P (pass).
"""
import json, sys, unicodedata
import numpy as np
from fontTools.ttLib import TTFont

PFB = range(0xFE70, 0x10000)
ARABIC = range(0x0600, 0x0700)

def tile_offsets(w=1024, h=1024):
    """PS5 SW_4K_S tiling (proven: tile(detile(original))==original byte-exact)."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.int64)
    return ((xx & 15) | ((yy & 31) << 4) | ((xx & 16) << 5) | ((yy & 32) << 5)
            | ((xx & 32) << 6)) + ((yy // 64) * 16 + (xx // 64)) * 4096

def tile(linear):
    off = tile_offsets(*linear.shape[::-1]); out = np.zeros(linear.size, np.uint8)
    out[off.reshape(-1)] = linear.reshape(-1); return out.reshape(linear.shape)

def detile(tiled):
    return tiled.reshape(-1)[tile_offsets(*tiled.shape[::-1])]

def cmap(path):
    f = TTFont(path, lazy=True); return set(f.getBestCmap().keys())

def flat(texts):
    out = []
    for t in texts:
        if isinstance(t, str): out.append(t)
        elif isinstance(t, dict): out += [v for v in t.values() if isinstance(v, str)]
    return out

def text_form(texts):
    joined = "".join(flat(texts))
    pfb = sum(1 for c in joined if ord(c) in PFB)
    base = sum(1 for c in joined if ord(c) in ARABIC)
    if pfb and base: return "mixed", pfb, base
    if pfb: return "shaped_visual", pfb, base
    if base: return "logical", pfb, base
    return "no_arabic", 0, 0

def sdf_verdict(stats):
    """TMP SDF: edge alpha ~128, interior >128. Original ARIAL: mean62.67 max255 pct>128 17.48.
    Boxes appear when glyph-cell borders render but interiors stay under threshold."""
    if not stats: return None
    if stats["max"] < 128: return ("FAIL", "atlas alpha never crosses TMP threshold 128 -> boxes")
    if stats["pct_gt128"] < 5: return ("FAIL", f"only {stats['pct_gt128']}% above threshold -> hollow boxes")
    return ("PASS", f"alpha max={stats['max']} pct>128={stats['pct_gt128']}% crosses TMP threshold")

def simulate(case):
    reasons, verdict = [], "PASS"
    def fail(r):
        nonlocal verdict; verdict = "FAIL"; reasons.append(r)
    def warn(r):
        nonlocal verdict
        if verdict == "PASS": verdict = "CONDITIONAL"
        reasons.append(r)
    texts = case.get("texts", [])
    form, pfb, base = text_form(texts)
    engine = case["engine"]
    used = {ord(c) for t in flat(texts) for c in t if ord(c) > 127}
    # fallback chain cmap union
    covered = set()
    for fp in case.get("fonts", []):
        try: covered |= cmap(fp)
        except Exception as e: warn(f"font unreadable {fp}: {e}")
    if case.get("pf_b_isolated_mapped") and covered:
        # merge_rodin_arabic.py: PF-B isolated forms mapped to base-letter glyphs in merged font
        covered |= {c for c in used if c in PFB}
        reasons.append("PF-B isolated forms mapped from base glyphs (merged font, PAC-MAN method)")
    missing = sorted(used - covered) if covered else []
    if engine == "ue":
        if form in ("shaped_visual", "mixed"):
            fail("UE shapes itself (HarfBuzz/ICU): pre-shaped PF-B text renders wrong; send logical")
        if missing: warn(f"{len(missing)} chars missing from font cmap")
    elif engine in ("unity_tmp_dynamic", "unity_legacy_dynamic"):
        if engine == "unity_tmp_dynamic" and case.get("atlas_writable") is not True:
            warn("Runtime atlas writability not confirmed on device")
        if case.get("population_mode") != "dynamic":
            fail("AtlasPopulationMode=Static: no glyph generation at runtime -> boxes (MOUSE v1)")
        if not case.get("source_font_set"):
            fail("m_SourceFontFile PPtr empty/shifted: dynamic font has no source -> boxes (MOUSE v1)")
        if form == "logical" and not case.get("rtl_addon"):
            fail("Unity TMP/Legacy has no RTL shaping: logical text renders disconnected/reversed; pre-shape PF-B")
        if missing: fail(f"{len(missing)} used chars missing from cmap/fallback chain -> boxes: {[hex(m) for m in missing[:8]]}")
    elif engine == "unity_tmp_static":
        glyphs = set(case.get("glyph_table", []))
        if glyphs and not used <= glyphs:
            fail(f"{len(used-glyphs)} used chars absent from static glyph table -> boxes")
        if case.get("atlas_inline") and case.get("preprocessed"):
            fail("inline atlas + m_IsPreProcessed=True: data not uploaded on PS5 path -> boxes (Silksong v13)")
        if case.get("atlas_inline") and not case.get("preprocessed"):
            fail("inline linear atlas read as GPU-tiled -> garbled glyphs (Silksong v9)")
        if not case.get("atlas_tiled_sw4ks"):
            warn("atlas not SW_4K_S tiled in resS stream: PS5 reads tiled -> garble/boxes")
        sv = sdf_verdict(case.get("atlas_stats"))
        if sv:
            (fail if sv[0] == "FAIL" else reasons.append)(sv[1]) if sv[0] == "FAIL" else reasons.append(sv[1])
        if form == "logical" and not case.get("rtl_addon"):
            fail("static TMP no shaping: logical text disconnected; pre-shape PF-B")
    if verdict == "PASS" and not reasons:
        reasons.append("all engine/font/atlas rules satisfied")
    return {"case": case.get("name"), "engine": engine, "text_form": form,
            "pfb_chars": pfb, "base_chars": base, "missing_cmap": len(missing),
            "verdict": verdict, "reasons": reasons}

if __name__ == "__main__":
    # tiling self-proof
    rng = np.random.default_rng(0); a = rng.integers(0, 256, (1024, 1024), dtype=np.uint8)
    assert np.array_equal(detile(tile(a)), a), "tiling roundtrip"
    print("SW_4K_S tile/detile roundtrip: OK")
    cases = json.load(open(sys.argv[1])) if len(sys.argv) > 1 else []
    for c in cases:
        print(json.dumps(simulate(c), ensure_ascii=False))
