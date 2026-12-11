/* Byte reading helpers + byte sources (File / memory). */
(function (PL) {
  'use strict';
  const utf8 = new TextDecoder('utf-8');
  const utf8Strict = new TextDecoder('utf-8', { fatal: true });

  class Reader {
    constructor(u8, littleEndian, pos) {
      this.u8 = u8;
      this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      this.le = !!littleEndian;
      this.pos = pos || 0;
    }
    get length() { return this.u8.length; }
    need(n) {
      if (n < 0 || this.pos + n > this.u8.length) {
        throw new RangeError('قراءة بعد نهاية البيانات (' + this.pos + '+' + n + ' > ' + this.u8.length + ')');
      }
    }
    u8_() { this.need(1); return this.u8[this.pos++]; }
    i8() { this.need(1); return this.dv.getInt8(this.pos++); }
    bool() { return this.u8_() !== 0; }
    u16() { this.need(2); const v = this.dv.getUint16(this.pos, this.le); this.pos += 2; return v; }
    i16() { this.need(2); const v = this.dv.getInt16(this.pos, this.le); this.pos += 2; return v; }
    u32() { this.need(4); const v = this.dv.getUint32(this.pos, this.le); this.pos += 4; return v; }
    i32() { this.need(4); const v = this.dv.getInt32(this.pos, this.le); this.pos += 4; return v; }
    i64() { this.need(8); const v = this.dv.getBigInt64(this.pos, this.le); this.pos += 8; return v; }
    u64() { this.need(8); const v = this.dv.getBigUint64(this.pos, this.le); this.pos += 8; return v; }
    f32() { this.need(4); const v = this.dv.getFloat32(this.pos, this.le); this.pos += 4; return v; }
    f64() { this.need(8); const v = this.dv.getFloat64(this.pos, this.le); this.pos += 8; return v; }
    bytes(n) { this.need(n); const v = this.u8.subarray(this.pos, this.pos + n); this.pos += n; return v; }
    skip(n) { this.need(n); this.pos += n; }
    align(n) { const r = this.pos % n; if (r) this.pos += n - r; }
    cstr() {
      let e = this.pos;
      while (e < this.u8.length && this.u8[e] !== 0) e++;
      if (e >= this.u8.length) throw new RangeError('نص بدون نهاية');
      const s = utf8.decode(this.u8.subarray(this.pos, e));
      this.pos = e + 1;
      return s;
    }
    /* Unity aligned string: int32 length + UTF-8 bytes, aligned to 4 */
    astr() {
      const n = this.i32();
      if (n < 0 || n > this.u8.length - this.pos) throw new RangeError('طول نص غير صالح ' + n);
      const s = utf8.decode(this.bytes(n));
      this.align(4);
      return s;
    }
  }

  function decodeUtf8(u8, strict) {
    if (!strict) return utf8.decode(u8);
    try { return utf8Strict.decode(u8); } catch (e) { return null; }
  }

  /* A byte source exposes size + async read(offset, length) -> Uint8Array */
  function memSource(u8, name) {
    return {
      name: name || 'memory', size: u8.length,
      read: async (off, len) => u8.subarray(off, Math.min(off + len, u8.length)),
    };
  }
  function fileSource(file) {
    return {
      name: file.name, size: file.size, file,
      read: async (off, len) => new Uint8Array(await file.slice(off, Math.min(off + len, file.size)).arrayBuffer()),
    };
  }

  function hex(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, '0'); return s; }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  PL.Reader = Reader;
  PL.decodeUtf8 = decodeUtf8;
  PL.memSource = memSource;
  PL.fileSource = fileSource;
  PL.hex = hex;
  PL.fmtBytes = fmtBytes;
  PL.tick = tick;
})(globalThis.PL = globalThis.PL || {});
