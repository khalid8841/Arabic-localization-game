#!/usr/bin/env python3
"""Silksong v17 (one change from v15): Arabic SDF material uses the same shader as perpetua_tmpro.
Patches 8 bytes of one Material object inside the bundle; every other block stays byte-identical."""
import struct, sys, lz4.block, hashlib
SRC, DST = sys.argv[1], sys.argv[2]
OLD = -3397417045712778513   # TextMeshPro/Mobile/Distance Field
NEW = 6762537021075300696    # TextMeshPro/Distance Field
MAT = 4533136836878863221    # "ARIAL SDF Material" (Arabic SDF's material)
d = open(SRC, 'rb').read()
def cstr(b, i): j = b.index(0, i); return b[i:j], j + 1
_, i = cstr(d, 0); ver = struct.unpack('>I', d[i:i+4])[0]; i += 4
_, i = cstr(d, i); _, i = cstr(d, i)
size, cbi, ubi, flags = struct.unpack('>QIII', d[i:i+20]); i += 20
assert ver == 8 and (flags & 0x3f) == 3 or (flags & 0x3f) == 2, hex(flags)
hdr_end = i
pos = (i + 15) & ~15
assert not flags & 0x80
bi_raw = d[pos:pos+cbi]; pos += cbi
bi = lz4.block.decompress(bi_raw, uncompressed_size=ubi)
nb = struct.unpack('>i', bi[16:20])[0]
blocks = [list(struct.unpack('>IIH', bi[20+10*k:30+10*k])) for k in range(nb)]
q = 20 + 10*nb
nn = struct.unpack('>i', bi[q:q+4])[0]; q += 4
nodes = []
for _ in range(nn):
    off, sz, fl = struct.unpack('>qqI', bi[q:q+20]); q += 20
    j = bi.index(0, q); nodes.append((off, sz, fl, bi[q:j].decode())); q = j + 1
if flags & 0x200: pos = (pos + 15) & ~15
data_start = pos
comp = []; c = data_start
for us, cs, fl in blocks: comp.append(d[c:c+cs]); c += cs
assert c == len(d), (c, len(d))
unc = [lz4.block.decompress(b, uncompressed_size=blocks[k][0]) if (blocks[k][2] & 0x3f) else b for k, b in enumerate(comp)]
full = bytearray(b''.join(unc))
cab = [n for n in nodes if not n[3].endswith('.resS')][0]
body = bytearray(full[cab[0]:cab[0]+cab[1]])
old = struct.pack('<iq', 0, OLD); new = struct.pack('<iq', 0, NEW)
# locate the material object by its own shader reference + name
nm = b'ARIAL SDF Material'
k = body.find(nm); assert k > 0 and body.count(old) >= 1
pos_old = [m for m in range(len(body)) if body.startswith(old, m)]
cand = [m for m in pos_old if 0 < m - k < 200]
assert len(cand) == 1, (pos_old, k)
m = cand[0]
print('patching shader PPtr at CAB offset', m, 'of', len(body))
body[m:m+12] = new
full[cab[0]:cab[0]+cab[1]] = body
# recompress only the blocks that changed
out_blocks = []; changed = []
off = 0
for kx, (us, cs, fl) in enumerate(blocks):
    seg = bytes(full[off:off+us]); off += us
    if seg == unc[kx]: out_blocks.append((comp[kx], cs, fl)); continue
    ct = fl & 0x3f
    if ct == 0:
        changed.append((kx, cs, len(seg), 'stored')); out_blocks.append((seg, len(seg), fl)); continue
    best = None
    for lvl in [None] + list(range(3, 13)):
        r = lz4.block.compress(seg, mode='default', store_size=False) if lvl is None else lz4.block.compress(seg, mode='high_compression', compression=lvl, store_size=False)
        if best is None or abs(len(r) - cs) < abs(len(best) - cs): best = r
        if len(r) == cs: best = r; break
    changed.append((kx, cs, len(best))); out_blocks.append((best, len(best), fl))
print('changed blocks (index, old csize, new csize):', changed)
nbi = bytearray(bi[:20])
for (b, cs, fl), (us, _, _) in zip(out_blocks, blocks): nbi += struct.pack('>IIH', us, cs, fl)
nbi += bi[q - 4 - sum(len(n[3]) + 1 + 20 for n in nodes):]  # nodes section unchanged
nbi = bytes(nbi)
assert nbi[20+10*nb:] == bi[20+10*nb:]
nbi_c = lz4.block.compress(nbi, mode='high_compression', compression=12, store_size=False)
head = d[:hdr_end - 20] + b'\0'*20
pre = bytearray(d[:data_start])
body_out = b''.join(b for b, _, _ in out_blocks)
new_cbi = len(nbi_c)
total = None
# rebuild: header | align | blockinfo | align(padded) | blocks
res = bytearray(d[:hdr_end - 20]); res += b'\0'*20
while len(res) % 16: res += b'\0'
res += nbi_c
if flags & 0x200:
    while len(res) % 16: res += b'\0'
res += body_out
total = len(res)
struct.pack_into('>QIII', res, hdr_end - 20, total, new_cbi, len(nbi), flags)
open(DST, 'wb').write(res)
print('size', len(d), '->', total, 'blockinfo', cbi, '->', new_cbi, 'sha256', hashlib.sha256(res).hexdigest())
