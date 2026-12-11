// node tests/test_font.js — payload font extraction + cmap vs fontTools; TMP char-table heuristic sanity
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'unity.js', 'font.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, '_font_ref.json')));
const m = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'examples', 'over-the-hill', 'package', 'payload', 'font_objects_patch.json.gz'))));
let ok = 0, bad = 0; const check = (c, msg) => { if (c) ok++; else { bad++; console.log('FAIL', msg); } };
let fonts = 0, tmps = [];
for (const grp of ['resources_changed_objects', 'ui_changed_objects']) {
  for (const [pid, b64] of Object.entries(m[grp])) {
    const raw = new Uint8Array(Buffer.from(b64, 'base64'));
    const r = PL.unity.scanRawObject(raw, pid);
    for (const f of r.fonts) {
      fonts++;
      const want = ref[grp.slice(0, 3) + ':' + pid];
      check(!!want, 'font found by both ' + pid);
      if (!want) continue;
      const p = PL.font.parse(f.ttf);
      const ar = [...p.cps].filter(c => c >= 0x600 && c <= 0x6ff).length, pres = [...p.cps].filter(c => c >= 0xFB50 && c <= 0xFEFF).length;
      check(f.ttf.length === want.len, `ttf length ${pid}`);
      check(p.cps.size === want.n, `cmap size ${pid} js=${p.cps.size} ft=${want.n}`);
      check(ar === want.arabic && pres === want.pres, `arabic coverage ${pid}`);
      check(p.family === want.family, `family ${pid} ${p.family} vs ${want.family}`);
      check(p.glyphs === want.glyphs, `glyphs ${pid}`);
    }
    for (const t of r.tmpFonts) tmps.push([t.name, t.unicodes.size, [...t.unicodes].filter(c => c >= 0x600 && c <= 0x6ff || c >= 0xFB50 && c <= 0xFEFF).length, t.method]);
  }
}
check(fonts === Object.keys(ref).length, `font count js=${fonts} py=${Object.keys(ref).length}`);
console.log('TMP font assets (name, chars, arabic chars, method):');
for (const t of tmps) console.log('  ', t.join(' | '));
console.log(`font: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
