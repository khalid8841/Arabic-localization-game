/* Patch Lab: analyse a whole localisation project (a GitHub repo downloaded as ZIP, or a folder).
   Every finding carries the file, the line, the code at that line and a ready prompt that sends an
   agent back to that exact place. Runs the same in the browser and in Node (tools/analyze_repo.js). */
(function (PL) {
  'use strict';
  const SEV_RANK = { fail: 0, warn: 1, info: 2 };
  const TEXT_EXT = /\.(json|csv|po|xml|txt|md|py|ps1|bat|cmd|sh|js|ts|cs|ini|cfg|yml|yaml|toml|lua|gd)$/i;
  const GAME_BIN = /\.(bundle|assets|ress|resource|pak|ucas|utoc|pck|unity3d)$/i;
  const dec = (u8) => PL.decodeUtf8 ? PL.decodeUtf8(u8) : new TextDecoder('utf-8').decode(u8);
  const lineOf = (text, idx) => { let n = 1; for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n; };
  const lineText = (text, n) => (text.split('\n')[n - 1] || '').replace(/\r$/, '');

  /* JSON with key -> line map and duplicate keys (JSON.parse silently keeps the last one) */
  function scanJson(text) {
    const out = { keys: new Map(), dups: [], error: null, value: null };
    try { out.value = JSON.parse(text.replace(/^﻿/, '')); }
    catch (e) {
      const m = /position (\d+)/.exec(e.message) || /column (\d+)/.exec(e.message);
      let line = 1, col = 1;
      const lc = /line (\d+) column (\d+)/.exec(e.message);
      if (lc) { line = +lc[1]; col = +lc[2]; }
      else if (m) { line = lineOf(text, +m[1]); col = +m[1] - text.lastIndexOf('\n', +m[1] - 1); }
      out.error = { msg: e.message, line, col };
      return out;
    }
    /* key positions in flat objects: "key": at any depth, path-less (good enough for string tables) */
    const re = /"((?:[^"\\]|\\.)*)"\s*:/g;
    const stack = [new Set()];
    let m, depth = 0, last = 0;
    while ((m = re.exec(text))) {
      for (let i = last; i < m.index; i++) { const c = text[i]; if (c === '{') { depth++; stack[depth] = new Set(); } else if (c === '}') depth = Math.max(0, depth - 1); }
      last = m.index + m[0].length;
      let k; try { k = JSON.parse('"' + m[1] + '"'); } catch (e) { k = m[1]; }
      const line = lineOf(text, m.index);
      if (stack[depth] && stack[depth].has(k)) out.dups.push({ key: k, line });
      else if (stack[depth]) stack[depth].add(k);
      if (!out.keys.has(k)) out.keys.set(k, line);
    }
    return out;
  }

  /* Arabic words only: Latin runs (names, links, other languages) are not reversed back reliably */
  const words = (s) => (s.normalize('NFKC').match(/[\u0621-\u064A\u0660-\u0669]+/g) || []).sort().join(' ');
  const parenGap = (s) => { let d = 0; for (const c of s) { if (c === '(') d++; else if (c === ')') d--; } return Math.abs(d); };

  function finding(f) { return Object.assign({ sev: 'warn', line: 0, snippet: '' }, f); }

  async function analyzeProject(files, meta, progress) {
    meta = meta || {};
    const say = (m) => { if (progress) progress(m); };
    /* strip the single root folder GitHub puts in its ZIPs */
    const roots = new Set(files.map((f) => f.path.split('/')[0]));
    if (roots.size === 1 && files.every((f) => f.path.includes('/'))) { const r = [...roots][0] + '/'; for (const f of files) f.path = f.path.slice(r.length); }
    files = files.filter((f) => f.path && !/(^|\/)\.git\//.test(f.path));
    const byPath = new Map(files.map((f) => [f.path, f]));
    const text = new Map();
    for (const f of files) if (TEXT_EXT.test(f.path) && f.u8.length < 8 * 1024 * 1024) text.set(f.path, dec(f.u8));
    const out = [];
    const add = (f) => { out.push(finding(f)); };
    const has = (re) => [...text.keys()].filter((p) => re.test(p));

    /* ---- engine / target from manifests ---- */
    let engine = '', target = meta.target || 'PS5';
    for (const p of has(/manifest\.json$/i)) { const j = scanJson(text.get(p)); if (j.value && j.value.engine) engine = String(j.value.engine); }

    /* ---- 1. JSON files ---- */
    say('أفحص ملفات JSON');
    const translations = [];
    for (const p of has(/\.json$/i)) {
      const t = text.get(p), j = scanJson(t);
      if (j.error) { add({ sev: 'fail', rule: 'json-parse', file: p, line: j.error.line, col: j.error.col, title: 'ملف JSON خربان', why: 'خطأ صيغة: ' + j.error.msg + '. أي أداة أو لعبة تقرأه بتطيح أو تتجاهله.', fix: 'صحّح الصيغة عند السطر ' + j.error.line + ' (فاصلة ناقصة أو زايدة، علامة تنصيص، قوس).' }); continue; }
      for (const d of j.dups) add({ sev: 'warn', rule: 'json-dup', file: p, line: d.line, title: 'مفتاح مكرر: «' + d.key + '»', why: 'JSON ياخذ آخر قيمة بس، والأولى تضيع بدون ما أحد يدري.', fix: 'احذف واحد من التكرارين أو وحّدهم، بعد ما تتأكد أي ترجمة الصحيحة.' });
      const v = j.value;
      const flat = v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).filter((x) => typeof x === 'string').length;
      if (flat && Object.values(v).some((x) => typeof x === 'string' && PL.arabic.AR_LETTER.test(x))) translations.push({ path: p, value: v, keys: j.keys });
    }

    /* ---- 2. translation texts (source files: logical Arabic expected) ---- */
    say('أفحص نصوص الترجمة');
    const isUnity = /unity/i.test(engine) || files.some((f) => /\.bundle$|\.assets$/i.test(f.path));
    const TEXT_RULE = {
      mojibake: ['fail', 'نص بترميز تالف', 'بيطلع رموز غريبة مثل Ø§ بدل العربي.', 'أعد حفظه UTF-8 من المصدر.'],
      'reversed-token': ['fail', 'متغير أو وسم مقلوب', 'اللعبة ما بتعرفه وبيطلع كنص أو تطيح.', 'رجّعه بالشكل الصحيح ({name} و<b>).'],
      control: ['warn', 'رموز اتجاه مخفية', 'خطوط الألعاب غالبًا ما فيها RLM/LRM وتطلع مربعات.', 'احذف الرموز المخفية.'],
      empty: ['warn', 'ترجمة فاضية', 'مكانها بيطلع فاضي في اللعبة.', 'ترجمها (ترجمة بشرية).'],
      harakat: ['info', 'تشكيل (حركات)', 'المحرك ما يشكّل: الحركة ممكن تطلع منفصلة أو فوق حرف غلط.', 'جرّبها على الشاشة، ولو طلعت غلط احذف الحركات من النص المعروض.'],
    };
    const perRule = {};
    for (const tr of translations) {
      for (const [k, s] of Object.entries(tr.value)) {
        if (typeof s !== 'string') continue;
        const a = PL.arabic.analyze({ ar: s }, 'shaping');
        const codes = a.issues.map((i) => i.code).filter((c) => TEXT_RULE[c]);
        if (isUnity && [...s].some((c) => PL.arabic.isTransparent(c.codePointAt(0)))) codes.push('harakat');
        for (const c of new Set(codes)) {
          perRule[c] = (perRule[c] || 0) + 1;
          if (perRule[c] > 12) continue;
          const [sev, title, why, fix] = TEXT_RULE[c];
          add({ sev, rule: 'text-' + c, file: tr.path, line: tr.keys.get(k) || 0, key: k, title: title + ': «' + k + '»', why, fix, text: s });
        }
      }
    }
    for (const [c, n] of Object.entries(perRule)) if (n > 12) add({ sev: 'info', rule: 'text-' + c + '-more', file: translations[0].path, title: 'و' + (n - 12) + ' نص ثاني فيه «' + TEXT_RULE[c][1] + '»', why: 'عرضت أول 12 بس.', fix: TEXT_RULE[c][3] });
    /* the English locale renamed to Arabic */
    for (const tr of translations) for (const [k, s] of Object.entries(tr.value)) {
      if (/^locales?\/en$|(^|[/._])en(glish)?$/i.test(k) && typeof s === 'string' && PL.arabic.AR_LETTER.test(s)) add({ sev: 'fail', rule: 'over-en', file: tr.path, line: tr.keys.get(k) || 0, key: k, title: 'لغة English صار اسمها عربي', why: 'المفتاح «' + k + '» = «' + s + '»: العربي انكتب مكان الإنجليزي وضاعت English.', fix: 'خلّ English كما هي، وأضف خانة لغة ثانية اسمها «العربية» بجدول مستقل.' });
    }

    /* ---- 3. built string tables vs source translations ---- */
    const bundles = files.filter((f) => /localization-string-tables|string.?tables?/i.test(f.path) && /\.bundle$/i.test(f.path));
    if (bundles.length && translations.length && PL.loader && PL.analyze) {
      say('أقارن الجداول المبنية بملفات الترجمة');
      const items = files.filter((f) => /localization.*\.bundle$/i.test(f.path)).map((f) => ({ name: f.path.split('/').pop(), u8: f.u8 }));
      try {
        const recs = await PL.loader.ingest(items, 'patched');
        await PL.loader.scanAll(recs);
        const { rows, facts } = PL.analyze.gatherRows(recs);
        const src = new Map();
        for (const tr of translations) for (const [k, s] of Object.entries(tr.value)) if (typeof s === 'string') src.set(k, { s, tr });
        const bundleName = bundles[0].path;
        if (facts.arOverEnglish.length) add({ sev: 'fail', rule: 'over-en-table', file: bundleName, title: 'جداول الإنجليزي صارت عربي (' + facts.arOverEnglish.join('، ') + ')', why: 'الحزمة المبنية تكتب العربي فوق جدول English، فاللعبة تفقد الإنجليزي.', fix: 'ابنِ جدول عربي مستقل بلغة ar واسم «العربية»، وخلّ جدول English كما هو.' });
        let lost = 0, brackets = 0, missing = 0;
        const kn = (k) => String(k).replace(/^unmapped_/, '');
        for (const r of rows) {
          const e = src.get(String(r.key)) || src.get('unmapped_' + r.key);
          if (!e) continue;
          const st = PL.arabic.state(r.ar).state;
          if (st !== 'visual' || /:plural:/.test(e.s)) continue;
          const back = PL.arabic.readable(r.ar, st);
          if (words(back) !== words(e.s)) {
            if (++lost <= 10) add({ sev: 'fail', rule: 'built-diff', file: e.tr.path, line: e.tr.keys.get(String(r.key)) || 0, key: String(r.key), title: 'الجدول المبني ما يطابق الترجمة: «' + r.key + '»', why: 'كلمات انحذفت أو زادت بين ملف الترجمة و' + bundleName.split('/').pop() + '. يعني الحزمة انبنت من نسخة ثانية أو الأداة أكلت كلمات.', fix: 'أعد بناء هالنص من ملف الترجمة وقارن الكلمات.', text: e.s, built: back });
          } else if (parenGap(r.ar) !== parenGap(e.s)) {
            if (++brackets <= 10) add({ sev: 'warn', rule: 'built-brackets', file: e.tr.path, line: e.tr.keys.get(String(r.key)) || 0, key: String(r.key), title: 'أقواس بتطلع خربانة بالشاشة: «' + r.key + '»', why: 'عدد الأقواس المفتوحة والمسكّرة في الترجمة متساوي، بس في الجدول المبني صار غير متساوي (قوس انقلب أو تحرك مكانه). يصير غالبًا مع روابط وكلمات إنجليزية داخل العربي، وبيطلع بالشاشة مثل «(mod.io (https…».', fix: 'عالج المقاطع اللاتينية (الروابط) كوحدة وحدة قبل العكس، أو اكسر السطر قبلها، وتأكد إن كل سطر أقواسه متوازنة.', text: e.s, built: r.ar });
          }
        }
        const built = new Set(rows.map((r) => String(r.key)));
        for (const [k, e] of src) if (!built.has(kn(k))) { if (++missing <= 6) add({ sev: 'warn', rule: 'built-missing', file: e.tr.path, line: e.tr.keys.get(k) || 0, key: k, title: 'نص ما وصل للجدول المبني: «' + k + '»', why: 'المفتاح موجود في ملف الترجمة بس ما لقيته في الحزمة المبنية (أو انكتب برقم بدل الاسم).', fix: 'تأكد إن المفتاح ينبني باسمه، أو احذفه إذا مو مستخدم.' }); }
        if (lost > 10) add({ sev: 'fail', rule: 'built-diff-more', file: bundleName, title: 'و' + (lost - 10) + ' نص ثاني ما يطابق', why: '', fix: 'أعد بناء الجدول كامل من ملفات الترجمة.' });
        meta.built = { rows: rows.length, lost, brackets, missing };
      } catch (err) { add({ sev: 'info', rule: 'built-unread', file: bundles[0].path, title: 'ما قدرت أقرأ الجدول المبني', why: err.message, fix: '' }); }
    }

    /* ---- 4. manifest hashes ---- */
    say('أتحقق من البصمات');
    for (const p of has(/manifest\.json$/i)) {
      const j = scanJson(text.get(p));
      if (!j.value || !j.value.files) continue;
      const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
      for (const [k, e] of Object.entries(j.value.files)) {
        const name = String(e.rel_path || k).split(/[\\/]/).pop();
        const f = byPath.get(dir + name);
        if (!f || !e.patched_sha256) continue;
        const h = new PL.Sha256(); h.update(f.u8); const got = PL.hex(h.digest()).toLowerCase();
        const want = String(e.patched_sha256).toLowerCase();
        if (got !== want) add({ sev: 'fail', rule: 'hash', file: p, line: j.keys.get('patched_sha256') ? lineOfKeyNear(text.get(p), k) : 0, title: 'بصمة «' + name + '» ما تطابق المانيفست', why: 'المانيفست يقول ' + want.slice(0, 16) + '… والملف ' + got.slice(0, 16) + '…: المثبّت بيرفض أو بيركّب ملف غير المقصود.', fix: 'حدّث البصمة بعد آخر بناء، أو أعد بناء الملف.' });
      }
    }
    function lineOfKeyNear(t, k) { const i = t.indexOf('"' + k + '"'); return i < 0 ? 0 : lineOf(t, i); }

    /* ---- 5. scripts: verification claims, whole-container copies ---- */
    say('أقرأ السكربتات');
    const readme = (text.get('README.md') || '') + (text.get('README_AR.md') || '');
    const claimsObject = /object[- ]level|الكائن(ات)? (المعدلة )?فقط|على مستوى الكائن/i.test(readme);
    for (const p of has(/\.(py|ps1|sh|bat|cmd)$/i)) {
      const t = text.get(p), L = t.split('\n');
      L.forEach((ln, i) => {
        const n = i + 1;
        /* "verified" printed without a comparison anywhere near it */
        if (/(print|Write-\w+|echo|log)\b.*(verif|تحقق)/i.test(ln) && !/(SUCCESS|OK).*backup/i.test(ln)) {
          const cmp = L.slice(Math.max(0, i - 15), i + 3).some((x) => /(==|!=|-eq\b|-ne\b|assert)/.test(x) && /(sha|hash|digest)/i.test(x));
          if (!cmp) add({ sev: 'fail', rule: 'fake-verify', file: p, line: n, snippet: ln.trim(), title: 'يقول «تم التحقق» بدون ما يتحقق', why: 'السطر يطبع إن الملف متحقق منه، بس ما فيه مقارنة بصمة قبله: لو الملف طلع غلط بيقول «VERIFIED» برضو.', fix: 'قارن البصمة بالمتوقعة (patched_sha256 من المانيفست)، واطبع VERIFIED بس إذا تطابقت، وإلا وقف ورجّع النسخة الأصلية.' });
        }
        /* whole Unity container copied over the game's file */
        if (/(shutil\.copy2?|Copy-Item|copy\s|cp\s)/i.test(ln) && /(bundle|assets|src_str|src_ass|payload)/i.test(ln + (L[i - 1] || '') + (L[i - 2] || ''))) {
          const ctx = L.slice(Math.max(0, i - 3), i + 1).join('\n');
          if (/\.bundle|_assets_all|src_str|src_ass|payload_dir/i.test(ctx) && !/backup/i.test(ctx))
            add({ sev: claimsObject ? 'fail' : 'warn', rule: 'whole-copy', file: p, line: n, snippet: ln.trim(), title: 'ينسخ حزمة Unity كاملة فوق ملف اللعبة', why: (claimsObject ? 'الـREADME يقول التعديل على مستوى الكائن فقط، بس هالسطر ينسخ الحزمة كاملة. ' : '') + 'هذا يعني ملف اللعبة كله منشور بالمستودع (حقوق)، ولو تحدّثت اللعبة الحزمة القديمة تكسر الكائنات الثانية.', fix: 'طبّق التعديل على الكائنات المتغيرة فقط داخل الحزمة الأصلية (مثل ما يسوي patch_unity_file)، وانشر الكائنات بس مو الحزمة.' });
        }
        /* UnityPy save() makes output depend on the library version */
        if (/\.save\(\)/.test(ln) && /UnityPy/.test(t)) {
          const req = text.get(has(/requirements\.txt$/i)[0] || '') || '';
          const unp = /UnityPy\s*(>=|>|~=)?\s*[\d.]*\s*$/im.exec(req);
          if (unp && unp[1] !== '==' && /patched_sha256/i.test([...text.values()].join('\n').slice(0, 2e6))) add({ sev: 'warn', rule: 'unpinned-save', file: p, line: n, snippet: ln.trim(), title: 'الناتج يعتمد على نسخة UnityPy', why: 'السكربت يعيد كتابة الحاوية بـUnityPy، وrequirements فيها «' + unp[0].trim() + '» بدون تثبيت نسخة. نسخة ثانية تكتب بايتات مختلفة، فبصمة patched_sha256 في المانيفست ما بتطابق عند غيرك.', fix: 'ثبّت نسخة UnityPy (==) اللي انحسبت فيها البصمات، أو تحقق من الكائنات بدل بصمة الملف كامل.' });
        }
      });
      /* Python: catches nothing when a required module is missing */
      if (/\.ps1$/i.test(p) && /python/i.test(t) && /requirements\.txt/i.test([...text.keys()].join('|')) && !/pip\s+install|-m\s+pip/i.test(t)) {
        const n = L.findIndex((l) => /Get-Command python/i.test(l)) + 1;
        if (n > 0) add({ sev: 'warn', rule: 'no-deps', file: p, line: n, snippet: L[n - 1].trim(), title: 'يشغّل بايثون بدون ما يتأكد من المكتبات', why: 'يلقى python ويشغّل السكربت مباشرة. إذا UnityPy مو مثبتة يطيح في نص التركيب.', fix: 'تأكد من المكتبات قبل أي تعديل (python -c "import UnityPy") أو ثبّتها من requirements.txt، ووقف قبل ما تلمس ملفات اللعبة.' });
      }
    }

    /* ---- 6. game binaries in the repo, platform ---- */
    const bins = files.filter((f) => GAME_BIN.test(f.path));
    if (bins.length) add({ sev: 'warn', rule: 'game-files', file: bins[0].path, title: bins.length + ' ملف من ملفات اللعبة منشور بالمستودع', why: 'ملفات اللعبة نفسها (' + bins.map((b) => b.path.split('/').pop()).slice(0, 3).join('، ') + ') منشورة علنًا. هذا ملك الناشر، وقاعدتك: لا نشر ملفات اللعبة المرقّعة علنًا.', fix: 'انشر رقعة الكائنات بس (فروقات) واطلب من المستخدم ملفات لعبته الأصلية.' });
    const pcPaths = [];
    for (const [p, t] of text) { const i = t.search(/StandaloneWindows(64)?/); if (i >= 0) pcPaths.push({ p, line: lineOf(t, i), s: lineText(t, lineOf(t, i)).trim() }); }
    if (pcPaths.length && target === 'PS5') add({ sev: 'info', rule: 'pc-only', file: pcPaths[0].p, line: pcPaths[0].line, snippet: pcPaths[0].s, title: 'المشروع لنسخة الكمبيوتر (Windows)', why: 'المسارات StandaloneWindows: أرقام الكائنات وصيغة الأطلس تختلف في نسخة PS5، فما ينفع تركيبه على السوني كما هو.', fix: 'للسوني: نفس الخطوات على ملفات دمب PS5 (BuildTarget 44) مع تبليط الأطلس.' });

    /* ---- 7. markdown links to missing files ---- */
    for (const p of has(/\.md$/i)) {
      const t = text.get(p), dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
      const re = /\[[^\]]*\]\(([^)\s#]+)(#[^)]*)?\)/g;
      let m;
      while ((m = re.exec(t))) {
        const u = m[1];
        if (/^(https?:|mailto:|#)/i.test(u)) continue;
        const target2 = normPath(dir + decodeURIComponent(u));
        if (!byPath.has(target2) && !files.some((f) => f.path.startsWith(target2.replace(/\/$/, '') + '/'))) add({ sev: 'warn', rule: 'md-link', file: p, line: lineOf(t, m.index), snippet: m[0], title: 'رابط لملف مو موجود: ' + u, why: 'الرابط في الشرح يودّي لملف أو مجلد ما هو في المستودع.', fix: 'صحّح المسار أو أضف الملف.' });
      }
    }
    function normPath(p) { const o = []; for (const s of p.split('/')) { if (s === '..') o.pop(); else if (s !== '.' && s !== '') o.push(s); } return o.join('/') + (p.endsWith('/') ? '/' : ''); }

    /* ---- 8. Khalid's rules on the glossary: names stay Latin ---- */
    for (const p of has(/glossary\.json$/i)) {
      const j = scanJson(text.get(p));
      if (!j.value) continue;
      const names = [];
      const walk = (o) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') walk(v); else if (typeof v === 'string' && /^[A-Z][a-zü]+(\s[A-Z][a-zü]+)*$/.test(k) && PL.arabic.AR_LETTER.test(v) && !/[A-Za-z]/.test(v)) names.push([k, v, j.keys.get(k)]); } };
      walk(j.value);
      if (names.length) add({ sev: 'info', rule: 'names', file: p, line: names[0][2] || 0, title: names.length + ' اسم انترجم عربي في القاموس', why: 'مثل «' + names.slice(0, 3).map((x) => x[0] + ' ← ' + x[1]).join('»، «') + '». قاعدتك: الأسماء تبقى لاتينية (قاعدة خالد، مو قاعدة المشروع).', fix: 'لو بتستخدم المشروع لتعريباتك: خلّ أسماء الشخصيات والأماكن لاتينية.' });
    }

    /* sort, attach links and prompts */
    out.sort((a, b) => SEV_RANK[a.sev] - SEV_RANK[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
    const blob = meta.repo ? 'https://github.com/' + meta.repo + '/blob/' + (meta.sha || 'HEAD') + '/' : null;
    for (const f of out) {
      if (!f.snippet && f.line && text.has(f.file)) f.snippet = lineText(text.get(f.file), f.line).trim().slice(0, 240);
      f.url = blob ? blob + f.file.split('/').map(encodeURIComponent).join('/') + (f.line ? '#L' + f.line : '') : null;
      f.where = f.file + (f.line ? ':' + f.line : '');
      f.prompt = promptFor(f, meta);
    }
    const counts = { fail: 0, warn: 0, info: 0 };
    for (const f of out) counts[f.sev]++;
    const rep = { meta: Object.assign({ engine, files: files.length, translations: translations.map((t) => t.path), at: meta.at || null }, meta), counts, findings: out };
    rep.promptAll = promptAll(rep);
    rep.issueText = issueText(rep);
    return rep;
  }

  function header(meta) {
    return ['أنت تراجع مشروع تعريب' + (meta.repo ? ' https://github.com/' + meta.repo : '') + (meta.sha ? ' (commit ' + meta.sha.slice(0, 7) + ')' : '') + '.', 'مختبر التعريب حلّل المشروع ولقى المشكلة تحت. لا تخمّن: افتح الملف والسطر وأثبت السبب قبل أي تعديل.'];
  }
  function promptFor(f, meta) {
    const L = header(meta);
    L.push('', '[وين الغلط]', 'الملف: ' + f.file + (f.line ? ' سطر ' + f.line : ''));
    if (f.url) L.push('الرابط: ' + f.url);
    if (f.key) L.push('المفتاح: ' + f.key);
    if (f.snippet) L.push('الكود: ' + f.snippet);
    if (f.text) L.push('الترجمة: ' + f.text);
    if (f.built) L.push('اللي انبنى فعلًا: ' + f.built.replace(/\n/g, ' ⏎ '));
    L.push('', '[المشكلة]', f.title + (f.why ? ': ' + f.why : ''));
    L.push('', '[المطلوب]', '1) ارجع للملف والسطر فوق وقل لي بالضبط وين الغلط (السطر والجزء) وليش هو غلط، بالدليل.', '2) اقترح الإصلاح: ' + (f.fix || 'حسب السبب') + '', '3) نفّذ تغيير واحد بس، وأعطني الفرق (diff) وطريقة أتأكد إنه انحل.');
    L.push('', '[القواعد] حلّل قبل ما تعدّل. تغيير واحد. لا تغيّر صيغة ملفات اللعبة. لا ترجمة آلية. لا تنشر ملفات اللعبة علنًا.');
    return L.join('\n');
  }
  function promptAll(rep) {
    const L = header(rep.meta);
    L.push('', 'المشاكل (' + rep.findings.filter((f) => f.sev !== 'info').length + ')، الأخطر أول:');
    rep.findings.filter((f) => f.sev !== 'info').forEach((f, i) => L.push((i + 1) + ') [' + (f.sev === 'fail' ? 'خربان' : 'تنبيه') + '] ' + f.where + (f.key ? ' (' + f.key + ')' : '') + ': ' + f.title + (f.fix ? '. الحل المقترح: ' + f.fix : '')));
    L.push('', 'المطلوب: لكل مشكلة ارجع للملف والسطر، وقل وين الغلط بالضبط وليش. رتّب خطة إصلاح (تغيير واحد في كل خطوة) وابدأ بالأخطر، ولا تنفّذ قبل ما أوافق على الخطة.');
    return L.join('\n');
  }
  function issueText(rep) {
    const L = ['## مراجعة من مختبر التعريب', '', 'حلّلت المشروع' + (rep.meta.sha ? ' عند commit `' + rep.meta.sha.slice(0, 7) + '`' : '') + ' ولقيت هالأشياء. كل بند فيه الملف والسطر:', ''];
    for (const f of rep.findings.filter((x) => x.sev !== 'info')) {
      L.push('- **' + f.title + '** (' + (f.url ? '[' + f.where + '](' + f.url + ')' : '`' + f.where + '`') + ')');
      if (f.why) L.push('  ' + f.why);
      if (f.fix) L.push('  الاقتراح: ' + f.fix);
    }
    L.push('', 'شكرًا على المشروع.');
    return L.join('\n');
  }

  PL.project = { analyzeProject, scanJson };
})(globalThis.PL = globalThis.PL || {});
