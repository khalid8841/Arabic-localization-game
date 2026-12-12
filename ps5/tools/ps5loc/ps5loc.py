#!/usr/bin/env python3
"""ps5loc: مساعد تعريب ألعاب PS5 (ps5-track). لا يعدّل ملفات اللعبة أبدًا؛ يفحص ويطبع الخطوات والأوامر ويجهّز مجلد اللعبة.
الاستخدام:
  ps5loc.py doctor
  ps5loc.py detect <مجلد-أو-ملف-اللعبة>
  ps5loc.py route <unity|unreal|rage|godot|gamemaker|unknown>
  ps5loc.py new <اسم-اللعبة> [--engine X]
  ps5loc.py fork <اسم-اللعبة>
  ps5loc.py baseline <ملف>      (hash قبل أي تعديل)
"""
import sys, os, shutil, hashlib, json, subprocess, pathlib, datetime

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]            # جذر المستودع
TPL = ROOT / "ps5" / "templates"
PREFIX = pathlib.Path(os.environ.get("PS5LOC_PREFIX", pathlib.Path.home() / "tools-bin"))

TOOLS = {  # اسم: (أمر للتحقق، وش يستخدم له)
 "python3": ("python3", "كل السكربتات"),
 "UnityPy": ("py:UnityPy", "تعديل كائنات Unity"),
 "fonttools": ("py:fontTools", "دمج الخطوط"),
 "arabic_reshaper": ("py:arabic_reshaper", "تشكيل العربي"),
 "bidi": ("py:bidi", "اتجاه النص"),
 "PIL": ("py:PIL", "الأطالس والصور"),
 "repak": ("repak", "Unreal .pak"),
 "retoc": ("retoc", "Unreal IoStore .utoc/.ucas"),
 "hdiffz": ("hdiffz", "باتش ثنائي"),
 "hpatchz": ("hpatchz", "تطبيق الباتش"),
 "msdf-atlas-gen": ("msdf-atlas-gen", "توليد أطلس SDF"),
 "Il2CppDumper": ("Il2CppDumper", "Unity IL2CPP"),
 "UndertaleModCli": ("UndertaleModCli", "GameMaker"),
 "git": ("git", "الفروع"),
}

def have(cmd):
    if cmd.startswith("py:"):
        try: __import__(cmd[3:]); return True
        except Exception: return False
    return shutil.which(cmd) is not None or any((b / cmd).exists() for b in (PREFIX, PREFIX / "bin"))

def doctor():
    bad = 0
    for n, (c, use) in TOOLS.items():
        ok = have(c); bad += not ok
        print(f"{'OK     ' if ok else 'ناقص   '} {n:18} {use}")
    print("\nناقص؟ شغّل ps5/tools/install/install_tools.sh (لينكس/WSL) أو install_tools.ps1 (ويندوز).")
    return 1 if bad else 0

SIG = [  # (engine, علامة)
 ("unity", ["globalgamemanagers", "level0", "sharedassets0.assets", "UnityPlayer", "_Data", "data.unity3d", "boot.config"]),
 ("unreal", [".pak", ".utoc", ".ucas", "UE4Game", "Engine/Binaries", "Paks"]),
 ("rage", [".rpf", "GTAV", "MaxPayne3", "x64a.rpf"]),
 ("godot", [".pck", "godot"]),
 ("gamemaker", ["data.win", "game.droid", "game.ios", "game.unx"]),
]

def detect(p):
    p = pathlib.Path(p)
    names = [str(x.relative_to(p)) if p.is_dir() else x.name
             for x in ([*p.rglob("*")][:20000] if p.is_dir() else [p])]
    blob = "\n".join(names).lower()
    scores = {e: sum(s.lower() in blob for s in sigs) for e, sigs in SIG}
    best = max(scores, key=scores.get)
    if scores[best] == 0: best = "unknown"
    print(json.dumps({"engine": best, "scores": scores}, ensure_ascii=False))
    print("ملاحظة: هذا تخمين من أسماء الملفات؛ أكّد بفتح الملفات (UnityPy / Il2CppDumper …) قبل ما تبني عليه.")
    return best

