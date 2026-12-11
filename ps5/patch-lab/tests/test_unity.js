// node tests/test_unity.js — compares the JS Unity reader with UnityPy reference output
const fs = require('fs'); const path = require('path');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'unity.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, '_unity_ref.json')));
let ok = 0, bad = 0;
const check = (cond, msg) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
(async () => {
  for (const [file, r] of Object.entries(ref)) {
    const u8 = new Uint8Array(fs.readFileSync(path.isAbsolute(file) ? file : path.join(__dirname, '..', file)));
    const src = PL.memSource(u8, path.basename(file));
    check(PL.unity.sniff(u8.subarray(0, 64), u8.length) === 'unityfs', 'sniff ' + file);
    const b = await PL.unity.openBundle(src);
    check(b.flags === r.flags, `flags ${b.flags} vs ${r.flags} ${file}`);
    check(JSON.stringify(b.nodes.map(n => n.path)) === JSON.stringify(r.nodes), 'nodes ' + file);
    const ns = PL.unity.nodeSource(b, b.nodes[0]);
    const head = await ns.read(0, 64);
    check(PL.unity.sniff(head, ns.size) === 'serialized', 'node sniff ' + file);
    const sf = await PL.unity.openSerialized(ns);
    check(sf.version === r.sfVersion, `sf version ${sf.version} ${file}`);
    check(sf.platform === r.platform, `platform ${sf.platform} ${file}`);
    check(sf.typeTree === r.typeTree, 'typetree ' + file);
    check(sf.objects.length === r.objects, `objects ${sf.objects.length} vs ${r.objects}`);
    const reg = new Map(); PL.unity.registerTypes(sf, reg);
    const res = await PL.unity.scan(sf, reg);
    check(res.errors.length === 0, 'scan errors ' + res.errors.join(';'));
    check(res.stringTables.length === Object.keys(r.tables).length, `tables ${res.stringTables.length} ${file}`);
    for (const t of res.stringTables) {
      const w = r.tables[t.name];
      check(!!w, 'table name ' + t.name);
      if (!w) continue;
      check(t.locale === w.locale, 'locale ' + t.name);
      check(t.entries.length === w.n, `entries ${t.name} ${t.entries.length} vs ${w.n}`);
      check(t.entries[0].id === w.first[0] && t.entries[0].text === w.first[1], 'first entry ' + t.name);
      check(t.entries.at(-1).id === w.last[0] && t.entries.at(-1).text === w.last[1], 'last entry ' + t.name);
      check(t.entries.reduce((s, e) => s + e.text.length, 0) === w.chars, 'char total ' + t.name);
    }
    check(res.sharedTables.length === Object.keys(r.shared).length, 'shared count ' + file);
    for (const s of res.sharedTables) {
      const w = r.shared[s.name];
      check(w && s.keys.size === w.n && s.collection === w.collection && s.keys.get(w.first[0]) === w.first[1], 'shared ' + s.name);
    }
  }
  // compare: none vs lz4 copies must report compression change and identical objects
  const files = Object.keys(ref);
  const open = async (f) => { const u8 = new Uint8Array(fs.readFileSync(path.isAbsolute(f) ? f : path.join(__dirname, '..', f))); const b = await PL.unity.openBundle(PL.memSource(u8, f)); return b; };
  const a = await open(files[0]), c = await open(files[1]);
  const cmp = PL.unity.compareBundles(c, a);
  check(cmp.diffs.some(d => d.k === 'blk'), 'compare detects LZ4 -> none');
  const sa = await PL.unity.openSerialized(PL.unity.nodeSource(c, c.nodes[0]));
  const sb = await PL.unity.openSerialized(PL.unity.nodeSource(a, a.nodes[0]));
  const so = await PL.unity.compareSerialized(sa, sb);
  check(so.changed.length === 0 && so.added.length === 0 && so.removed.length === 0 && so.same === sa.objects.length, 'objects identical across recompression');
  console.log(`unity: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
