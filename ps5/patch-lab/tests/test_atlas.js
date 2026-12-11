// node tests/test_atlas.js — SW_4K_S tiling (checked against ps5_sim.py), layout guess, and the atlas findings
const path = require('path'); const crypto = require('crypto');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'hash.js', 'font.js', 'arabic.js', 'formats.js', 'atlas.js', 'unity.js', 'loader.js', 'analyze.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
let ok = 0, bad = 0;
const check = (cond, msg) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };

/* 1. offset table equals ps5_sim.tile_offsets (sha256 of the uint32 LE table, computed with numpy) */
const REF = { '1024x1024': 'a8a76aa2fa14f1b8cf49d3f8d3cbfa037987a72cb20d76703db54364276c0388', '512x256': '6d88ebb4bf231df73312703ead500411673048beb30d0705b5431b55cca31c96' };
for (const [k, want] of Object.entries(REF)) {
  const [w, h] = k.split('x').map(Number);
  const t = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[y * w + x] = PL.atlas.swOffset(x, y, w);
  check(crypto.createHash('sha256').update(Buffer.from(t.buffer)).digest('hex') === want, 'offset table matches ps5_sim ' + k);
}

/* 2. roundtrip on random bytes */
const W = 1024, H = 1024;
const rnd = new Uint8Array(W * H); let seed = 7;
for (let i = 0; i < rnd.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; rnd[i] = seed >>> 24; }
const back = PL.atlas.detile(PL.atlas.tile(rnd, W, H), W, H);
check(Buffer.compare(Buffer.from(back), Buffer.from(rnd)) === 0, 'detile(tile(x)) == x');

/* 3. a synthetic SDF atlas: round glyph blobs in a grid, edge at 128 */
function sdfAtlas(edgeMax) {
  const img = new Uint8Array(W * H), rects = [];
  for (let gy = 0; gy < 12; gy++) for (let gx = 0; gx < 12; gx++) {
    const x0 = 20 + gx * 80, y0 = 20 + gy * 80, s = 60, c = s / 2, r = 18;
    rects.push({ x: x0, y: y0, w: s, h: s });
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const d = r - Math.hypot(x - c, y - c); /* >0 inside */
      const a = Math.max(0, Math.min(edgeMax, Math.round(128 + 127 * d / 9)));
      img[(y0 + y) * W + x0 + x] = a;
    }
  }
  return { img, rects };
}
const good = sdfAtlas(255);
const lin = PL.atlas.analyzeAtlas(good.img, W, H, good.rects);
check(lin.layout === 'linear', 'linear atlas recognised: ' + lin.layout + ' / ' + lin.why);
const til = PL.atlas.analyzeAtlas(PL.atlas.tile(good.img, W, H), W, H, good.rects);
check(til.layout === 'tiled', 'tiled atlas recognised: ' + til.layout + ' / ' + til.why);
check(til.linear.max === 255 && til.linear.pctGt128 === lin.linear.pctGt128, 'stats read through the tiling');
check(til.inside && til.inside.share > 95, 'bright pixels inside glyph rects after detile: ' + (til.inside && til.inside.share));
const noRects = PL.atlas.analyzeAtlas(PL.atlas.tile(good.img, W, H), W, H, null);
check(noRects.layout === 'tiled', 'layout guess works without glyph rects: ' + noRects.layout);

