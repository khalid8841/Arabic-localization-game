#!/usr/bin/env python3
"""Silksong v18 (one change from v15): vertically flip the Arabic SDF atlas so it matches the glyph table.
Evidence: for the 6 original TMP atlases, detiled rows == glyph-table y (100% of bright pixels inside the
glyph rects); for Arabic SDF only the y-flipped reading matches (99.9% vs 45.5%).
Only the 1 MiB atlas slice inside the .resS node changes; size and every other byte stay identical."""
import struct, sys, numpy as np, hashlib
SRC, DST = sys.argv[1], sys.argv[2]
OFF, SIZE, W = 3145728, 1048576, 1024
def tile_offsets(w=1024, h=1024):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.int64)
    return ((xx & 15) | ((yy & 31) << 4) | ((xx & 16) << 5) | ((yy & 32) << 5) | ((xx & 32) << 6)) + ((yy // 64) * 16 + (xx // 64)) * 4096
T = tile_offsets()
d = bytearray(open(SRC, 'rb').read())
def cstr(b, i): j = b.index(0, i); return j + 1
i = cstr(d, 0) + 4; i = cstr(d, i); i = cstr(d, i)
hdr_end = i + 20
flags = struct.unpack('>I', d[i+16:i+20])[0]
cbi = struct.unpack('>I', d[i+8:i+12])[0]
pos = (hdr_end + 15) & ~15; pos += cbi
if flags & 0x200: pos = (pos + 15) & ~15
import lz4.block
ubi = struct.unpack('>I', d[i+12:i+16])[0]
bi = lz4.block.decompress(bytes(d[((hdr_end + 15) & ~15):((hdr_end + 15) & ~15) + cbi]), uncompressed_size=ubi)
nb = struct.unpack('>i', bi[16:20])[0]
blocks = [struct.unpack('>IIH', bi[20+10*k:30+10*k]) for k in range(nb)]
assert nb == 1 and (blocks[0][2] & 0x3f) == 0, blocks   # one stored block: data offsets map 1:1 to the file
q = 20 + 10*nb; nn = struct.unpack('>i', bi[q:q+4])[0]; q += 4
nodes = []
for _ in range(nn):
    off, sz, fl = struct.unpack('>qqI', bi[q:q+20]); q += 20
    j = bi.index(0, q); nodes.append((off, sz, bi[q:j].decode())); q = j + 1
res = [n for n in nodes if n[2].endswith('.resS')][0]
a = pos + res[0] + OFF
tiled = np.frombuffer(bytes(d[a:a+SIZE]), np.uint8)
lin = tiled[T.reshape(-1)].reshape(W, W)          # detile
new_lin = lin[::-1]                                # flip rows
out = np.zeros(W*W, np.uint8); out[T.reshape(-1)] = new_lin.reshape(-1)
assert np.array_equal(out[T.reshape(-1)].reshape(W, W), new_lin)
d[a:a+SIZE] = out.tobytes()
open(DST, 'wb').write(d)
print('slice at file offset', a, 'size', len(d), 'sha256', hashlib.sha256(d).hexdigest())
