#!/usr/bin/env python3
"""Silksong v20: Arabic glyphs inside perpetua_tmpro itself (no fallback needed).
perpetua_tmpro atlas 1024x1024 -> 2048x1024 (same size as the original TrajanPro-Bold SDF atlas):
left half = original perpetua pixels, right half = the v15 Arabic SDF pixels. Arabic glyph entries are
appended to perpetua_tmpro's glyph table (x + 1024, y in the originals' convention). The new atlas slice is
appended at the end of the .resS; every other object keeps its bytes."""
import struct, sys, hashlib, numpy as np, lz4.block, UnityPy
from UnityPy import config
config.FALLBACK_UNITY_VERSION = '6000.0.50f1'
SRC, DST = sys.argv[1], sys.argv[2]
FONT, TEX, MAT, ARAB = -4185566799412593787, 8488947559120567173, 3440289417163701125, -3877384100512855179
def toff(w, h):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.int64)
    return (((xx & 15) | ((yy & 31) << 4) | ((xx & 16) << 5) | ((yy & 32) << 5) | ((xx & 32) << 6)) + ((yy // 64) * (w // 64) + (xx // 64)) * 4096).reshape(-1)
def detile(b, w, h): return np.frombuffer(b, np.uint8)[toff(w, h)].reshape(h, w)
def tile(a):
    h, w = a.shape; out = np.zeros(w * h, np.uint8); out[toff(w, h)] = a.reshape(-1); return out.tobytes()
def find1(buf, pat, what):
    k = buf.find(pat); assert k >= 0 and buf.find(pat, k + 1) < 0, what; return k

d = open(SRC, 'rb').read()
# ---- bundle container ----
i = d.index(b'\0') + 5; i = d.index(b'\0', i) + 1; i = d.index(b'\0', i) + 1
size, cbi, ubi, flags = struct.unpack('>QIII', d[i:i+20]); hdr_fields = i
bi_pos = (i + 20 + 15) & ~15
bi = lz4.block.decompress(d[bi_pos:bi_pos+cbi], uncompressed_size=ubi)
assert struct.unpack('>i', bi[16:20])[0] == 1
us, cs, bfl = struct.unpack('>IIH', bi[20:30]); assert us == cs and (bfl & 0x3f) == 0
q = 30; nn = struct.unpack('>i', bi[q:q+4])[0]; q += 4; nodes = []
for _ in range(nn):
    off, sz, fl = struct.unpack('>qqI', bi[q:q+20]); q += 20; j = bi.index(0, q); nodes.append([off, sz, fl, bi[q:j]]); q = j + 1
data_start = bi_pos + cbi
if flags & 0x200: data_start = (data_start + 15) & ~15
data = d[data_start:]; assert len(data) == us
cabn, resn = nodes
cab = bytearray(data[cabn[0]:cabn[0]+cabn[1]]); res = bytearray(data[resn[0]:resn[0]+resn[1]])

# ---- read objects via UnityPy ----
env = UnityPy.load(SRC)
sf = [v for v in list(env.files.values())[0].files.values() if hasattr(v, 'objects')][0]
DOFF = sf.header.data_offset
objs = {o.path_id: o for o in sf.objects.values()}
P = objs[FONT].read_typetree(); A = objs[ARAB].read_typetree()
tex = objs[TEX].read(); atex = objs[-3288263308031095947].read()
assert tex.m_StreamData.offset == 6291456 and atex.m_StreamData.offset == 3145728

# ---- new atlas: [perpetua | arabic] ----
left = detile(bytes(res[6291456:6291456+1048576]), 1024, 1024)
right = detile(bytes(res[3145728:3145728+1048576]), 1024, 1024)
big = np.concatenate([left, right], axis=1)                 # 1024 rows x 2048 cols, rows as stored
NEW_OFF = len(res); res += tile(big); assert len(res) == NEW_OFF + 2097152

# ---- perpetua_tmpro: append Arabic glyphs ----
fb = bytearray(objs[FONT].get_raw_data())
have = {g['id'] for g in P['m_glyphInfoList']}
add = []
for g in A['m_glyphInfoList']:
    if g['id'] in have or g['id'] < 0x600: continue
    if g['width'] > 0:
        y = 1024.0 - g['y'] - g['height']; x = g['x'] + 1024.0     # originals: stored rows = H - y - h
    else: x, y = 0.0, 0.0
    add.append(struct.pack('<i8f', g['id'], x, y, g['width'], g['height'], g['xOffset'], g['yOffset'], g['xAdvance'], g['scale']))
gl = P['m_glyphInfoList']; n0 = len(gl)
g0 = struct.pack('<i8f', *[gl[0][k] for k in ('id','x','y','width','height','xOffset','yOffset','xAdvance','scale')])
k = find1(fb, struct.pack('<i', n0) + g0, 'glyph list')
end = k + 4 + 36 * n0
fb[k:k+4] = struct.pack('<i', n0 + len(add)); fb[end:end] = b''.join(add)
fi = P['m_fontInfo']
k = find1(fb, struct.pack('<ffi', fi['PointSize'], fi['Scale'], fi['CharacterCount']), 'fontInfo count')
fb[k+8:k+12] = struct.pack('<i', fi['CharacterCount'] + len(add))
k = find1(fb, struct.pack('<fff', fi['Padding'], fi['AtlasWidth'], fi['AtlasHeight']), 'atlas size')
fb[k+4:k+8] = struct.pack('<f', 2048.0)

# ---- atlas texture object ----
tb = bytearray(objs[TEX].get_raw_data())
k = find1(tb, struct.pack('<ii', 1024, 1024), 'tex w/h'); tb[k:k+4] = struct.pack('<i', 2048)
cnt = [m for m in range(len(tb)-3) if tb[m:m+4] == struct.pack('<i', 1048576)]
k2 = find1(tb, struct.pack('<QI', 6291456, 1048576), 'stream')
assert len(cnt) == 2, cnt
for m in cnt:
    if m != k2 + 8: tb[m:m+4] = struct.pack('<i', 2097152)     # m_CompleteImageSize
tb[k2:k2+12] = struct.pack('<QI', NEW_OFF, 2097152)

# ---- material ----
mb = bytearray(objs[MAT].get_raw_data())
k = find1(mb, b'_TextureWidth', 'mat'); k = (k + 13 + 3) & ~3
assert struct.unpack('<f', mb[k:k+4])[0] == 1024.0; mb[k:k+4] = struct.pack('<f', 2048.0)

# ---- rewrite CAB data region (objects in file order, 16-byte aligned) ----
newbytes = {FONT: bytes(fb), TEX: bytes(tb), MAT: bytes(mb)}
order = sorted(objs.values(), key=lambda o: o.byte_start)
meta = bytearray(cab[:DOFF]); body = bytearray(); table = {}
for o in order:
    while len(body) % 16: body += b'\0'
    rel = len(body); b = newbytes.get(o.path_id, o.get_raw_data()); body += b
    table[o.path_id] = (o.byte_start - DOFF, o.byte_size, rel, len(b))
for pid, (orel, osz, nrel, nsz) in table.items():
    k = find1(meta, struct.pack('<qQI', pid, orel, osz), 'entry %d' % pid)
    meta[k:k+20] = struct.pack('<qQI', pid, nrel, nsz)
newcab = meta + body
assert struct.unpack('>Q', newcab[24:32])[0] == len(cab)
newcab[24:32] = struct.pack('>Q', len(newcab))
if struct.unpack('>I', newcab[4:8])[0] == len(cab): newcab[4:8] = struct.pack('>I', len(newcab))

# ---- rebuild bundle ----
roff = (len(newcab) + 15) & ~15
blob = bytes(newcab) + b'\0' * (roff - len(newcab)) + bytes(res)
nb = bytearray(bi[:20]) + struct.pack('>IIH', len(blob), len(blob), bfl) + struct.pack('>i', 2)
nb += struct.pack('>qqI', 0, len(newcab), cabn[2]) + cabn[3] + b'\0'
nb += struct.pack('>qqI', roff, len(res), resn[2]) + resn[3] + b'\0'
nbc = lz4.block.compress(bytes(nb), mode='high_compression', compression=12, store_size=False)
out = bytearray(d[:hdr_fields]) + b'\0' * 20
while len(out) % 16: out += b'\0'
out += nbc
if flags & 0x200:
    while len(out) % 16: out += b'\0'
out += blob
struct.pack_into('>QIII', out, hdr_fields, len(out), len(nbc), len(nb), flags)
open(DST, 'wb').write(out)
print('arabic glyphs added', len(add), 'perpetua glyphs', n0, '->', n0 + len(add))
print('size', len(d), '->', len(out), 'sha256', hashlib.sha256(out).hexdigest())
