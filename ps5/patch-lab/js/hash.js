/* Streaming SHA-256 and BLAKE3 (BLAKE3 ported from the official reference implementation). */
(function (PL) {
  'use strict';

  /* ---------- SHA-256 ---------- */
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const IV = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19];

  function Sha256() { this.h = new Uint32Array(IV); this.buf = new Uint8Array(64); this.bl = 0; this.len = 0; this.w = new Uint32Array(64); }
  Sha256.prototype.block = function (b, p) {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++) w[i] = (b[p + i * 4] << 24) | (b[p + i * 4 + 1] << 16) | (b[p + i * 4 + 2] << 8) | b[p + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  };
  Sha256.prototype.update = function (d) {
    let p = 0;
    this.len += d.length;
    if (this.bl) {
      const n = Math.min(64 - this.bl, d.length);
      this.buf.set(d.subarray(0, n), this.bl); this.bl += n; p = n;
      if (this.bl === 64) { this.block(this.buf, 0); this.bl = 0; }
    }
    for (; p + 64 <= d.length; p += 64) this.block(d, p);
    if (p < d.length) { this.buf.set(d.subarray(p), 0); this.bl = d.length - p; }
  };
  Sha256.prototype.digest = function () {
    const bits = this.len * 8;
    const pad = new Uint8Array(((this.bl < 56) ? 56 : 120) - this.bl + 8);
    pad[0] = 0x80;
    const hi = Math.floor(bits / 4294967296), lo = bits >>> 0;
    const n = pad.length;
    pad[n - 8] = hi >>> 24; pad[n - 7] = hi >>> 16; pad[n - 6] = hi >>> 8; pad[n - 5] = hi;
    pad[n - 4] = lo >>> 24; pad[n - 3] = lo >>> 16; pad[n - 2] = lo >>> 8; pad[n - 1] = lo;
    const keep = this.len; this.update(pad); this.len = keep;
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) { out[i * 4] = this.h[i] >>> 24; out[i * 4 + 1] = this.h[i] >>> 16; out[i * 4 + 2] = this.h[i] >>> 8; out[i * 4 + 3] = this.h[i]; }
    return out;
  };

  /* ---------- BLAKE3 ---------- */
  const CHUNK_START = 1, CHUNK_END = 2, PARENT = 4, ROOT = 8;
  const PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  function g(s, a, b, c, d, x, y) {
    s[a] = (s[a] + s[b] + x) | 0; s[d] = rotr(s[d] ^ s[a], 16);
    s[c] = (s[c] + s[d]) | 0; s[b] = rotr(s[b] ^ s[c], 12);
    s[a] = (s[a] + s[b] + y) | 0; s[d] = rotr(s[d] ^ s[a], 8);
    s[c] = (s[c] + s[d]) | 0; s[b] = rotr(s[b] ^ s[c], 7);
  }
  function compress(cv, m, counter, blen, flags) {
    const s = new Uint32Array(16);
    s.set(cv, 0); s[8] = IV[0]; s[9] = IV[1]; s[10] = IV[2]; s[11] = IV[3];
    s[12] = counter >>> 0; s[13] = Math.floor(counter / 4294967296) >>> 0; s[14] = blen; s[15] = flags;
    let w = Uint32Array.from(m);
    for (let r = 0; r < 7; r++) {
      g(s, 0, 4, 8, 12, w[0], w[1]); g(s, 1, 5, 9, 13, w[2], w[3]); g(s, 2, 6, 10, 14, w[4], w[5]); g(s, 3, 7, 11, 15, w[6], w[7]);
      g(s, 0, 5, 10, 15, w[8], w[9]); g(s, 1, 6, 11, 12, w[10], w[11]); g(s, 2, 7, 8, 13, w[12], w[13]); g(s, 3, 4, 9, 14, w[14], w[15]);
      if (r < 6) { const n = new Uint32Array(16); for (let i = 0; i < 16; i++) n[i] = w[PERM[i]]; w = n; }
    }
    for (let i = 0; i < 8; i++) { s[i] ^= s[i + 8]; s[i + 8] ^= cv[i]; }
    return s;
  }
  function words(b, p, n) {
    const m = new Uint32Array(16);
    for (let i = 0; i < n; i++) m[i >> 2] |= b[p + i] << (8 * (i & 3));
    return m;
  }
  function Chunk(key, counter) { this.cv = Uint32Array.from(key); this.counter = counter; this.block = new Uint8Array(64); this.bl = 0; this.blocks = 0; }
  Chunk.prototype.len = function () { return this.blocks * 64 + this.bl; };
  Chunk.prototype.start = function () { return this.blocks === 0 ? CHUNK_START : 0; };
  Chunk.prototype.update = function (d, p, n) {
    while (n > 0) {
      if (this.bl === 64) {
        this.cv = compress(this.cv, words(this.block, 0, 64), this.counter, 64, this.start()).subarray(0, 8);
        this.blocks++; this.block.fill(0); this.bl = 0;
      }
      const take = Math.min(64 - this.bl, n);
      this.block.set(d.subarray(p, p + take), this.bl); this.bl += take; p += take; n -= take;
    }
  };
  Chunk.prototype.output = function () { return { cv: this.cv, m: words(this.block, 0, this.bl), counter: this.counter, blen: this.bl, flags: this.start() | CHUNK_END }; };
  const cvOf = (o) => compress(o.cv, o.m, o.counter, o.blen, o.flags).subarray(0, 8);
  function parentOut(l, r) { const m = new Uint32Array(16); m.set(l, 0); m.set(r, 8); return { cv: Uint32Array.from(IV), m, counter: 0, blen: 64, flags: PARENT }; }

  function Blake3() { this.chunk = new Chunk(IV, 0); this.stack = []; }
  Blake3.prototype.update = function (d) {
    let p = 0, n = d.length;
    while (n > 0) {
      if (this.chunk.len() === 1024) {
        let cv = cvOf(this.chunk.output());
        let total = this.chunk.counter + 1;
        while ((total & 1) === 0) { cv = cvOf(parentOut(this.stack.pop(), cv)); total = Math.floor(total / 2); }
        this.stack.push(cv);
        this.chunk = new Chunk(IV, this.chunk.counter + 1);
      }
      const take = Math.min(1024 - this.chunk.len(), n);
      this.chunk.update(d, p, take); p += take; n -= take;
    }
  };
  Blake3.prototype.digest = function () {
    let o = this.chunk.output();
    for (let i = this.stack.length - 1; i >= 0; i--) o = parentOut(this.stack[i], cvOf(o));
    const s = compress(o.cv, o.m, 0, o.blen, o.flags | ROOT);
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) { out[i * 4] = s[i]; out[i * 4 + 1] = s[i] >>> 8; out[i * 4 + 2] = s[i] >>> 16; out[i * 4 + 3] = s[i] >>> 24; }
    return out;
  };

  async function hashSource(src, onProgress) {
    const a = new Sha256(), b = new Blake3();
    const CH = 4 * 1048576;
    for (let off = 0; off < src.size; off += CH) {
      const d = await src.read(off, Math.min(CH, src.size - off));
      a.update(d); b.update(d);
      if (onProgress) onProgress(Math.min(off + CH, src.size), src.size);
      await PL.tick();
    }
    return { sha256: PL.hex(a.digest()), blake3: PL.hex(b.digest()) };
  }

  PL.Sha256 = Sha256;
  PL.Blake3 = Blake3;
  PL.hashSource = hashSource;
})(globalThis.PL = globalThis.PL || {});
