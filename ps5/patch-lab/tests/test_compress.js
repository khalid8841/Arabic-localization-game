// node tests/test_compress.js  — compares JS decompressors with Python-made data
const fs = require('fs'); const path = require('path');
for (const f of ['bytes.js', 'compress.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '_cases.json')));
let ok = 0, bad = 0;
for (const [kind, file, size, name] of cases) {
  const src = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', file)));
  const plain = name === 'bundle' ? path.join(__dirname, '..', '..', '..', 'examples', 'over-the-hill', 'package', 'payload', 'localization-assets-shared_assets_all.bundle') : path.join(__dirname, `_plain_${name}.bin`);
  const want = new Uint8Array(fs.readFileSync(plain));
  try {
    const t = Date.now();
    const got = kind === 'lzma' ? PL.lzma(src, size) : PL.lz4(src, size);
    const same = got.length === want.length && got.every((v, i) => v === want[i]);
    if (same) ok++; else { bad++; console.log('MISMATCH', kind, file); }
  } catch (e) { bad++; console.log('ERROR', kind, file, e.message); }
}
console.log(`compress: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
