#!/usr/bin/env python3
"""Silksong v19 (one change from v15): glyph-table y of Arabic SDF mirrored (y -> H - y - h).
The atlas pixels stay exactly as in v15. For the six original atlases the glyph sits at stored rows
H - y - h; the Arabic atlas has it at rows y, so the table (not the atlas) carries the wrong y."""
import struct, sys, hashlib, UnityPy
from UnityPy import config
config.FALLBACK_UNITY_VERSION = '6000.0.50f1'
SRC, DST = sys.argv[1], sys.argv[2]
H = 1024.0
d = bytearray(open(SRC, 'rb').read())
env = UnityPy.load(SRC)
n = 0
for o in env.objects:
    if o.type.name != 'MonoBehaviour': continue
    t = o.read_typetree()
    if t.get('m_Name') != 'Arabic SDF': continue
    raw = o.get_raw_data()
    base = d.find(raw); assert base >= 0 and d.find(raw, base + 1) < 0, 'object not unique in file'
    buf = bytearray(raw)
    for g in t['m_glyphInfoList']:
        pk = struct.pack('<i8f', g['id'], g['x'], g['y'], g['width'], g['height'], g['xOffset'], g['yOffset'], g['xAdvance'], g['scale'])
        k = bytes(buf).find(pk); assert k >= 0 and bytes(buf).find(pk, k + 1) < 0, ('glyph', g['id'])
        if g['width'] > 0 and g['height'] > 0:
            ny = H - g['y'] - g['height']
            buf[k + 8:k + 12] = struct.pack('<f', ny); n += 1
    d[base:base + len(raw)] = buf
open(DST, 'wb').write(d)
print('glyph rows mirrored:', n, 'size', len(d), 'sha256', hashlib.sha256(d).hexdigest())
