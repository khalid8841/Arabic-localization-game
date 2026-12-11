/* Minimal sfnt (TrueType/OpenType) reader: names, glyph count, and the set of mapped code points (cmap). */
(function (PL) {
  'use strict';
  function tag(dv, p) { return String.fromCharCode(dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2), dv.getUint8(p + 3)); }

  function tables(dv, base) {
    const n = dv.getUint16(base + 4);
    const t = {};
    for (let i = 0; i < n; i++) {
      const p = base + 12 + i * 16;
      t[tag(dv, p)] = { off: dv.getUint32(p + 8), len: dv.getUint32(p + 12) };
    }
    return t;
  }

  function cmapSet(dv, off) {
    const set = new Set();
    const n = dv.getUint16(off + 2);
    const subs = [];
    for (let i = 0; i < n; i++) {
      const p = off + 4 + i * 8;
      subs.push({ pid: dv.getUint16(p), eid: dv.getUint16(p + 2), at: off + dv.getUint32(p + 4) });
    }
    const rank = (s) => (s.pid === 3 && s.eid === 10) ? 0 : (s.pid === 0 && s.eid >= 4) ? 1 : (s.pid === 3 && s.eid === 1) ? 2 : (s.pid === 0) ? 3 : (s.pid === 3 && s.eid === 0) ? 4 : 9;
    subs.sort((a, b) => rank(a) - rank(b));
    const seen = new Set();
    for (const s of subs) {
      if (rank(s) === 9 || seen.has(s.at)) continue;
      seen.add(s.at);
      readSub(dv, s.at, set, s.pid === 3 && s.eid === 0);
    }
    return set;
  }
  function readSub(dv, p, set, symbol) {
    const fmt = dv.getUint16(p);
    if (fmt === 4) {
      const segX2 = dv.getUint16(p + 6), seg = segX2 / 2;
      const ends = p + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ros = deltas + segX2;
      for (let i = 0; i < seg; i++) {
        const end = dv.getUint16(ends + i * 2), start = dv.getUint16(starts + i * 2);
        const delta = dv.getInt16(deltas + i * 2), ro = dv.getUint16(ros + i * 2);
        for (let c = start; c <= end && c !== 0xFFFF; c++) {
          let g;
          if (ro === 0) g = (c + delta) & 0xFFFF;
          else {
            const gp = ros + i * 2 + ro + (c - start) * 2;
            if (gp + 2 > dv.byteLength) continue;
            g = dv.getUint16(gp);
            if (g !== 0) g = (g + delta) & 0xFFFF;
          }
          if (g !== 0) { set.add(c); if (symbol && c >= 0xF000 && c <= 0xF0FF) set.add(c - 0xF000); }
        }
      }
    } else if (fmt === 12 || fmt === 13) {
      const ng = dv.getUint32(p + 12);
      for (let i = 0; i < ng; i++) {
        const q = p + 16 + i * 12;
        const s = dv.getUint32(q), e = dv.getUint32(q + 4), g = dv.getUint32(q + 8);
        if (e - s > 0x30000) continue;
        for (let c = s; c <= e; c++) if (fmt === 13 ? g !== 0 : (g + (c - s)) !== 0) set.add(c);
      }
    } else if (fmt === 6) {
      const first = dv.getUint16(p + 6), cnt = dv.getUint16(p + 8);
      for (let i = 0; i < cnt; i++) if (dv.getUint16(p + 10 + i * 2) !== 0) set.add(first + i);
    } else if (fmt === 0) {
      for (let i = 0; i < 256; i++) if (dv.getUint8(p + 6 + i) !== 0) set.add(i);
    }
  }

  /* Same preference as fontTools getDebugName: Windows English, then any Windows/Unicode, then Mac. */
  function names(dv, off) {
    const best = {};
    const count = dv.getUint16(off + 2), so = off + dv.getUint16(off + 4);
    for (let i = 0; i < count; i++) {
      const p = off + 6 + i * 12;
      const pid = dv.getUint16(p), lang = dv.getUint16(p + 4), id = dv.getUint16(p + 6), len = dv.getUint16(p + 8), o = dv.getUint16(p + 10);
      if (id > 6) continue;
      const rank = pid === 3 && lang === 0x409 ? 0 : pid === 3 ? 1 : pid === 0 ? 2 : pid === 1 ? 3 : 9;
      if (rank === 9 || (best[id] && best[id].rank <= rank)) continue;
      let s = '';
      if (pid === 3 || pid === 0) { for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(dv.getUint16(so + o + k)); }
      else { for (let k = 0; k < len; k++) s += String.fromCharCode(dv.getUint8(so + o + k)); }
      if (s) best[id] = { rank, s };
    }
    const out = {};
    for (const k in best) out[k] = best[k].s;
    return out;
  }

  /* script tags in GSUB (does the font carry Arabic joining rules for engines that shape?) */
  function gsubScripts(dv, off) {
    try {
      const sl = off + dv.getUint16(off + 4), n = dv.getUint16(sl);
      const out = [];
      for (let i = 0; i < n && i < 64; i++) out.push(tag(dv, sl + 2 + i * 6));
      return out;
    } catch (e) { return []; }
  }

  function parse(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let base = 0;
    const sig = tag(dv, 0);
    if (sig === 'ttcf') base = dv.getUint32(12);
    const kind = tag(dv, base) === 'OTTO' ? 'OpenType (CFF)' : 'TrueType';
    const t = tables(dv, base);
    if (!t.cmap) throw new Error('الخط ما فيه جدول cmap');
    const cps = cmapSet(dv, t.cmap.off);
    const nm = t.name ? names(dv, t.name.off) : {};
    return {
      kind, collection: sig === 'ttcf',
      family: nm[1] || '', style: nm[2] || '', full: nm[4] || nm[1] || '',
      glyphs: t.maxp ? dv.getUint16(t.maxp.off + 4) : 0,
      upem: t.head ? dv.getUint16(t.head.off + 18) : 0,
      cps,
      gsub: t.GSUB ? gsubScripts(dv, t.GSUB.off) : [],
    };
  }

  PL.font = { parse };
})(globalThis.PL = globalThis.PL || {});
