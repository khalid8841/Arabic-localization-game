/* Patch Lab: views (#check, #project, #steps), the GitHub project analysis and the translation steps. */
{
  const PL = globalThis.PL;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const iso = (t) => esc(t).replace(/«([^»]+)»/g, '«<bdi>$1</bdi>»');
  const ICON = { fail: '✕', warn: '!', info: 'i' };
  const SEV = { fail: 'خربان', warn: 'تنبيه', info: 'ملاحظة' };
  const DEFAULT = { file: 'data/project-axxx503.json', repo: 'axxx503/Arabic-localization-game' };
  const P = { rep: null, filter: 'all', loaded: false };

  /* ---------- views ---------- */
  const VIEWS = ['check', 'project', 'steps', 'qa'];
  function route() {
    const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'check';
    document.body.dataset.view = v;
    for (const a of document.querySelectorAll('.tabs a')) { if (a.dataset.tab === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    if (v === 'project' && !P.loaded) loadDefault();
  }
  window.addEventListener('hashchange', route);

  /* ---------- project ---------- */
  async function loadDefault() {
    P.loaded = true;
    try {
      const inl = document.getElementById('pdata');
      if (inl) P.rep = JSON.parse(inl.textContent);
      else { const r = await fetch(DEFAULT.file); if (!r.ok) throw new Error(r.status); P.rep = await r.json(); }
      $('prepo').value = P.rep.meta.repo || DEFAULT.repo;
      render();
    } catch (e) {
      $('pvh').textContent = 'ما قدرت أفتح التحليل الجاهز';
      $('pvs').textContent = 'ارفع ZIP المشروع من GitHub وأحلّله هنا.';
    }
  }
  async function load(file) {
    if (!file) return;
    location.hash = 'project';
    $('pverdict').dataset.v = 'empty';
    $('pvh').textContent = 'أحلّل ' + file.name + '…';
    $('pvs').textContent = ''; $('pvc').innerHTML = ''; $('plist').innerHTML = '';
    try {
      const ents = await PL.loader.unzip(PL.fileSource(file));
      const files = ents.filter((z) => !z.error && z.u8 && !z.name.endsWith('/')).map((z) => ({ path: z.name, u8: z.u8 }));
      if (!files.length) throw new Error('الـZIP فاضي');
      let repo = ($('prepo').value || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/$/g, '');
      const root = files[0].path.split('/')[0];
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || (P.rep && repo === P.rep.meta.repo && !root.toLowerCase().startsWith(repo.split('/')[1].toLowerCase()))) repo = '';
      const branch = /-(main|master)$/.exec(root);
      P.rep = await PL.project.analyzeProject(files, { repo: repo || null, sha: repo ? (branch ? branch[1] : 'HEAD') : null, source: file.name, at: new Date().toLocaleDateString('en-CA') }, (m) => { $('pvs').textContent = m; });
      P.filter = 'all';
      render();
    } catch (e) {
      $('pverdict').dataset.v = 'warn';
      $('pvh').textContent = 'ما قدرت أحلّل الملف';
      $('pvs').textContent = e.message + '. ارفع ZIP من GitHub (Code ← Download ZIP).';
    }
  }

  function render() {
    const r = P.rep, c = r.counts, m = r.meta;
    const v = c.fail ? 'fail' : c.warn ? 'warn' : 'ok';
    $('pverdict').dataset.v = v;
    $('pvh').textContent = c.fail ? c.fail + ' غلط لازم ينصلح' : c.warn ? 'يحتاج مراجعة' : 'ما لقيت أغلاط';
    $('pvs').textContent = m.repo ? 'github.com/' + m.repo : (m.source || '');
    const meta = [];
    if (m.sha) meta.push('commit ' + String(m.sha).slice(0, 7));
    if (m.at) meta.push('تاريخ التحليل \u2066' + m.at + '\u2069');
    meta.push(m.files + ' ملف');
    if (m.engine) meta.push(m.engine);
    if (m.built) meta.push('قارنت ' + m.built.rows + ' نص مبني بملفات الترجمة');
    $('pvm').textContent = meta.join(' · ');
    $('pvc').innerHTML = [['fail', 'خربان'], ['warn', 'تنبيه'], ['info', 'ملاحظة']].map(([k, w]) => '<div><b>' + (c[k] || 0) + '</b>' + w + '</div>').join('') +
      (m.repo ? '<div><a class="link" style="color:inherit" href="https://github.com/' + esc(m.repo) + '" target="_blank" rel="noopener">افتح المشروع</a></div>' : '');
    $('pf').innerHTML = [['all', 'الكل'], ['fail', 'خربان'], ['warn', 'تنبيه'], ['info', 'ملاحظة']].map(([k, w]) => '<button type="button" data-pf="' + k + '" aria-pressed="' + (P.filter === k) + '">' + w + (k === 'all' ? '' : ' ' + (c[k] || 0)) + '</button>').join('');
    renderList();
    $('pall').textContent = r.promptAll;
    $('pissue').textContent = r.issueText;
    const nw = $('pnew');
    if (m.repo) { nw.hidden = false; nw.href = 'https://github.com/' + m.repo + '/issues/new?title=' + encodeURIComponent('مراجعة من مختبر التعريب'); } else nw.hidden = true;
  }
  function renderList() {
    const list = P.rep.findings.map((f, i) => [f, i]).filter(([f]) => P.filter === 'all' || f.sev === P.filter);
    $('plist').innerHTML = list.map(([f, i]) => {
      const where = f.url ? '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + esc(f.where) + '</a>' : esc(f.where);
      return '<li class="it" data-s="' + f.sev + '"><span class="ic" aria-hidden="true">' + ICON[f.sev] + '</span><span class="t">' + iso(f.title) + '<span class="sym">' + SEV[f.sev] + '</span></span>' +
        '<span class="d where">' + where + '</span>' +
        (f.snippet ? '<code class="code">' + esc(f.snippet) + '</code>' : '') +
        (f.why ? '<span class="d">' + iso(f.why) + '</span>' : '') +
        (f.fix ? '<span class="fx"><b>الحل:</b> ' + iso(f.fix) + '</span>' : '') +
        '<details class="fix"><summary>برومت: ارجع لمكان الغلط</summary><pre dir="rtl">' + esc(f.prompt) + '</pre><button type="button" data-pcp="' + i + '">انسخ البرومت</button></details></li>';
    }).join('') || '<li class="empty-note">ما فيه شي هنا.</li>';
  }

  /* ---------- steps ---------- */
  const STEPS = [
    { t: 'الفحص بدون أي تعديل', b: ['افحص صورة اللعبة بـ dump-forge: المحرك وإصداره ونظام الترجمة والخطوط.', 'سجّل blake3 وSHA-256 للملفات الأصلية المستهدفة.', 'حدّد ملف الإنجليزي: مكانه ونوعه وضغطه.'], gate: 'لا تلمس أي ملف في هالمرحلة.',
      p: 'افحص اللعبة <الاسم> على PS5 بدون أي تعديل. أبي: المحرك وإصداره، نظام الترجمة (Unity.Localization أو I2 أو ملف خاص)، مكان ملف الإنجليزي ونوعه وضغطه، الخطوط المستخدمة (TTF أو TextMeshPro، ثابت أو ديناميكي)، وبصمات blake3 وSHA-256 للملفات الأصلية. لا تعدّل شي، وسجّل كل شي بجدول.' },
    { t: 'خط الأساس: تعديل صفري', b: ['افتح الملف وأعد كتابته بدون أي تغيير بنفس الأداة اللي بتعرّب فيها.', 'انقله برابط تخزين + Download Manager، وركّبه بـ ShadowMountPlus، وشغّل اللعبة.'], gate: 'إذا اللعبة ما اشتغلت: المشكلة في الأداة أو النقل. لا تكمل.',
      p: 'سوّ خط أساس للعبة <الاسم>: افتح <الملف> وأعد كتابته بدون أي تغيير بنفس الطريقة اللي بنعرّب فيها، وقارن البصمة والصيغة (الضغط والترويسة) بالأصل وقل لي وش تغيّر بالبايت. بعدها جهّزه للنقل عبر رابط تخزين + PS5 Download Manager (مو FTP).' },
    { t: 'إثبات العرض: 30 إلى 60 نص', b: ['انسخ ملف الإنجليزي نسختين: English تبقى، والثانية «العربية» بخانة لغة ثانية.', 'ترجم 30 إلى 60 نص تغطي: حروف متصلة، لام ألف، همزات، عربي مع لاتيني وأرقام، أسطر طويلة، متغيرات {..} ووسوم <..>.', 'الأسماء لاتينية.', 'افحص الملفات هنا في «فحص الملفات» قبل النقل.'], gate: 'صوّر الشاشة. لا تكمل قبل ما تشوف العربي صح.',
      p: 'جهّز إثبات عرض للعبة <الاسم>: انسخ جدول الإنجليزي نسختين، English تبقى كما هي، والثانية لغة اسمها «العربية». ترجم 30 إلى 60 نص بس، تغطي الحروف المتصلة ولام ألف والهمزات والعربي مع اللاتيني والأرقام والأسطر الطويلة والمتغيرات والوسوم. الأسماء لاتينية. عدّل الكائنات المطلوبة فقط بنفس صيغة الأصل، وأعطني الملف وحجمه وSHA-256.' },
    { t: 'الخطوط: لا مربعات', b: ['حدّد أي خط يرسم كل شاشة (القوائم غالبًا Legacy، والحوار TextMeshPro).', 'TextMeshPro ثابت: ادمج العربي في جدول وأطلس نفس الخط (مثل Silksong v20). لا تعتمد على Fallback ولا تحوّله Dynamic.', 'على PS5 الأطلس مبلّط SW_4K_S، وy بنفس اتجاه الأصل.'], gate: 'خط واحد في كل تجربة، وصورة بعده.',
      p: 'نص العربي يطلع مربعات في <الشاشة>. حدّد بالدليل أي خط TextMeshPro يرسمها (النص ← الخط ← الـMaterial ← الأطلس)، وقس اتجاه y والتبليط على أطلسات الأصل. بعدها ادمج الحروف العربية داخل جدول وأطلس نفس الخط (وسّع الأطلس، حدّث AtlasWidth وCharacterCount و_TextureWidth، وأضف البيانات آخر resS)، بدون Fallback وبدون تحويل Dynamic. المرجع: ps5/BOXES_PLAYBOOK_AR.md.' },
    { t: 'التعريب الكامل', b: ['قاموس موحّد قبل البدء، وأسماء العناصر إنجليزية.', 'ترجمة بشرية بالسياق، و100% من المتغيرات والوسوم محفوظة.', 'نسختين: «العربية» كاملة، و«العربية (الحوار وشرح فقط)».', 'النص المنطقي منفصل عن نص العرض المشكّل.'], gate: 'ممنوع الترجمة الآلية كنص نهائي.',
      p: 'كمّل تعريب <الاسم> كامل على نفس الطريقة اللي نجحت في إثبات العرض. ابدأ بقاموس موحّد، وخلّ الأسماء وأسماء العناصر إنجليزية. ترجمة بشرية بالسياق، بدون ترجمة آلية. احفظ كل المتغيرات والوسوم. سوّ نسختين: «العربية» كاملة، و«العربية (الحوار وشرح فقط)». شغّل الفحص على كل النصوص وأعطني تقرير بالمشاكل قبل البناء.' },
    { t: 'التحقق والتركيب', b: ['افحص المرقّع مع الأصلي هنا: «خربان» = لا تنقل.', 'تحقق manifest وblake3 عبر dump-forge، وصيغة كل ملف مطابقة للأصل.', 'النقل: رابط تخزين + Download Manager.', 'ShadowMountPlus: سمّ الأصلية .orig (لا تحذفها)، والمعرّبة باسم الأصلية.'], gate: 'لازم الرجوع يكون مجرّب: إعادة التسمية بالعكس.',
      p: 'قبل التركيب: قارن الملفات المرقّعة بالأصلية كائن بكائن (نفس مجموعة الكائنات، التغيير في المقصود بس، نفس الضغط والترويسة)، وتحقق من manifest وblake3، وأعطني خطوات التركيب بـ ShadowMountPlus وخطوات الرجوع بإعادة التسمية. لا تلمس DNS السوني ولا PSN.' },
    { t: 'التسليم: صورة الشاشة', b: ['خالد يجرّب بنفسه بعد التركيب.', 'صورة لكل شاشة: القائمة، الحوار، العناصر، الخريطة.', 'سجّل النتيجة في سجل التجارب.'], gate: 'الحكم الأخير من الشاشة، مو من «الملف انكتب».',
      p: 'هذي صور الشاشة بعد تركيب <الاسم>. لكل صورة قل: وش سليم ووش خربان (مربعات، فاضي، مشوّش، مقطّع، برا الإطار)، والسبب المرجّح بالدليل، والتجربة الجاية (تغيير واحد). سجّل النتيجة في سجل التجارب.' },
  ];
  $('steps').innerHTML = STEPS.map((s, i) => '<li><h3>' + esc(s.t) + '</h3><ul>' + s.b.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul><p class="gate">' + esc(s.gate) + '</p>' +
    '<details><summary>برومت الخطوة</summary><pre dir="rtl">' + esc(s.p) + '\n\nالقواعد: حلّل قبل ما تعدّل، تغيير واحد في كل تجربة، صيغة الأصل ما تتغير، عدّل الكائن بس، الأصلية تبقى قابلة للرجوع، لا ترجمة آلية، لا نشر ملفات اللعبة علنًا.</pre><button type="button" data-scp="' + i + '">انسخ البرومت</button></details></li>').join('');

  /* ---------- events ---------- */
  async function copy(btn, txt) {
    const was = btn.textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch (e2) { ok = false; } ta.remove();
    }
    btn.textContent = ok ? 'انتسخ' : 'ما قدرت أنسخ';
    setTimeout(() => { btn.textContent = was; }, 1800);
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.pf) { P.filter = t.dataset.pf; for (const b of document.querySelectorAll('[data-pf]')) b.setAttribute('aria-pressed', b === t); renderList(); }
    else if (t.dataset.pcp !== undefined) copy(t, P.rep.findings[+t.dataset.pcp].prompt);
    else if (t.dataset.pcopy) copy(t, $(t.dataset.pcopy).textContent);
    else if (t.dataset.scp !== undefined) copy(t, t.parentElement.querySelector('pre').textContent);
    else if (t.id === 'pzip') $('pin').click();
  });
  $('pin').addEventListener('change', (e) => { load(e.target.files[0]); e.target.value = ''; });

  PL.projectUI = { load };
  route();
}
