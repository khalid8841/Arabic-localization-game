// node tests/test_hash.js — BLAKE3 + SHA-256 vs Python (official test-vector input pattern i % 251)
const fs = require('fs'); const path = require('path');
for (const f of ['bytes.js', 'hash.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, '_hash_ref.json')));
let ok = 0, bad = 0;
(async () => {
  for (const [n, b3, sha] of ref) {
    const d = new Uint8Array(n); for (let i = 0; i < n; i++) d[i] = i % 251;
    // feed in odd-sized pieces to exercise streaming
    const a = new PL.Sha256(), b = new PL.Blake3();
    for (let p = 0; p < n; p += 777) { a.update(d.subarray(p, Math.min(n, p + 777))); b.update(d.subarray(p, Math.min(n, p + 777))); }
    const gs = PL.hex(a.digest()), gb = PL.hex(b.digest());
    if (gs === sha && gb === b3) ok++; else { bad++; console.log('FAIL len', n, gs === sha ? '' : 'sha', gb === b3 ? '' : 'blake3'); }
    const h = await PL.hashSource(PL.memSource(d));
    if (h.sha256 === sha && h.blake3 === b3) ok++; else { bad++; console.log('FAIL hashSource', n); }
  }
  console.log(`hash: ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
