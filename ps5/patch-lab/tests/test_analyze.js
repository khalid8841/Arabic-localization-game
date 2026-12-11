// node tests/test_analyze.js — runs the whole pipeline (loader + analysis) on the Over the Hill payload
// from the repo and on small synthetic cases; checks the verdicts and the key findings.
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'hash.js', 'font.js', 'arabic.js', 'formats.js', 'atlas.js', 'unity.js', 'loader.js', 'fixes.js', 'analyze.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
PL.hooks = { gunzip: (u8) => new Uint8Array(zlib.gunzipSync(u8)), inflateRaw: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) };
let ok = 0, bad = 0;
const check = (cond, msg) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const PAY = path.join(__dirname, '..', '..', '..', 'examples', 'over-the-hill', 'package', 'payload');
const item = (rep, sec, pred) => rep.sections.find((s) => s.id === sec).items.find(pred);
const run = async (items, opts, originals) => {
  const recs = await PL.loader.ingest(items, 'patched');
  if (originals) recs.push(...await PL.loader.ingest(originals, 'original'));
  await PL.loader.prepare(recs);
  return { recs, rep: PL.analyze.analyze(recs, opts) };
};
const file = (p, name) => ({ name: name || path.basename(p), u8: new Uint8Array(fs.readFileSync(p)) });
const text = (name, s) => ({ name, u8: new TextEncoder().encode(s) });
(async () => {
  /* 1. the repo sample (PC build) */
  const items = ['localization-string-tables-english(en)_assets_all.bundle', 'localization-assets-shared_assets_all.bundle', 'font_objects_patch.json.gz', 'manifest.json'].map((n) => file(path.join(PAY, n)));
  const { recs, rep } = await run(items, { target: 'PS5' });
  check(rep.verdict === 'fail', 'sample verdict fail, got ' + rep.verdict);
  check(item(rep, 'files', (i) => i.code === 'platform' && /Windows 64/.test(i.title)), 'platform Windows 64 flagged');
  check(rep.sub.includes('Windows 64'), 'headline reason is the platform: ' + rep.sub);
  check(rep.stats.rows === 1499 && rep.stats.arabicRows === 1479, 'rows 1499 / arabic 1479: ' + rep.stats.rows + ' / ' + rep.stats.arabicRows);
  check(!item(rep, 'fonts', (i) => i.code === 'missing-other'), 'CJK language names are not reported as missing symbols');
  check(rep.sections.find((s) => s.id === 'files').items.filter((i) => i.code === 'uncompressed').length === 2, 'both bundles flagged uncompressed');
  check(rep.stats.tables === 4, 'four target tables ' + rep.stats.tables);
  check(rep.profile === 'ltr-raw', 'profile ltr-raw');
  check(item(rep, 'rules', (i) => i.code === 'over-en'), 'arabic over english flagged');
  check(item(rep, 'files', (i) => i.code === 'uncompressed'), 'uncompressed bundle flagged');
  check(!item(rep, 'fonts', (i) => i.code === 'noarabic' || i.code === 'missing'), 'fonts cover the arabic');
  check(item(rep, 'fonts', (i) => i.sev === 'ok' && /كل الحروف العربية/.test(i.title)), 'fonts ok item');
  const lib = item(rep, 'fonts', (i) => i.code === 'tmp-some');
  check(lib && lib.fonts.some((f) => /LiberationSans SDF/.test(f)) && !lib.fonts.some((f) => /Oswald/.test(f)), 'only LiberationSans SDF lacks arabic (Oswald via fallback): ' + (lib && lib.fonts));
  const shape = item(rep, 'texts', (i) => i.code === 'shape');
  check(!shape || shape.rowIds.length < 15, 'few shape failures: ' + (shape && shape.rowIds.length));
  check(rep.rows.some((r) => r.key && !/^\d+$/.test(r.key)), 'keys resolved from shared tables');
  const man = recs.find((r) => r.kind === 'manifest');
  check(!!man, 'manifest recognised');
  check(rep.sections.find((s) => s.id === 'files').items.filter((i) => /البصمة مطابقة/.test(i.title)).length === 2, 'two bundle hashes match manifest');
  const txt = PL.analyze.toText(rep, recs);
  check(txt.includes('خربان') && txt.includes('[الخطوط]'), 'text report');
  /* same files judged for any platform: platform no longer fails */
  const any = PL.analyze.analyze(recs, { target: 'any' });
  check(!item(any, 'files', (i) => i.code === 'platform'), 'no platform item when target is any');

  /* 2. logical Arabic translation file only: engine unknown -> warn */
  const t1 = await run([text('Menus_ar.json', JSON.stringify({ start: 'ابدأ اللعبة', opts: 'الإعدادات', hi: 'مرحبا {name}' }))], {});
  check(t1.rep.verdict === 'warn', 'logical json alone -> warn, got ' + t1.rep.verdict);
  check(t1.rep.profile === 'shaping' && !t1.rep.profileSure, 'assumed shaping engine');
  check(/محرك/.test(t1.rep.sub), 'headline asks for the engine first: ' + t1.rep.sub);
  check(item(t1.rep, 'fonts', (i) => i.code === 'nofonts'), 'no fonts warning');
  /* same text declared as TextMeshPro -> fail (will render broken) */
  const t2 = PL.analyze.analyze(t1.recs, { profile: 'ltr-raw' });
  check(t2.verdict === 'fail' && item(t2, 'texts', (i) => i.code === 'shape'), 'logical text in TMP -> fail');

  /* 3. tokens and mojibake against English */
  const t3 = await run([text('ui.csv', 'key,en,ar\na,Hello {name},مرحبا\nb,Score: %d,النتيجة: %s\nc,Quit,Ø§Ù„Ø®Ø±ÙˆØ¬\n')], { profile: 'shaping' });
  check(item(t3.rep, 'texts', (i) => i.code === 'token-missing'), 'missing token');
  check(item(t3.rep, 'texts', (i) => i.code === 'token-extra'), 'extra token');
  check(item(t3.rep, 'texts', (i) => i.code === 'mojibake'), 'mojibake');
  check(t3.rep.verdict === 'fail', 'csv -> fail');

  /* 4. fonts without Arabic -> the Silksong case (needs Liberation Mono, a Latin-only font, from the system) */
  const LIB = '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf';
  if (fs.existsSync(LIB)) {
  const latin = file(LIB);
  const noAr = PL.font.parse(latin.u8);
  const hasAr = [...noAr.cps].some((c) => c >= 0x621 && c <= 0x64A);
  const vis = 'ﺔﺒﻌﻠﻟﺍ ﺃﺪﺑﺍ';
  const t4 = await run([text('menu_ar.json', JSON.stringify({ start: vis })), hasAr ? file('/usr/share/fonts/truetype/freefont/FreeMono.ttf') : latin], { profile: 'ltr-raw' });
  const latinOnly = !hasAr;
  check(latinOnly, 'Liberation Mono has no Arabic (test premise)');
  if (latinOnly) {
    check(t4.rep.verdict === 'fail' && item(t4.rep, 'fonts', (i) => i.code === 'noarabic'), 'latin-only font -> fail noarabic');
    check(t4.rep.sub.includes('حروف عربية'), 'headline names the font problem: ' + t4.rep.sub);
  }
  /* with an Arabic font (pre-shaped forms) it passes the font check */
  const arFont = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find((p) => fs.existsSync(p));
  if (arFont) {
    const t5 = await run([text('menu_ar.json', JSON.stringify({ start: vis })), file(arFont)], { profile: 'ltr-raw' });
    check(!item(t5.rep, 'fonts', (i) => i.code === 'noarabic' || i.code === 'missing'), 'arabic font covers presentation forms');
  }
  } else console.log('skip: font cases (no Liberation Mono on this system)');

  /* 5. original vs patched: recompressed bundle and changed objects */
  const T = path.join(__dirname);
  const t6 = await run([file(path.join(PAY, 'localization-string-tables-english(en)_assets_all.bundle'))], { target: 'any' }, [file(path.join(T, '_lz4_localization-string-tables-english(en)_assets_all.bundle'), 'localization-string-tables-english(en)_assets_all.bundle')]);
  const pr = t6.recs.find((r) => r.side === 'patched');
  check(!!pr.pair, 'paired with original');
  check(item(t6.rep, 'files', (i) => i.code === 'bundle-diff' && /ضغط البيانات/.test(i.title)), 'compression change flagged');
  check(t6.rep.verdict === 'fail', 'recompressed -> fail');

  /* 6. zip with a translation inside */
  const zipBuf = makeZip([['patch/Menus_ar.json', JSON.stringify({ a: 'ﻢﻠﻋ' })]]);
  const t7 = await run([{ name: 'patch.zip', u8: zipBuf }], {});
  check(t7.recs.length === 1 && t7.recs[0].kind === 'translation' && t7.recs[0].from === 'patch.zip', 'zip expanded');

  /* 7. the repo's translations folder: JSON translations + glossary + a list of original hashes */
  const TR = path.join(__dirname, '..', '..', '..', 'examples', 'over-the-hill', 'translations');
  const t8 = await run(fs.readdirSync(TR).map((n) => file(path.join(TR, n))), {});
  check(t8.recs.find((r) => r.name === 'original_hashes.json').kind === 'manifest', 'original_hashes.json is a hash list');
  check(t8.rep.verdict === 'warn' && t8.rep.profile === 'shaping', 'logical translations -> warn, shaping assumed');
  check(!item(t8.rep, 'texts', (i) => /بدون عربي/.test(i.title)), 'hash list not reported as a text file without Arabic');
  check(PL.analyze.analyze(t8.recs, { profile: 'ltr-raw' }).verdict === 'fail', 'same translations as TextMeshPro -> fail');

  /* 8. empty input */
  check(PL.analyze.analyze([], {}).verdict === 'empty', 'empty verdict');
  /* fixes: symptom + prompt on every finding that needs one */
  {
    const F = PL.fixes;
    const plat = item(rep, 'files', (i) => i.code === 'platform');
    check(plat.symptom === 'crash' && /BuildTarget 44/.test(plat.prompt) && /\[القواعد\]/.test(plat.prompt), 'platform -> crash + prompt');
    check(plat.prompt.includes('localization-string-tables-english(en)_assets_all.bundle'), 'prompt carries the file names');
    check(item(rep, 'rules', (i) => i.code === 'over-en').symptom === 'english', 'over-en -> english');
    check(rep.expect.length && rep.expect[0].id === 'crash', 'expected screen led by crash: ' + rep.expect.map((e) => e.id));
    check(PL.analyze.toText(rep, recs).includes('أعراض محتملة بالشاشة'), 'text report lists expected screen');
    const noPrompt = rep.sections.flatMap((s) => s.items).filter((i) => (i.sev === 'fail') && !i.prompt);
    check(!noPrompt.length, 'every fail has a prompt: ' + noPrompt.map((i) => i.title));
    for (const k of Object.keys(F.SYMPTOMS)) {
      const f = F.forScreen(k, null, []);
      check(f.prompt.includes(F.SYMPTOMS[k].label) && f.prompt.length > 300, 'screen prompt ' + k);
    }
    const sb = F.forScreen('crash', rep, recs);
    check(sb.related.some((i) => i.code === 'platform') && sb.prompt.includes('ابدأ منها'), 'screen prompt links findings');
    const fake = { sections: [{ id: 'fonts', items: [{ sev: 'info', code: 'boxes-guide', title: 'x', detail: '' }, { sev: 'fail', code: 'missing', title: 'y', detail: '', chars: [0x0628] }] }], target: 'PS5' };
    F.attach(fake, []);
    check(/Fallback/.test(fake.sections[0].items[0].prompt) && /U\+0628/.test(fake.sections[0].items[1].prompt), 'boxes prompts mention merge + chars');
    check(Object.values(F.CODE_SYMPTOM).every((v) => F.SYMPTOMS[v]), 'all symptom ids valid');
    for (const code of Object.keys(F.CODE_SYMPTOM)) check(typeof F.ASK[code] === 'function' || ['atlas-unread'].includes(code), 'ask for ' + code);
  }
  /* "100% game" is prose, not a printf token */
  check(PL.arabic.tokenDiff('Achieve 100% game completion', 'أكمل اللعبة 100%').missing.length === 0, 'percent before a word is not a token');
  check(PL.arabic.tokenDiff('Score: %d', 'النتيجة').missing.join() === '%d', 'printf %d still a token');
  console.log(`analyze: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });

function makeZip(files) {
  const parts = [], cd = [];
  let off = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content), comp = zlib.deflateRawSync(data), nb = Buffer.from(name);
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    parts.push(lh, nb, comp);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc >>> 0, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    cd.push(c, nb);
    off += 30 + nb.length + comp.length;
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...parts, cdb, e]));
}