/* 4. findings: build a fake patched TMP asset (static, Arabic table) on a PS5 file */
const ar = [];
for (let c = 0xFE8D; c <= 0xFEF4; c++) ar.push(c);
for (let c = 0x0621; c <= 0x064A; c++) ar.push(c);
function rec(side, atlas, name) {
  return {
    id: side + name, side, name: name || 'fonts_assets_english.bundle', kind: 'serialized', size: 1, notes: [],
    sfs: [{ platform: 44, unityVersion: '6000.0.0f1', name: 'CAB-x', objects: [] }],
    scan: { fonts: [], stringTables: [], sharedTables: [], locales: [], i2: [], textAssets: [], arabicStrings: [], textures: [atlas], errors: [],
      tmpFonts: [{ name: 'Arabic SDF', pathId: '5', file: 'CAB-x', unicodes: new Set(ar), method: 'typetree', mode: 0, source: null, fallbacks: [], family: '', atlas, rects: good.rects }] },
  };
}
const tex = (pixels, extra) => Object.assign({ name: 'Arabic SDF Atlas', pathId: '6', w: W, h: H, format: 1, mips: 1, pre: true, inline: 0, stream: { offset: 3145728, size: W * H, path: 'archive:/CAB-x/CAB-x.resS' }, pixels }, extra || {});
const find = (rep, code) => rep.sections.find((s) => s.id === 'fonts').items.find((i) => i.code === code);
(async () => {
  const tr = await PL.loader.ingest([{ name: 'ar.json', u8: new TextEncoder().encode(JSON.stringify({ A: 'ﺍﻟﻌﺮﺑﻴﺔ', B: 'ﻣﺮﺣﺒﺎ' })) }], 'patched');
  await PL.loader.prepare(tr);
  const run = (recs, target) => PL.analyze.analyze(tr.concat(recs), { target: target || 'PS5', profile: 'ltr-raw' });

  /* linear atlas on PS5, original tiled -> fail (Silksong v9) */
  let rep = run([rec('patched', tex(good.img, { inline: W * H, stream: null, pre: false })), rec('original', tex(PL.atlas.tile(good.img, W, H)))]);
  check(find(rep, 'atlas-linear') && find(rep, 'atlas-linear').sev === 'fail', 'linear atlas vs tiled original fails on PS5');
  check(find(rep, 'atlas-format') && /inline/.test(find(rep, 'atlas-format').detail), 'storage change vs original reported (inline vs stream)');

  /* tiled, streamed like the original -> no layout/format finding, alpha info only */
  rep = run([rec('patched', tex(PL.atlas.tile(good.img, W, H))), rec('original', tex(PL.atlas.tile(good.img, W, H)))]);
  check(!find(rep, 'atlas-linear') && !find(rep, 'atlas-format') && !find(rep, 'atlas-dim'), 'clean tiled atlas: no atlas problem');
  check(find(rep, 'atlas-alpha'), 'alpha stats listed');
  check(find(rep, 'boxes-guide'), 'equal-boxes guide shown for static Arabic TMP');

  /* dim atlas (max 120) -> fail */
  rep = run([rec('patched', tex(PL.atlas.tile(sdfAtlas(120).img, W, H)))]);
  check(find(rep, 'atlas-dim') && find(rep, 'atlas-dim').sev === 'fail', 'atlas under the SDF edge fails');

  /* tiled atlas on a PC target -> warn */
  rep = run([rec('patched', tex(PL.atlas.tile(good.img, W, H)))], 'any');
  check(find(rep, 'atlas-tiled'), 'tiled atlas flagged for PC target');

  /* pixels not readable (resS missing) -> warn */
  rep = run([rec('patched', tex(null, { error: 'ملف البيانات CAB-x.resS مو مرفوع' }))]);
  check(find(rep, 'atlas-unread'), 'unreadable atlas warned');

  /* 5. readAtlases on a TypeTree Texture2D whose pixels are streamed from the bundle's .resS node */
  const N = (type, name, kids, meta) => ({ type, name, meta: meta || 0, children: kids || [] });
  const texTree = N('Texture2D', 'Base', [
    N('string', 'm_Name', [N('Array', 'Array', [N('int', 'size'), N('char', 'data')])], 0x4000),
    N('int', 'm_Width'), N('int', 'm_Height'), N('int', 'm_TextureFormat'), N('int', 'm_MipCount'),
    N('bool', 'm_IsReadable'), N('bool', 'm_IsPreProcessed', [], 0x4000),
    N('TypelessData', 'image data', [N('int', 'size'), N('UInt8', 'data')], 0x4000),
    N('StreamingInfo', 'm_StreamData', [N('UInt64', 'offset'), N('unsigned int', 'size'), N('string', 'path', [N('Array', 'Array', [N('int', 'size'), N('char', 'data')])], 0x4000)]),
  ]);
  const enc = new TextEncoder(), parts = [];
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); parts.push(b); };
  const str = (t) => { const u = Buffer.from(enc.encode(t)); i32(u.length); parts.push(u); const pad = (4 - (u.length % 4)) % 4; if (pad) parts.push(Buffer.alloc(pad)); };
  str('Arabic SDF Atlas'); i32(W); i32(H); i32(1); i32(1); parts.push(Buffer.from([0, 1, 0, 0])); i32(0);
  const off = Buffer.alloc(8); off.writeBigUInt64LE(4096n); parts.push(off); i32(W * H); str('archive:/CAB-x/CAB-x.resS');
  const objBytes = new Uint8Array(Buffer.concat(parts));
  const resS = new Uint8Array(4096 + W * H); resS.set(PL.atlas.tile(good.img, W, H), 4096);
  const bundle = { nodes: [{ path: 'CAB-x', offset: 0, size: 0 }, { path: 'CAB-x.resS', offset: 0, size: resS.length }], reader: { read: async (o, l) => resS.subarray(o, o + l) } };
  const sf = { name: 'CAB-x', dataOffset: 0, bigEndian: false, src: { bundle, read: async (o, l) => objBytes.subarray(o, o + l) },
    objects: [{ classId: 28, pathId: 6n, byteStart: 0, byteSize: objBytes.length, type: { tree: texTree } }] };
  const res = { tmpFonts: [{ name: 'Arabic SDF', atlasRefs: [{ fileId: 0, pathId: 6n }] }], errors: [] };
  await PL.unity.readAtlases(sf, new Map(), res, {});
  const tx = res.tmpFonts[0].atlas;
  check(res.errors.length === 0 && tx, 'texture read via TypeTree ' + res.errors.join(';'));
  check(tx && tx.w === W && tx.pre === true && tx.stream && tx.stream.offset === 4096 && tx.inline === 0, 'texture fields: ' + JSON.stringify(tx && { w: tx.w, pre: tx.pre, stream: tx.stream, inline: tx.inline }));
  check(tx && tx.pixels && PL.atlas.analyzeAtlas(tx.pixels, W, H, good.rects).layout === 'tiled', 'pixels pulled from the .resS node and recognised as tiled');
  const res2 = { tmpFonts: [{ name: 'x', atlasRefs: [{ fileId: 0, pathId: 6n }] }], errors: [] };
  await PL.unity.readAtlases(Object.assign({}, sf, { src: { read: sf.src.read } }), new Map(), res2, {});
  check(res2.tmpFonts[0].atlas && /resS/.test(res2.tmpFonts[0].atlas.error || ''), 'missing .resS reported: ' + (res2.tmpFonts[0].atlas && res2.tmpFonts[0].atlas.error));

  console.log(bad ? 'FAILED ' + bad : 'OK', ok);
  process.exit(bad ? 1 : 0);
})();
