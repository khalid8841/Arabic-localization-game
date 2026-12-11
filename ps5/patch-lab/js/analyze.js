/* The verdict engine: turns loaded files into a report with a verdict (fail / warn / ok / empty)
   and grouped findings (fonts, texts, files, rules). Synchronous: everything slow (scans, object
   comparisons, hashes) has already been done by the loader and stored on the file records. */
(function (PL) {
  'use strict';
  const AR = () => PL.arabic;
  const SEV_RANK = { fail: 0, warn: 1, info: 2, ok: 3 };
  const PART_LABEL = { fail: 'خربان', warn: 'يحتاج تأكد', ok: 'سليم حسب الفحص', unknown: 'ما تحقّق' };
  const cpHex = (cp) => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
  const isArabic = (cp) => PL.arabic.isArabicCp(cp);
  const isArabicLetterish = (cp) => isArabic(cp) && !PL.arabic.isTransparent(cp) && cp !== 0x060C && cp !== 0x061B && cp !== 0x061F && cp !== 0x0640 && !(cp >= 0x0660 && cp <= 0x0669);
  const PROFILE_SHORT = { 'ltr-raw': 'TextMeshPro', 'rtl-raw': 'TextMeshPro + RTL', shaping: 'محرك يشكّل' };

  function stripMarkup(s) {
    return String(s || '').replace(/<[^<>\n]{1,80}>/g, '').replace(/\{[^{}\n]{0,60}\}/g, '').replace(/%(?:\d+\$)?[-+#0]*\d*(?:\.\d+)?[sdifuxXeEgGc@]/g, '').replace(/\\[nrt]/g, ' ');
  }
  function neededChars(rows, profile) {
    const set = new Set();
    for (const r of rows) {
      let s = stripMarkup(r.ar);
      if (profile === 'shaping') s = s.normalize('NFKC');
      for (const ch of s) {
        const cp = ch.codePointAt(0);
        if (cp <= 32 || (cp >= 0x200B && cp <= 0x200F) || (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xFEFF || cp === 0x00A0) continue;
        set.add(cp);
      }
    }
    return set;
  }
  const arabicRatio = (texts) => { let n = 0, a = 0; for (const t of texts) { if (!t) continue; n++; if (PL.arabic.AR_LETTER.test(t)) a++; } return n ? a / n : 0; };
  const collectionOf = (t) => (t.locale && t.name.endsWith('_' + t.locale) ? t.name.slice(0, -t.locale.length - 1) : t.name.replace(/_[^_]+$/, ''));
  const isEnglish = (code) => /^en\b|^en[-_]/i.test(code || '') || code === 'en';
  const isArabicCode = (code, name) => /^ar\b|^ar[-_]/i.test(code || '') || /arab|العربي|عربي/i.test(name || '');

  /* ---------- strings ---------- */
  function gatherRows(recs) {
    const patched = recs.filter((r) => r.side === 'patched');
    const origs = recs.filter((r) => r.side === 'original');
    const rows = [];
    const facts = { unityTargets: [], unityOthers: 0, i2: [], locales: [], arOverEnglish: [], textFiles: [], noArabicFiles: [], encodedAssets: [] };
    const all = (list, k) => list.flatMap((r) => (r.scan ? r.scan[k].map((x) => Object.assign({ rec: r }, x)) : []));

    /* keys for Unity tables: SharedTableData by collection name */
    const sharedBy = new Map();
    for (const s of all(recs, 'sharedTables')) if (!sharedBy.has(s.collection) || s.rec.side === 'patched') sharedBy.set(s.collection, s.keys);
    const pTables = all(patched, 'stringTables'), oTables = all(origs, 'stringTables');
    const isTarget = (t) => isArabicCode(t.locale) || arabicRatio(t.entries.map((e) => e.text)) >= 0.2;
    /* English source by collection: patched non-target English tables first, then originals */
    const enBy = new Map();
    for (const t of [...pTables.filter((t) => !isTarget(t) && isEnglish(t.locale)), ...oTables.filter((t) => isEnglish(t.locale) && arabicRatio(t.entries.map((e) => e.text)) < 0.2)]) {
      const c = collectionOf(t);
      if (!enBy.has(c)) enBy.set(c, new Map(t.entries.map((e) => [e.id, e.text])));
    }
    for (const t of pTables) {
      if (!isTarget(t)) { facts.unityOthers++; continue; }
      const c = collectionOf(t), keys = sharedBy.get(c), en = enBy.get(c);
      facts.unityTargets.push({ name: t.name, locale: t.locale, file: t.rec.name, n: t.entries.length, hasEn: !!en });
      if (isEnglish(t.locale)) facts.arOverEnglish.push(t.name);
      for (const e of t.entries) rows.push({ key: keys && keys.get(e.id) ? keys.get(e.id) : e.id, id: e.id, ar: e.text, en: en ? en.get(e.id) : undefined, src: t.name, file: t.rec.name });
    }
    facts.locales = all(recs, 'locales').map((l) => ({ code: l.code, name: l.localeName, side: l.rec.side, file: l.rec.name }));

    /* I2 Localization */
    for (const s of all(patched, 'i2')) {
      let ai = s.languages.findIndex((l) => isArabicCode(l.code, l.name));
      let over = null;
      if (ai < 0) {
        let best = -1, bestR = 0;
        for (let k = 0; k < s.languages.length; k++) { const r = arabicRatio(s.terms.map((t) => t.values[k])); if (r > bestR) { bestR = r; best = k; } }
        if (best >= 0 && bestR >= 0.2) { ai = best; over = s.languages[best]; }
      }
      if (ai < 0) continue;
      const ei = s.languages.findIndex((l, k) => k !== ai && isEnglish(l.code));
      facts.i2.push({ name: s.name, file: s.rec.name, language: s.languages[ai], over });
      if (over) facts.arOverEnglish.push(s.name + ' (' + (over.name || over.code) + ')');
      for (const t of s.terms) rows.push({ key: t.term, ar: t.values[ai] || '', en: ei >= 0 ? t.values[ei] : undefined, src: s.name + ' / ' + (s.languages[ai].name || s.languages[ai].code), file: s.rec.name });
    }

    /* English is paired by collection for localized TextAssets and standalone exports. */
    const LANG_TA = /^([A-Z]{2}(?:_TW)?)_(.+)$/;
    const standalone = (records) => records.filter((r) => r.text).map((r) => ({
      rec: r, name: r.name.replace(/\.(?:json|csv|tsv|txt|xml|po|pot|xlf|xliff)$/i, ''), entries: r.text.entries,
    }));
    const unityText = (records, englishOnly = false) => all(records, 'textAssets')
      .filter((ta) => {
        const name = ta.name || '';
        if (!ta.text || /^char_?list|^LineBreaking/i.test(name)) return false;
        const locale = LANG_TA.exec(name)?.[1];
        return locale === 'EN' || (!englishOnly && !locale);
      })
      .map((ta) => ({ name: ta.name, entries: PL.formats.parse(ta.text, ta.name).entries }));
    const origEn = new Map();
    const enByColl = new Map();
    const plainPatched = standalone(patched);
    const originalText = [...standalone(origs), ...unityText(origs)];
    for (const { name, entries } of [...originalText, ...plainPatched, ...unityText(patched, true)]) {
      const m = LANG_TA.exec(name || '');
      if (!m || m[1] !== 'EN' || enByColl.has(m[2]) || entries.some((e) => PL.arabic.AR_LETTER.test(e.text))) continue;
      enByColl.set(m[2], new Map(entries.map((e) => [e.key, e.text])));
    }
    for (const { name, entries } of originalText) {
      if (LANG_TA.test(name || '')) continue;
      for (const e of entries) {
        const value = e.en ?? e.text;
        if (value && !PL.arabic.AR_LETTER.test(value) && !origEn.has(e.key)) origEn.set(e.key, value);
      }
    }
    const enFor = (name, key) => {
      const match = LANG_TA.exec(name || '');
      return match ? enByColl.get(match[2])?.get(key) : origEn.get(key);
    };

    /* TextAssets inside Unity files */
    for (const ta of all(patched, 'textAssets')) {
      if (ta.text === null || ta.text === undefined) continue;
      if (/^char_?list|^LineBreaking/i.test(ta.name || '')) continue; /* glyph lists for font baking, not text */
      if (!PL.arabic.AR_LETTER.test(ta.text)) {
        if (ta.text.length > 256 && /^[A-Za-z0-9+/=\s]+$/.test(ta.text.slice(0, 4096))) facts.encodedAssets.push(ta.name);
        continue;
      }
      let parsed;
      try { parsed = PL.formats.parse(ta.text, ta.name); } catch (e) { parsed = { entries: [] }; }
      for (const e of parsed.entries) rows.push({ key: e.key, ar: e.text, en: e.en !== undefined ? e.en : enFor(ta.name, e.key), src: 'TextAsset ' + ta.name, file: ta.rec.name });
    }
    /* other Arabic strings found in objects */
    for (const s of all(patched, 'arabicStrings')) rows.push({ key: s.obj + (s.field ? ' › ' + s.field : ''), ar: s.text, src: s.obj, file: s.rec.name });

    /* plain translation files */
    for (const { rec: r, name, entries: ents } of plainPatched) {
      const ratio = PL.formats.arabicRatio(ents);
      facts.textFiles.push({ name: r.name, format: r.text.format, n: ents.length, ratio });
      if (!ents.length || ratio === 0) { facts.noArabicFiles.push(r.name); continue; }
      for (const e of ents) rows.push({ key: e.key, ar: e.text, en: e.en !== undefined ? e.en : enFor(name, e.key), src: r.name, file: r.name });
    }
    rows.forEach((r, i) => { r.i = i; });
    return { rows, facts };
  }

  function resolveProfile(opts, hasUnity, rows) {
    if (opts.profile && opts.profile !== 'auto') return { profile: opts.profile, why: 'اخترته من الإعدادات', sure: true };
    if (hasUnity) return { profile: 'ltr-raw', why: 'ملفات Unity: غالبًا TextMeshPro، يرسم الحروف زي ما هي من اليسار بدون تشكيل', sure: true };
    const c = { v: 0, l: 0 };
    for (const r of rows) { const s = PL.arabic.state(r.ar).state; if (s === 'visual' || s === 'shaped-ambiguous') c.v++; else if (s === 'logical') c.l++; }
    if (!c.v && !c.l) return { profile: 'ltr-raw', why: 'ما فيه نص عربي كافي أحدد منه', sure: false };
    if (c.v >= c.l) return { profile: 'ltr-raw', why: 'النص مشكّل ومعكوس، فافترضت محرك ما يشكّل (زي TextMeshPro في Unity)', sure: false };
    return { profile: 'shaping', why: 'النص عربي عادي غير مشكّل، فافترضت محرك يشكّل بنفسه (زي Unreal أو Godot 4)', sure: false };
  }

  /* ---------- fonts ---------- */
  function gatherFonts(recs) {
    const list = [];
    const add = (f) => { f.uid = 'f' + list.length; list.push(f); return f; };
    const fromTtf = (name, ttf, side, file, pathId, origin) => {
      let p = null, err = null;
      if (ttf) { try { p = PL.font.parse(ttf); } catch (e) { err = e.message; } }
      return add({ kind: 'ttf', name, side, file, pathId: pathId || null, origin, ttf: ttf || null, parsed: p, error: err, cps: p ? p.cps : new Set(), family: p ? p.family : '', gsub: p ? p.gsub : [] });
    };
    for (const r of recs) {
      if (r.kind === 'font') fromTtf(r.font ? r.font.full || r.name : r.name, r.ttf, r.side, r.name, null, 'file');
      if (r.scan) {
        for (const f of r.scan.fonts) fromTtf(f.name, f.ttf, r.side, r.name + ' › ' + f.file, f.pathId, 'unity');
        for (const t of r.scan.tmpFonts) add({ kind: 'tmp', name: t.name, side: r.side, file: r.name + ' › ' + t.file, group: r.id + ':' + t.file, pathId: t.pathId, static: t.unicodes, mode: t.mode, method: t.method, source: t.source ? String(t.source.pathId) : null, sourceFile: t.source ? t.source.fileId : null, external: t.fallbacks.some(x=>x.fileId!==0), fallbacks: t.fallbacks.filter(x=>x.fileId===0).map((x) => String(x.pathId)), family: t.family || '', atlas: t.atlas || null, rects: t.rects || null, atlasWidth: t.atlasWidth, atlasHeight: t.atlasHeight, material: t.material });
      }
      if (r.payload) {
        for (const g of r.payload.groups) {
          for (const f of g.fonts) { const e = fromTtf(f.name, f.ttf, r.side, r.name + ' › ' + g.name, f.pathId, 'payload'); e.group = r.id + ':' + g.name; }
          for (const t of g.tmpFonts) add({ kind: 'tmp', name: t.name, side: r.side, file: r.name + ' › ' + g.name, group: r.id + ':' + g.name, pathId: t.pathId, static: t.unicodes, mode: t.mode, method: t.method, source: t.source ? String(t.source.pathId) : null, sourceFile: 0, external: t.fallbacks.some(x=>x.fileId!==0), fallbacks: t.fallbacks.filter(x=>x.fileId===0).map((x) => String(x.pathId)), family: '' });
        }
      }
    }
    /* unity fonts inside the same SerializedFile share a group id with their TMP assets */
    for (const f of list) if (f.kind === 'ttf' && f.origin === 'unity' && !f.group) { const r = recs.find((x) => x.name === f.file.split(' › ')[0] && x.side === f.side); f.group = (r ? r.id : '') + ':' + f.file.split(' › ')[1]; }
    const byGroup = new Map();
    for (const f of list) if (f.group) { const k = f.group + '#' + f.pathId; byGroup.set(k, f); }
    for (const f of list) {
      if (f.kind !== 'tmp') continue;
      f.sourceFont = f.source && f.sourceFile === 0 ? byGroup.get(f.group + '#' + f.source) || null : null;
      f.fallbackFonts = f.fallbacks.map((id) => byGroup.get(f.group + '#' + id)).filter(Boolean);
    }
    /* effective coverage of TMP assets: static table + source font when dynamic + fallbacks */
    // Per-root traversal also handles cyclic fallback graphs without caching partial unions.
    for (const root of list) {
      const pending = [root], seen = new Set(), cover = new Set();
      let uncertain = false;
      while (pending.length) {
        const f = pending.pop();
        if (seen.has(f)) continue;
        seen.add(f);
        for (const cp of (f.kind === 'tmp' ? f.static : f.cps)) cover.add(cp);
        if (f.kind !== 'tmp') continue;
        if (f.method !== 'typetree' || f.external || f.fallbacks.length !== f.fallbackFonts.length) uncertain = true;
        if (f.mode !== 0 && f.sourceFont) {
          pending.push(f.sourceFont);
          if (f.mode == null) uncertain = true;
        }
        pending.push(...f.fallbackFonts);
      }
      root.cover = cover;
      root.uncertain = uncertain;
    }
    for (const f of list) {
      let a = 0, pres = 0;
      for (const c of f.cover) { if (c >= 0x0621 && c <= 0x064A) a++; else if ((c >= 0xFE70 && c <= 0xFEFC) || (c >= 0xFB50 && c <= 0xFDFF)) pres++; }
      f.arabicLetters = a; f.arabicForms = pres;
      f.hasArabic = a >= 20 || pres >= 60;
    }
    return list;
  }

  /* ---------- report ---------- */
  /* SDF atlas of TMP assets: the edge is alpha 128; PS5 reads atlases SW_4K_S tiled */
  const atlasMemo = new WeakMap();
  function atlasOf(f) {
    const t = f.atlas;
    if (!t || !t.pixels || !PL.atlas) return null;
    if (!atlasMemo.has(t)) atlasMemo.set(t, PL.atlas.analyzeAtlas(t.pixels, t.w, t.h, f.rects));
    return atlasMemo.get(t);
  }
  const LAYOUT = { tiled: 'مبلّط SW_4K_S', linear: 'خطي', unknown: 'غير محسوم' };
  function storage(t) { return (t.stream ? 'مبثوث في ' + t.stream.path.split('/').pop() + ' عند ' + t.stream.offset : 'داخل الكائن (inline)') + '، pre=' + (t.pre === null ? '?' : t.pre ? 'True' : 'False'); }
  function atlasChecks(tmps, oFonts, opts, item, hasArabicText) {
    for (const f of tmps) {
      const t = f.atlas;
      if (!t || f.side !== 'patched') continue;
      const arStatic = [...f.static].some((c) => (c >= 0x0621 && c <= 0x064A) || (c >= 0xFE70 && c <= 0xFEFC));
      if (!arStatic) continue;
      const o = oFonts.find((x) => x.kind === 'tmp' && x.name === f.name && x.atlas);
      const ot = o ? o.atlas : null;
      if (t.format !== 1) { item('fonts', 'info', 'أطلس «' + f.name + '» صيغته ' + t.format + ' مو Alpha8', 'فحص ألفا SDF يشتغل على Alpha8 بس.'); continue; }
      if (!t.pixels) { item('fonts', 'warn', 'ما قدرت أقرأ أطلس «' + f.name + '»', (t.error || 'بدون بيانات') + '. ارفع الحزمة كاملة (مع ملف .resS إذا كان منفصل) عشان أفحص الأطلس.', { code: 'atlas-unread' }); continue; }
      const a = atlasOf(f), oa = o ? atlasOf(o) : null;
      const vs = oa ? ' (الأصلي: max ' + oa.linear.max + '، فوق 128 ' + oa.linear.pctGt128 + '%)' : '';
      if (a.linear.max < 128) item('fonts', 'fail', 'أطلس «' + f.name + '» ما يوصل حافة SDF', 'أعلى ألفا ' + a.linear.max + ' وحافة الحرف في شيدر TMP عند 128: الحروف ما بتنرسم أبدًا' + vs + '.', { code: 'atlas-dim' });
      else item('fonts', 'info', 'ألفا أطلس «' + f.name + '»', 'max ' + a.linear.max + '، المتوسط ' + a.linear.mean + '، فوق 128 ' + a.linear.pctGt128 + '%' + (a.inside ? '، ' + a.inside.share + '% من البكسلات الساطعة داخل مستطيلات الحروف' : '') + vs + '.', { code: 'atlas-alpha' });
      const oLayout = oa ? oa.layout : null;
      if (opts.target === 'PS5' && a.layout === 'linear') {
        const sure = oLayout === 'tiled';
        item('fonts', sure ? 'fail' : 'warn', 'أطلس «' + f.name + '» خطي والسوني يقرأ مبلّط', 'الحروف بتطلع مشوّشة مبعثرة (نفس Silksong v9). بلّط الأطلس SW_4K_S مثل الأصل. ' + a.why + (sure ? '. الأصلي مبلّط.' : '.'), { code: 'atlas-linear' });
      } else if (opts.target !== 'PS5' && a.layout === 'tiled') {
        item('fonts', 'warn', 'أطلس «' + f.name + '» مبلّط PS5', 'نسخة PC تقرأ الأطلس خطي: بيطلع مشوّش هناك.', { code: 'atlas-tiled' });
      } else if (a.layout !== 'unknown') item('fonts', 'ok', 'ترتيب أطلس «' + f.name + '»: ' + LAYOUT[a.layout], a.why + (oLayout ? '. الأصلي: ' + LAYOUT[oLayout] : ''));
      if (ot) {
        const d = [];
        if (!!t.stream !== !!ot.stream) d.push('التخزين: ' + storage(ot) + ' ← ' + storage(t));
        else if (t.pre !== ot.pre) d.push('m_IsPreProcessed: ' + ot.pre + ' ← ' + t.pre);
        if (t.w !== ot.w || t.h !== ot.h) d.push('المقاس: ' + ot.w + '×' + ot.h + ' ← ' + t.w + '×' + t.h);
        if (t.mips !== ot.mips) d.push('MipCount: ' + ot.mips + ' ← ' + t.mips);
        const sizeOnly = d.length === 1 && (t.w !== ot.w || t.h !== ot.h) && t.mips === ot.mips;
        const fits = a.inside && a.inside.share >= 99;
        const sizes = [['عرض جدول الخط', f.atlasWidth, t.w], ['ارتفاع جدول الخط', f.atlasHeight, t.h],
          ['_TextureWidth', f.material?.get('_TextureWidth'), t.w], ['_TextureHeight', f.material?.get('_TextureHeight'), t.h]];
        const mismatched = sizes.filter(([, value, expected]) => Number.isFinite(value) && value !== expected);
        if (mismatched.length) {
          item('fonts', 'fail', 'أبعاد أطلس «' + f.name + '» ما تطابق الخط أو الخامة',
            mismatched.map(([name, value, expected]) => name + ' = ' + value + '، المفترض ' + expected).join('؛ '), { code: 'atlas-dimensions' });
        }
        if (sizeOnly && fits && !mismatched.length) {
          const verified = sizes.every(([, value, expected]) => value === expected);
          item('fonts', verified ? 'ok' : 'info', 'مستطيلات الحروف تتوافق مع تكبير أطلس «' + f.name + '»',
            d[0] + '، والتطابق ' + a.inside.share + '٪. ' + (verified ? 'أبعاد الخط والخامة مطابقة.' : 'تعذّر التحقق من بعض أبعاد الخط أو الخامة.'), { code: 'atlas-grown' });
        } else if (d.length && !mismatched.length) {
          item('fonts', 'warn', 'خصائص أطلس «' + f.name + '» تختلف عن الأصل',
            d.join('؛ ') + '. راجع اتساق حجم الأطلس والجدول والخامة والتخزين.', { code: 'atlas-format' });
        }
        if (oa?.inside && oa.mirrored && a.inside && a.mirrored && a.inside.bright >= 128 &&
            oa.inside.share >= 90 && oa.inside.share - oa.mirrored.share >= 25 &&
            a.mirrored.share >= 90 && a.mirrored.share - a.inside.share >= 25) {
          item('fonts', 'warn', 'تطابق أطلس «' + f.name + '» يرجّح انعكاس اتجاه Y',
            'الأصل يطابق المستطيلات في اتجاهها الحالي، والمرقّع يطابقها بعد عكس Y (' + a.inside.share + '٪ ← ' + a.mirrored.share + '٪). قارن منطقة الحروف الجديدة وحدها قبل تغيير الأطلس.', { code: 'atlas-y' });
        }
      }
    }
    if (hasArabicText && tmps.some((f) => f.side === 'patched' && f.mode === 0 && f.hasArabic)) {
      item('fonts', 'info', 'إذا طلعت مربعات متساوية بالشاشة', 'مربعات بنفس المقاس لكل حرف = TMP ما لقى الحرف في الخط ولا بدائله فرسم رمز الحرف المفقود، والأطلس ما له دخل. حروف مشوّشة بأحجام مختلفة = الأطلس أو تبليطه. فراغ = ألفا أو الأطلس ما ارتفع. لو عدد المربعات = عدد الحروف حتى للحروف الموجودة بالجدول العربي، الـfallback ما اشتغل: ادمج العربي داخل الخط نفسه (ps5/BOXES_PLAYBOOK_AR.md).', { code: 'boxes-guide' });
    }
  }

  function analyze(recs, opts) {
    opts = Object.assign({ target: 'PS5', profile: 'auto' }, opts || {});
    const patched = recs.filter((r) => r.side === 'patched');
    const origs = recs.filter((r) => r.side === 'original');
    const sections = { fonts: [], texts: [], files: [], rules: [] };
    const item = (sec, sev, title, detail, extra) => { const it = Object.assign({ sev, title, detail: detail || '' }, extra || {}); sections[sec].push(it); return it; };

    if (!patched.length) {
      return { verdict: 'empty', headline: 'ارفع ملفات التعريب', sub: origs.length ? 'رفعت الأصلية بس: ارفع الملفات المرقّعة أو ملف الترجمة عشان أحكم عليه' : 'اسحب الملفات المرقّعة أو ملف الترجمة هنا', sections: [], rows: [], fonts: [], profile: null, counts: {}, stats: {} };
    }
    const hasUnity = recs.some((r) => r.sfs.length || r.payload);
    const { rows, facts } = gatherRows(recs);
    const prof = resolveProfile(opts, hasUnity, rows);
    const profile = prof.profile;

    /* --- texts --- */
    let arabicRows = 0;
    const byCode = new Map();
    const stateCount = {};
    for (const r of rows) {
      r.a = PL.arabic.analyze(r, profile);
      stateCount[r.a.state] = (stateCount[r.a.state] || 0) + 1;
      if (r.a.state !== 'none') arabicRows++;
      for (const is of r.a.issues) { if (!byCode.has(is.code)) byCode.set(is.code, []); byCode.get(is.code).push(r); }
    }
    if (!prof.sure && rows.length) item('texts', 'warn', 'ما أعرف محرك اللعبة: افترضت «' + PROFILE_SHORT[profile] + '»', prof.why + '. إذا افتراضي غلط، النص كله بيطلع مقطّع أو معكوس. اختر المحرك الصحيح من «المحرك» فوق.', { code: 'profile' });
    const TEXT_ISSUES = [
      ['mojibake', 'fail', 'نص بترميز تالف', 'بيطلع رموز غريبة بدل العربي (حروف مثل Ø§). احفظ الملف بترميز UTF-8.'],
      ['shape', 'fail', 'نص بيطلع مقطّع أو معكوس', null],
      ['reversed-token', 'fail', 'متغيرات أو وسوم مقلوبة', 'مثل }name{ أو >b/<: اللعبة ما بتعرفها وبتطلع كنص أو بتطيح.'],
      ['token-missing', 'fail', 'متغيرات ناقصة عن الإنجليزي', 'مكانها بيطلع فاضي أو اللعبة بتطيح لما تعبّيها.'],
      ['token-extra', 'fail', 'متغيرات زايدة عن الإنجليزي', 'ممكن تطلع كنص غريب أو تطيّح اللعبة.'],
      ['shape-soft', 'warn', 'نص مشكّل مسبقًا في محرك يشكّل', 'يشتغل غالبًا بس ربط الحروف مو ذكي.'],
      ['control', 'warn', 'رموز اتجاه مخفية', 'محارف مثل RLM/LRM: خطوط الألعاب غالبًا ما فيها هالرموز وتطلع مربعات.'],
      ['harakat', 'warn', 'حركات تشكيل', 'في محرك ما يشكّل الحركة تطلع منفصلة أو فوق حرف غلط.'],
      ['long-line', 'warn', 'أسطر طويلة مشكّلة بدون تقسيم', 'لو اللعبة قسمت السطر تلقائيًا بيطلع السطر الأخير فوق والأول تحت.'],
      ['empty', 'warn', 'ترجمات فاضية', 'مكانها بيطلع فاضي في اللعبة.'],
      ['untranslated', 'warn', 'نصوص مطابقة للإنجليزي', 'راجعها حسب نطاق التعريب. قد تكون أسماء تُركت بالإنجليزية عمدًا.'],
      ['length', 'info', 'نصوص أطول بكثير من الإنجليزي', 'ممكن تطلع برا الإطار أو تنقص.'],
      ['names', 'info', 'أسماء لاتينية ما لقيتها في الترجمة', 'قاعدتك: الأسماء تبقى لاتينية.'],
    ];
    for (const [code, sev, title, detail] of TEXT_ISSUES) {
      const list = byCode.get(code);
      if (!list || !list.length) continue;
      const d = code === 'shape' ? summarizeShape(list, profile) : detail;
      const sec = code === 'names' ? 'rules' : 'texts';
      item(sec, sev, title + ' (' + list.length + ')', d, { code, rowIds: list.map((r) => r.i), examples: list.slice(0, 3).map((r) => r.key) });
    }
    if (rows.length && arabicRows === 0) item('texts', 'fail', 'ما لقيت ولا نص عربي', 'الملفات ما فيها ترجمة عربية. تأكد إنك رفعت الملف الصح.');
    if (!rows.length) {
      const anyText = patched.some((r) => r.text || (r.scan && (r.scan.stringTables.length || r.scan.i2.length || r.scan.textAssets.length)));
      if (anyText) item('texts', 'warn', 'ما لقيت نصوص عربية في الملفات المرقّعة', 'فيه جداول نصوص بس كلها بدون عربي.');
      else item('texts', 'info', 'ما فيه ملفات نصوص', 'رفعت ملفات بدون نصوص (خطوط أو صور). أفحص اللي رفعته بس.');
    }
    for (const f of facts.noArabicFiles) item('texts', 'warn', 'ملف بدون عربي: «' + f + '»', 'الملف انقرأ بس ما فيه ولا نص عربي.');
    for (const r of patched) if (r.text) for (const n of r.text.notes) item('files', n.sev, '«' + r.name + '»: ' + n.msg, '');
    if (facts.encodedAssets.length) item('texts', 'info', 'نصوص مشفّرة أو مرمّزة', 'ما أقدر أقرأ: ' + facts.encodedAssets.slice(0, 5).join('، ') + '. بعض الألعاب تشفّر ملفات اللغة.');
    if (rows.length && !byCode.has('shape') && arabicRows) item('texts', 'ok', 'التشكيل والاتجاه مناسبين لـ' + PROFILE_SHORT[profile], arabicRows + ' نص عربي');
    const withoutEnglish = rows.filter((r) => r.a.state !== 'none' && typeof r.en !== 'string').length;
    if (withoutEnglish) item('texts', 'warn', 'متغيرات ' + withoutEnglish + ' نص عربي ما تحققت منها',
      'ما توفر مرجع إنجليزي مطابق لهذي النصوص. ارفع جدول الإنجليزي لنفس المجموعة في «الأصلية».', { code: 'token-no-source' });

    /* --- fonts --- */
    const fonts = gatherFonts(recs);
    const pFonts = fonts.filter((f) => f.side === 'patched');
    const oFonts = fonts.filter((f) => f.side === 'original');
    const shadow = new Set(pFonts.map((f) => f.kind + ':' + f.name));
    const active = pFonts.length ? pFonts.concat(oFonts.filter((f) => !shadow.has(f.kind + ':' + f.name))) : oFonts;
    const need = neededChars(rows.filter((r) => r.a.state !== 'none'), profile);
    const needAr = [...need].filter(isArabic);
    const union = new Set();
    for (const f of active) for (const c of f.cover) union.add(c);
    const tmps = active.filter((f) => f.kind === 'tmp');
    const viaFallback = [], unresolved = [], ownTable = [];
    /* a font that other fonts only borrow from (Arabic SDF in Silksong) is not the fix: the screen draws with the main font */
    const borrowed = new Set(tmps.flatMap((t) => t.fallbackFonts || []));
    for (const t of tmps) {
      if (t.external || t.fallbacks.length !== t.fallbackFonts.length) unresolved.push(t.name);
      const indirect = needAr.filter(c => !t.static.has(c) && t.cover.has(c));
      /* a font that carries all but a handful of the needed letters in its own table is the v20 fix; the few left out are named, not hidden */
      const ownMiss = needAr.filter((c) => !t.static.has(c));
      if (t.side === 'patched' && !borrowed.has(t) && needAr.length && ownMiss.length <= Math.max(2, Math.floor(needAr.length * 0.03))) ownTable.push({ name: t.name, miss: ownMiss });
      /* static TMP font whose Arabic comes only through fallbacks: on PS5 this drew boxes (Silksong v15–v19); merging fixed it (v20) */
      /* old TMP assets (Silksong) have no population mode: without a source font they cannot add glyphs either */
      const isStatic = t.mode === 0 || ((t.mode === null || t.mode === undefined) && !t.source);
      if (indirect.length && isStatic && opts.target === 'PS5' && t.side === 'patched') viaFallback.push({ t, indirect });
      else if (indirect.length) item('fonts','warn',t.name+' • '+indirect.length+' حرف خارج الجدول الأساسي','التغطية تعتمد على مصدر ديناميكي أو خط بديل. اختبر الشاشة التي تستخدم هذا الخط. '+indirect.slice(0,8).map(c=>'U+'+c.toString(16).toUpperCase()).join(' '),{code:'indirect'});
      const prev = oFonts.filter(o=>o.kind==='tmp' && o.name===t.name);
      if(t.side==='patched' && prev.length===1) {
        if(String(prev[0].pathId)!==String(t.pathId)) item('fonts','warn',t.name+' • تغيّر PathID','راجع مرجع الخط في الإصدار الحالي قبل البناء.');
        if(prev[0].mode===0 && [1,2].includes(t.mode)) item('fonts','warn',t.name+' • تحوّل الخط من ثابت إلى ديناميكي','قابلية الكتابة في الأطلس غير مثبتة. اعزل التغيير قبل تجربة الجهاز.');
      }
    }
    if (unresolved.length) item('fonts', 'warn', unresolved.length + ' خط يشير لخط بديل في ملف ثاني أو مرجعه ما انحل', 'ارفع الملف المرتبط وتحقق من مرجع الملف (FileID) والكائن (PathID) معًا.', { code: 'fallback-unresolved', fonts: unresolved });
    if (ownTable.length) {
      const full = ownTable.filter((o) => !o.miss.length), part = ownTable.filter((o) => o.miss.length);
      if (full.length) item('fonts', 'ok', 'كل الحروف العربية داخل جدول الخط نفسه: ' + full.map((o) => o.name).join('، '), 'ما يعتمد على خط بديل. هذا اللي اشتغل في Silksong v20.', { fonts: full.map((o) => o.name) });
      for (const o of part) {
        const uses = o.miss.map((c) => { const ch = String.fromCodePoint(c); return { c, n: rows.filter((r) => r.a.state !== 'none' && String(r.ar).includes(ch)).length }; });
        item('fonts', 'ok', 'حروف النص داخل جدول « ' + o.name + ' » نفسه (' + (needAr.length - o.miss.length) + ' من ' + needAr.length + ')', 'ما يعتمد على خط بديل. هذا اللي اشتغل في Silksong v20.', { fonts: [o.name] });
        item('fonts', 'warn', o.miss.length + ' رمز ناقص من جدول « ' + o.name + ' »: ' + uses.map((u) => String.fromCodePoint(u.c) + ' ' + cpHex(u.c)).join('، '),
          'مستخدم في ' + uses.map((u) => u.n + ' نص').join('، ') + '. مكانه بيطلع مربع في الشاشات اللي تستخدم هذا الخط.',
          { code: 'own-missing', fonts: [o.name], chars: o.miss, uses });
      }
    }
    if (viaFallback.length) {
      const all = [...new Set(viaFallback.flatMap((x) => x.indirect))];
      item('fonts', 'fail', viaFallback.length + ' خط TextMeshPro ثابت يعتمد على البديل للعربي وقد يظهر مربعات',
        'رصدت ' + all.length + ' رمز عربي خارج الجداول الأساسية وموجودًا في الخطوط البديلة. في Silksong كانت النتيجة مربعات في v15–v19، واشتغل خط القصيدة بعد الدمج في v20. ينطبق التحذير على الشاشات التي تستخدم الخطوط المذكورة. تقييم باقي الشاشات يحتاج معرفة الخط المستخدم فيها.',
        { code: 'fallback-only', fonts: viaFallback.map((x) => x.t.name), chars: all });
    }
    const fontStats = { need: need.size, needArabic: needAr.length, missing: [], missingOther: [] };
    if (!active.length) {
      if (needAr.length) item('fonts', 'warn', 'ما رفعت خطوط اللعبة: ما أقدر أتأكد إن العربي بيظهر', 'أشهر سبب للنص الفاضي (زي قائمة Silksong) خط ما فيه حروف عربية. ارفع ملف الخطوط أو حزمة الواجهة من اللعبة، المرقّعة أو الأصلية.', { code: 'nofonts' });
    } else {
      const unionAr = [...union].filter(isArabicLetterish).length;
      const missing = needAr.filter((c) => !union.has(c));
      /* punctuation and symbols translators add (« » … “ ” ٪); other scripts (CJK, Cyrillic) have their own game fonts */
      const symbolish = (c) => (c >= 0xA0 && c <= 0xBF) || c === 0xD7 || c === 0xF7 || (c >= 0x2000 && c <= 0x206F) || (c >= 0x20A0 && c <= 0x20CF) || (c >= 0x2100 && c <= 0x21FF) || (c >= 0x2500 && c <= 0x27BF);
      const missingOther = [...need].filter((c) => !isArabic(c) && !union.has(c) && symbolish(c));
      fontStats.missing = missing; fontStats.missingOther = missingOther;
      if (needAr.length && unionAr === 0 && missing.length) {
        item('fonts', tmps.some(t=>t.uncertain) ? 'warn' : 'fail', 'ما وجدت حروف عربية في الخطوط المرفوعة', 'خطوط اللعبة (' + active.length + ') كلها بدون عربي. هذا نفس اللي صار بقائمة Silksong: الإطار يطلع والكلام لا. لازم ترقيع خط بحروف عربية' + (profile === 'shaping' ? '.' : ' وأشكالها (FE70–FEFF).'), { code: 'noarabic' });
      } else if (missing.length) {
        item('fonts', tmps.some(t=>t.uncertain) ? 'warn' : 'fail', missing.length + ' حرف مستخدم في الترجمة مو موجود في أي خط', 'هذي الحروف بتطلع فاضية أو مربعات في اللعبة.', { code: 'missing', chars: missing });
      } else if (needAr.length) {
        item('fonts', 'ok', 'مجموع الخطوط يغطي كل الحروف العربية المستخدمة (' + needAr.length + ') ضمن الملفات المرفوعة', tmps.some((t) => t.uncertain) ? 'قراءة بعض خطوط TextMeshPro تقريبية (الملف بدون TypeTree).' : '');
      }
      if (missingOther.length && unionAr >= 10) item('fonts', 'warn', missingOther.length + ' رمز غير عربي مو موجود في الخطوط', 'رموز مثل « » … تطلع مربعات إذا الخط ما فيه.', { code: 'missing-other', chars: missingOther });
      const noAr = tmps.filter((t) => !t.hasArabic && !needAr.some(c=>t.cover.has(c)));
      if (tmps.length && noAr.length === tmps.length && needAr.length && unionAr >= 10) {
        item('fonts', tmps.some(t=>t.uncertain) ? 'warn' : 'fail', 'خطوط TextMeshPro كلها بدون عربي', 'فيه خط عادي بحروف عربية بس ولا خط TMP يقدر يرسمها (لا في جدوله ولا في خطه المصدر ولا البدائل). نصوص الواجهة بتطلع فاضية.', { code: 'tmp-noarabic', fonts: noAr.map((t) => t.name) });
      } else if (noAr.length && needAr.length) {
        item('fonts', 'warn', noAr.length + ' من خطوط TextMeshPro بدون عربي', 'لو اللعبة تكتب العربي بواحد منها (مثلًا خط القوائم) بيطلع فاضي، تحقق من الخط المستخدم فعليًا قبل اختيار الحل.', { code: 'tmp-some', fonts: noAr.map((t) => t.name + (t.uncertain ? ' (تقريبي)' : '')) });
      }
      for (const t of tmps) {
        if (!t.hasArabic || (t.mode === 1 || t.mode === 2)) continue;
        const miss = needAr.filter((c) => !t.cover.has(c));
        if (miss.length && t.mode === 0) item('fonts', 'warn', 'الخط «' + t.name + '» ثابت وناقص ' + miss.length + ' حرف', 'خط TMP ثابت (Static): الحروف اللي مو في جدوله ما تنضاف وقت اللعب.', { code: 'static-miss', chars: miss });
      }
      for (const t of tmps) if ((t.mode === 1 || t.mode === 2) && t.sourceFont && !t.sourceFont.ttf) item('fonts', 'warn', 'الخط «' + t.name + '» ديناميكي بس خطه المصدر بدون بيانات', 'ما يقدر يولّد حروف جديدة وقت اللعب.', { code: 'dyn-nosrc' });
      if (profile === 'shaping') {
        const arTtf = active.filter((f) => f.kind === 'ttf' && f.hasArabic);
        if (arTtf.length && !arTtf.some((f) => f.gsub.includes('arab'))) item('fonts', 'fail', 'الخطوط العربية بدون قواعد ربط (GSUB)', 'المحرك يشكّل بالاعتماد على قواعد الخط: بدونها الحروف بتطلع منفصلة.', { code: 'gsub', fonts: arTtf.map((f) => f.name) });
      }
      if (tmps.some((t) => t.method !== 'typetree')) item('fonts', 'info', 'قراءة خطوط TextMeshPro تقريبية', 'الملفات بدون TypeTree، فقرأت جداول الحروف والخط المصدر والبدائل بالتخمين المنظم. إذا شي معلّم «تقريبي» تأكد منه بالشاشة.');
      atlasChecks(tmps, oFonts, opts, item, needAr.length > 0);
      if (!pFonts.length && oFonts.length) item('fonts', 'info', 'الحكم على الخطوط من الملفات الأصلية', 'ما فيه خطوط مرقّعة، فاعتمدت خطوط اللعبة الأصلية اللي رفعتها.');
    }

    /* --- files --- */
    const sfAll = [];
    for (const r of patched) for (const sf of r.sfs) sfAll.push({ r, sf });
    if (opts.target === 'PS5') {
      const wrong = sfAll.filter((x) => x.sf.platform !== 44);
      if (wrong.length) {
        const plats = [...new Set(wrong.map((x) => PL.unity.platformName(x.sf.platform)))];
        item('files', 'fail', 'الملفات مبنية لـ' + plats.join(' و') + ' مو PS5', 'نسخة السوني ما بتقرأها أو بتطيح. لازم تعدّل ملفات نسخة PS5 نفسها (من الدمب).', { code: 'platform', list: [...new Set(wrong.map((x) => x.r.name))] });
      } else if (sfAll.length) item('files', 'ok', 'كل ملفات Unity مبنية لـPS5', sfAll.length + ' ملف كائنات');
      for (const r of patched) if (r.payload && r.payload.files) {
        const paths = Object.values(r.payload.files).map((f) => f.rel_path || '').filter((p) => /StandaloneWindows|_Data\\|\.exe/i.test(p));
        if (paths.length) item('files', 'fail', 'رقعة «' + r.name + '» مكتوبة لنسخة PC', 'المسارات فيها ' + (paths[0].match(/StandaloneWindows64|StandaloneWindows|_Data/) || ['PC'])[0] + ': أرقام الكائنات (PathID) غالبًا مختلفة في نسخة PS5.', { code: 'pc-payload', list: paths.slice(0, 4) });
      }
    }
    const vers = [...new Set(sfAll.map((x) => x.sf.unityVersion))];
    if (vers.length > 1) item('files', 'warn', 'إصدارات Unity مختلفة بين الملفات', vers.join(' / ') + ': الملفات لازم تكون من نفس نسخة اللعبة.');
    for (const r of patched) {
      for (const n of r.notes) item('files', n.sev, '«' + r.name + '»: ' + n.msg, '');
      if (r.kind === 'bundle') {
        const b = r.bundle;
        const pair = r.pair ? recs.find((x) => x.id === r.pair) : null;
        if (!pair && b.blockTypes.length === 1 && b.blockTypes[0] === 0 && b.totalU > 16 * 1024) {
          item('files', 'warn', 'الحزمة «' + r.name + '» غير مضغوطة', 'حزم الألعاب عادة مضغوطة LZ4. غالبًا انعادت حزمتها كاملة بأداة، وهذا يخالف قاعدة «عدّل الكائن بس». ارفع الحزمة الأصلية للمقارنة.', { code: 'uncompressed' });
        }
      }
      if (r.compare) {
        const c = r.compare, pair = recs.find((x) => x.id === r.pair);
        if (c.bundle) for (const d of c.bundle.diffs) item('files', d.severe ? 'fail' : 'warn', 'تغيّر ' + d.label + ' في «' + r.name + '»', 'الأصلي: ' + d.from + ' ← المرقّع: ' + d.to + '. قاعدتك: صيغة الأصل ما تتغير.', { code: 'bundle-diff' });
        for (const s of c.serialized) {
          for (const h of s.header) item('files', 'fail', 'تغيّر ' + h.label + ' في «' + s.name + '»', 'الأصلي: ' + h.from + ' ← المرقّع: ' + h.to, { code: 'header-diff' });
          if (s.removed.length) item('files', 'fail', s.removed.length + ' كائن انحذف من «' + s.name + '»', 'اللعبة بتدور عليه وما بتلقاه.', { code: 'removed', list: s.removed.slice(0, 8).map((o) => o.cls + ' #' + o.pathId) });
          const tc = s.changed.filter((o) => o.typeChanged);
          if (tc.length) item('files', 'fail', tc.length + ' كائن تغيّر نوعه في «' + s.name + '»', '', { code: 'type-changed', list: tc.slice(0, 8).map((o) => o.cls + ' #' + o.pathId) });
          if (s.added.length) item('files', 'info', s.added.length + ' كائن جديد في «' + s.name + '»', 'إضافة كائنات مقبولة إذا كانت مقصودة (مثل جدول عربي جديد).');
          const okCls = new Set(['MonoBehaviour', 'Font', 'TextAsset', 'Texture2D', 'Material', 'Sprite']);
          const odd = s.changed.filter((o) => !o.typeChanged && !okCls.has(o.cls));
          if (odd.length) item('files', 'warn', odd.length + ' كائن غير متوقع تغيّر في «' + s.name + '»', 'التعريب عادة يغيّر نصوص وخطوط بس.', { code: 'odd-objects', list: odd.slice(0, 8).map((o) => o.cls + ' #' + o.pathId) });
          const n = s.changed.length + s.added.length + s.removed.length;
          if (!n) item('files', 'warn', 'ما تغيّر شي في «' + s.name + '»', 'الملف المرقّع نفس الأصلي بالضبط.');
          else if (!s.header.length && !s.removed.length && !tc.length) {
            const cnt = {};
            for (const o of s.changed) cnt[o.cls] = (cnt[o.cls] || 0) + 1;
            item('files', 'ok', 'تعديل على مستوى الكائن في «' + s.name + '»', Object.entries(cnt).map(([k, v]) => v + ' ' + k).join('، ') + ' تغيّرت، والباقي (' + s.same + ') مطابق للأصل.');
          }
        }
        if (pair) {
          const d = r.size - pair.size;
          item('files', 'info', 'الحجم: «' + r.name + '»', 'الأصلي ' + PL.fmtBytes(pair.size) + ' ← المرقّع ' + PL.fmtBytes(r.size) + ' (' + (d >= 0 ? '+' : '−') + PL.fmtBytes(Math.abs(d)) + ')');
        }
      }
    }
    /* manifests: compare hashes when computed */
    const manifests = recs.filter((r) => r.manifest || (r.payload && r.payload.files));
    const hashSeen = new Set();
    for (const m of manifests) {
      const files = (m.manifest || m.payload).files;
      for (const [k, f] of Object.entries(files)) {
        const bn = String(f.rel_path || k).split(/[\\/]/).pop().toLowerCase();
        for (const r of recs) {
          if (r.name.toLowerCase() !== bn || !r.hash) continue;
          const want = (r.side === 'patched' ? f.patched_sha256 || f.sha256 : f.orig_sha256 || '').toLowerCase();
          if (!want || hashSeen.has(r.id + want)) continue;
          hashSeen.add(r.id + want);
          if (want === r.hash.sha256) item('files', 'ok', 'البصمة مطابقة للمانيفست: «' + r.name + '»', 'SHA-256 ' + r.hash.sha256.slice(0, 16) + '…');
          else item('files', 'fail', 'البصمة مو مطابقة للمانيفست: «' + r.name + '»', 'الملف تغيّر أو تلف بعد ما انكتب المانيفست. المتوقع ' + want.slice(0, 16) + '… والموجود ' + r.hash.sha256.slice(0, 16) + '…', { code: 'hash' });
        }
      }
    }
    /* list of the game's original file hashes */
    for (const m of recs.filter((x) => x.hashList)) {
      const by = new Map(m.hashList.map((h) => [h.name, h]));
      for (const r of recs) {
        const h = by.get(r.name.toLowerCase());
        if (!h || !r.hash || hashSeen.has(r.id + 'list')) continue;
        hashSeen.add(r.id + 'list');
        const same = h.sha256 === r.hash.sha256;
        if (r.side === 'original') item('files', same ? 'ok' : 'warn', same ? 'الأصلي «' + r.name + '» مطابق لبصمة اللعبة' : 'الأصلي «' + r.name + '» مو نفس نسخة اللعبة', same ? '' : 'بصمته تختلف عن ' + m.name + ': يمكن من تحديث ثاني.');
        else if (same) item('files', 'warn', 'المرقّع «' + r.name + '» نفس الأصلي', 'بصمته نفس بصمة ملف اللعبة الأصلي في ' + m.name + ': ما فيه أي تعديل.');
      }
    }
    for (const r of patched) if (r.catalogCheck) for (const c of r.catalogCheck) item('files', c.sev, c.title, c.detail);

    /* --- rules --- */
    if (facts.arOverEnglish.length) item('rules', 'warn', 'العربي مكتوب فوق الإنجليزي', 'قاعدتك: انسخ ملف الإنجليزي نسختين، الأصلية تبقى English والثانية عربية في خانة لغة ثانية اسمها «العربية». الحين الإنجليزي ضاع: ' + facts.arOverEnglish.slice(0, 4).join('، '), { code: 'over-en' });
    const arTables = facts.unityTargets.filter((t) => isArabicCode(t.locale));
    if (arTables.length) item('rules', 'ok', 'جداول عربية مستقلة (' + arTables.map((t) => t.locale).filter((v, i, a) => a.indexOf(v) === i).join('، ') + ')', arTables.length + ' جدول');
    const arLoc = facts.locales.filter((l) => isArabicCode(l.code));
    for (const l of arLoc) {
      if (l.name === 'العربية') item('rules', 'ok', 'لغة «العربية» موجودة في قائمة اللغات', l.code + ' في ' + l.file);
      else item('rules', 'warn', 'اسم اللغة «' + l.name + '» مو «العربية»', 'قاعدتك: اسم خانة اللغة يكون «العربية».', { code: 'locale-name' });
    }
    if (arTables.length && facts.locales.length && !arLoc.length) item('rules', 'warn', 'فيه جدول عربي بس ما فيه Locale عربي', 'اللعبة ما بتعرض العربية في قائمة اللغات. لازم كائن Locale بكود ar واسمه «العربية».', { code: 'no-locale' });
    for (const x of facts.i2) if (!x.over) item('rules', x.language.name === 'العربية' ? 'ok' : 'info', 'لغة I2: «' + (x.language.name || x.language.code) + '»', x.language.name === 'العربية' ? '' : 'قاعدتك: سمّها «العربية».');
    if (arabicRows > 60) item('rules', 'info', 'هذي ترجمة كاملة (' + arabicRows + ' نص)', 'قاعدتك: إثبات عرض 30–60 نص على الشاشة قبل الكامل. إذا ما سويته، جرّب عيّنة أول.');

    /* verdict */
    const allItems = Object.values(sections).flat();
    const counts = { fail: 0, warn: 0, info: 0, ok: 0 };
    for (const it of allItems) counts[it.sev]++;
    for (const k in sections) sections[k].sort((a, b) => SEV_RANK[a.sev] - SEV_RANK[b.sev]);
    const verdict = counts.fail ? 'fail' : counts.warn ? 'warn' : 'ok';
    const partOf = (k) => sections[k].some((i) => i.sev === 'fail') ? 'fail' : sections[k].some((i) => i.sev === 'warn') ? 'warn' : sections[k].some((i) => i.sev === 'ok') ? 'ok' : 'unknown';
    const parts = ['fonts', 'texts', 'files', 'rules'].map((k) => ({ id: k, v: partOf(k) })).filter((x) => x.v);
    const firstFail = allItems.filter((i) => i.sev === 'fail').sort((a, b) => priority(a) - priority(b))[0];
    const WARN_FIRST = ['profile', 'nofonts', 'tmp-some', 'uncompressed', 'over-en'];
    const wp = (it) => { const i = WARN_FIRST.indexOf(it.code); return i < 0 ? 99 : i; };
    const firstWarn = allItems.filter((i) => i.sev === 'warn').sort((a, b) => wp(a) - wp(b))[0];
    const fallbackTargets = new Set(tmps.flatMap(t => t.fallbackFonts));
    const ownNames = new Set(ownTable.map((o) => o.name));
    const coveredMain = tmps.filter(t => t.side === 'patched' && !fallbackTargets.has(t) && ownNames.has(t.name));
    const fallbackRisk = firstFail?.code === 'fallback-only' && allItems.every(i => i.sev !== 'fail' || i.code === 'fallback-only');
    const headline = fallbackRisk
      ? (coveredMain.length ? 'تغطية جزئية للعربي • لا تركّبها لكل الشاشات قبل مراجعة الخطوط' : 'لا تركّبها قبل إصلاح الخطوط • خطر ظهور مربعات')
      : verdict === 'fail' ? 'لا تركّبها قبل إصلاح الأخطاء' : verdict === 'warn' ? 'يحتاج تأكد قبل التركيب' : 'سليم حسب الفحص';
    const sub = fallbackRisk ? firstFail.title + ' — ' + firstFail.fonts.join('، ') +
      (coveredMain.length ? ' • حروف النص موجودة في جدول ' + coveredMain.map(t => t.name).join('، ') : '')
      : verdict === 'fail' ? firstFail.title : verdict === 'warn' ? firstWarn.title : 'جرّبه على السوني وصوّر الشاشة: الحكم الأخير من الشاشة.';
    const SECTION_TITLES = { fonts: 'الخطوط', texts: 'النصوص', files: 'الملفات', rules: 'قواعدك' };
    const out = {
      verdict, headline, sub, counts, parts, profile, profileWhy: prof.why, profileSure: prof.sure, target: opts.target,
      sections: ['fonts', 'texts', 'files', 'rules'].map((k) => ({ id: k, title: SECTION_TITLES[k], items: sections[k] })),
      rows, fonts, activeFonts: active, fontStats,
      stats: { rows: rows.length, arabicRows, states: stateCount, files: patched.length, originals: origs.length, tables: facts.unityTargets.length },
    };
    return PL.fixes ? PL.fixes.attach(out, recs) : out;
  }
  function priority(it) {
    const order = ['platform', 'noarabic', 'tmp-noarabic', 'fallback-only', 'missing', 'shape', 'mojibake', 'hash', 'header-diff', 'bundle-diff'];
    const i = order.indexOf(it.code);
    return i < 0 ? 99 : i;
  }
  function summarizeShape(list, profile) {
    const c = {};
    for (const r of list) c[r.a.state] = (c[r.a.state] || 0) + 1;
    const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
    const msg = list.find((r) => r.a.state === top).a.issues.find((i) => i.code === 'shape').msg;
    return msg + '. (' + Object.entries(c).map(([k, v]) => v + ' ' + PL.arabic.STATE_LABEL[k]).join('، ') + ')';
  }

  /* plain-text report for the clipboard */
  function toText(rep, files) {
    const L = [];
    const mark = { fail: '✗', warn: '!', info: '·', ok: '✓' };
    L.push('مختبر التعريب: ' + rep.headline);
    if (rep.sub) L.push(rep.sub);
    L.push('المحرك: ' + (rep.profile ? PL.arabic.PROFILES[rep.profile].label : '-') + ' | الهدف: ' + (rep.target === 'PS5' ? 'PS5' : 'أي منصة'));
    L.push('الملفات: ' + files.filter((f) => f.side === 'patched').map((f) => f.name).join('، '));
    if (files.some((f) => f.side === 'original')) L.push('الأصلية: ' + files.filter((f) => f.side === 'original').map((f) => f.name).join('، '));
    L.push('النصوص: ' + rep.stats.rows + ' (عربي ' + rep.stats.arabicRows + ')');
    if (rep.parts?.length) L.push(rep.parts.map((p) => rep.sections.find((s) => s.id === p.id).title + ': ' + PART_LABEL[p.v]).join(' · '));
    if (rep.expect && rep.expect.length) L.push('أعراض محتملة بالشاشة: ' + rep.expect.map((e) => e.label).join('، '));
    for (const s of rep.sections) {
      if (!s.items.length) continue;
      L.push('', '[' + s.title + ']');
      for (const it of s.items) {
        L.push(mark[it.sev] + ' ' + it.title + (it.detail ? ': ' + it.detail : ''));
        if (it.chars) L.push('   ' + it.chars.slice(0, 40).map((c) => String.fromCodePoint(c) + ' ' + cpHex(c)).join('  '));
        if (it.examples) L.push('   أمثلة: ' + it.examples.join('، '));
        if (it.list) L.push('   ' + it.list.join('، '));
        if (it.fonts) L.push('   ' + it.fonts.join('، '));
      }
    }
    L.push('', 'الحكم الأخير من شاشة السوني: جرّب وصوّر.');
    return L.join('\n');
  }

  PL.analyze = { analyze, toText, gatherRows, gatherFonts, neededChars, stripMarkup, cpHex, PROFILE_SHORT, PART_LABEL };
})(globalThis.PL = globalThis.PL || {});
