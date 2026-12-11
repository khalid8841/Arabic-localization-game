// node tests/test_project.js — project analysis on a small synthetic repo (ZIP-like file list)
const path = require('path');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'hash.js', 'font.js', 'arabic.js', 'formats.js', 'atlas.js', 'unity.js', 'loader.js', 'fixes.js', 'analyze.js', 'project.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
let ok = 0, bad = 0;
const check = (c, m) => { if (c) ok++; else { bad++; console.log('FAIL', m); } };
const enc = (s) => new TextEncoder().encode(s);
const files = [
  ['proj-main/README.md', '# مشروع\nالتعديل على مستوى الكائن فقط (Object-Level).\nشوف [الأداة](tools/missing.py) و[الترجمة](tr/Menus_ar.json).\n'],
  ['proj-main/tr/Menus_ar.json', '{\n  "a": "ابدأ",\n  "b": "خروج",\n  "a": "ابدأ اللعبة",\n  "c": "Ø§Ù„Ø®Ø±ÙˆØ¬",\n  "locales/en": "العربية",\n  "d": "مرحبا\u200F"\n}\n'],
  ['proj-main/tr/Broken_ar.json', '{\n  "x": "نص",\n  "y": "نص ثاني"\n  "z": "خطأ"\n}\n'],
  ['proj-main/tools/install.py', 'import shutil, hashlib\n\ndef main():\n    shutil.copy2(payload_dir / "strings_assets_all.bundle", dst)\n    print("SUCCESS: applied and verified")\n'],
  ['proj-main/tools/ok.py', 'def v(a, b):\n    if sha(a) == b:\n        print("verified")\n'],
].map(([p, s]) => ({ path: p, u8: enc(s) }));
(async () => {
  const rep = await PL.project.analyzeProject(files, { repo: 'me/proj', sha: 'abc1234' });
  const f = (rule) => rep.findings.filter((x) => x.rule === rule);
  check(f('json-parse').length === 1 && f('json-parse')[0].file === 'tr/Broken_ar.json' && f('json-parse')[0].line === 4, 'json parse error at line 4: ' + JSON.stringify(f('json-parse')[0] && f('json-parse')[0].line));
  check(f('json-dup').length === 1 && f('json-dup')[0].line === 4, 'duplicate key line 4');
  check(f('text-mojibake').length === 1 && f('text-mojibake')[0].line === 5, 'mojibake at line 5');
  check(f('text-control').length === 1 && f('text-control')[0].key === 'd', 'control char row d');
  check(f('over-en').length === 1 && f('over-en')[0].line === 6, 'english locale renamed line 6');
  check(f('whole-copy').length === 1 && f('whole-copy')[0].sev === 'fail' && f('whole-copy')[0].line === 4, 'whole copy vs object-level README');
  check(f('fake-verify').length === 1 && f('fake-verify')[0].file === 'tools/install.py' && f('fake-verify')[0].line === 5, 'fake verify only in install.py');
  check(f('md-link').length === 1 && /missing\.py/.test(f('md-link')[0].title), 'missing md link only');
  const w = f('whole-copy')[0];
  check(w.url === 'https://github.com/me/proj/blob/abc1234/tools/install.py#L4', 'github line link ' + w.url);
  check(w.prompt.includes('tools/install.py سطر 4') && w.prompt.includes('ارجع للملف') && w.prompt.includes('shutil.copy2'), 'prompt points back to the line with the code');
  check(rep.promptAll.includes('tools/install.py:4') && rep.issueText.includes('#L4'), 'overall prompt and issue text with locations');
  check(rep.findings[0].sev === 'fail', 'sorted by severity');
  console.log(`project: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
