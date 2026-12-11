/* Unity file reader: UnityFS bundles, SerializedFiles, TypeTrees, and the objects that matter
   for localization (fonts, TextMeshPro font assets, string tables, text assets).
   Layouts follow UnityPy (BundleFile.read_fs, SerializedFile, TypeTreeHelper.read_value). */
(function (PL) {
  'use strict';
  const { Reader } = PL;
  const DATA = PL.DATA;

  const CLASS = { 1: 'GameObject', 4: 'Transform', 21: 'Material', 28: 'Texture2D', 43: 'Mesh', 48: 'Shader', 49: 'TextAsset', 74: 'AnimationClip', 83: 'AudioClip', 114: 'MonoBehaviour', 115: 'MonoScript', 128: 'Font', 142: 'AssetBundle', 150: 'PreloadData', 213: 'Sprite', 687078895: 'SpriteAtlas' };
  const PLATFORM = { 2: 'macOS', 5: 'Windows', 9: 'iOS', 13: 'Android', 19: 'Windows 64', 20: 'WebGL', 21: 'UWP', 24: 'Linux 64', 31: 'PS4', 33: 'Xbox One', 37: 'tvOS', 38: 'Switch', 42: 'Xbox Series', 43: 'Xbox One (GDK)', 44: 'PS5' };
  const className = (id) => CLASS[id] || ('Class ' + id);
  const platformName = (id) => PLATFORM[id] || ('منصة ' + id);

  const u32be = (u, p) => ((u[p] << 24) >>> 0) + (u[p + 1] << 16) + (u[p + 2] << 8) + u[p + 3];
  const align = (p, n) => (p % n ? p + n - (p % n) : p);

  function parseRevision(s) {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(s || '');
    return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
  }
  function verLess(a, b) { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] < b[i]; } return false; }

  /* ---------- sniffing ---------- */
  function looksSerialized(h, size) {
    if (h.length < 48) return false;
    const ver = u32be(h, 8);
    if (ver < 9 || ver > 40) return false;
    if (ver >= 22) {
      const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
      const fs = Number(dv.getBigInt64(24, false)), doff = Number(dv.getBigInt64(32, false));
      return fs === size && doff > 0 && doff <= size;
    }
    const fs = u32be(h, 4), doff = u32be(h, 12), meta = u32be(h, 0);
    return fs === size && doff <= size && meta > 0 && meta < size;
  }
  function sniff(h, size) {
    const a = String.fromCharCode.apply(null, h.subarray(0, 12));
    if (a.startsWith('UnityFS')) return 'unityfs';
    if (a.startsWith('UnityWeb') || a.startsWith('UnityRaw') || a.startsWith('UnityArchive')) return 'unity-old';
    if (h[0] === 0x1f && h[1] === 0x8b) return 'gzip';
    const tag = h.length >= 4 ? u32be(h, 0) : 0;
    if (tag === 0x00010000 || tag === 0x4F54544F || tag === 0x74727565 || tag === 0x74746366) return 'font';
    if (tag === 0x774F4646 || tag === 0x774F4632) return 'woff';
    if (looksSerialized(h, size)) return 'serialized';
    let ctrl = 0;
    const n = Math.min(h.length, 2048);
    for (let i = 0; i < n; i++) { const c = h[i]; if (c < 9 || (c > 13 && c < 32)) ctrl++; }
    if (n && ctrl / n < 0.02) return 'text';
    return 'unknown';
  }

  /* ---------- UnityFS bundle ---------- */
  async function openBundle(src) {
    const head = await src.read(0, Math.min(src.size, 1024));
    const r = new Reader(head, false);
    const b = { kind: 'bundle', src, name: src.name, size: src.size };
    b.signature = r.cstr();
    if (b.signature !== 'UnityFS') throw new Error('صيغة حزمة غير مدعومة: ' + b.signature);
    b.version = r.u32();
    b.unityVersion = r.cstr();
    b.unityRevision = r.cstr();
    b.declaredSize = Number(r.i64());
    const cbi = r.u32(), ubi = r.u32();
    b.flags = r.u32();
    const rev = parseRevision(b.unityRevision);
    /* modern builds write the placeholder 5.x.x / 0.0.0 in the bundle header: the real version is only in the serialized file */
    const newFlags = rev[0] === 0 || !(rev[0] < 2020 || (rev[0] === 2020 && verLess(rev, [2020, 3, 34])) ||
      (rev[0] === 2021 && verLess(rev, [2021, 3, 2])) || (rev[0] === 2022 && verLess(rev, [2022, 1, 1])));
    if (newFlags ? (b.flags & 0x1400) : (b.flags & 0x200)) throw new Error('الحزمة مشفّرة (UnityCN)، ما أقدر أقرأها');
    let pos = r.pos;
    if (b.version >= 7 || (rev[0] === 2019 && !verLess(rev, [2019, 4, 15]))) pos = align(pos, 16);
    const start = pos;
    b.atEnd = !!(b.flags & 0x80);
    b.compression = b.flags & 0x3f;
    let raw;
    if (b.atEnd) raw = await src.read(src.size - cbi, cbi);
    else { raw = await src.read(pos, cbi); pos += cbi; }
    const bi = PL.decompressUnity(raw, ubi, b.compression);
    const br = new Reader(bi, false);
    br.skip(16);
    const nb = br.i32();
    if (nb < 0 || nb > 1e6) throw new Error('عدد كتل غير منطقي');
    b.blocks = [];
    for (let i = 0; i < nb; i++) b.blocks.push({ usize: br.u32(), csize: br.u32(), flags: br.u16() });
    const nn = br.i32();
    b.nodes = [];
    for (let i = 0; i < nn; i++) b.nodes.push({ offset: Number(br.i64()), size: Number(br.i64()), flags: br.u32(), path: br.cstr() });
    if (b.atEnd) pos = start;
    b.padded = newFlags && !!(b.flags & 0x200);
    if (b.padded) pos = align(pos, 16);
    b.dataStart = pos;
    let c = pos, u = 0;
    for (const bl of b.blocks) { bl.cOff = c; bl.uOff = u; c += bl.csize; u += bl.usize; }
    b.totalU = u;
    b.dataEnd = c;
    b.blockTypes = [...new Set(b.blocks.map((x) => x.flags & 0x3f))].sort();
    b.reader = bundleData(b);
    return b;
  }

  function bundleData(b) {
    const cache = new Map();
    let held = 0;
    const LIMIT = 96 * 1048576;
    async function block(i) {
      let d = cache.get(i);
      if (d) { cache.delete(i); cache.set(i, d); return d; }
      const bl = b.blocks[i];
      const raw = await b.src.read(bl.cOff, bl.csize);
      d = PL.decompressUnity(raw, bl.usize, bl.flags & 0x3f);
      cache.set(i, d); held += d.length;
      while (held > LIMIT && cache.size > 1) { const k = cache.keys().next().value; held -= cache.get(k).length; cache.delete(k); }
      return d;
    }
    function find(off) {
      let lo = 0, hi = b.blocks.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (b.blocks[mid].uOff <= off) lo = mid; else hi = mid - 1; }
      return lo;
    }
    async function read(off, len) {
      let i = find(off);
      const bl = b.blocks[i];
      if (off >= bl.uOff && off + len <= bl.uOff + bl.usize) { const d = await block(i); return d.subarray(off - bl.uOff, off - bl.uOff + len); }
      const out = new Uint8Array(len);
      let o = 0;
      while (o < len && i < b.blocks.length) {
        const x = b.blocks[i], d = await block(i);
        const s = off + o - x.uOff, n = Math.min(x.usize - s, len - o);
        out.set(d.subarray(s, s + n), o); o += n; i++;
      }
      if (o < len) throw new RangeError('قراءة بعد نهاية الحزمة');
      return out;
    }
    return { read };
  }
  function nodeSource(b, node) {
    return {
      name: node.path, size: node.size, bundle: b,
      read: (off, len) => b.reader.read(node.offset + off, Math.max(0, Math.min(len, node.size - off))),
    };
  }

  /* ---------- SerializedFile ---------- */
  function readBlob(m, v) {
    if (v >= 23) { m.skip(4); m.i32(); }
    const n = m.i32(), sb = m.i32();
    if (n < 0 || n > 200000 || sb < 0) throw new Error('شجرة أنواع تالفة');
    const ns = v >= 19 ? 32 : 24;
    const raw = m.bytes(n * ns), strs = m.bytes(sb);
    const nr = new Reader(raw, m.le);
    const str = (o) => {
      if (o & 0x80000000) { const k = o & 0x7fffffff; return DATA.common[k] !== undefined ? DATA.common[k] : String(k); }
      let e = o; while (e < strs.length && strs[e]) e++;
      return PL.decodeUtf8(strs.subarray(o, e));
    };
    const nodes = [];
    for (let i = 0; i < n; i++) {
      nr.pos = i * ns;
      nr.u16();
      const level = nr.u8_(), tflags = nr.u8_();
      const to = nr.u32(), no = nr.u32(), byteSize = nr.i32();
      nr.i32();
      const meta = nr.i32();
      nodes.push({ level, type: str(to), name: str(no), byteSize, meta, isArray: tflags & 1 });
    }
    return nodes;
  }
  function readOldTree(m, v) {
    const nodes = [];
    (function rec(level) {
      const type = m.cstr(), name = m.cstr(), byteSize = m.i32();
      if (v === 2) m.i32();
      if (v !== 3) m.i32();
      const isArray = m.i32(); m.i32();
      const meta = v !== 3 ? m.i32() : 0;
      nodes.push({ level, type, name, byteSize, meta, isArray });
      const cc = m.i32();
      for (let i = 0; i < cc; i++) rec(level + 1);
    })(0);
    return nodes;
  }
  function buildTree(nodes) {
    const root = Object.assign({ children: [] }, nodes[0]);
    const stack = [root];
    for (let i = 1; i < nodes.length; i++) {
      const nd = Object.assign({ children: [] }, nodes[i]);
      while (stack.length > 1 && stack[stack.length - 1].level >= nd.level) stack.pop();
      stack[stack.length - 1].children.push(nd);
      stack.push(nd);
    }
    return root;
  }
  function readType(m, sf, isRef) {
    const v = sf.version;
    const t = { classId: m.i32(), scriptIndex: -1 };
    if (v >= 16) t.stripped = m.bool();
    if (v >= 17) t.scriptIndex = m.i16();
    if (v >= 13) {
      if ((isRef && t.scriptIndex >= 0) || (v < 16 && t.classId < 0) || (v >= 16 && t.classId === 114)) t.scriptId = PL.hex(m.bytes(16));
      t.hash = PL.hex(m.bytes(16));
    }
    if (sf.typeTree) {
      let size = -1;
      if (v >= 23) { m.skip(16); size = m.i32(); }
      if (v >= 12 || v === 10) { if (v < 23 || size) t.nodes = readBlob(m, v); }
      else t.nodes = readOldTree(m, v);
      if (v >= 21) {
        if (isRef) { t.refClass = m.cstr(); m.cstr(); m.cstr(); }
        else { const n = m.i32(); m.skip(4 * n); }
      }
    }
    if (t.nodes && t.nodes.length) t.tree = buildTree(t.nodes);
    return t;
  }

  async function openSerialized(src) {
    const head = await src.read(0, Math.min(src.size, 64));
    const h = new Reader(head, false);
    const sf = { kind: 'serialized', src, name: src.name, size: src.size };
    let metaSize = h.u32(), fileSize = h.u32();
    sf.version = h.u32();
    let dataOffset = h.u32();
    if (sf.version < 9) throw new Error('صيغة SerializedFile قديمة جدًا (' + sf.version + ')');
    sf.bigEndian = h.u8_() !== 0; h.skip(3);
    let hs = 20;
    if (sf.version >= 22) { metaSize = h.u32(); fileSize = Number(h.i64()); dataOffset = Number(h.i64()); h.skip(8); hs = 48; }
    sf.dataOffset = dataOffset; sf.fileSize = fileSize; sf.metaSize = metaSize;
    const m = new Reader(await src.read(hs, metaSize), !sf.bigEndian);
    sf.unityVersion = m.cstr();
    sf.platform = m.i32();
    sf.typeTree = sf.version >= 13 ? m.bool() : true;
    const tc = m.i32();
    sf.types = [];
    for (let i = 0; i < tc; i++) sf.types.push(readType(m, sf, false));
    let bigId = 0;
    if (sf.version >= 7 && sf.version < 14) bigId = m.i32();
    const oc = m.i32();
    if (oc < 0 || oc > 5e6) throw new Error('عدد كائنات غير منطقي');
    sf.objects = new Array(oc);
    for (let i = 0; i < oc; i++) {
      let pathId;
      if (bigId) pathId = m.i64();
      else if (sf.version < 14) pathId = BigInt(m.i32());
      else { m.align(4); pathId = m.i64(); }
      const byteStart = sf.version >= 22 ? Number(m.i64()) : m.u32();
      const byteSize = m.u32();
      const typeId = m.i32();
      let classId, type;
      if (sf.version < 16) { classId = m.u16(); type = sf.types.find((t) => t.classId === typeId) || null; }
      else { type = sf.types[typeId] || null; classId = type ? type.classId : -1; }
      if (sf.version < 11) m.skip(2);
      if (sf.version >= 11 && sf.version < 17) m.skip(2);
      if (sf.version === 15 || sf.version === 16) m.skip(1);
      sf.objects[i] = { pathId, byteStart, byteSize, classId, type };
    }
    sf.scripts = [];
    if (sf.version >= 11) {
      const n = m.i32();
      for (let i = 0; i < n; i++) {
        const fi = m.i32();
        let id;
        if (sf.version < 14) id = BigInt(m.i32()); else { m.align(4); id = m.i64(); }
        sf.scripts.push({ fileIndex: fi, pathId: id });
      }
    }
    sf.externals = [];
    const ec = m.i32();
    for (let i = 0; i < ec; i++) {
      if (sf.version >= 6) m.cstr();
      if (sf.version >= 5) { m.skip(16); m.i32(); }
      sf.externals.push(m.cstr());
    }
    sf.classCounts = {};
    for (const o of sf.objects) sf.classCounts[o.classId] = (sf.classCounts[o.classId] || 0) + 1;
    return sf;
  }

  /* ---------- TypeTree value reader ---------- */
  const PRIM = {
    SInt8: (r) => r.i8(), UInt8: (r) => r.u8_(), char: (r) => r.u8_(), bool: (r) => r.bool(),
    short: (r) => r.i16(), SInt16: (r) => r.i16(), 'unsigned short': (r) => r.u16(), UInt16: (r) => r.u16(),
    int: (r) => r.i32(), SInt32: (r) => r.i32(), 'unsigned int': (r) => r.u32(), UInt32: (r) => r.u32(), 'Type*': (r) => r.u32(),
    'long long': (r) => r.i64(), SInt64: (r) => r.i64(), 'unsigned long long': (r) => r.u64(), UInt64: (r) => r.u64(), FileSize: (r) => r.u64(),
    float: (r) => r.f32(), double: (r) => r.f64(),
  };
  const BYTEISH = { UInt8: 1, char: 1, SInt8: 1 };
  function readValue(node, r, ctx) {
    let al = (node.meta & 0x4000) !== 0;
    let v;
    const p = PRIM[node.type];
    if (p) v = p(r);
    else if (node.type === 'string') {
      const n = r.i32();
      if (n < 0 || n > r.length - r.pos) throw new RangeError('طول نص غير صالح');
      const raw = r.bytes(n);
      v = PL.decodeUtf8(raw, true);
      if (v === null) v = raw.slice();
      r.align(4);
    } else if (node.type === 'TypelessData') {
      const n = r.i32(); v = r.bytes(n).slice();
    } else if (node.type === 'pair') {
      v = [readValue(node.children[0], r, ctx), readValue(node.children[1], r, ctx)];
    } else if (node.children.length && node.children[0].type === 'Array') {
      const arr = node.children[0];
      if (arr.meta & 0x4000) al = true;
      const n = r.i32();
      if (n < 0 || n > 50000000) throw new RangeError('طول مصفوفة غير صالح ' + n);
      const sub = arr.children[1];
      if (BYTEISH[sub.type] && !sub.children.length) v = r.bytes(n).slice();
      else { v = new Array(n); for (let i = 0; i < n; i++) v[i] = readValue(sub, r, ctx); }
    } else {
      v = {};
      for (const ch of node.children) {
        if (ch.type === 'ManagedReferencesRegistry') { ctx.stopped = true; break; }
        v[ch.name] = readValue(ch, r, ctx);
        if (ctx.stopped) break;
      }
    }
    if (al) r.align(4);
    return v;
  }

  async function objectBytes(sf, o) { return sf.src.read(sf.dataOffset + o.byteStart, o.byteSize); }

  function treeFor(o, registry) {
    if (o.type && o.type.tree) return o.type.tree;
    if (o.type && registry && o.type.hash) return registry.get(o.classId + ':' + o.type.hash) || null;
    return null;
  }
  function registerTypes(sf, registry) {
    for (const t of sf.types) if (t.tree && t.hash) registry.set(t.classId + ':' + t.hash, t.tree);
  }
  function readTree(sf, o, bytes, tree) {
    const ctx = { stopped: false };
    const r = new Reader(bytes, !sf.bigEndian);
    return readValue(tree, r, ctx);
  }

  /* ---------- heuristics for objects without a TypeTree ---------- */
  function mbHeader(sf, bytes) {
    const r = new Reader(bytes, !sf.bigEndian);
    r.i32(); if (sf.version >= 14) r.i64(); else r.i32();
    r.u8_(); r.align(4);
    const fileId = r.i32();
    const pathId = sf.version >= 14 ? r.i64() : BigInt(r.i32());
    const name = r.astr();
    return { name, script: { fileId, pathId }, body: r.pos };
  }
  function findSfnt(u8, start) {
    for (const step of [4, 1]) {
      for (let p = Math.max(start + 4, 4); p + 12 <= u8.length; p += step) {
        const tag = u32be(u8, p);
        if (tag !== 0x00010000 && tag !== 0x4F54544F && tag !== 0x74727565 && tag !== 0x74746366) continue;
        const len = u8[p - 4] | (u8[p - 3] << 8) | (u8[p - 2] << 16) | (u8[p - 1] << 24);
        if (len < 64 || p + len > u8.length) continue;
        const nt = (u8[p + 4] << 8) | u8[p + 5];
        if (tag !== 0x74746366 && (nt < 4 || nt > 64)) continue;
        return u8.subarray(p, p + len);
      }
    }
    return null;
  }
  /* TextMeshPro character table: vector<TMP_Character{int type=1, uint unicode, uint glyph, float scale}> */
  function scanTmpChars(u8, start) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let best = null, bestEnd = start;
    const okEntry = (q) => dv.getInt32(q, true) === 1 && dv.getUint32(q + 4, true) <= 0x10FFFF && dv.getUint32(q + 8, true) < 2000000 && dv.getFloat32(q + 12, true) > 0.01 && dv.getFloat32(q + 12, true) < 100;
    for (let p = align(start, 4); p + 4 + 64 <= u8.length; p += 4) {
      const n = dv.getInt32(p, true);
      if (n < 4 || n > 200000 || p + 4 + n * 16 > u8.length) continue;
      let ok = true;
      for (let k = 0; k < 4 && ok; k++) ok = okEntry(p + 4 + k * 16);
      if (!ok) continue;
      let good = 0;
      const set = new Set();
      for (let k = 0; k < n; k++) { const q = p + 4 + k * 16; if (okEntry(q)) { good++; set.add(dv.getUint32(q + 4, true)); } }
      if (good / n >= 0.98 && (!best || set.size > best.size)) { best = set; bestEnd = p + 4 + n * 16; }
      if (good / n >= 0.98) p += n * 16;
    }
    if (best) return { unicodes: best, method: 'heuristic-char-table', end: bestEnd };
    /* older TMP: vector<TMP_Glyph{int id, float x,y,w,h,xOff,yOff,xAdv,scale}> (36 bytes) */
    for (let p = align(start, 4); p + 4 + 36 * 4 <= u8.length; p += 4) {
      const n = dv.getInt32(p, true);
      if (n < 4 || n > 100000 || p + 4 + n * 36 > u8.length) continue;
      let good = 0;
      const set = new Set();
      for (let k = 0; k < n; k++) {
        const q = p + 4 + k * 36, id = dv.getInt32(q, true), w = dv.getFloat32(q + 12, true), hh = dv.getFloat32(q + 16, true), sc = dv.getFloat32(q + 32, true);
        if (id >= 0 && id <= 0x10FFFF && w >= 0 && w < 8192 && hh >= 0 && hh < 8192 && sc > 0.01 && sc < 100) { good++; set.add(id); }
      }
      if (good / n >= 0.98 && set.size >= 4) return { unicodes: set, method: 'heuristic-glyph-list', end: p + 4 + n * 36 };
    }
    return null;
  }
  /* first PPtr {fileId 0, pathId of a Font in this file} after the header: a TMP asset's source font */
  function findFontRef(u8, start, ids) {
    if (!ids || !ids.size) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const end = Math.min(u8.length - 12, start + 16384);
    for (let p = align(start, 4); p <= end; p += 4) {
      if (dv.getInt32(p, true) !== 0) continue;
      const id = dv.getBigInt64(p + 4, true).toString();
      if (id !== '0' && ids.has(id)) return { fileId: 0, pathId: BigInt(id), pos: p };
    }
    return null;
  }
  /* TMP_FontAsset without a TypeTree. Field order (TMP 1.1.0 / ugui 2.0): ... m_SourceFontFile (PPtr<Font>),
     m_SourceFontFilePath (string), m_AtlasPopulationMode (int: 0 static, 1 dynamic, 2 dynamic OS),
     InternalDynamicOS (bool), m_GlyphTable ... m_CharacterTable ... m_FallbackFontAssetTable (PPtr list). */
  function tmpHeuristic(u8, start, fontIds, mbIds, selfId) {
    const chars = scanTmpChars(u8, start);
    const src = findFontRef(u8, start, fontIds);
    let mode = null;
    if (src) {
      try {
        const r = new Reader(u8, true, src.pos + 12);
        const n = r.i32();
        if (n >= 0 && n < 1024) {
          r.skip(n); r.align(4);
          const m = r.i32(), b = r.u8_(), pad = r.u8_() | r.u8_() | r.u8_(), g = r.i32();
          if (m >= 0 && m <= 2 && b <= 1 && !pad && g >= 0 && g < 500000) mode = m;
        }
      } catch (e) { mode = null; }
    }
    const fallbacks = [];
    if (mbIds && mbIds.size) {
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const from = align(chars ? chars.end : start + 64, 4);
      const seen = new Set();
      for (let p = from; p + 12 <= u8.length; p += 4) {
        if (dv.getInt32(p, true) !== 0) continue;
        const id = dv.getBigInt64(p + 4, true).toString();
        if (id !== '0' && id !== selfId && mbIds.has(id) && !seen.has(id)) { seen.add(id); fallbacks.push({ fileId: 0, pathId: BigInt(id) }); }
      }
    }
    return { unicodes: chars ? chars.unicodes : new Set(), method: chars ? chars.method : 'heuristic-none', found: !!chars, source: src ? { fileId: 0, pathId: src.pathId } : null, mode, fallbacks };
  }
  const AR = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
  function scanArabicStrings(u8, start, limit) {
    const out = [];
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (let p = align(start, 4); p + 8 <= u8.length && out.length < limit; p += 4) {
      const n = dv.getInt32(p, true);
      if (n < 2 || n > 200000 || p + 4 + n > u8.length) continue;
      const b0 = u8[p + 4];
      if (b0 !== 0xD8 && b0 !== 0xD9 && b0 !== 0xDA && b0 !== 0xDB && b0 !== 0xEF && (b0 < 0x20 || b0 > 0x7e)) continue;
      const s = PL.decodeUtf8(u8.subarray(p + 4, p + 4 + n), true);
      if (s === null || !AR.test(s)) continue;
      out.push(s);
      p = align(p + 4 + n, 4) - 4;
    }
    return out;
  }

  /* ---------- extraction ---------- */
  function pptr(v) { return v && typeof v === 'object' && 'm_PathID' in v ? { fileId: v.m_FileID, pathId: BigInt(v.m_PathID) } : null; }
  function collectArabic(v, path, out, depth) {
    if (out.length > 5000 || depth > 12) return;
    if (typeof v === 'string') { if (AR.test(v)) out.push({ field: path, text: v }); }
    else if (Array.isArray(v)) { for (let i = 0; i < v.length && i < 100000; i++) collectArabic(v[i], path + '[' + i + ']', out, depth + 1); }
    else if (v && typeof v === 'object' && !(v instanceof Uint8Array)) { for (const k in v) collectArabic(v[k], path ? path + '.' + k : k, out, depth + 1); }
  }

  async function scan(sf, registry, progress, opts) {
    const res = { fonts: [], tmpFonts: [], stringTables: [], sharedTables: [], locales: [], i2: [], textAssets: [], arabicStrings: [], errors: [] };
    const want = sf.objects.filter((o) => o.classId === 128 || o.classId === 114 || o.classId === 49);
    const fontIds = new Set(sf.objects.filter((o) => o.classId === 128).map((o) => o.pathId.toString()));
    const mbIds = new Set(sf.objects.filter((o) => o.classId === 114).map((o) => o.pathId.toString()));
    let done = 0;
    for (const o of want) {
      if (progress && (++done % 50 === 0)) { progress(done, want.length); await PL.tick(); }
      if (o.byteSize > 64 * 1048576) continue;
      let bytes;
      try { bytes = await objectBytes(sf, o); } catch (e) { res.errors.push('قراءة الكائن ' + o.pathId + ': ' + e.message); continue; }
      const tree = treeFor(o, registry);
      let t = null;
      if (tree) { try { t = readTree(sf, o, bytes, tree); } catch (e) { t = null; } }
      const pid = o.pathId.toString();
      if (o.classId === 128) {
        let name = t && t.m_Name, data = t && t.m_FontData instanceof Uint8Array ? t.m_FontData : null;
        if (!name) { try { name = new Reader(bytes, !sf.bigEndian).astr(); } catch (e) { name = 'Font ' + pid; } }
        if (!data || data.length < 12) data = findSfnt(bytes, 0);
        res.fonts.push({ name, pathId: pid, ttf: data ? data.slice() : null, file: sf.name });
      } else if (o.classId === 49) {
        let name = t && t.m_Name, script = t ? t.m_Script : null;
        if (!t) {
          try { const r = new Reader(bytes, !sf.bigEndian); name = r.astr(); const n = r.i32(); script = r.bytes(n).slice(); } catch (e) { script = null; }
        }
        let text = typeof script === 'string' ? script : null, raw = script instanceof Uint8Array ? script : null;
        if (raw) text = PL.decodeText ? PL.decodeText(raw) : PL.decodeUtf8(raw, true);
        res.textAssets.push({ name: name || ('TextAsset ' + pid), pathId: pid, text, size: o.byteSize, file: sf.name });
      } else {
        let name = t && t.m_Name, hdr = null;
        if (!t) { try { hdr = mbHeader(sf, bytes); name = hdr.name; } catch (e) { hdr = null; } }
        name = name || ('MonoBehaviour ' + pid);
        if (t) {
          if (t.m_CharacterTable || t.m_glyphInfoList) {
            const list = t.m_CharacterTable || t.m_glyphInfoList;
            const set = new Set();
            for (const c of list) set.add(c.m_Unicode !== undefined ? c.m_Unicode : c.id);
            const fb = (t.m_FallbackFontAssetTable || t.fallbackFontAssets || []).map(pptr).filter(Boolean);
            res.tmpFonts.push({
              name, pathId: pid, file: sf.name, unicodes: set, method: 'typetree',
              mode: t.m_AtlasPopulationMode !== undefined ? t.m_AtlasPopulationMode : null,
              source: pptr(t.m_SourceFontFile), fallbacks: fb,
              family: (t.m_FaceInfo && t.m_FaceInfo.m_FamilyName) || (t.m_fontInfo && t.m_fontInfo.Name) || '',
              multiAtlas: t.m_IsMultiAtlasTexturesEnabled,
              atlasRefs: (t.m_AtlasTextures || (t.atlas ? [t.atlas] : [])).map(pptr).filter(Boolean),
              rects: glyphRects(t),
              materialRef: pptr(t.m_Material || t.material),
              atlasWidth: t.m_AtlasWidth ?? t.m_fontInfo?.AtlasWidth,
              atlasHeight: t.m_AtlasHeight ?? t.m_fontInfo?.AtlasHeight,
            });
          } else if (t.m_TableData && t.m_LocaleId) {
            res.stringTables.push({ name, pathId: pid, file: sf.name, locale: t.m_LocaleId.m_Code || '', shared: pptr(t.m_SharedData), entries: t.m_TableData.map((e) => ({ id: String(e.m_Id), text: typeof e.m_Localized === 'string' ? e.m_Localized : '' })) });
          } else if (t.m_Entries && t.m_TableCollectionName !== undefined) {
            const keys = new Map();
            for (const e of t.m_Entries) keys.set(String(e.m_Id), e.m_Key);
            res.sharedTables.push({ name, pathId: pid, file: sf.name, collection: t.m_TableCollectionName, keys });
          } else if (t.m_Identifier && t.m_Identifier.m_Code !== undefined && (t.m_LocaleName !== undefined || t.m_SortOrder !== undefined)) {
            res.locales.push({ name, pathId: pid, file: sf.name, code: t.m_Identifier.m_Code, localeName: t.m_LocaleName || name });
          } else {
            const src = t.mSource && t.mSource.mTerms ? t.mSource : (t.mTerms && t.mLanguages ? t : null);
            if (src) {
              res.i2.push({ name, pathId: pid, file: sf.name, languages: (src.mLanguages || []).map((l) => ({ name: l.Name, code: l.Code })), terms: (src.mTerms || []).map((x) => ({ term: x.Term, values: x.Languages || [] })) });
            } else {
              const hits = [];
              collectArabic(t, '', hits, 0);
              for (const h of hits) res.arabicStrings.push({ obj: name, pathId: pid, file: sf.name, field: h.field, text: h.text });
            }
          }
        } else if (hdr) {
          const tmp = /SDF|TMP|Font/i.test(name) ? tmpHeuristic(bytes, hdr.body, fontIds, mbIds, pid) : null;
          if (tmp && (tmp.found || tmp.source)) res.tmpFonts.push({ name, pathId: pid, file: sf.name, unicodes: tmp.unicodes, method: tmp.method, mode: tmp.mode, source: tmp.source, fallbacks: tmp.fallbacks, family: '' });
          else {
            for (const s of scanArabicStrings(bytes, hdr.body, 20000)) res.arabicStrings.push({ obj: name, pathId: pid, file: sf.name, field: '(بدون TypeTree)', text: s });
          }
        }
      }
    }
    await readAtlases(sf, registry, res, opts);
    const tmpIds = new Set(res.tmpFonts.map((t) => t.pathId));
    for (const t of res.tmpFonts) if (t.method !== 'typetree') t.fallbacks = t.fallbacks.filter((f) => tmpIds.has(f.pathId.toString()));
    return res;
  }

  /* glyph rectangles of a TMP asset, in texture rows (row 0 = bottom) */
  function glyphRects(t) {
    const out = [];
    if (Array.isArray(t.m_GlyphTable)) {
      for (const g of t.m_GlyphTable) { const r = g.m_GlyphRect; if (r && r.m_Width > 0 && r.m_Height > 0) out.push({ x: r.m_X, y: r.m_Y, w: r.m_Width, h: r.m_Height }); if (out.length >= 4000) break; }
    } else if (Array.isArray(t.m_glyphInfoList)) {
      const H = (t.m_fontInfo && t.m_fontInfo.AtlasHeight) || 0;
      for (const g of t.m_glyphInfoList) { if (g.width > 0 && g.height > 0) out.push({ x: Math.round(g.x), y: H ? Math.round(H - g.y - g.height) : Math.round(g.y), w: Math.round(g.width), h: Math.round(g.height) }); if (out.length >= 4000) break; }
    }
    return out;
  }

  /* where a texture's streamed data lives: a .resS node of the same bundle, or a loose file the loader knows */
  function streamSource(sf, path, opts) {
    const bn = String(path || '').split('/').pop();
    if (!bn) return null;
    const b = sf.src && sf.src.bundle;
    if (b) { const node = b.nodes.find((n) => n.path === bn || n.path.split('/').pop() === bn); if (node) return nodeSource(b, node); }
    return opts && opts.stream ? opts.stream(bn) : null;
  }

  /* read the Texture2D atlases the TMP assets point to (same file only), with their pixels when Alpha8 */
  async function readAtlases(sf, registry, res, opts) {
    res.textures = res.textures || [];
    const want = new Set();
    for (const t of res.tmpFonts) for (const a of t.atlasRefs || []) if (a.fileId === 0) want.add(a.pathId.toString());
    if (!want.size) return;
    for (const o of sf.objects) {
      const pid = o.pathId.toString();
      if (o.classId !== 28 || !want.has(pid)) continue;
      const tree = treeFor(o, registry);
      if (!tree || o.byteSize > 80 * 1048576) continue;
      let t;
      try { t = readTree(sf, o, await objectBytes(sf, o), tree); } catch (e) { res.errors.push('قراءة الأطلس ' + pid + ': ' + e.message); continue; }
      const img = t['image data'] instanceof Uint8Array ? t['image data'] : new Uint8Array(0);
      const sd = t.m_StreamData;
      const info = {
        name: t.m_Name || ('Texture2D ' + pid), pathId: pid, file: sf.name,
        w: t.m_Width, h: t.m_Height, format: t.m_TextureFormat, mips: t.m_MipCount,
        pre: t.m_IsPreProcessed === undefined ? null : !!t.m_IsPreProcessed,
        readable: t.m_IsReadable === undefined ? null : !!t.m_IsReadable,
        inline: img.length, stream: sd && Number(sd.size) ? { offset: Number(sd.offset), size: Number(sd.size), path: sd.path || '' } : null,
        pixels: null, error: null,
      };
      if (info.format === 1 && info.w > 0 && info.h > 0) {
        const need = info.w * info.h;
        try {
          if (img.length >= need) info.pixels = img.subarray(0, need);
          else if (info.stream) {
            const src = streamSource(sf, info.stream.path, opts);
            if (!src) info.error = 'ملف البيانات ' + info.stream.path.split('/').pop() + ' مو مرفوع';
            else if (info.stream.offset + need > src.size) info.error = 'موضع البيانات برا حدود ' + src.name;
            else info.pixels = (await src.read(info.stream.offset, need)).slice();
          } else info.error = 'الأطلس بدون بيانات';
        } catch (e) { info.error = e.message; }
      }
      res.textures.push(info);
    }
    const materialIds = new Set(res.tmpFonts.filter((t) => t.materialRef?.fileId === 0)
      .map((t) => t.materialRef.pathId.toString()));
    const materials = new Map();
    for (const o of sf.objects) {
      const id = o.pathId.toString();
      if (o.classId !== 21 || !materialIds.has(id)) continue;
      const tree = treeFor(o, registry);
      if (!tree || o.byteSize > 1048576) continue;
      try {
        const saved = readTree(sf, o, await objectBytes(sf, o), tree).m_SavedProperties;
        materials.set(id, new Map([...(saved?.m_Floats || []), ...(saved?.m_Ints || [])]));
      } catch (e) { res.errors.push('قراءة خامة الخط ' + id + ': ' + e.message); }
    }
    for (const t of res.tmpFonts) {
      const a = (t.atlasRefs || []).find((x) => x.fileId === 0);
      t.atlas = a ? res.textures.find((x) => x.pathId === a.pathId.toString()) || null : null;
      t.material = t.materialRef?.fileId === 0 ? materials.get(t.materialRef.pathId.toString()) : null;
    }
  }

  /* raw object scan for patch payloads (font_objects_patch.json.gz): base64 objects without types */
  function scanRawObject(u8, label) {
    const out = { fonts: [], tmpFonts: [] };
    const r = new Reader(u8, true);
    try {
      const n = r.i32();
      if (n > 0 && n < 256) {
        const name = PL.decodeUtf8(u8.subarray(4, 4 + n), true);
        const ttf = findSfnt(u8, 0);
        if (name && ttf) { out.fonts.push({ name, pathId: label, ttf: ttf.slice(), file: 'payload' }); return out; }
      }
    } catch (e) { /* not a font */ }
    try {
      const hr = new Reader(u8, true);
      hr.i32(); hr.i64(); hr.u8_(); hr.align(4); hr.i32(); hr.i64();
      const name = hr.astr();
      const tmp = scanTmpChars(u8, hr.pos);
      if (tmp) out.tmpFonts.push({ name, pathId: label, file: 'payload', unicodes: tmp.unicodes, method: tmp.method, mode: null, source: null, fallbacks: [], family: '' });
      else { const ttf = findSfnt(u8, hr.pos); if (ttf) out.fonts.push({ name, pathId: label, ttf: ttf.slice(), file: 'payload' }); }
    } catch (e) { /* ignore */ }
    return out;
  }

  /* a group of raw objects from one game file (payload JSON): resolve TMP -> Font and fallback references inside the group */
  function scanRawGroup(objs, file) {
    const out = { fonts: [], tmpFonts: [] };
    const fontIds = new Set(), all = new Set(objs.map((o) => String(o.label)));
    const rest = [];
    for (const o of objs) {
      const one = scanRawObject(o.u8, String(o.label));
      if (one.fonts.length && !one.tmpFonts.length && o.u8.length > 4 && new Reader(o.u8, true).i32() < 256) {
        for (const f of one.fonts) { f.file = file; out.fonts.push(f); fontIds.add(String(o.label)); }
      } else rest.push(o);
    }
    for (const o of rest) {
      try {
        const hr = new Reader(o.u8, true);
        hr.i32(); hr.i64(); hr.u8_(); hr.align(4); hr.i32(); hr.i64();
        const name = hr.astr();
        const t = tmpHeuristic(o.u8, hr.pos, fontIds, all, String(o.label));
        if (t.found || t.source) out.tmpFonts.push({ name, pathId: String(o.label), file, unicodes: t.unicodes, method: t.method, mode: t.mode, source: t.source, fallbacks: t.fallbacks, family: '' });
      } catch (e) { /* not a MonoBehaviour */ }
    }
    const tmpIds = new Set(out.tmpFonts.map((t) => t.pathId));
    for (const t of out.tmpFonts) t.fallbacks = t.fallbacks.filter((f) => tmpIds.has(f.pathId.toString()));
    return out;
  }

  /* ---------- compare original vs patched ---------- */
  function sameBytes(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  async function compareSerialized(a, b, progress) {
    const res = { header: [], added: [], removed: [], changed: [], same: 0 };
    const hd = (k, label, x, y) => { if (x !== y) res.header.push({ k, label, from: x, to: y }); };
    hd('version', 'إصدار صيغة الملف', a.version, b.version);
    hd('unity', 'إصدار Unity', a.unityVersion, b.unityVersion);
    hd('platform', 'المنصة', platformName(a.platform), platformName(b.platform));
    hd('typetree', 'TypeTree', a.typeTree ? 'موجود' : 'غير موجود', b.typeTree ? 'موجود' : 'غير موجود');
    hd('endian', 'ترتيب البايتات', a.bigEndian ? 'BE' : 'LE', b.bigEndian ? 'BE' : 'LE');
    const ma = new Map(a.objects.map((o) => [o.pathId.toString(), o]));
    const mb = new Map(b.objects.map((o) => [o.pathId.toString(), o]));
    let i = 0;
    for (const [k, ob] of mb) {
      if (progress && (++i % 200 === 0)) { progress(i, mb.size); await PL.tick(); }
      const oa = ma.get(k);
      if (!oa) { res.added.push({ pathId: k, cls: className(ob.classId), size: ob.byteSize }); continue; }
      if (oa.classId !== ob.classId) { res.changed.push({ pathId: k, cls: className(ob.classId), from: oa.byteSize, to: ob.byteSize, typeChanged: true }); continue; }
      if (oa.byteSize !== ob.byteSize) { res.changed.push({ pathId: k, cls: className(ob.classId), from: oa.byteSize, to: ob.byteSize }); continue; }
      const [x, y] = await Promise.all([objectBytes(a, oa), objectBytes(b, ob)]);
      if (sameBytes(x, y)) res.same++; else res.changed.push({ pathId: k, cls: className(ob.classId), from: oa.byteSize, to: ob.byteSize });
    }
    for (const [k, oa] of ma) if (!mb.has(k)) res.removed.push({ pathId: k, cls: className(oa.classId), size: oa.byteSize });
    return res;
  }
  function compareBundles(a, b) {
    const d = [];
    const hd = (k, label, x, y, severe) => { if (x !== y) d.push({ k, label, from: x, to: y, severe }); };
    const cn = (t) => PL.COMPRESSION_NAMES[t] || String(t);
    hd('sig', 'نوع الحزمة', a.signature, b.signature, true);
    hd('ver', 'إصدار الحزمة', a.version, b.version, true);
    hd('rev', 'إصدار Unity', a.unityRevision, b.unityRevision, true);
    hd('bic', 'ضغط فهرس الحزمة', cn(a.compression), cn(b.compression), true);
    hd('blk', 'ضغط البيانات', a.blockTypes.map(cn).join('+'), b.blockTypes.map(cn).join('+'), true);
    hd('end', 'مكان الفهرس', a.atEnd ? 'آخر الملف' : 'أول الملف', b.atEnd ? 'آخر الملف' : 'أول الملف', true);
    hd('pad', 'محاذاة البيانات', a.padded ? 'نعم' : 'لا', b.padded ? 'نعم' : 'لا', true);
    hd('nodes', 'ملفات داخل الحزمة', a.nodes.map((n) => n.path).join(', '), b.nodes.map((n) => n.path).join(', '), true);
    const avg = (x) => (x.blocks.length ? Math.round(x.totalU / x.blocks.length) : 0);
    if (a.blocks.length > 1 && b.blocks.length === 1 && b.compression === a.compression) d.push({ k: 'chunks', label: 'تقسيم الكتل', from: a.blocks.length + ' كتلة', to: 'كتلة وحدة', severe: true });
    return { diffs: d, blocksA: a.blocks.length, blocksB: b.blocks.length, avgA: avg(a), avgB: avg(b) };
  }

  PL.unity = { glyphRects, readAtlases, streamSource, findFontRef, tmpHeuristic, scanRawGroup, sniff, openBundle, openSerialized, nodeSource, scan, scanRawObject, registerTypes, compareSerialized, compareBundles, className, platformName, findSfnt, scanTmpChars, objectBytes, readTree, treeFor };
})(globalThis.PL = globalThis.PL || {});
