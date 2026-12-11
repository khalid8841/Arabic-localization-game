/* Decompressors used by Unity bundles: LZ4 block (LZ4 / LZ4HC) and raw LZMA (5-byte props + stream).
   LZMA follows the reference decoder in the LZMA SDK specification (LzmaSpec). */
(function (PL) {
  'use strict';

  function lz4(src, outSize) {
    const dst = new Uint8Array(outSize);
    let si = 0, di = 0;
    const sl = src.length;
    while (si < sl) {
      const token = src[si++];
      let lit = token >>> 4;
      if (lit === 15) { let b; do { b = src[si++]; lit += b; } while (b === 255 && si < sl); }
      if (si + lit > sl || di + lit > outSize) throw new Error('LZ4: بيانات تالفة (literals)');
      dst.set(src.subarray(si, si + lit), di); si += lit; di += lit;
      if (si >= sl) break;
      const off = src[si] | (src[si + 1] << 8); si += 2;
      if (off === 0 || off > di) throw new Error('LZ4: إزاحة غير صالحة');
      let ml = token & 15;
      if (ml === 15) { let b; do { b = src[si++]; ml += b; } while (b === 255 && si < sl); }
      ml += 4;
      if (di + ml > outSize) throw new Error('LZ4: تجاوز الحجم');
      let mi = di - off;
      if (off >= ml) { dst.copyWithin(di, mi, mi + ml); di += ml; }
      else { for (let k = 0; k < ml; k++) dst[di++] = dst[mi++]; }
    }
    if (di !== outSize) throw new Error('LZ4: الحجم الناتج ' + di + ' لا يطابق ' + outSize);
    return dst;
  }

  /* ---------------- LZMA ---------------- */
  function RC(src, pos) {
    this.src = src; this.pos = pos;
    const b = src[this.pos++];
    this.range = 0xFFFFFFFF; this.code = 0;
    for (let i = 0; i < 4; i++) this.code = ((this.code * 256) + (src[this.pos++] | 0)) >>> 0;
    if (b !== 0 || this.code === this.range) throw new Error('LZMA: بداية تالفة');
  }
  RC.prototype.norm = function () {
    if (this.range < 0x1000000) {
      this.range = (this.range * 256) >>> 0;
      this.code = ((this.code * 256) + (this.pos < this.src.length ? this.src[this.pos++] : 0)) >>> 0;
    }
  };
  RC.prototype.bit = function (p, i) {
    const v = p[i];
    const bound = (this.range >>> 11) * v;
    let r;
    if (this.code < bound) { this.range = bound; p[i] = v + ((2048 - v) >>> 5); r = 0; }
    else { this.range -= bound; this.code -= bound; p[i] = v - (v >>> 5); r = 1; }
    this.norm();
    return r;
  };
  RC.prototype.direct = function (n) {
    let res = 0;
    while (n-- > 0) {
      this.range = this.range >>> 1;
      let b = 0;
      if (this.code >= this.range) { this.code -= this.range; b = 1; }
      res = ((res * 2) + b) >>> 0;
      this.norm();
    }
    return res;
  };
  function tree(rc, p, base, bits) {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) + rc.bit(p, base + m);
    return m - (1 << bits);
  }
  function rtree(rc, p, base, bits) {
    let m = 1, s = 0;
    for (let i = 0; i < bits; i++) { const b = rc.bit(p, base + m); m = (m << 1) + b; s |= b << i; }
    return s;
  }
  function probs(n) { return new Uint16Array(n).fill(1024); }
  function LenDec() { this.c = probs(2); this.lo = probs(16 << 3); this.mid = probs(16 << 3); this.hi = probs(256); }
  LenDec.prototype.dec = function (rc, ps) {
    if (rc.bit(this.c, 0) === 0) return tree(rc, this.lo, ps << 3, 3);
    if (rc.bit(this.c, 1) === 0) return 8 + tree(rc, this.mid, ps << 3, 3);
    return 16 + tree(rc, this.hi, 0, 8);
  };

  function lzmaRaw(src, start, outSize, lc, lp, pb) {
    const out = new Uint8Array(outSize);
    let op = 0;
    const rc = new RC(src, start);
    const lit = probs(0x300 << (lc + lp));
    const posSlot = probs(4 << 6), posDec = probs(1 + 114), align = probs(16);
    const isMatch = probs(12 << 4), isRep = probs(12), g0 = probs(12), g1 = probs(12), g2 = probs(12), rep0Long = probs(12 << 4);
    const lenD = new LenDec(), repD = new LenDec();
    let st = 0, r0 = 0, r1 = 0, r2 = 0, r3 = 0;
    const pbM = (1 << pb) - 1, lpM = (1 << lp) - 1;
    while (op < outSize) {
      const ps = op & pbM;
      if (rc.bit(isMatch, (st << 4) + ps) === 0) {
        const prev = op > 0 ? out[op - 1] : 0;
        const base = 0x300 * (((op & lpM) << lc) + (prev >>> (8 - lc)));
        let sym = 1;
        if (st >= 7) {
          let mb = out[op - r0 - 1];
          do {
            const mbit = (mb >>> 7) & 1; mb <<= 1;
            const b = rc.bit(lit, base + ((1 + mbit) << 8) + sym);
            sym = (sym << 1) | b;
            if (mbit !== b) break;
          } while (sym < 0x100);
        }
        while (sym < 0x100) sym = (sym << 1) | rc.bit(lit, base + sym);
        out[op++] = sym - 0x100;
        st = st < 4 ? 0 : (st < 10 ? st - 3 : st - 6);
        continue;
      }
      let len;
      if (rc.bit(isRep, st) !== 0) {
        if (op === 0) throw new Error('LZMA: تكرار قبل أي بيانات');
        if (rc.bit(g0, st) === 0) {
          if (rc.bit(rep0Long, (st << 4) + ps) === 0) {
            st = st < 7 ? 9 : 11;
            out[op] = out[op - r0 - 1]; op++;
            continue;
          }
        } else {
          let d;
          if (rc.bit(g1, st) === 0) d = r1;
          else {
            if (rc.bit(g2, st) === 0) d = r2; else { d = r3; r3 = r2; }
            r2 = r1;
          }
          r1 = r0; r0 = d;
        }
        len = repD.dec(rc, ps);
        st = st < 7 ? 8 : 11;
      } else {
        r3 = r2; r2 = r1; r1 = r0;
        len = lenD.dec(rc, ps);
        st = st < 7 ? 7 : 10;
        const slot = tree(rc, posSlot, (len < 3 ? len : 3) << 6, 6);
        let dist;
        if (slot < 4) dist = slot;
        else {
          const nb = (slot >>> 1) - 1;
          dist = ((2 | (slot & 1)) * Math.pow(2, nb)) >>> 0;
          if (slot < 14) dist = (dist + rtree(rc, posDec, dist - slot, nb)) >>> 0;
          else {
            dist = (dist + rc.direct(nb - 4) * 16) >>> 0;
            dist = (dist + rtree(rc, align, 0, 4)) >>> 0;
          }
        }
        if (dist === 0xFFFFFFFF) break; // end marker
        r0 = dist;
        if (r0 >= op) throw new Error('LZMA: مسافة غير صالحة');
      }
      len += 2;
      if (op + len > outSize) len = outSize - op;
      let from = op - r0 - 1;
      for (let k = 0; k < len; k++) out[op++] = out[from++];
    }
    if (op !== outSize) throw new Error('LZMA: الحجم الناتج ' + op + ' لا يطابق ' + outSize);
    return out;
  }

  function lzma(src, outSize) {
    let d = src[0];
    if (d >= 225) throw new Error('LZMA: خصائص غير صالحة');
    const lc = d % 9; d = (d / 9) | 0;
    const lp = d % 5, pb = (d / 5) | 0;
    return lzmaRaw(src, 5, outSize, lc, lp, pb);
  }

  /* Unity compression ids: 0 none, 1 LZMA, 2 LZ4, 3 LZ4HC, 4 LZHAM */
  const NAMES = { 0: 'بدون ضغط', 1: 'LZMA', 2: 'LZ4', 3: 'LZ4HC', 4: 'LZHAM' };
  function unity(data, outSize, type) {
    switch (type) {
      case 0: return data.length === outSize ? data : data.subarray(0, outSize);
      case 1: return lzma(data, outSize);
      case 2: case 3: return lz4(data, outSize);
      default: throw new Error('نوع ضغط غير مدعوم: ' + (NAMES[type] || type));
    }
  }

  PL.lz4 = lz4;
  PL.lzma = lzma;
  PL.lzmaRaw = lzmaRaw;
  PL.decompressUnity = unity;
  PL.COMPRESSION_NAMES = NAMES;
})(globalThis.PL = globalThis.PL || {});
