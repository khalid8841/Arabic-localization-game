/* Patch Lab: what each finding looks like on the TV (symptom) and a ready prompt that asks an agent
   (Claude, Muse) to analyse and fix it under Khalid's rules. Built from the lessons of Silksong v9–v20
   and MOUSE v1/v2 (ps5/BOXES_PLAYBOOK_AR.md). */
(function (PL) {
  'use strict';

  const SYMPTOMS = {
    boxes:    { label: 'مربعات', see: 'مربعات بنفس المقاس مكان الحروف' },
    blank:    { label: 'النص ما يظهر', see: 'الإطار أو الزخارف تطلع والكلام فاضي' },
    garbled:  { label: 'حروف مشوّشة', see: 'خربشة أو حروف مبعثرة بأحجام مختلفة' },
    broken:   { label: 'مقطّع أو معكوس', see: 'الحروف منفصلة أو الكلام مقلوب يسار ليمين' },
    mojibake: { label: 'رموز غريبة', see: 'رموز مثل Ø§Ù„ بدل العربي' },
    crash:    { label: 'تطيح أو ما تشتغل', see: 'اللعبة تطيح أو تعلق أو ما تقرأ الملف' },
    token:    { label: 'متغيرات خربانة', see: 'تطلع {0} أو <b> كنص، أو مكان الرقم والاسم فاضي' },
    english:  { label: 'يطلع إنجليزي', see: 'النص إنجليزي أو العربية ما تطلع بقائمة اللغات' },
    overflow: { label: 'برا الإطار', see: 'الكلام يطلع برا الصندوق أو ينقص' },
  };

  /* code -> symptom; codes not listed get no symptom (informational or ok items) */
  const CODE_SYMPTOM = {
    'noarabic': 'blank', 'tmp-noarabic': 'blank', 'tmp-some': 'blank', 'atlas-dim': 'blank', 'empty': 'blank', 'nofonts': 'blank',
    'missing': 'boxes', 'fallback-only': 'boxes', 'own-missing': 'boxes', 'fallback-unresolved': 'boxes', 'indirect': 'boxes', 'missing-other': 'boxes', 'static-miss': 'boxes', 'dyn-nosrc': 'boxes', 'control': 'boxes', 'boxes-guide': 'boxes',
    'atlas-linear': 'garbled', 'atlas-y': 'garbled', 'atlas-dimensions': 'garbled', 'atlas-tiled': 'garbled', 'atlas-format': 'garbled', 'atlas-unread': 'garbled',
    'shape': 'broken', 'shape-soft': 'broken', 'profile': 'broken', 'harakat': 'broken', 'long-line': 'broken', 'gsub': 'broken',
    'mojibake': 'mojibake',
    'platform': 'crash', 'pc-payload': 'crash', 'uncompressed': 'crash', 'bundle-diff': 'crash', 'header-diff': 'crash', 'hash': 'crash', 'removed': 'crash', 'type-changed': 'crash', 'odd-objects': 'crash',
    'reversed-token': 'token', 'token-missing': 'token', 'token-extra': 'token',
    'untranslated': 'english', 'over-en': 'english', 'no-locale': 'english', 'locale-name': 'english',
    'length': 'overflow',
  };

  const RULES = [
    'حلّل أولًا واعرف السبب بالأدلة من الملفات، وارسم خطة للمشكلة وخطة للحل، وبعدين نفّذ مرة وحدة. لا تخمين ولا إصلاحات متتالية.',
    'تغيير واحد في كل تجربة مع سجل تجارب. خط أساس من نفس اللعبة.',
    'صيغة الأصل ما تتغير. لا تعيد حزم حاوية Unity كاملة: عدّل الكائن المطلوب فقط.',
    'الأصلية تبقى قابلة للرجوع بإعادة تسمية. ممنوع ترجمة آلية. الأسماء لاتينية.',
    'تحقق قبل التسليم (نفس مجموعة الكائنات، التغيير في المقصود فقط)، وسلّمني الملف وحجمه وSHA-256. الحكم الأخير من صورة الشاشة.',
    'لا تنشر ملفات اللعبة علنًا، ولا تلمس DNS السوني ولا PSN. النقل عبر رابط تخزين + PS5 Download Manager، مو FTP.',
  ];

  const cps = (list) => (list || []).slice(0, 60).map((c) => String.fromCodePoint(c) + ' U+' + c.toString(16).toUpperCase().padStart(4, '0')).join('، ');
  const names = (it) => (it.fonts || []).join('، ');

  /* what to ask for, per code; each returns lines */
  const ASK = {
    'missing': (it) => [
      'الحروف الناقصة: ' + cps(it.chars),
      '1) حدّد أي خط يرسم النص اللي فيه هالحروف فعلًا (النص -> مكوّن النص -> الخط -> الـMaterial -> الأطلس)، بالدليل مو بالاسم.',
      '2) إذا الخط TextMeshPro ثابت (Static): ادمج الحروف الناقصة داخل جدول وأطلس نفس الخط (مثل Silksong v20). لا تعتمد على Fallback ولا تحوّل الخط Dynamic.',
      '3) إذا خط عادي (TTF): تأكد إن الحروف وأشكالها (FE70–FEFF إذا المحرك ما يشكّل) موجودة في بيانات الخط.',
    ],
    'static-miss': (it) => ASK.missing(it),
    'own-missing': (it) => [
      'الخط « ' + names(it) + ' » فيه حروف النص كلها في جدوله إلا: ' + (it.chars || []).map((c) => String.fromCodePoint(c) + ' U+' + c.toString(16).toUpperCase()).join('، ') + '.',
      '1) طلّع النصوص اللي فيها هالرموز (المفتاح والملف) وتأكد إنها تنعرض بهذا الخط.',
      '2) الحل الأخف: بدّل الرمز في النص بحروفه العادية بنفس طريقة تشكيل باقي الملف (مثلًا ﷲ ← الله بأشكالها المشكّلة). تغيير نص بس، والخط ما يُلمس.',
      '3) إذا لازم يبقى الرمز: أضف حرفه لجدول وأطلس نفس الخط بطريقة v20، وتحقق إن ما تغيّر غير الخط والأطلس والـMaterial.',
      '4) تغيير واحد، وبعدها خالد يركّب ويصوّر الشاشة اللي فيها النص.',
    ],
    'fallback-only': (it) => [
      'الخطوط: ' + names(it) + '. حروفها العربية توصل بس عن طريق خط بديل (Fallback).',
      '1) حدّد بالدليل أي واحد منها ترسم فيه الشاشة اللي فيها المربعات (النص ← الخط ← الـMaterial ← الأطلس). ابدأ بخط واحد بس.',
      '2) ادمج الحروف العربية داخل جدول وأطلس ذاك الخط نفسه (طريقة Silksong v20)، ولا تعتمد على الـFallback، ولا تحوّل الخط Dynamic:',
      '- وسّع الأطلس (مثلًا 1024 إلى 2048 عرضًا): النصف الأيسر الأصلي، والأيمن حروف العربي.',
      '- الحروف الجديدة: x + العرض القديم، وy بنفس اتجاه الأصل (قسه على أطلسات الأصل).',
      '- طابق ترتيب تخزين الأطلس الأصلي (SW_4K_S في مثال Silksong). حدّث جدول الحروف، أبعاد أطلس الخط وTexture2D، و_TextureWidth و_TextureHeight في الـMaterial.',
      '- أضف بيانات الأطلس الجديدة آخر ملف resS، وطابق حجم الحزمة في الكتالوج.',
      '3) قارن الكائنات قبل وبعد. في حالة v20 تغيّر الخط والأطلس والـMaterial. فسّر أي تغيير إضافي وتحقق من تطابق الحروف قبل تجربة نفس الشاشة.',
    ],
    'fallback-unresolved': (it) => ['الخط ' + names(it) + ' يشير لخط بديل في ملف ثاني ما انرفع، أو ما انحل مرجعه.', 'ارفع الملف المرتبط (حسب FileID في قائمة الملفات الخارجية)، وتحقق إن البديل فعلًا فيه الحروف. وتذكّر: على PS5 لا تعتمد على البديل للعربي، ادمج الحروف في الخط نفسه.'],
    'indirect': (it) => ['الحروف توصل لهالخط عن طريق خطه المصدر أو خط بديل، مو من جدوله.', 'صوّر الشاشة اللي تستخدمه. إذا طلعت مربعات: ادمج الحروف في جدول وأطلس الخط نفسه (Silksong v20).'],
    'missing-other': (it) => [
      'رموز ناقصة: ' + cps(it.chars),
      'خيّر بين حلّين وقل لي أيهم أسلم: استبدال الرمز في الترجمة برمز موجود في الخط (مثل « » إلى " ")، أو دمجه في جدول وأطلس الخط نفسه.',
    ],
    'boxes-guide': () => [
      'المربعات بنفس المقاس = TextMeshPro ما لقى الحرف في الخط ولا بدائله فرسم رمز الحرف المفقود.',
      'عدّ المربعات في الصورة: إذا عددها = عدد الحروف حتى للحروف الموجودة في الخط العربي البديل، فالـFallback ما انسأل أصلًا.',
      'الحل المثبت (Silksong v20): ادمج الحروف العربية داخل جدول وأطلس الخط اللي يستخدمه النص نفسه:',
      '- وسّع الأطلس (مثلًا 1024 إلى 2048 عرضًا): النصف الأيسر الأصلي، والأيمن العربي.',
      '- الحروف الجديدة: x + العرض القديم، وy بنفس اتجاه الأصل (قسه على أطلسات الأصل: في Silksong الصف = H − y − h).',
      '- طابق ترتيب تخزين الأطلس الأصلي (SW_4K_S في مثال Silksong). حدّث جدول الحروف، أبعاد أطلس الخط وTexture2D، و_TextureWidth و_TextureHeight في الـMaterial.',
      '- أضف بيانات الأطلس الجديدة آخر ملف resS، وطابق حجم الحزمة في الكتالوج.',
    ],
    'dyn-nosrc': (it) => [
      'الخط ' + (it.title.match(/«([^»]+)»/) || ['', ''])[1] + ' ديناميكي بس خطه المصدر بدون بيانات، فما يقدر يولّد حروف.',
      'لا تحاول تصلّح الوضع الديناميكي (MOUSE v2 طاح لما حوّلنا Static إلى Dynamic). الأسلم: رجّعه ثابت وادمج الحروف العربية في جدوله وأطلسه.',
    ],
    'control': () => ['احذف رموز الاتجاه المخفية (RLM/LRM/ALM وأخواتها) من الترجمة، لأن خطوط الألعاب ما فيها وترسمها مربعات. لا تغيّر أي حرف ثاني.'],
    'noarabic': () => [
      'ولا خط في الملفات فيه حروف عربية.',
      '1) حدّد الخطوط اللي تستخدمها الشاشة المطلوبة (القوائم غالبًا Legacy Text بخط TTF ديناميكي، والحوار TextMeshPro).',
      '2) للـTTF: خط بنفس الاسم فيه العربي، أو خط بديل (fallback) للخط الديناميكي.',
      '3) للـTextMeshPro: ادمج العربي داخل جدول وأطلس الخط نفسه (Silksong v20)، لا تعتمد على Fallback.',
    ],
    'tmp-noarabic': (it) => ['خطوط TextMeshPro بدون عربي: ' + names(it)].concat(ASK['boxes-guide']().slice(2)),
    'tmp-some': (it) => [
      'خطوط TextMeshPro بدون عربي: ' + names(it),
      'أولًا: أي واحد منها تكتب فيه الشاشة اللي فيها المشكلة؟ (تتبّع مكوّن النص إلى الخط بالدليل).',
      'بعدها ادمج العربي في ذاك الخط بس (جدوله وأطلسه)، خط واحد في كل تجربة.',
    ],
    'nofonts': () => ['ما رفعت ملفات خطوط. اطلب ملف الخطوط أو حزمة الواجهة من الدمب (المرقّعة والأصلية)، وافحص هل فيها خط يرسم العربي للشاشة المطلوبة.'],
    'atlas-dim': () => ['ألفا الأطلس ما توصل 128 (حافة SDF)، فالحروف ما تنرسم. ولّد الأطلس SDF من جديد بنفس إعدادات الأصل (Padding وSampling)، وغيّر البكسلات بس.'],
    'atlas-linear': () => [
      'الأطلس مخزّن خطي والسوني يقرأه مبلّط SW_4K_S (نفس Silksong v9). بلّط البكسلات بنفس معادلة الأصل:',
      '((x&15)|((y&31)<<4)|((x&16)<<5)|((y&32)<<5)|((x&32)<<6)) + ((y//64)*(w//64)+(x//64))*4096',
      'وتأكد بعد فك التبليط إن البكسلات الساطعة داخل مستطيلات الحروف 100%.',
    ],
    'atlas-tiled': () => ['الأطلس مبلّط PS5 ونسخة الكمبيوتر تقرأه خطي. فك التبليط للنسخة هذي.'],
    'atlas-format': (it) => ['خصائص الأطلس تختلف عن الأصل: ' + it.detail, 'حافظ على التكبير المقصود إذا تطابقت مستطيلات الحروف مع البكسلات وأبعاد الجدول والخامة. راجع التخزين وMipCount كلًا على حدة.'],
    'atlas-dimensions': (it) => ['طابق أبعاد جدول الخط والخامة مع Texture2D الفعلي. ' + it.detail],
    'atlas-y': () => ['قارن إحداثيات الحروف الجديدة وبكسلاتها بعد فك التبليط، واحفظ اتجاه Y المطابق للأصل. تحقق من التطابق بعد إعادة الحزم.'],
    'atlas-unread': () => ['ما انقرأ الأطلس. ارفع الحزمة كاملة مع ملف .resS حقها، وافحص الأطلس (الصيغة، الألفا، التبليط، تطابق الحروف).'],
    'shape': (it) => [
      'النص بيطلع مقطّع أو معكوس: ' + it.detail,
      '1) أكّد نوع المحرك: هل يشكّل العربي بنفسه (Unreal/Godot 4) أو لا (Unity TextMeshPro/Legacy)؟',
      '2) إذا ما يشكّل: حوّل النص إلى أشكال العرض (FE70–FEFF) واعكس ترتيب السطر، مع حماية المتغيرات والوسوم.',
      '3) إذا يشكّل: خلّ النص منطقي (عادي) بدون تشكيل مسبق.',
      'أمثلة مفاتيح: ' + (it.examples || []).join('، '),
    ],
    'shape-soft': () => ['النص مشكّل مسبقًا والمحرك يشكّل بنفسه. رجّعه نص منطقي عادي عشان الربط يصير صح.'],
    'profile': () => ['حدّد محرك النص في اللعبة بالدليل (TextMeshPro/Legacy/Unreal...)، لأن كل شي بعده (التشكيل والاتجاه) يعتمد عليه.'],
    'harakat': () => ['المحرك ما يشكّل والحركات تطلع منفصلة. إما احذف الحركات من النص المعروض، أو تأكد إن الخط فيه علامات الحركات والمحرك يركّبها، وجرّب على عيّنة 30-60 نص.'],
    'long-line': () => ['الأسطر الطويلة المشكّلة إذا اللعبة قسمتها بيطلع ترتيب الأسطر مقلوب. قسّم الأسطر يدويًا (\\n) قبل العكس، بعرض صندوق اللعبة.'],
    'gsub': () => ['المحرك يشكّل من قواعد الخط والخط بدون GSUB عربي. استخدم خط فيه جداول ربط عربية (مثل Noto Sans Arabic) بدل الخط الحالي.'],
    'mojibake': () => ['الترميز تالف (UTF-8 انقرأ Latin-1). أعد حفظ الملف UTF-8 من المصدر الأصلي للترجمة، ولا تحوّله مرتين.'],
    'reversed-token': (it) => ['متغيرات أو وسوم انقلبت (}name{ أو >b/<) بسبب عكس النص. أعد العكس مع حماية {..} و<..> و%s/%d كوحدة وحدة. أمثلة: ' + (it.examples || []).join('، ')],
    'token-missing': (it) => ['متغيرات ناقصة عن الإنجليزي. أرجعها بنفس الشكل بالضبط في كل نص. أمثلة: ' + (it.examples || []).join('، ')],
    'token-extra': (it) => ['متغيرات زايدة عن الإنجليزي. احذف الزايد أو صحّحه ليطابق الإنجليزي. أمثلة: ' + (it.examples || []).join('، ')],
    'platform': (it) => ['الملفات مبنية لمنصة ثانية: ' + it.title + '. اشتغل على ملفات نسخة PS5 نفسها من الدمب (BuildTarget 44)، لأن أرقام الكائنات (PathID) تختلف.'],
    'pc-payload': (it) => ['الرقعة مكتوبة لنسخة الكمبيوتر: ' + (it.list || []).join('، ') + '. طابق كل كائن بالاسم والنوع في ملفات PS5 (مو بالـPathID)، واكتب رقعة جديدة لنسخة PS5.'],
    'uncompressed': () => ['الحزمة انعادت كاملة بدون ضغط. ارجع للحزمة الأصلية وعدّل الكائنات المطلوبة فقط، بنفس الضغط (LZ4) وترتيب الكتل.'],
    'bundle-diff': (it) => ['تغيّر رأس الحزمة: ' + it.detail + '. رجّع الرأس مثل الأصل بالضبط، وغيّر الكائنات بس.'],
    'header-diff': (it) => ['تغيّر رأس ملف الكائنات: ' + it.detail + '. رجّعه مثل الأصل.'],
    'hash': (it) => ['البصمة ما تطابق المانيفست: ' + it.detail + '. إما الملف تلف بالنقل (أعد التنزيل وتحقق) أو انكتب المانيفست قبل آخر تعديل (حدّثه بعد التحقق).'],
    'removed': (it) => ['كائنات انحذفت: ' + (it.list || []).join('، ') + '. رجّعها، فاللعبة تدور عليها وتطيح.'],
    'type-changed': (it) => ['كائنات تغيّر نوعها: ' + (it.list || []).join('، ') + '. رجّع نفس النوع.'],
    'odd-objects': (it) => ['تغيّرت كائنات غير متوقعة: ' + (it.list || []).join('، ') + '. اشرح ليش تغيّرت، ولو مو مقصودة رجّعها للأصل.'],
    'empty': (it) => ['ترجمات فاضية. عبّها بترجمة بشرية (مو آلية). أمثلة: ' + (it.examples || []).join('، ')],
    'untranslated': (it) => ['راجع النصوص المطابقة للإنجليزي حسب نطاق التعريب. استثنِ الأسماء المقصودة وترجم ما يدخل ضمن النطاق فقط. أمثلة: ' + (it.examples || []).join('، ')],
    'over-en': () => ['العربي مكتوب فوق الإنجليزي. انسخ ملف الإنجليزي نسختين: الأصلية تبقى English، والثانية عربية بخانة لغة ثانية اسمها «العربية».'],
    'no-locale': () => ['فيه جدول عربي بس ما فيه Locale عربي. أضف كائن Locale بكود ar واسمه «العربية» بنفس طريقة اللغات الموجودة.'],
    'locale-name': () => ['اسم خانة اللغة لازم يكون «العربية». غيّر الاسم بس.'],
    'length': (it) => ['نصوص أطول بكثير من الإنجليزي وممكن تطلع برا الإطار. اختصر الصياغة أو قسّم الأسطر بعرض الصندوق، وصوّر الشاشات الطويلة. أمثلة: ' + (it.examples || []).join('، ')],
  };

  const GENERIC = ['اشرح سبب هالملاحظة بالدليل من الملفات (قارن المرقّع بالأصلي)، وقل هل تأثر على الشاشة ولا لا.', 'إذا تحتاج إصلاح: خطة واحدة بتغيير واحد، وإذا ما تحتاج قل ليش.'];

  /* screen picker: what the person sees -> causes to check, without files */
  const SEE = {
    boxes: [
      'السبب: TextMeshPro ما لقى الحرف في الخط ولا بدائله.',
      'افحص: هل الحرف موجود في جدول الخط اللي يستخدمه النص؟ عدّ المربعات: لو = عدد الحروف حتى للموجودة بالخط البديل، فالـFallback ما يشتغل.',
    ].concat(ASK['boxes-guide']().slice(2)),
    blank: [
      'السبب الأشهر: الخط بدون حروف عربية (قائمة Silksong)، أو ألفا الأطلس تحت 128، أو ترجمات فاضية.',
      'افحص الخط اللي تستخدمه الشاشة: TTF ديناميكي؟ فيه عربي؟ خط بديل؟ وإذا TextMeshPro: جدوله وأطلسه.',
    ],
    garbled: ['السبب: الأطلس انقرأ بترتيب غلط (خطي بدل مبلّط SW_4K_S على PS5)، أو اتجاه y في جدول الحروف غلط، أو المقاس في الـMaterial ما يطابق الأطلس.'].concat(ASK['atlas-linear']().slice(1)),
    broken: ['السبب: التشكيل والاتجاه ما يناسب المحرك.'].concat(ASK.shape({ detail: 'من الشاشة', examples: [] }).slice(1, 4)),
    mojibake: ASK.mojibake(),
    crash: [
      'السبب الأشهر: الملفات لمنصة ثانية، أو الحزمة انعادت كاملة، أو تغيّر رأس أو انحذف كائن، أو حجم الكتالوج ما يطابق، أو تحويل خط Static إلى Dynamic (MOUSE v2).',
      'قارن المرقّع بالأصلي كائن بكائن: وش تغيّر غير المقصود؟ رجّع كل شي مو مقصود، وجرّب تعديل صفري أول.',
    ],
    token: ASK['reversed-token']({ examples: [] }).concat(ASK['token-missing']({ examples: [] })),
    english: [
      'السبب: اللعبة ما تقرأ الجدول العربي (Locale ناقص، أو اسم/كود اللغة غلط، أو الكتالوج يشير لملف ثاني)، أو النصوص ما تترجمت.',
      'تأكد إن خانة «العربية» موجودة بكود ar، وإن الكتالوج يشير للحزمة المعدّلة بحجمها الصحيح.',
    ],
    overflow: ASK.length({ examples: [] }),
  };

  function context(rep, recs) {
    const p = (recs || []).filter((r) => r.side === 'patched').map((r) => r.name);
    const o = (recs || []).filter((r) => r.side === 'original').map((r) => r.name);
    const tmp = (rep.activeFonts || []).filter((f) => f.kind === 'tmp').map((f) => f.name);
    const L = ['لعبة على PS5 جلبريك (تحديث 13.60)، تعريب بخانة لغة ثانية «العربية».'];
    if (p.length) L.push('الملفات المرقّعة: ' + p.slice(0, 8).join('، '));
    if (o.length) L.push('الأصلية: ' + o.slice(0, 8).join('، '));
    if (rep.profile && PL.arabic) L.push('محرك النص: ' + PL.arabic.PROFILES[rep.profile].label + (rep.profileSure ? '' : ' (تخمين)'));
    if (tmp.length) L.push('خطوط TextMeshPro: ' + [...new Set(tmp)].slice(0, 10).join('، '));
    L.push('الهدف: ' + (rep.target === 'PS5' ? 'PS5' : 'أي منصة'));
    return L;
  }

  function build(ctx, symptom, problem, steps) {
    const L = [];
    L.push('أنت تشتغل على تعريب ألعاب خالد. ابدأ بالتحليل، ولا تعطيني نسخ بالتخمين.', '');
    L.push('[السياق]'); L.push(...ctx); L.push('');
    L.push('[المشكلة]');
    if (symptom) L.push('العَرَض المرتبط بالفحص: ' + SYMPTOMS[symptom].label + ' (' + SYMPTOMS[symptom].see + ').');
    if (problem) L.push(problem);
    L.push('', '[المطلوب]'); L.push(...steps);
    L.push('', '[القواعد]'); L.push(...RULES.map((r) => '- ' + r));
    L.push('', 'المرجع: ps5/BOXES_PLAYBOOK_AR.md و ps5/tools/silksong/build_v20_merge.py في khalid8841/Arabic-localization-game (فرع ps5-track).');
    return L.join('\n');
  }

  /* adds it.symptom and it.prompt to every finding; rep.expect = symptoms predicted on screen */
  function attach(rep, recs) {
    if (!rep || !rep.sections) return rep;
    const ctx = context(rep, recs);
    const seen = {};
    for (const s of rep.sections) for (const it of s.items) {
      const sym = CODE_SYMPTOM[it.code] || null;
      it.symptom = sym;
      if (sym && (it.sev === 'fail' || it.sev === 'warn')) {
        if (!seen[sym]) seen[sym] = { id: sym, label: SYMPTOMS[sym].label, fail: 0, warn: 0 };
        seen[sym][it.sev]++;
      }
      const ask = ASK[it.code];
      const problem = it.title + (it.detail ? ': ' + it.detail : '');
      if (ask && it.sev !== 'ok') it.prompt = build(ctx, sym, problem, ask(it));
      else if (it.sev === 'fail' || it.sev === 'warn') it.prompt = build(ctx, sym, problem, GENERIC.concat(it.list ? ['التفاصيل: ' + it.list.join('، ')] : []));
    }
    rep.expect = Object.values(seen).sort((a, b) => (b.fail - a.fail) || (b.warn - a.warn));
    return rep;
  }

  /* prompt from what the person sees on screen, plus the findings that match it */
  function forScreen(sym, rep, recs) {
    const ctx = rep && rep.sections ? context(rep, recs) : context({ target: 'PS5' }, []);
    const related = [];
    if (rep && rep.sections) for (const s of rep.sections) for (const it of s.items) if (it.symptom === sym && it.sev !== 'ok') related.push(it);
    const steps = SEE[sym].slice();
    if (related.length) {
      steps.push('', 'مختبر التعريب لقى بالملفات هالأسباب المحتملة (ابدأ منها):');
      for (const it of related.slice(0, 8)) steps.push('- ' + it.title + (it.detail ? ': ' + it.detail : ''));
    } else steps.push('', 'ارفع الملفات المرقّعة والأصلية لمختبر التعريب عشان يحدد السبب من الملفات.');
    return { related, prompt: build(ctx, sym, 'صورة الشاشة مرفقة.', steps) };
  }

  PL.fixes = { SYMPTOMS, CODE_SYMPTOM, attach, forScreen, ASK };
})(globalThis.PL = globalThis.PL || {});
