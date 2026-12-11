/* Arabic text analysis: how a string is stored (logical / pre-shaped visual / pre-shaped logical),
   whether the letter forms are consistent, and per-string problems that break on screen. */
(function (PL) {
  'use strict';
  const D = PL.DATA;
  const JOIN = new Map(Object.entries(D.join).map(([k, v]) => [+k, v]));
  const FORMS = new Map(Object.entries(D.forms).map(([k, v]) => [+k, v]));
  const LIG = new Map(Object.entries(D.lig).map(([k, v]) => [+k, v]));
  const TRANS = new Set(D.transparent);

  const AR_ANY = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
  const AR_LETTER = /[ء-يٱ-ۓﭐ-﷿ﹰ-ﻼ]/;
  const TOKEN_RE = /\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|<[^<>]+>|%%|%(?:\d+\$)?[-+#0]*\d*(?:\.\d+)?[sdifuxXeEgGc@]|\[\/?[A-Za-z][^\]\n]{0,40}\]|\\[nrt]/g;
  const REVERSED_RE = /\}[A-Za-z_][A-Za-z0-9_.:]*\{|>[A-Za-z]+\/</;
  const MOJIBAKE_RE = /[ØÙÚÛ][\u0080-¿ŒœŠšŸŽžƒˆ˜–-•…‰‹›€™]/;
  const CONTROL_RE = /[​-‏‪-‮⁦-⁩؜﻿­]/g;

  function unit(cp) {
    if (TRANS.has(cp)) return 'T';
    const f = FORMS.get(cp);
    if (f) return { cp, base: f[0], tag: f[1], jt: JOIN.get(f[0]) || 'D', pres: true };
    const l = LIG.get(cp);
    if (l) return { cp, base: l[0].codePointAt(0), tag: l[1], jt: 'R', pres: true, lig: true };
    const j = JOIN.get(cp);
    if (j) return { cp, base: cp, tag: null, jt: j, pres: false };
    return null;
  }
  function runs(s) {
    const out = [];
    let cur = [];
    for (const ch of s) {
      const u = unit(ch.codePointAt(0));
      if (u === 'T') continue;
      if (u) cur.push(u); else if (cur.length) { out.push(cur); cur = []; }
    }
    if (cur.length) out.push(cur);
    return out;
  }
  function expect(units) {
    const n = units.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const cur = units[i].jt, prev = i ? units[i - 1].jt : null, next = i < n - 1 ? units[i + 1].jt : null;
      const jp = prev === 'D' && (cur === 'D' || cur === 'R');
      const jn = cur === 'D' && (next === 'D' || next === 'R');
      out[i] = jp && jn ? 'm' : jp ? 'f' : jn ? 'n' : 'i';
    }
    return out;
  }
  function score(units) {
    const e = expect(units);
    let good = 0, total = 0;
    for (let i = 0; i < units.length; i++) if (units[i].tag) { total++; if (units[i].tag === e[i]) good++; }
    return { good, total };
  }
  function classifyRun(run) {
    const letters = run.filter((u) => u.cp !== 0x0640);
    const pres = letters.filter((u) => u.pres).length;
    if (!pres) return 'logical';
    if (pres !== letters.length) return 'mixed';
    const f = score(run), b = score(run.slice().reverse());
    if (f.good === f.total && b.good === b.total) return 'ambiguous';
    if (b.good === b.total) return 'visual';
    if (f.good === f.total) return 'logical-shaped';
    return 'broken';
  }

  /* state of a whole string */
  function state(s) {
    if (!s || !AR_LETTER.test(s)) return { state: 'none', runs: 0 };
    const c = { logical: 0, visual: 0, 'logical-shaped': 0, ambiguous: 0, mixed: 0, broken: 0 };
    const rs = runs(s);
    for (const r of rs) c[classifyRun(r)]++;
    let st;
    if (c.broken) st = 'broken';
    else if (c.mixed || (c.logical && (c.visual || c['logical-shaped'] || c.ambiguous))) st = 'mixed';
    else if (c.logical) st = 'logical';
    else if (c.visual && c['logical-shaped']) st = 'mixed-order';
    else if (c.visual) st = 'visual';
    else if (c['logical-shaped']) st = 'logical-shaped';
    else st = 'shaped-ambiguous';
    return { state: st, runs: rs.length, counts: c };
  }

  const STATE_LABEL = {
    none: 'بدون عربي', logical: 'عربي عادي (غير مشكّل)', visual: 'مشكّل ومعكوس (جاهز لمحرك LTR)',
    'logical-shaped': 'مشكّل بترتيب عادي', 'shaped-ambiguous': 'مشكّل', mixed: 'خليط مشكّل وغير مشكّل',
    'mixed-order': 'خليط بترتيبين', broken: 'تشكيل غلط',
  };

  /* what each engine profile needs */
  const PROFILES = {
    'ltr-raw': { label: 'TextMeshPro / محرك بدون تشكيل (يرسم من اليسار)', ok: ['visual', 'shaped-ambiguous', 'none'] },
    'rtl-raw': { label: 'TextMeshPro مع خيار RTL (يعكس بدون تشكيل)', ok: ['logical-shaped', 'shaped-ambiguous', 'none'] },
    shaping: { label: 'محرك يشكّل العربي (Unreal / Godot 4 / متصفح)', ok: ['logical', 'none'], soft: ['logical-shaped', 'shaped-ambiguous'] },
  };
  function fit(st, profile) {
    const p = PROFILES[profile];
    if (p.ok.includes(st)) return 'ok';
    if (p.soft && p.soft.includes(st)) return 'soft';
    return 'bad';
  }
  function whyBad(st, profile) {
    if (st === 'broken') return 'أشكال الحروف ما تطابق ترتيبها: بتطلع حروف مقطعة أو في غير مكانها';
    if (st === 'mixed' || st === 'mixed-order') return 'النص نصه مشكّل ونصه لا: جزء منه بيطلع مقطّع أو معكوس';
    if (profile === 'ltr-raw') return st === 'logical' ? 'المحرك ما يشكّل: الحروف بتطلع مقطّعة ومعكوسة' : 'الترتيب عادي والمحرك يرسم من اليسار: الكلام بيطلع معكوس';
    if (profile === 'rtl-raw') return st === 'logical' ? 'المحرك ما يشكّل: الحروف بتطلع مقطّعة' : 'النص معكوس مسبقًا والمحرك يعكسه مرة ثانية: بيطلع معكوس';
    return 'النص مقلوب مسبقًا والمحرك يرتّبه بنفسه: بيطلع معكوس';
  }

  function tokens(s) { return (s.match(TOKEN_RE) || []).filter((token) => token !== '%%'); }
  function multiset(arr) { const m = new Map(); for (const x of arr) m.set(x, (m.get(x) || 0) + 1); return m; }
  function tokenDiff(en, ar) {
    const a = multiset(tokens(en)), b = multiset(tokens(ar));
    const missing = [], extra = [];
    for (const [k, n] of a) { const d = n - (b.get(k) || 0); for (let i = 0; i < d; i++) missing.push(k); }
    for (const [k, n] of b) { const d = n - (a.get(k) || 0); for (let i = 0; i < d; i++) extra.push(k); }
    return { missing, extra };
  }

  /* convert stored text to something a person can read (logical order, base letters) */
  function readable(s, st) {
    if (st === 'visual') {
      const ltr = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}0-9]+(?:[ .,:/%+-]+[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}0-9]+)*/gu;
      const mirror = {'(':')',')':'(','[':']',']':'[','{':'}','}':'{','<':'>','>':'<','«':'»','»':'«'};
      const plain = line => [...line].reverse().join('').normalize('NFKC')
        .replace(/[()[\]{}<>«»]/g,c=>mirror[c]).replace(ltr,w=>[...w].reverse().join(''));
      // A Smart String keeps its argument and branch order even in visual storage.
      return s.split('\n').map(line=>line.split(/(\{[\w.]+:plural:[^{}]*\})/g).reverse()
        .map(part=>/^\{[\w.]+:plural:/.test(part)
          ? part.replace(/(:plural:)([^{}]*)\}$/,(_,prefix,body)=>prefix+body.split('|').map(plain).join('|')+'}')
          : plain(part)).join('')).join('\n');
    }
    if (st === 'logical-shaped' || st === 'shaped-ambiguous') return s.normalize('NFKC');
    return s;
  }

  const STOP = new Set(['The', 'A', 'An', 'And', 'Or', 'Of', 'To', 'In', 'On', 'At', 'For', 'With', 'Your', 'You', 'Press', 'Hold', 'Select', 'Back', 'Yes', 'No', 'OK', 'Start', 'New', 'Game', 'Load', 'Save', 'Quit', 'Exit', 'Options', 'Settings', 'This', 'That', 'It', 'Is', 'Are', 'Be', 'Not', 'All', 'Off', 'On']);
  function latinNames(en) {
    const out = [];
    const re = /(^|[^A-Za-z])([A-Z][a-z]+(?:[A-Z][a-z]+)*|[A-Z]{2,}[a-z]*)(?![A-Za-z])/g;
    let m;
    while ((m = re.exec(en))) {
      const w = m[2];
      if (STOP.has(w) || w.length < 3) continue;
      const before = en.slice(0, m.index + m[1].length).trimEnd();
      if (!before || /[.!?:]$/.test(before)) continue;
      out.push(w);
    }
    return out;
  }

  /* analyse one translated row */
  function analyze(row, profile) {
    const ar = row.ar || '';
    const st = state(ar);
    const f = { state: st.state, issues: [] };
    const add = (sev, code, msg) => f.issues.push({ sev, code, msg });
    if (!ar.trim() && typeof row.en === 'string' && row.en.trim()) add('warn', 'empty', 'الترجمة فاضية');
    if (MOJIBAKE_RE.test(ar) || ar.includes('�')) add('fail', 'mojibake', 'ترميز تالف (حروف مثل Ø§ أو �): بتطلع رموز غريبة');
    if (st.state !== 'none') {
      const ft = fit(st.state, profile);
      if (ft === 'bad') add('fail', 'shape', whyBad(st.state, profile));
      else if (ft === 'soft') add('warn', 'shape-soft', 'النص مشكّل مسبقًا: يشتغل غالبًا بس بدون ربط ذكي للحروف');
    } else if (row.en && /[A-Za-z]{3}/.test(row.en) && ar.trim() && ar.trim() === row.en.trim()) add('warn', 'untranslated', 'مطابق للإنجليزي، قد يكون مقصودًا');
    if (REVERSED_RE.test(ar)) add('fail', 'reversed-token', 'متغير أو وسم مقلوب مثل }name{ أو >b/<');
    if (row.en !== undefined && row.en !== null) {
      const d = tokenDiff(row.en, ar);
      if (d.extra.length) add('fail', 'token-extra', 'متغيرات زايدة ما هي في الأصل: ' + d.extra.join(' '));
      if (d.missing.length) add('fail', 'token-missing', 'متغيرات ناقصة من الأصل: ' + d.missing.join(' '));
      const names = latinNames(row.en).filter((w) => !ar.includes(w));
      if (names.length) add('info', 'names', 'أسماء لاتينية ما لقيتها في الترجمة: ' + names.slice(0, 4).join('، '));
      const la = [...row.en].length, lb = [...ar].length;
      if (la >= 8 && lb > la * 1.8) add('info', 'length', 'أطول من الإنجليزي ' + (lb / la).toFixed(1) + ' مرة: ممكن يطلع برا مكانه');
    }
    const ctl = ar.match(CONTROL_RE);
    if (ctl) add('warn', 'control', 'رموز اتجاه مخفية (' + ctl.length + '): ممكن تطلع مربعات');
    if (profile !== 'shaping' && [...ar].some((c) => TRANS.has(c.codePointAt(0)))) add('warn', 'harakat', 'فيه تشكيل (حركات): في محرك ما يشكّل ممكن تطلع فوق حرف غلط');
    if (profile !== 'shaping' && st.state === 'visual' && ar.split('\n').some((l) => [...l].length > 70)) add('warn', 'long-line', 'سطر طويل (أكثر من 70 حرف): لو المحرك قسمه تلقائيًا بيتعكس ترتيب الأسطر');
    f.readable = readable(ar, st.state);
    f.sev = f.issues.some((i) => i.sev === 'fail') ? 'fail' : f.issues.some((i) => i.sev === 'warn') ? 'warn' : 'ok';
    return f;
  }

  function charsUsed(strings) {
    const set = new Set();
    for (const s of strings) for (const ch of s || '') { const cp = ch.codePointAt(0); if (cp > 32 && !TRANS.has(cp) && !(cp >= 0x200B && cp <= 0x200F) && !(cp >= 0x202A && cp <= 0x202E) && !(cp >= 0x2066 && cp <= 0x2069)) set.add(cp); }
    return set;
  }
  const isArabicCp = (cp) => (cp >= 0x0600 && cp <= 0x06FF) || (cp >= 0x0750 && cp <= 0x077F) || (cp >= 0x08A0 && cp <= 0x08FF) || (cp >= 0xFB50 && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF);

  PL.arabic = { state, analyze, tokens, tokenDiff, readable, charsUsed, isArabicCp, PROFILES, STATE_LABEL, fit, AR_ANY, AR_LETTER, isTransparent: (cp) => TRANS.has(cp) };
})(globalThis.PL = globalThis.PL || {});
