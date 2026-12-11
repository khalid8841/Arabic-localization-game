/* TextMeshPro SDF atlas checks: PS5 SW_4K_S tiling, layout guess, alpha vs the SDF edge (128).
   Tiling formula from ps5_sim.py (proven there: tile(detile(original)) == original, byte for byte). */
(function (PL) {
  'use strict';

  /* byte offset of linear pixel (x, y) inside an 8-bit SW_4K_S tiled image (64x64 tiles of 4096 bytes) */
  function swOffset(x, y, w) {
    return ((x & 15) | ((y & 31) << 4) | ((x & 16) << 5) | ((y & 32) << 5) | ((x & 32) << 6)) +
      (((y >> 6) * (w >> 6)) + (x >> 6)) * 4096;
  }
  const canTile = (w, h) => w > 0 && h > 0 && w % 64 === 0 && h % 64 === 0;

  /* tiled bytes -> linear image */
  function detile(tiled, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = tiled[swOffset(x, y, w)];
    return out;
  }
  /* linear image -> tiled bytes */
  function tile(linear, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[swOffset(x, y, w)] = linear[y * w + x];
    return out;
  }

  function stats(px) {
    let sum = 0, max = 0, nz = 0, gt = 0;
    for (let i = 0; i < px.length; i++) { const v = px[i]; sum += v; if (v > max) max = v; if (v) nz++; if (v > 128) gt++; }
    const n = px.length || 1;
    return { mean: +(sum / n).toFixed(2), max, nonzero: nz, pctGt128: +(100 * gt / n).toFixed(2) };
  }

  /* SDF images are smooth: neighbour differences are small where glyphs are. Reading tiled data
     as linear (or the reverse) breaks rows every 16 px, so the right reading is the smoother one. */
  function roughness(img, w, h) {
    let s = 0, n = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 262144)));
    for (let y = 0; y < h - 1; y += step) {
      const row = y * w;
      for (let x = 0; x < w - 1; x += step) {
        const v = img[row + x], r = img[row + x + 1], d = img[row + w + x];
        if (!v && !r && !d) continue;
        s += Math.abs(v - r) + Math.abs(v - d); n++;
      }
    }
    return n ? s / n : 0;
  }

  /* share of bright pixels (>128) that fall inside glyph rectangles; rects are in linear (row 0 = bottom) space */
  function inRect(img, w, h, rects) {
    if (!rects || !rects.length) return null;
    const mask = new Uint8Array(w * h);
    for (const r of rects) {
      const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(w, r.x + r.w), y1 = Math.min(h, r.y + r.h);
      for (let y = y0; y < y1; y++) mask.fill(1, y * w + x0, y * w + x1);
    }
    let gtIn = 0, gtAll = 0, inside = 0;
    for (let i = 0; i < img.length; i++) { if (mask[i]) inside++; if (img[i] > 128) { gtAll++; if (mask[i]) gtIn++; } }
    return { share: gtAll ? +(100 * gtIn / gtAll).toFixed(1) : 0, area: +(100 * inside / img.length).toFixed(1), bright: gtAll };
  }

  /* stored bytes of an Alpha8 atlas -> how it is laid out and how bright the SDF is */
  function analyzeAtlas(stored, w, h, rects) {
    const res = { w, h, stored: stats(stored), layout: 'unknown', why: '' };
    if (!canTile(w, h)) { res.why = 'المقاس مو من مضاعفات 64'; res.linear = res.stored; return res; }
    const asTiled = detile(stored, w, h);
    const rLin = roughness(stored, w, h), rTil = roughness(asTiled, w, h);
    res.roughLinear = +rLin.toFixed(2); res.roughTiled = +rTil.toFixed(2);
    const rcLin = inRect(stored, w, h, rects), rcTil = inRect(asTiled, w, h, rects);
    res.rectLinear = rcLin; res.rectTiled = rcTil;
    if (res.stored.nonzero < 64) { res.why = 'الأطلس شبه فاضي'; res.linear = res.stored; return res; }
    let vote = 0;
    if (rLin > 0 && rTil > 0) { if (rTil < rLin * 0.75) vote++; else if (rLin < rTil * 0.75) vote--; }
    if (rcLin && rcTil && (rcLin.bright || rcTil.bright)) { if (rcTil.share > rcLin.share + 15) vote++; else if (rcLin.share > rcTil.share + 15) vote--; }
    res.layout = vote > 0 ? 'tiled' : vote < 0 ? 'linear' : 'unknown';
    res.why = 'خشونة الخطي ' + res.roughLinear + ' مقابل المبلّط ' + res.roughTiled + (rcLin && rcTil ? '، داخل مستطيلات الحروف ' + rcLin.share + '% مقابل ' + rcTil.share + '%' : '');
    const lin = res.layout === 'tiled' ? asTiled : stored;
    res.linear = stats(lin);
    const rc = res.layout === 'tiled' ? rcTil : rcLin;
    if (rc) {
      res.inside = rc;
      if (rects.length && res.layout !== 'unknown') {
        const mirrored = rects.map((r) => ({ ...r, y: h - r.y - r.h }));
        res.mirrored = inRect(lin, w, h, mirrored);
      }
    }
    return res;
  }

  PL.atlas = { swOffset, canTile, detile, tile, stats, roughness, inRect, analyzeAtlas };
})(globalThis.PL = globalThis.PL || {});
