# ps5loc: أوامر جاهزة لأي لعبة جديدة (ps5-track)

لا يعدّل ملفات اللعبة. يفحص ويطبع الخطوات ويجهّز مجلد اللعبة من القوالب.

```
python3 ps5/tools/ps5loc/ps5loc.py doctor              # وش مثبّت وش ناقص
python3 ps5/tools/ps5loc/ps5loc.py detect <مجلد>        # تخمين المحرك من أسماء الملفات (أكّده يدويًا)
python3 ps5/tools/ps5loc/ps5loc.py route unity          # خطوات المحرك + الأوامر
python3 ps5/tools/ps5loc/ps5loc.py new "Hollow Knight" --engine unity
python3 ps5/tools/ps5loc/ps5loc.py fork "Hollow Knight" # يطبع أوامر git لفرع جديد من ps5-track
python3 ps5/tools/ps5loc/ps5loc.py baseline <ملف>       # SHA-256 (وblake3 لو متوفر) قبل أي تعديل
```
- إذا الأدوات في مكان غير الافتراضي: `PS5LOC_PREFIX=<prefix>` (نفس prefix سكربت التثبيت).
- مجلد `ps5/games/<اللعبة>/` يحتوي بطاقة اللعبة وخطتين وسجل تجارب. لا تحط فيه IP ولا روابط تخزين ولا ملفات اللعبة (المستودع عام).
- المسارات حاليًا: unity, unreal, rage, godot, gamemaker. الأوامر المطبوعة إرشاد، ما جرّبناها على لعبة غير Silksong/PAC-MAN/MP3.
