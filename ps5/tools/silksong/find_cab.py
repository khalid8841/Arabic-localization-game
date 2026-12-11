#!/usr/bin/env python3
"""Print which UnityFS bundles contain a given CAB name. Reads only the first 64 KB of each file.
usage: find_cab.py <CAB-hex or substring> <bundle or folder> [...]
Needs: pip install lz4"""
import sys, os, struct, lz4.block
want = sys.argv[1].lower()
def nodes(path):
    d = open(path, 'rb').read(65536)
    if not d.startswith(b'UnityFS'): return None
    i = d.index(b'\0') + 5; i = d.index(b'\0', i) + 1; i = d.index(b'\0', i) + 1
    size, cbi, ubi, flags = struct.unpack('>QIII', d[i:i+20]); p = (i + 20 + 15) & ~15
    if flags & 0x80 or p + cbi > len(d): return []
    c = flags & 0x3f
    bi = d[p:p+cbi] if c == 0 else lz4.block.decompress(d[p:p+cbi], uncompressed_size=ubi)
    nb = struct.unpack('>i', bi[16:20])[0]; q = 20 + 10 * nb
    n = struct.unpack('>i', bi[q:q+4])[0]; q += 4; out = []
    for _ in range(n):
        q += 20; j = bi.index(0, q); out.append(bi[q:j].decode()); q = j + 1
    return out
files = []
for a in sys.argv[2:]:
    if os.path.isdir(a):
        for r, _, fs in os.walk(a): files += [os.path.join(r, f) for f in fs]
    else: files.append(a)
for f in files:
    try: ns = nodes(f)
    except Exception as e: continue
    if ns and any(want in n.lower() for n in ns): print('FOUND', f, os.path.getsize(f), ns)
