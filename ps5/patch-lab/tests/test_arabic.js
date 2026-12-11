// node tests/test_arabic.js — string state classification + token checks on the 1,499-string corpus
const fs = require('fs'); const path = require('path');
for (const f of ['data.js', 'bytes.js', 'arabic.js', 'formats.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL, A = PL.arabic;
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, '_arabic_ref.json')));
let ok = 0, bad = 0; const check = (c, msg) => { if (c) ok++; else { bad++; if (bad < 25) console.log('FAIL', msg); } };
const tally = (arr) => { const t = {}; for (const s of arr) { const st = A.state(s).state; t[st] = (t[st] || 0) + 1; } return t; };
for (const k of Object.keys(ref)) console.log(k.padEnd(8), JSON.stringify(tally(ref[k])));
for (const s of ref.logical) check(['logical', 'none'].includes(A.state(s).state), 'logical: ' + s.slice(0, 40));
for (const s of ref.visual) check(['visual', 'shaped-ambiguous', 'none'].includes(A.state(s).state), 'visual: ' + s.slice(0, 40));
for (const s of ref.lshaped) check(['logical-shaped', 'shaped-ambiguous', 'none'].includes(A.state(s).state), 'lshaped: ' + s.slice(0, 40));
const br = ref.broken.filter((s, i) => s !== ref.visual[i]);
// a corrupted string can still be a valid shaping by coincidence (e.g. words made only of right-joining letters)
const brokenShare = br.filter(s => A.state(s).state === 'broken').length / br.length;
const passShare = br.filter(s => A.state(s).state === 'visual').length / br.length;
console.log(`corrupted: ${(brokenShare * 100).toFixed(1)}% flagged broken, ${(passShare * 100).toFixed(2)}% still look valid`);
check(brokenShare > 0.99, 'corrupted strings flagged broken > 99%');
check(passShare < 0.005, 'corrupted strings passing as visual < 0.5%');
// fit per engine
check(A.fit('visual', 'ltr-raw') === 'ok' && A.fit('logical', 'ltr-raw') === 'bad' && A.fit('visual', 'shaping') === 'bad' && A.fit('logical', 'shaping') === 'ok', 'engine fit');
// tokens
const d = A.tokenDiff('Hello {name}, you have {count:plural:item|items} <b>now</b> %s', 'مرحبا {name} لديك {count:plural:عنصر|عناصر} <b>الآن</b>');
check(d.missing.length === 2 && d.missing.includes('%s'), 'token missing detects %s and changed plural');
const row = A.analyze({ en: 'Hi {name}', ar: 'هلا }eman{' }, 'shaping');
check(row.issues.some(i => i.code === 'reversed-token') && row.issues.some(i => i.code === 'token-missing'), 'reversed token + missing');
check(A.analyze({ ar: 'Ø§Ù„Ø¹Ø±Ø¨ÙŠØ©' }, 'shaping').issues.some(i => i.code === 'mojibake'), 'mojibake');
// readable() of a visual string returns the logical text
let same = 0, tot = 0;
for (let i = 0; i < ref.visual.length; i++) { const v = ref.visual[i]; if (v.includes('\n') || A.state(v).state !== 'visual') continue; tot++; if (A.readable(v, 'visual') === ref.logical[i].normalize('NFKC')) same++; }
console.log(`readable(): ${same}/${tot} single-line visual strings convert back exactly`);
check(same === tot && tot >= 1378, 'readable exact on reference corpus');
// formats
const p = PL.formats.parse('﻿{"a":"س","b":{"c":"ص"}}', 'x.json');
check(p.entries.length === 2 && p.entries[1].key === 'b/c' && p.notes.some(n => /BOM/.test(n.msg)), 'json nested + BOM note');
const c = PL.formats.parse('key,en,ar\nhello,Hello,"مرحبا, يا"\n', 'x.csv');
check(c.entries.length === 1 && c.entries[0].en === 'Hello' && c.entries[0].text === 'مرحبا, يا', 'csv');
const po = PL.formats.parse('msgid "Start"\nmsgstr "ابدأ"\n\nmsgctxt "menu"\nmsgid "Quit"\nmsgstr "خروج"\n', 'x.po');
check(po.entries.length === 2 && po.entries[1].key === 'menu' && po.entries[1].en === 'Quit', 'po');
const x = PL.formats.parse('<entries><entry name="MAIN_START">ابدأ</entry><entry name="Q">&lt;b&gt;خروج</entry></entries>', 'x.xml');
check(x.entries.length === 2 && x.entries[1].text === '<b>خروج', 'xml entries');
const inv = PL.formats.parse(JSON.stringify([{ id: 'k1', en: 'Start', logical_ar: 'ابدأ', display_ar: 'ﺃﺪﺑﺍ' }]), 'inventory.json');
check(inv.entries[0].text === 'ﺃﺪﺑﺍ' && inv.entries[0].en === 'Start' && inv.entries[0].logical === 'ابدأ', 'inventory records');
console.log(`arabic: ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