COMMON = [
 "1) حلّل: انسخ بطاقة اللعبة  ->  ps5loc.py new <اللعبة>",
 "2) خط أساس: baseline للملف المستهدف  ->  ps5loc.py baseline <ملف>  ثم أعد كتابته بدون تغيير وجرّبه على السوني",
 "3) خطتين (مشكلة/حل) في PLAN ثم تغيير واحد لكل تجربة في سجل التجارب",
 "4) إثبات 30-60 نص قبل الكامل، والحكم من صورة الشاشة",
 "5) نقل: رابط تخزين خاص + PS5 Download Manager (8130). ممنوع FTP للكبير",
 "6) أصل قابل للرجوع بإعادة تسمية. خالد يجرّب ويرسل صورة",
]
ROUTES = {
 "unity": [
  "تحديد النظام: Unity.Localization (StringTables) أو جدول خاص، وهل الخطوط TMP ثابتة SDF؟  (Patch Lab: ps5/patch-lab/mukhtabar-altareeb.html)",
  "خطوط TMP ثابتة على PS5: ادمج الحروف العربية داخل جدول الخط نفسه وأطلسه (v20). fallback/multi-atlas طلع مربعات على Silksong",
  "تعديل الكائن فقط: python3 -I ps5/tools/silksong/build_v20_merge.py (مثال) ؛ لا تعيد حزم الحاوية كاملة",
  "IL2CPP: Il2CppDumper <GameAssembly> <global-metadata.dat> <out>",
  "أطلس جديد لو احتجت: msdf-atlas-gen -font X.otf -type msdf ...",
  "اللف: حقن عبر ps5-dump-forge (8095) ثم manifest+blake3",
 ],
 "unreal": [
  "ملفات .pak: repak list/unpack/pack  |  IoStore: retoc (to-legacy / to-zen)",
  "النصوص: .locres عبر UE4localizationsTool (ويندوز فقط) — الإصدار حسب الإنجين",
  "الخطوط: أصل Font/FontFace — العربي يحتاج خط يحتوي Presentation Forms وترتيب بصري معكوس يدويًا",
  "أعد حزم بنفس إصدار الـpak وبنفس الضغط، قارن hash لملف الأساس أولًا",
 ],
 "rage": [
  "درس Max Payne 3: لا تعدّل font1.xml (يكراش). أعد ترميز GXT بمعرّفات الخلايا الأصلية المستعارة وابقِ الأطلس",
  "خط العنوان (font4) منفصل. اقرأ ps5/LESSON_MAXPAYNE3_AR.md قبل أي شي",
 ],
 "godot": ["افتح .pck بـ GDRETools (يبنى من gdsdecomp) ثم عدّل النصوص (.translation/.csv) والخط"],
 "gamemaker": ["UndertaleModCli: load data.win ثم تصدير/استيراد الـstrings والخطوط (أطلس الخط في TXTR)"],
 "unknown": ["الإنجين غير معروف: افحص الملفات يدويًا، ولا تبني خطة قبل ما تعرفه بدليل"],
}

def route(e):
    print(f"== مسار {e} ==")
    for i, s in enumerate(ROUTES.get(e, ROUTES["unknown"]), 1): print(f" {i}. {s}")
    print("\n== الأساس لكل اللعبات =="); [print(" ", s) for s in COMMON]

def new(name, engine="unknown"):
    d = ROOT / "ps5" / "games" / name
    d.mkdir(parents=True, exist_ok=True)
    for f, dst in [("GAME_CARD_TEMPLATE_AR.md", "GAME_CARD.md"), ("PLAN_TEMPLATE_AR.md", "PLAN.md"),
                   ("EXPERIMENT_LOG_TEMPLATE_AR.md", "EXPERIMENTS.md")]:
        if not (d / dst).exists(): shutil.copy(TPL / f, d / dst)
    (d / "ENGINE.txt").write_text(engine + "\n")
    print("جاهز:", d); route(engine)
    print("\nتحذير: لا تكتب IP السوني ولا روابط التخزين ولا ملفات اللعبة داخل المستودع (عام).")

def fork(name):
    br = f"ps5/{name.lower().replace(' ', '-')}"
    print("# شغّلها بالترتيب (ما تنفذ شي لوحدها):")
    print("git fetch origin ps5-track")
    print(f"git checkout -b {br} origin/ps5-track")
    print(f"python3 ps5/tools/ps5loc/ps5loc.py new \"{name}\"")
    print(f"git add ps5/games && git commit -m 'ps5: start {name}' && git push -u origin {br}")

def baseline(p):
    p = pathlib.Path(p); h = hashlib.sha256(); n = 0
    try:
        import blake3; b3 = blake3.blake3()
    except Exception:
        b3 = None
    with open(p, "rb") as f:
        for c in iter(lambda: f.read(1 << 22), b""):
            h.update(c); n += len(c)
            if b3: b3.update(c)
    rec = {"file": p.name, "size": n, "sha256": h.hexdigest(), "time": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    print(json.dumps(rec, ensure_ascii=False))
    print("blake3:", b3.hexdigest() if b3 else "غير متوفر هنا (pip install blake3) — dump-forge يحسبه على السوني")

if __name__ == "__main__":
    a = sys.argv[1:]
    if not a: print(__doc__); sys.exit(0)
    c = a[0]
    if c == "doctor": sys.exit(doctor())
    elif c == "detect" and len(a) > 1: detect(a[1])
    elif c == "route" and len(a) > 1: route(a[1])
    elif c == "new" and len(a) > 1: new(a[1], a[a.index("--engine") + 1] if "--engine" in a else "unknown")
    elif c == "fork" and len(a) > 1: fork(a[1])
    elif c == "baseline" and len(a) > 1: baseline(a[1])
    else: print(__doc__)
