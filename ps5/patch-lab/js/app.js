/* Patch Lab UI: file zones, verdict band, TV emulator, findings, strings table, fonts and files. */
{
  const PL = globalThis.PL;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem('patchlab.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('patchlab.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  /* sample: the Over the Hill payload from the repo (PC build). Published beside the page under samples/;
     from a checkout of the repo the same files are read from examples/. */
  const REPO = '../../examples/over-the-hill/package/payload/';
  const SAMPLE = [
    ['samples/ot-strings.json', 'localization-string-tables-english(en)_assets_all.bundle', 'b64'],
    ['samples/ot-fonts.json', 'font_objects_patch.json.gz', 'b64'],
    ['samples/ot-manifest.json', 'manifest.json', 'raw'],
  ];
  const fromB64 = (s) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const PAGE = 50;
  const ICON = { fail: '✕', warn: '!', ok: '✓', info: 'i' };
  const SEV_WORD = { fail: 'خربان', warn: 'تنبيه', ok: 'سليم', none: 'بدون عربي' };
  const MODE = { 0: 'ثابت (Static)', 1: 'ديناميكي', 2: 'ديناميكي من خطوط الجهاز' };

  const S = {
    recs: [], rep: null, sample: false, token: 0, running: false, again: false,
    opts: { target: store.get('target', 'PS5'), profile: store.get('profile', 'auto') },
    see: null, filter: null, q: '', page: 0, sel: null, needAr: [], emuFonts: [], fontId: null, fontUser: false, allFonts: false,
  };
  const emu = new PL.Emulator($('screen'));
  emu.opts.align = store.get('align', 'right');
  emu.opts.missing = store.get('missing', 'box');
  emu.opts.width = store.get('width', 86) / 100;

  /* ---------- running ---------- */
  const say = (msg) => { $('vm').textContent = msg; };
  const busy = (on) => $('verdict').classList.toggle('busy', on);
  async function run() {
    if (S.running) { S.again = true; return; }
    S.running = true; busy(true);
    try {
      await PL.loader.prepare(S.recs, say);
      S.rep = PL.analyze.analyze(S.recs, S.opts);
    } catch (e) {
      console.error(e);
      S.rep = { verdict: 'warn', headline: 'صار خطأ أثناء الفحص', sub: e.message, sections: [], rows: [], fonts: [], activeFonts: [], counts: {}, stats: {}, profile: null };
    }
    S.running = false; busy(false);
    render();
    if (S.again) { S.again = false; run(); }
  }
  function reanalyze() { if (!S.recs.length) { S.rep = PL.analyze.analyze([], S.opts); render(); return; } S.rep = PL.analyze.analyze(S.recs, S.opts); render(); }

  async function addFiles(list, side) {
    const files = [...list];
    if (!files.length) return;
    if (S.sample) { S.recs = []; S.sample = false; }
    S.token++;
    busy(true);
    try { S.recs.push(...await PL.loader.ingest(files, side, say)); }
    catch (e) { console.error(e); }
    S.filter = null; S.page = 0; S.sel = null; S.fontUser = false;
    await run();
  }
  function removeRec(id) {
    S.recs = S.recs.filter((r) => r.id !== id);
    for (const r of S.recs) if (r.pair === id) { r.pair = null; r.compare = null; }
    S.page = 0; S.sel = null;
    run();
  }
  async function loadSample() {
    const my = ++S.token;
    busy(true); say('أحمّل العيّنة…');
    try {
      const items = [];
      let got = 0;
      for (const [url, name, enc] of SAMPLE) {
        let res = await fetch(url).catch(() => null), wrapped = enc === 'b64';
        if (!res || !res.ok) { res = await fetch(REPO + encodeURIComponent(name)); wrapped = false; }
        if (!res.ok) throw new Error(url + ' ' + res.status);
        const parts = [];
        const rd = res.body.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value); got += value.length;
          say('أحمّل العيّنة… ' + PL.fmtBytes(got));
        }
        let u8 = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
        let o = 0;
        for (const p of parts) { u8.set(p, o); o += p.length; }
        if (wrapped) u8 = fromB64(JSON.parse(new TextDecoder().decode(u8)).data);
        items.push({ name, u8 });
      }
      const recs = await PL.loader.ingest(items, 'patched', say);
      if (my !== S.token) return;
      S.recs = recs; S.sample = true; S.filter = null; S.page = 0; S.sel = null; S.fontUser = false;
      await run();
    } catch (e) {
      console.warn('sample', e);
      if (my !== S.token) return;
      busy(false); S.sample = false; reanalyze();
    }
  }

  /* ---------- rendering ---------- */
  function render() {
    const r = S.rep || PL.analyze.analyze([], S.opts);
    S.rep = r;
    S.needAr = r.rows ? [...PL.analyze.neededChars(r.rows.filter((x) => x.a && x.a.state !== 'none'), r.profile || 'ltr-raw')].filter(PL.arabic.isArabicCp) : [];
    renderZones(); renderVerdict(r); renderSee(r); renderFindings(r); renderFilter(r); renderTable(); renderFonts(r); renderFiles(); setupEmu(r);
  }

  function renderZones() {
    const chip = (r) => '<span class="chip' + (r.side === 'original' ? ' o' : '') + '" title="' + esc(r.path) + '"><span dir="auto">' + esc(r.name) + (r.from && !r.gz ? ' <span class="mut">من ' + esc(r.from) + '</span>' : '') + '</span><button type="button" data-rm="' + esc(r.id) + '" aria-label="شيل ' + esc(r.name) + '">×</button></span>';
    const p = S.recs.filter((r) => r.side === 'patched'), o = S.recs.filter((r) => r.side === 'original');
    $('loaded').innerHTML = (p.length ? '<span class="lab">المرقّعة:</span>' + p.map(chip).join('') : '') + (o.length ? '<span class="lab">الأصلية:</span>' + o.map(chip).join('') : '');
    $('samp').hidden = !S.sample;
    $('st').value = S.opts.target;
    $('sp').value = S.opts.profile;
    const r = S.rep;
    $('pwhy').textContent = r && r.profile ? (S.opts.profile === 'auto' ? 'تلقائي: ' + r.profileWhy : '') : '';
  }

  function renderVerdict(r) {
    $('verdict').dataset.v = r.verdict;
    $('vh').textContent = r.headline;
    $('vs').textContent = r.sub || '';
    const ex = r.expect || [];
    $('vx').hidden = !ex.length;
    const PW = { fail: 'خربان', warn: 'يحتاج تأكد', ok: 'سليم' }, PN = { fonts: 'الخطوط', texts: 'النصوص', files: 'الملفات', rules: 'قواعدك' };
    const parts = (r.parts || []).map((p) => PN[p.id] + ': ' + PW[p.v]).join(' · ');
    $('vx').hidden = !ex.length && !parts;
    $('vx').textContent = [parts, ex.length ? 'المتوقع بالشاشة: ' + ex.map((e) => e.label).join('، ') : ''].filter(Boolean).join(' — ');
    const meta = [];
    if (r.profile) meta.push('المحرك: ' + PL.analyze.PROFILE_SHORT[r.profile] + (S.opts.profile === 'auto' ? ' (تلقائي)' : ''));
    if (r.stats && r.stats.rows) meta.push(r.stats.rows + ' نص، ' + r.stats.arabicRows + ' منها عربي');
    if (r.stats && r.stats.files) meta.push(r.stats.files + ' ملف' + (r.stats.originals ? ' + ' + r.stats.originals + ' أصلي' : ''));
    if (r.verdict !== 'empty') meta.push(S.opts.target === 'PS5' ? 'الهدف: PS5' : 'بدون فحص منصة');
    say(meta.join(' · '));
    const c = r.counts || {};
    $('vc').innerHTML = r.verdict === 'empty' ? '' :
      [['fail', 'مشكلة'], ['warn', 'تنبيه'], ['ok', 'سليم']].map(([k, w]) => '<div><b>' + (c[k] || 0) + '</b>' + w + '</div>').join('') +
      '<div><button type="button" id="bcopy">انسخ التقرير</button></div>';
  }

  function chars(list) {
    const shown = list.slice(0, 40).map((cp) => '<span class="glyph"><b>' + esc(String.fromCodePoint(cp)) + '</b><small>' + PL.analyze.cpHex(cp) + '</small></span>').join('');
    return shown + (list.length > 40 ? '<span class="tag">و' + (list.length - 40) + ' غيرها</span>' : '');
  }
  const iso = (t) => esc(t).replace(/«([^»]+)»/g, '«<bdi>$1</bdi>»');
  const tags = (list, n) => list.slice(0, n || 8).map((x) => '<span class="tag" dir="auto">' + esc(x) + '</span>').join('') + (list.length > (n || 8) ? '<span class="tag">+' + (list.length - (n || 8)) + '</span>' : '');
  function renderFindings(r) {
    if (r.verdict === 'empty') { $('findings').innerHTML = '<div class="empty-note">' + esc(r.sub) + '</div>'; return; }
    $('findings').innerHTML = r.sections.filter((s) => s.items.length).map((s) => {
      const bad = s.items.filter((i) => i.sev === 'fail').length;
      return '<div class="sec"><h3>' + esc(s.title) + (bad ? ' <small>' + bad + ' مشكلة</small>' : '') + '</h3><ul class="items">' + s.items.map((it) => {
        const x = [];
        if (it.chars) x.push(chars(it.chars));
        if (it.list) x.push(tags(it.list));
        if (it.fonts) x.push(tags(it.fonts));
        if (it.examples) x.push('<span class="mut small">أمثلة:</span>' + tags(it.examples, 3));
        if (it.rowIds && it.code) x.push('<button type="button" class="link" data-show="' + esc(it.code) + '">اعرض النصوص (' + it.rowIds.length + ')</button>');
        const sym = it.symptom && it.sev !== 'ok' ? '<span class="sym">بالشاشة: ' + esc(PL.fixes.SYMPTOMS[it.symptom].label) + '</span>' : '';
        const fix = it.prompt ? '<details class="fix"><summary>برومت الحل</summary><pre dir="rtl">' + esc(it.prompt) + '</pre><button type="button" data-copy="' + esc(it.code) + '">انسخ البرومت</button></details>' : '';
        return '<li class="it" data-s="' + it.sev + '"><span class="ic" aria-hidden="true">' + ICON[it.sev] + '</span><span class="t">' + iso(it.title) + sym + '</span>' +
          (it.detail ? '<span class="d">' + iso(it.detail) + '</span>' : '') + (x.length ? '<span class="x">' + x.join('') + '</span>' : '') + fix + '</li>';
      }).join('') + '</ul></div>';
    }).join('') || '<div class="empty-note">ما فيه ملاحظات.</div>';
  }

  /* what the person sees on the TV -> causes + prompt */
  function renderSee(r) {
    const ex = {};
    for (const e of r.expect || []) ex[e.id] = e.fail + e.warn;
    $('seeb').innerHTML = Object.entries(PL.fixes.SYMPTOMS).map(([k, v]) => '<button type="button" data-see="' + k + '" aria-pressed="' + (S.see === k) + '">' + esc(v.label) + (ex[k] ? '<b>' + ex[k] + '</b>' : '') + '</button>').join('');
    if (!S.see) { $('seeo').innerHTML = ''; return; }
    const f = PL.fixes.forScreen(S.see, r.verdict === 'empty' ? null : r, S.recs);
    const v = PL.fixes.SYMPTOMS[S.see];
    $('seeo').innerHTML = '<div class="seeo"><p class="small"><b>' + esc(v.label) + ':</b> ' + esc(v.see) + '. ' +
      (f.related.length ? 'لقيت ' + f.related.length + ' سبب محتمل في ملفاتك (معلّمة تحت بـ«بالشاشة: ' + esc(v.label) + '»).' : (r.verdict === 'empty' ? 'ما رفعت ملفات: البرومت عام.' : 'ما لقيت سبب لهالشي في الملفات اللي رفعتها: البرومت يطلب فحص أوسع.')) +
      '</p><pre dir="rtl">' + esc(f.prompt) + '</pre><button type="button" data-copy="__see">انسخ البرومت</button></div>';
  }

  /* strings table */
  function renderFilter(r) {
    const rows = r.rows || [];
    const opts = [['problems', 'فيها مشاكل'], ['all', 'كل النصوص']];
    for (const s of r.sections || []) for (const it of s.items) if (it.code && it.rowIds) opts.push(['code:' + it.code, it.title]);
    if (S.filter === null) S.filter = rows.some((x) => x.a.sev !== 'ok') ? 'problems' : 'all';
    if (!opts.some((o) => o[0] === S.filter)) S.filter = 'all';
    $('ff').innerHTML = opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (v === S.filter ? ' selected' : '') + '>' + esc(t) + '</option>').join('');
  }
  function filtered() {
    const r = S.rep, rows = (r && r.rows) || [];
    let out = rows;
    if (S.filter === 'problems') out = rows.filter((x) => x.a.sev !== 'ok');
    else if (S.filter && S.filter.startsWith('code:')) { const code = S.filter.slice(5); out = rows.filter((x) => x.a.issues.some((i) => i.code === code)); }
    const q = S.q.trim().toLowerCase();
    if (q) out = out.filter((x) => String(x.key).toLowerCase().includes(q) || (x.ar || '').includes(S.q.trim()) || (x.a.readable || '').includes(S.q.trim()) || (x.en || '').toLowerCase().includes(q));
    return out;
  }
  function renderTable() {
    const r = S.rep, all = (r && r.rows) || [];
    if (!all.length) { $('tbl').innerHTML = '<div class="empty-note">ما فيه نصوص للعرض.</div>'; $('pg').innerHTML = ''; return; }
    const rows = filtered();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    if (S.page >= pages) S.page = pages - 1;
    const hasEn = all.some((x) => x.en !== undefined);
    const slice = rows.slice(S.page * PAGE, S.page * PAGE + PAGE);
    $('tbl').innerHTML = !rows.length ? '<div class="empty-note">ما فيه نصوص تطابق الفلتر.</div>' :
      '<div class="scroll"><table class="stack"><thead><tr><th>المفتاح</th><th>العربي (للقراءة)</th>' + (hasEn ? '<th>الإنجليزي</th>' : '') + '<th>الحالة</th></tr></thead><tbody>' +
      slice.map((x) => {
        const sev = x.a.state === 'none' && x.a.sev === 'ok' ? 'none' : x.a.sev;
        const first = x.a.issues.find((i) => i.sev === x.a.sev) || null;
        return '<tr data-row="' + x.i + '"' + (S.sel === x.i ? ' class="sel"' : '') + '><td class="k">' + esc(x.key) + '<br><span class="small">' + esc(x.src) + '</span></td><td class="ar" dir="rtl" style="white-space:pre-line">' + esc(x.a.readable || x.ar) + '</td>' +
          (hasEn ? '<td class="en">' + esc(x.en === undefined ? '' : x.en) + '</td>' : '') +
          '<td><span class="badge ' + sev + '">' + SEV_WORD[sev] + '</span>' + (first ? '<br><span class="small mut">' + esc(first.msg) + '</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    $('pg').innerHTML = pages > 1 ? '<button type="button" data-pg="-1"' + (S.page ? '' : ' disabled') + '>السابق</button><span class="mut small">صفحة ' + (S.page + 1) + ' من ' + pages + ' · ' + rows.length + ' نص</span><button type="button" data-pg="1"' + (S.page < pages - 1 ? '' : ' disabled') + '>التالي</button>' : '<span class="mut small">' + rows.length + ' نص</span>';
  }

  /* fonts */
  function renderFonts(r) {
    const need = S.needAr;
    const gap = (f) => (need.length ? need.filter((c) => !f.cover.has(c)).length : 0);
    const list = (r.fonts || []).slice().sort((a, b) => (a.side === b.side ? 0 : a.side === 'patched' ? -1 : 1) || gap(b) - gap(a) || (a.kind === b.kind ? 0 : a.kind === 'tmp' ? -1 : 1));
    if (!list.length) { $('fonts').innerHTML = '<div class="empty-note">ما فيه خطوط في الملفات اللي رفعتها.</div>'; return; }
    const show = S.allFonts ? list : list.slice(0, 8);
    $('fonts').innerHTML = show.map((f) => {
      const have = need.length ? need.filter((c) => f.cover.has(c)).length : 0;
      const pct = need.length ? Math.round(have / need.length * 100) : null;
      const kv = [];
      kv.push(['النوع', f.kind === 'tmp' ? 'خط TextMeshPro' + (f.method !== 'typetree' ? ' (تقريبي)' : '') : 'خط ' + (f.origin === 'file' ? 'ملف' : 'Unity')]);
      kv.push(['الملف', (f.side === 'original' ? 'أصلي: ' : '') + f.file]);
      if (f.kind === 'tmp') {
        kv.push(['الوضع', f.mode === null || f.mode === undefined ? 'غير معروف' : MODE[f.mode] || String(f.mode)]);
        kv.push(['PathID',String(f.pathId)]);
        if (need.length) {
          kv.push(['مباشر',need.filter(c=>f.static.has(c)).length+' من '+need.length]);
          kv.push(['يعتمد على مصدر أو بديل',need.filter(c=>!f.static.has(c)&&f.cover.has(c)).length+' حرف']);
        }
        kv.push(['جدوله', f.static.size + ' حرف']);
        kv.push(['الخط المصدر', f.sourceFont ? f.sourceFont.name : f.source ? 'برا هالملف' : '—']);
        if (f.fallbackFonts.length) kv.push(['البدائل', f.fallbackFonts.map((x) => x.name).join('، ')]);
      } else {
        kv.push(['العائلة', [f.family, f.parsed && f.parsed.style].filter(Boolean).join(' ') || '—']);
        kv.push(['الحروف', f.cps.size + (f.parsed ? ' · ' + f.parsed.glyphs + ' شكل' : '')]);
        if (f.error) kv.push(['خطأ', f.error]);
      }
      kv.push(['العربي', f.arabicLetters + ' حرف · ' + f.arabicForms + ' شكل مشكّل']);
      return '<div class="card"><h3>' + esc(f.name) + '</h3>' +
        (f.side === 'original' ? '<span class="small mut">من الملفات الأصلية</span>' : '') +
        (pct !== null ? '<div class="bar' + (pct < 100 ? ' low' : '') + '" title="' + have + ' من ' + need.length + '"><i style="width:' + pct + '%"></i></div><span class="small ' + (pct < 100 ? '' : 'mut') + '">' + (pct === 100 ? 'فيه كل الحروف العربية المستخدمة' : 'فيه ' + have + ' من ' + need.length + ' حرف عربي مستخدم') + '</span>' : '') +
        '<dl class="kv">' + kv.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
        (S.emuFonts.some((e) => e.id === fontKey(f)) ? '<button type="button" class="link" data-font="' + esc(fontKey(f)) + '">اعرضه بالشاشة</button>' : '') + '</div>';
    }).join('') + (list.length > show.length ? '<div class="card" style="justify-content:center;align-items:flex-start"><span class="mut small">الناقصة أول، وبعدها الباقي.</span><button type="button" id="ballf">اعرض كل الخطوط (' + list.length + ')</button></div>' : '');
  }

  /* files */
  const cname = (t) => PL.COMPRESSION_NAMES[t] || String(t);
  function renderFiles() {
    if (!S.recs.length) { $('files').innerHTML = '<div class="empty-note">ما رفعت ملفات.</div>'; return; }
    $('files').innerHTML = S.recs.map((r) => {
      const kv = [['الجهة', r.side === 'patched' ? 'مرقّع' : 'أصلي'], ['النوع', r.kindLabel || r.kind], ['الحجم', PL.fmtBytes(r.size)]];
      if (r.from) kv.push(['من', r.from]);
      if (r.bundle) {
        kv.push(['Unity', r.bundle.unityRevision]);
        kv.push(['الضغط', r.bundle.blockTypes.map(cname).join(' + ') + ' · ' + r.bundle.blocks.length + ' كتلة']);
      }
      for (const sf of r.sfs) kv.push([sf.name.length > 24 ? 'كائنات' : sf.name, PL.unity.platformName(sf.platform) + ' · ' + sf.objects.length + ' كائن · TypeTree ' + (sf.typeTree ? 'موجود' : 'لا')]);
      if (r.text) kv.push(['الصيغة', r.text.format + ' · ' + r.text.entries.length + ' نص']);
      if (r.payload) kv.push(['الرقعة', r.payload.groups.map((g) => g.name + ': ' + g.count + ' كائن').join('، ')]);
      if (r.pair) { const o = S.recs.find((x) => x.id === r.pair); if (o) kv.push(['قارنته مع', o.name]); }
      const notes = r.notes.map((n) => '<span class="small" style="color:var(--' + (n.sev === 'fail' ? 'fail' : n.sev === 'warn' ? 'warn' : 'mut') + ')">' + esc(n.msg) + '</span>').join('<br>');
      const hash = r.hash ? '<div class="hash">SHA-256 ' + r.hash.sha256 + '<br>BLAKE3 ' + r.hash.blake3 + '</div>' : (r.size ? '<button type="button" class="link" data-hash="' + esc(r.id) + '">احسب البصمة (SHA-256 و BLAKE3)</button>' : '');
      return '<div class="card"><h3>' + esc(r.name) + '</h3><dl class="kv">' + kv.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' + notes + hash + '</div>';
    }).join('');
  }

  /* ---------- emulator ---------- */
  const fontKey = (f) => f.side + '|' + f.file + '|' + f.name + '|' + f.kind;
  function emuFontsFor(r) {
    const out = [];
    for (const f of r.activeFonts || []) {
      if (f.kind === 'ttf') { if (f.ttf) out.push({ id: fontKey(f), label: f.name, ttf: f.ttf, cover: f.cps, ar: f.hasArabic, tmp: false }); continue; }
      const draw = f.sourceFont && f.sourceFont.ttf ? f.sourceFont : (f.fallbackFonts.map((x) => (x.kind === 'tmp' ? x.sourceFont : x)).find((x) => x && x.ttf) || null);
      out.push({ id: fontKey(f), label: f.name + ' (TMP)', ttf: draw ? draw.ttf : null, cover: f.cover, ar: f.hasArabic, tmp: true });
    }
    return out;
  }
  function pickContent(rows) {
    const ar = rows.filter((r) => r.a.state !== 'none' && r.ar.trim());
    const len = (r) => [...(r.a.readable || r.ar)].length;
    const menuRe = /menu|start|continue|option|setting|quit|exit|play|load|new|credit|back|resume|title|ابدأ/i;
    const rank = (r) => (r.a.sev === 'fail' ? 0 : r.a.sev === 'warn' ? 1 : 2);
    const short = ar.filter((r) => len(r) <= 22 && !r.ar.includes('\n')).sort((a, b) => rank(a) - rank(b) || (menuRe.test(b.key) - menuRe.test(a.key)));
    const menu = short.slice(0, 5);
    const pool = ar.filter((r) => len(r) >= 50 && len(r) <= 170).sort((a, b) => rank(a) - rank(b));
    const dialog = pool[0] || ar.slice().sort((a, b) => len(b) - len(a))[0] || null;
    return { menu, dialog };
  }
  let emuKey = '';
  function setupEmu(r) {
    emu.opts.profile = r.profile || 'ltr-raw';
    S.emuFonts = emuFontsFor(r);
    const list = [...S.emuFonts, { id: 'ref', label: 'خط مرجعي (مو من اللعبة)', ttf: null, cover: null, ar: true }];
    if (!S.fontUser || !list.some((f) => f.id === S.fontId)) {
      const best = S.emuFonts.find((f) => f.tmp && f.ar && f.ttf) || S.emuFonts.find((f) => f.ar && f.ttf) || S.emuFonts[0];
      S.fontId = best ? best.id : 'ref';
    }
    $('ef').innerHTML = list.map((f) => '<option value="' + esc(f.id) + '"' + (f.id === S.fontId ? ' selected' : '') + '>' + esc(f.label) + (f.id !== 'ref' && !f.ar ? ' · بدون عربي' : '') + '</option>').join('');
    $('ea').value = emu.opts.align; $('em').value = emu.opts.missing; $('ew').value = Math.round(emu.opts.width * 100);
    const rows = (r.rows || []);
    const c = pickContent(rows);
    S.menuRows = c.menu;
    const sel = S.sel !== null ? rows[S.sel] : null;
    const key = S.fontId + '|' + rows.length + '|' + (sel ? sel.i : c.dialog ? c.dialog.i : -1) + '|' + c.menu.map((x) => x.i).join(',');
    emu.setContent(c.menu.map((x) => x.ar), sel ? sel.ar : c.dialog ? c.dialog.ar : '');
    if (key !== emuKey) { emuKey = key; applyFont(); }
    $('tvl').textContent = 'شاشة المحاكاة · ' + (r.profile ? PL.analyze.PROFILE_SHORT[r.profile] : '');
  }
  async function applyFont() {
    const f = [...S.emuFonts, { id: 'ref', label: 'خط مرجعي', ttf: null, cover: null }].find((x) => x.id === S.fontId);
    const ok = await emu.setFont(f && f.id !== 'ref' ? f : null);
    $('tvf').textContent = f ? (f.id === 'ref' ? 'خط مرجعي' : f.label) + (f.id !== 'ref' && !f.ttf ? ' · الشكل بخط مرجعي' : '') + (ok ? '' : ' · ما انقرأ الخط') : '';
  }
  emu.onDraw = (st) => {
    const p = emu.opts.profile;
    const how = p === 'shaping' ? 'المتصفح يشكّل ويرتّب النص بنفسه زي Unreal وGodot.' : (p === 'rtl-raw' ? 'كل نص ينعكس ثم ينرسم حرف حرف بدون تشكيل.' : 'كل حرف ينرسم بترتيبه المخزّن من اليسار بدون تشكيل، زي TextMeshPro.') + ' إذا سطر انقسم ونزلت بدايته تحت، هذا اللي بيصير لو صندوق اللعبة أضيق من السطر: صغّر العرض وشوف.';
    $('tvn').innerHTML = esc(how) + (st.missing ? ' <b>' + st.missing + ' حرف ناقص من الخط في هالشاشة' + (emu.opts.missing === 'box' ? ' (المربعات الحمر)' : '') + '.</b>' : '') + ' اضغط أي نص في الجدول عشان تشوفه هنا.';
  };

  /* ---------- events ---------- */
  for (const [zone, input, side] of [['zp', 'ip', 'patched'], ['zo', 'io', 'original']]) {
    $(zone).addEventListener('click', () => $(input).click());
    $(input).addEventListener('change', (e) => { addFiles(e.target.files, side); e.target.value = ''; });
    const z = $(zone);
    z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.add('over'); });
    z.addEventListener('dragleave', () => z.classList.remove('over'));
    z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('over'); document.body.classList.remove('dragging'); addFiles(e.dataTransfer.files, side); });
  }
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); if (e.dataTransfer && e.dataTransfer.files.length) { if (document.body.dataset.view === 'project') PL.projectUI.load(e.dataTransfer.files[0]); else if (document.body.dataset.view === 'check') addFiles(e.dataTransfer.files, 'patched'); } });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button,tr[data-row]');
    if (!t) return;
    if (t.dataset.rm) removeRec(t.dataset.rm);
    else if (t.id === 'bclear') { S.token++; S.recs = []; S.sample = false; S.sel = null; S.filter = null; S.fontUser = false; reanalyze(); }
    else if (t.id === 'bcopy') copyReport(t);
    else if (t.dataset.see) { S.see = S.see === t.dataset.see ? null : t.dataset.see; renderSee(S.rep); }
    else if (t.dataset.copy) copyText(t, t.parentElement.querySelector('pre').textContent);
    else if (t.id === 'ballf') { S.allFonts = true; renderFonts(S.rep); }
    else if (t.dataset.show) { S.filter = 'code:' + t.dataset.show; S.page = 0; renderFilter(S.rep); renderTable(); $('strings').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (t.dataset.pg) { S.page += +t.dataset.pg; renderTable(); $('strings').scrollIntoView({ block: 'start' }); }
    else if (t.dataset.font) { S.fontId = t.dataset.font; S.fontUser = true; $('ef').value = S.fontId; applyFont(); $('screen').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    else if (t.dataset.hash) hashRec(t);
    else if (t.dataset.row !== undefined) {
      S.sel = +t.dataset.row;
      const row = S.rep.rows[S.sel];
      emu.setContent(emu.menu, row ? row.ar : '');
      for (const tr of document.querySelectorAll('tr.sel')) tr.classList.remove('sel');
      t.classList.add('sel');
      if (window.innerWidth < 900) $('screen').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
  $('st').addEventListener('change', (e) => { S.opts.target = e.target.value; store.set('target', S.opts.target); reanalyze(); });
  $('sp').addEventListener('change', (e) => { S.opts.profile = e.target.value; store.set('profile', S.opts.profile); S.filter = null; reanalyze(); });
  $('ff').addEventListener('change', (e) => { S.filter = e.target.value; S.page = 0; renderTable(); });
  let qt = 0;
  $('fq').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value; S.page = 0; renderTable(); }, 150); });
  $('ef').addEventListener('change', (e) => { S.fontId = e.target.value; S.fontUser = true; applyFont(); });
  $('ea').addEventListener('change', (e) => { store.set('align', e.target.value); emu.set({ align: e.target.value }); });
  $('em').addEventListener('change', (e) => { store.set('missing', e.target.value); emu.set({ missing: e.target.value }); });
  $('ew').addEventListener('input', (e) => { store.set('width', +e.target.value); emu.set({ width: +e.target.value / 100 }); });

  function copyReport(btn) { return copyText(btn, PL.analyze.toText(S.rep, S.recs)); }
  async function copyText(btn, txt) {
    const was = btn.textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
    }
    btn.textContent = ok ? 'انتسخ' : 'ما قدرت أنسخ';
    setTimeout(() => { btn.textContent = was; }, 1800);
  }
  async function hashRec(btn) {
    const r = S.recs.find((x) => x.id === btn.dataset.hash);
    if (!r) return;
    btn.disabled = true;
    r.hash = await PL.hashSource(r.src, (d, n) => { btn.textContent = 'أحسب… ' + Math.round(d / n * 100) + '%'; });
    reanalyze();
  }

  if (window.matchMedia('(min-width: 821px)').matches) for (const d of document.querySelectorAll('.help')) d.open = true;
  const ro = new ResizeObserver(() => emu.resize());
  ro.observe($('screen'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => emu.draw());
  render();
  loadSample();
}
