/* Loading dropped files: unzip / gunzip, recognise what each file is, open Unity containers,
   then scan every SerializedFile with a shared TypeTree registry (so files without TypeTrees can
   borrow them from bundles of the same build). Works with browser Files and in Node (memory). */
(function (PL) {
  'use strict';
  const MB = 1048576;

  const KIND_LABEL = {
    bundle: 'حزمة Unity', serialized: 'ملف Unity', font: 'خط', translation: 'ملف ترجمة', manifest: 'مانيفست',
    payload: 'رقعة خطوط (JSON)', image: 'صورة', raw: 'بيانات خام', unsupported: 'غير مدعوم', unknown: 'غير معروف', zip: 'ملف مضغوط',
  };

  async function streamThrough(u8, format) {
    const ds = new DecompressionStream(format);
    const buf = await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }
  async function gunzip(u8) {
    if (PL.hooks && PL.hooks.gunzip) return PL.hooks.gunzip(u8);
    if (typeof DecompressionStream === 'undefined') throw new Error('المتصفح ما يدعم فك gzip');
    return streamThrough(u8, 'gzip');
  }
  async function inflateRaw(u8) {
    if (PL.hooks && PL.hooks.inflateRaw) return PL.hooks.inflateRaw(u8);
    if (typeof DecompressionStream === 'undefined') throw new Error('المتصفح ما يدعم فك zip');
    return streamThrough(u8, 'deflate-raw');
  }

  /* ---------- zip (stored + deflate, no zip64) ---------- */
  async function unzip(src) {
    const tailLen = Math.min(src.size, 65557);
    const tail = await src.read(src.size - tailLen, tailLen);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
    if (e < 0) throw new Error('ملف zip تالف أو ناقص');
    const ed = new DataView(tail.buffer, tail.byteOffset + e, 22);
    const count = ed.getUint16(10, true), cdSize = ed.getUint32(12, true), cdOff = ed.getUint32(16, true);
    if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) throw new Error('zip64 غير مدعوم هنا: فك الضغط وارفع الملفات نفسها');
    const cd = await src.read(cdOff, cdSize);
    const r = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const ents = [];
    let p = 0, total = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (r.getUint32(p, true) !== 0x02014b50) break;
      const flags = r.getUint16(p + 8, true), method = r.getUint16(p + 10, true);
      const csize = r.getUint32(p + 20, true), usize = r.getUint32(p + 24, true);
      const nl = r.getUint16(p + 28, true), xl = r.getUint16(p + 30, true), cl = r.getUint16(p + 32, true);
      const lho = r.getUint32(p + 42, true);
      const name = PL.decodeUtf8(cd.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + xl + cl;
      if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) continue;
      ents.push({ name, flags, method, csize, usize, lho });
      total += usize;
    }
    if (total > 1024 * MB) throw new Error('الملف المضغوط أكبر من 1GB بعد الفك: فكّه وارفع الملفات اللي عدّلتها بس');
    const out = [];
    for (const z of ents) {
      if (z.flags & 1) { out.push({ name: z.name, error: 'ملف مشفّر بكلمة سر داخل zip' }); continue; }
      const lh = await src.read(z.lho, 30);
      const ld = new DataView(lh.buffer, lh.byteOffset, 30);
      if (ld.getUint32(0, true) !== 0x04034b50) { out.push({ name: z.name, error: 'ترويسة zip تالفة' }); continue; }
      const at = z.lho + 30 + ld.getUint16(26, true) + ld.getUint16(28, true);
      const raw = await src.read(at, z.csize);
      try {
        let data;
        if (z.method === 0) data = raw.slice();
        else if (z.method === 8) data = await inflateRaw(raw);
        else { out.push({ name: z.name, error: 'طريقة ضغط zip غير مدعومة (' + z.method + ')' }); continue; }
        out.push({ name: z.name, u8: data });
      } catch (err) { out.push({ name: z.name, error: 'فك الضغط فشل: ' + err.message }); }
    }
    return out;
  }

  /* ---------- recognising files ---------- */
  const ext = (n) => ((/\.([a-z0-9]+)$/i.exec(n || '') || [])[1] || '').toLowerCase();
  const base = (n) => String(n || '').split(/[\\/]/).pop();

  let seq = 0;
  function newRec(src, side, name) {
    return { id: side[0] + (seq++), side, name: base(name), path: name, size: src.size, src, kind: 'unknown', notes: [], sfs: [], scan: null };
  }

  /* a list of the game's original files with hashes: [{RelativePath, Size, SHA256}] */
  function hashList(v) {
    if (!Array.isArray(v) || !v.length || !v.every((x) => x && typeof x === 'object')) return null;
    const out = [];
    for (const x of v) {
      const p = x.RelativePath || x.relative_path || x.rel_path || x.path || x.Path || x.name;
      const h = x.SHA256 || x.sha256 || x.Sha256;
      if (typeof p !== 'string' || typeof h !== 'string') return null;
      out.push({ path: p, name: base(p).toLowerCase(), sha256: h.toLowerCase(), size: typeof (x.Size || x.size) === 'number' ? (x.Size || x.size) : null });
    }
    return out;
  }
  function isManifest(v) {
    if (!v || typeof v !== 'object' || !v.files || typeof v.files !== 'object') return false;
    return Object.values(v.files).some((f) => f && typeof f === 'object' && (f.orig_sha256 || f.patched_sha256 || f.sha256 || f.blake3));
  }

  async function openUnity(rec, kind) {
    if (kind === 'unityfs') {
      const b = await PL.unity.openBundle(rec.src);
      rec.kind = 'bundle';
      rec.bundle = b;
      for (const node of b.nodes) {
        const ns = PL.unity.nodeSource(b, node);
        const head = await ns.read(0, Math.min(64, ns.size));
        const k = PL.unity.sniff(head, ns.size);
        if (k === 'serialized') {
          try { const sf = await PL.unity.openSerialized(ns); rec.sfs.push(sf); }
          catch (e) { rec.notes.push({ sev: 'fail', msg: 'ما قدرت أفتح ' + node.path + ': ' + e.message }); }
        }
      }
      if (!rec.sfs.length) rec.notes.push({ sev: 'info', msg: 'الحزمة ما فيها ملفات كائنات (بيانات خام فقط)' });
    } else {
      const sf = await PL.unity.openSerialized(rec.src);
      rec.kind = 'serialized';
      rec.sfs.push(sf);
    }
  }

  async function classify(rec) {
    const head = await rec.src.read(0, Math.min(rec.size, 2048));
    let k = PL.unity.sniff(head, rec.size);
    const e = ext(rec.name);
    if (rec.size === 0) { rec.kind = 'unknown'; rec.notes.push({ sev: 'fail', msg: 'الملف فاضي (0 بايت)' }); return; }
    if (k === 'unityfs' || k === 'serialized') return openUnity(rec, k);
    if (k === 'unity-old') { rec.kind = 'unsupported'; rec.notes.push({ sev: 'warn', msg: 'حزمة Unity قديمة (UnityWeb/UnityRaw): ما أقرأها' }); return; }
    if (k === 'font') {
      const u8 = await rec.src.read(0, rec.size);
      rec.kind = 'font';
      try { rec.font = PL.font.parse(u8); rec.ttf = u8; }
      catch (err) { rec.notes.push({ sev: 'fail', msg: 'الخط تالف: ' + err.message }); }
      return;
    }
    if (k === 'woff') { rec.kind = 'unsupported'; rec.notes.push({ sev: 'warn', msg: 'خط WOFF: الألعاب ما تستخدمه، ارفع TTF أو OTF' }); return; }
    if (/^(png|jpe?g|webp|gif|bmp|tga|dds)$/.test(e)) { rec.kind = 'image'; return; }
    if (/^(ress|resource|bank|wem|bnk|usm|bik|mp4|ogg|wav)$/.test(e)) { rec.kind = 'raw'; return; }
    if (/^(ffpkg|exfat|img|iso|pkg|ffs|dat)$/.test(e) && rec.size > 64 * MB) { rec.kind = 'unsupported'; rec.notes.push({ sev: 'warn', msg: 'صورة أو حزمة كاملة: ارفع الملفات اللي عدّلتها من داخلها بس' }); return; }
    if (k === 'text' || /^(json|csv|tsv|po|pot|xml|xlf|xliff|txt|ini|cfg|lang|loc|yaml|yml|strings)$/.test(e)) {
      if (rec.size > 64 * MB) { rec.kind = 'unsupported'; rec.notes.push({ sev: 'warn', msg: 'ملف نص أكبر من 64MB' }); return; }
      const u8 = await rec.src.read(0, rec.size);
      const d = PL.formats.decodeText(u8);
      if (d.text === null) {
        rec.kind = 'translation';
        rec.text = { format: '?', entries: [], notes: [{ sev: 'fail', msg: 'الملف مو UTF-8: العربي بيطلع رموز غريبة. احفظه بترميز UTF-8' }] };
        return;
      }
      let json = null;
      const t = d.text.replace(/^﻿/, '');
      if (/^\s*[{[]/.test(t)) { try { json = JSON.parse(t); } catch (err) { json = null; } }
      if (json && isManifest(json) && !Object.keys(json).some((x) => /_changed_objects$/.test(x))) {
        rec.kind = 'manifest';
        rec.manifest = json;
        if (d.bom) rec.notes.push({ sev: 'info', msg: 'المانيفست يبدأ بـBOM' });
        return;
      }
      if (json && Object.keys(json).some((x) => /_changed_objects$/.test(x))) return openPayload(rec, json);
      const hl = hashList(json);
      if (hl) {
        rec.kind = 'manifest'; rec.kindLabel = 'بصمات ملفات اللعبة';
        rec.hashList = hl;
        if (d.bom) rec.notes.push({ sev: 'info', msg: 'الملف يبدأ بـBOM (عادي لملفات PowerShell)' });
        return;
      }
      rec.kind = 'translation';
      if (/catalog.*\.json$/i.test(rec.name) && json && json.m_ExtraDataString) { rec.catalogText = t; rec.kind = 'manifest'; rec.kindLabel = 'كتالوج Addressables'; rec.manifest = null; return; }
      const parsed = PL.formats.parse(d.bom === 'UTF-8 BOM' ? '﻿' + d.text : d.text, rec.name);
      if (d.bom && d.bom !== 'UTF-8 BOM') parsed.notes.push({ sev: 'warn', msg: 'الملف بترميز ' + d.bom + ': تأكد إن اللعبة تقرأ هذا الترميز (الأصل غالبًا UTF-8)' });
      rec.text = { format: parsed.kind, entries: parsed.entries, notes: parsed.notes, bom: d.bom };
      return;
    }
    rec.kind = 'unknown';
    rec.notes.push({ sev: 'info', msg: 'ما عرفت نوع الملف' });
  }

  function openPayload(rec, json) {
    rec.kind = 'payload';
    rec.payload = { groups: [], files: json.files || null, game: json.game || '', engine: json.engine || '' };
    for (const key of Object.keys(json)) {
      const m = /^(.*)_changed_objects$/.exec(key);
      if (!m || !json[key] || typeof json[key] !== 'object') continue;
      const objs = [];
      for (const [label, b64] of Object.entries(json[key])) {
        try { objs.push({ label, u8: b64ToU8(b64) }); } catch (e) { rec.notes.push({ sev: 'fail', msg: 'كائن ' + label + ' في ' + key + ' مو base64 صالح' }); }
      }
      const g = PL.unity.scanRawGroup(objs, m[1]);
      g.name = m[1];
      g.count = objs.length;
      rec.payload.groups.push(g);
    }
  }
  function b64ToU8(s) {
    if (typeof atob === 'function') { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }

  /* items: File objects or {name, u8}. Returns file records (zip/gzip expanded). */
  async function ingest(items, side, progress) {
    const out = [];
    const toSrc = (it) => (it.u8 ? PL.memSource(it.u8, it.name) : PL.fileSource(it));
    const queue = items.map((it) => ({ src: toSrc(it), name: it.name, from: null }));
    let i = 0;
    while (queue.length) {
      const q = queue.shift();
      if (progress) progress('أقرأ ' + base(q.name), ++i);
      await PL.tick();
      const head = await q.src.read(0, Math.min(q.src.size, 4));
      try {
        if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) {
          const ents = await unzip(q.src);
          for (const z of ents) {
            if (z.error) { const r = newRec(PL.memSource(new Uint8Array(0), z.name), side, z.name); r.kind = 'unsupported'; r.notes.push({ sev: 'fail', msg: z.error }); r.from = q.name; out.push(r); continue; }
            queue.push({ src: PL.memSource(z.u8, z.name), name: z.name, from: base(q.name) });
          }
          continue;
        }
        if (head[0] === 0x1f && head[1] === 0x8b) {
          const u8 = await gunzip(await q.src.read(0, q.src.size));
          queue.push({ src: PL.memSource(u8, q.name.replace(/\.gz$/i, '')), name: q.name.replace(/\.gz$/i, ''), from: base(q.name), gz: true });
          continue;
        }
      } catch (err) {
        const r = newRec(q.src, side, q.name); r.kind = 'unsupported'; r.notes.push({ sev: 'fail', msg: err.message }); out.push(r); continue;
      }
      const rec = newRec(q.src, side, q.name);
      rec.from = q.from;
      if (q.gz) rec.gz = true;
      try { await classify(rec); }
      catch (err) { rec.notes.push({ sev: 'fail', msg: 'ما قدرت أقرأ الملف: ' + err.message }); if (rec.kind === 'unknown') rec.kind = 'unsupported'; }
      rec.kindLabel = rec.kindLabel || KIND_LABEL[rec.kind] || rec.kind;
      out.push(rec);
    }
    return out;
  }

  /* scan every SerializedFile; registry shared across all files so TypeTree-less files can borrow trees */
  async function scanAll(recs, progress) {
    const registry = new Map();
    for (const r of recs) for (const sf of r.sfs) PL.unity.registerTypes(sf, registry);
    for (const r of recs) {
      if (!r.sfs.length) continue;
      if (r.scan && r.scanReg === registry.size) continue;
      const merged = { fonts: [], tmpFonts: [], stringTables: [], sharedTables: [], locales: [], i2: [], textAssets: [], arabicStrings: [], textures: [], errors: [] };
      const stream = (bn) => { const x = recs.find((y) => y.side === r.side && y.src && y.name.split(/[\\/]/).pop() === bn); return x ? x.src : null; };
      for (const sf of r.sfs) {
        if (progress) progress('أفحص كائنات ' + r.name, 0);
        const res = await PL.unity.scan(sf, registry, (d, n) => progress && progress('أفحص كائنات ' + r.name + ' (' + d + '/' + n + ')', 0), { stream });
        for (const k in merged) merged[k].push(...(res[k] || []));
      }
      r.scan = merged;
      r.scanReg = registry.size;
    }
    return registry;
  }

  /* pair each patched file with its original */
  const stem = (n) => base(n).toLowerCase().replace(/_[0-9a-f]{32}(?=\.bundle$)/, '').replace(/\.(bak|orig|original|backup)$/, '');
  function pairOriginals(recs) {
    const origs = recs.filter((r) => r.side === 'original');
    for (const p of recs) {
      if (p.side !== 'patched') continue;
      p.pair = null;
      let o = origs.find((x) => x.name.toLowerCase() === p.name.toLowerCase() && x.kind === p.kind);
      if (!o) o = origs.find((x) => stem(x.name) === stem(p.name) && x.kind === p.kind);
      if (!o && p.sfs.length) {
        const names = new Set(p.sfs.map((s) => s.name));
        o = origs.find((x) => x.sfs.some((s) => names.has(s.name)));
      }
      if (o) p.pair = o.id;
    }
  }

  /* compare each patched file with its original (bundle header + object by object) */
  async function compareAll(recs, progress) {
    for (const p of recs) {
      if (p.side !== 'patched' || !p.pair) { p.compare = null; continue; }
      const o = recs.find((x) => x.id === p.pair);
      if (!o || (p.compare && p.compare.with === o.id)) continue;
      const c = { with: o.id, bundle: null, serialized: [] };
      if (p.kind === 'bundle' && o.kind === 'bundle') c.bundle = PL.unity.compareBundles(o.bundle, p.bundle);
      for (const sf of p.sfs) {
        const osf = o.sfs.find((x) => x.name === sf.name) || (o.sfs.length === 1 && p.sfs.length === 1 ? o.sfs[0] : null);
        if (!osf) continue;
        if (progress) progress('أقارن ' + sf.name + ' بالأصلي', 0);
        const res = await PL.unity.compareSerialized(osf, sf, (d, n) => progress && progress('أقارن ' + sf.name + ' (' + d + '/' + n + ')', 0));
        res.name = sf.name;
        c.serialized.push(res);
      }
      p.compare = c;
    }
  }

  /* hash files named in a manifest (repo manifest.json or the payload's files block) */
  async function hashForManifests(recs, progress) {
    const names = new Set();
    for (const r of recs) {
      if (r.hashList) for (const h of r.hashList) names.add(h.name);
      const files = r.manifest ? r.manifest.files : r.payload ? r.payload.files : null;
      if (!files) continue;
      for (const [k, f] of Object.entries(files)) names.add(String((f && f.rel_path) || k).split(/[\\/]/).pop().toLowerCase());
    }
    for (const r of recs) {
      if (r.hash || !names.has(r.name.toLowerCase()) || r.size > 2048 * MB) continue;
      r.hash = await PL.hashSource(r.src, (d, n) => progress && progress('أحسب بصمة ' + r.name + ' ' + Math.round(d / n * 100) + '%', 0));
    }
  }

  // Preserve unknown values. A declared CRC alone proves neither acceptance nor rejection.
  function parseCatalog(text) {
    const out = [];
    try {
      const bytes = b64ToU8(JSON.parse(text).m_ExtraDataString);
      for (const enc of ['utf-8','utf-16le']) {
        const decoded = new TextDecoder(enc).decode(bytes);
        for (const m of decoded.matchAll(/\{[^{}]*"m_BundleName"[^{}]*\}/g)) {
          let obj;
          try { obj = JSON.parse(m[0]); } catch { continue; }
          const {m_BundleName:bundle,m_Crc:crc,m_BundleSize:size} = obj;
          if (typeof bundle !== 'string' || !bundle) continue;
          const valid = n => Number.isSafeInteger(n) && n >= 0;
          out.push({bundle,crc:valid(crc) && crc <= 4294967295 ? crc : null,size:valid(size)?size:null});
        }
        if (out.length) break;
      }
    } catch { return []; }
    return out;
  }

  function catalogCheck(recs) {
    const cats = recs.filter(r => r.catalogText || /^catalog.*\.(json|bin)$/i.test(r.name));
    const current = cats.filter(c => c.side === 'patched');
    const entries = (current.length ? current : cats).flatMap(c => parseCatalog(c.catalogText));
    const key = name => name.split(/[\\/]/).pop().replace(/\.bundle$/i,'').toLowerCase();
    for (const p of recs) {
      p.catalogCheck = null;
      if (!cats.length || p.side !== 'patched' || p.kind !== 'bundle') continue;
      const hits = entries.filter(e => key(e.bundle) === key(p.name));
      const add = (sev,title,detail) => p.catalogCheck.push({sev,title:p.name+' • '+title,detail});
      p.catalogCheck = [];
      if (hits.length !== 1) {
        add('warn','تعذّر التحقق من الكتالوج',hits.length?'أكثر من سجل مطابق. راجع الإصدار والمسار.':'لا يوجد تطابق دقيق أو الصيغة غير مدعومة. يلزم سجل JSON قابل للقراءة.');
        continue;
      }
      const {crc,size} = hits[0];
      if (crc === 0) add('ok','قيمة CRC صفر','حسب سجل الكتالوج المرفوع فقط.');
      else add('warn',crc === null?'قيمة CRC غير معروفة':'يلزم التحقق من CRC','قارن مع بيانات البناء لنفس الإصدار. القيمة المسجلة '+(crc ?? 'غير متاحة'));
      if (size === null || size !== p.size) add('warn','راجع حجم الحزمة','الحجم المسجل '+(size ?? 'غير معروف')+'، المرفوع '+p.size+' بايت.');
    }
  }

  async function prepare(recs, progress) {
    await scanAll(recs, progress);
    pairOriginals(recs);
    await compareAll(recs, progress);
    await hashForManifests(recs, progress);
    catalogCheck(recs);
  }

  PL.loader = { ingest, scanAll, pairOriginals, compareAll, hashForManifests, prepare, catalogCheck, unzip, gunzip, parseCatalog, KIND_LABEL };
})(globalThis.PL = globalThis.PL || {});
