# هندسة عكسية للمشروع الأساسي (axxx503/Arabic-localization-game)

مبنية على قراءة المستودع نفسه (README، SKILL.md، toolkit، مثال over-the-hill) وعلى تحليلنا السابق `ps5/patch-lab/data/project-axxx503.json`.
اللي ما تأكدت منه مكتوب «غير مثبت».

## 1. وش هو المشروع
مهارة (Skill) لوكيل ذكاء اصطناعي تسوي تعريب ألعاب على 7 مراحل: اكتشاف، توجيه حسب المحرك، هندسة الخط، إثبات عرض 30-60 نص، تعريب كامل بقاموس، تحقق، حزمة قابلة للرجوع.
المثال الوحيد المكتمل: Over the Hill (Unity + Addressables + TMP) على PC.

## 2. المكوّنات
- `toolkit/arabic_font_merger.py`: يدمج Tajawal (OFL) داخل خط اللعبة، ويحط الأشكال المتصلة في Presentation Forms-B (FE80..FEF1).
- `toolkit/safe_arabic_shaper.py`: يشكّل النص (arabic-reshaper + python-bidi) ويحمي الوسوم/المتغيرات.
- المكتبات: UnityPy, arabic-reshaper, python-bidi, fonttools, Pillow, freetype-py.
- الحزمة: `Install-Arabic.ps1` + `tools/apply_patch.py` + `payload/*.bundle` + نسخة احتياطية.
- جدول الأدوات في README: روابط فقط (repak, retoc, HDiffPatch, msdf-atlas-gen, Il2CppDumper, UndertaleModTool, UABEA, UE4localizationsTool, GDRETools, PS4PKGTool…). ما فيه كود يستدعيها.

## 3. وين ضعنا عن المسار (بالأدلة)
1. **الاعتماد على Fallback / Multi-Atlas**: الأصل يضيف خط عربي كـ fallback ويشغّل `m_IsMultiAtlasTexturesEnabled`. على PS5 مع خطوط TMP ثابتة (Static SDF) هذا طلّع مربعات (Silksong). الحل اللي ثبت: دمج الحروف العربية داخل جدول الخط نفسه وأطلسه (v20).
2. **التحقق الوهمي**: سكربته يقول «تم التحقق» بدون فحص (6 fail في تحليلنا).
3. **نسخ حزمة كاملة** فوق ملف اللعبة بدل تعديل كائن واحد — يخالف قاعدتنا.
4. **لغة English صارت عربي** في جداول Addressables (يخسر الأصل).
5. هو PC فقط: ما فيه تقسيم PS5 (SW_4K_S tiling)، ولا RAGE، ولا PKG/ShadowMountPlus.

## 4. اللي نأخذه منه
- ترتيب المراحل وإثبات 30-60 نص قبل الكامل.
- Tajawal OFL + FE80..FEF1 معزولة.
- قاموس مصطلحات قبل الترجمة.
- أدوات الجدول كمرجع لكل محرك.

## 5. وين نخالفه (لازم)
- دمج داخل الجدول الخاص، مو fallback.
- تعديل كائن واحد (`set_raw_data`) مع الحفاظ على صيغة الأصل.
- التحقق بالقياس (hash قبل/بعد) مو بجملة.
- إبقاء الإنجليزي إنجليزي ونسخة ثانية «العربية».

## 6. PS4PKGTool (pearlxcore، commit bac26c6)
- Windows فقط (WinForms، net10.0-windows، يحتاج .NET 10 Desktop Runtime). ما ينبني على Linux.
- يفتح PKG بلايستيشن 4، يدمج base+update، ويحوّل PKG إلى FFPFSC لاستخدام ShadowMountPlus على PS5 جلبريك.
- مكتبته الداخلية تجريبية وغير مجرَّبة على PS4 جلبريك حسب كاتبها. **غير مثبت** إنها تبني PKG لـ PS5.
- الخطة المقترحة: نجرب فقط «تحويل PKG→FFPFSC» على لعبة PS4 نملكها، ونقارن مع طريقتنا الحالية (إعادة تسمية صورة exFAT)، قبل ما نعتمدها.

## 7. التثبيت
انظر `ps5/tools/install/`:
- `install_tools.sh` (Linux/macOS/WSL): يسحب نسخة مثبّتة commit من `tools.lock` ويبنيها، ويطبع جدول نتائج.
- `install_tools.ps1` (Windows): يحمّل آخر إصدار جاهز لكل أداة ويطبع SHA-256 — **غير مجرَّب على Windows**؛ لو ما لقى ملف يطبع أسماء الملفات الحقيقية.

حالة التثبيت داخل الحاوية السحابية: انظر رسالة التسليم (مبنية ومجرَّبة: UnityPy، repak، retoc، HDiffPatch، msdf-atlas-gen، Il2CppDumper، UndertaleModCli؛ غير ممكنة: UABEA لأن www.myget.org محجوب، وUE4localizationsTool وPS4PKGTool لأنهم Windows فقط، وGDRETools يحتاج بناء محرك Godot).
