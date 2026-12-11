// node tools/analyze_repo.js <repo-dir> <owner/repo> <sha> [out.json]
// Runs the same project analysis as the page on a local checkout and writes the report (no game files in it).
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
for (const f of ['data.js', 'bytes.js', 'compress.js', 'hash.js', 'font.js', 'arabic.js', 'formats.js', 'atlas.js', 'unity.js', 'loader.js', 'fixes.js', 'analyze.js', 'project.js']) require(path.join(__dirname, '..', 'js', f));
const PL = globalThis.PL;
PL.hooks = { gunzip: (u8) => new Uint8Array(zlib.gunzipSync(u8)), inflateRaw: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) };
const [dir, repo, sha, outp] = process.argv.slice(2);
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.git') continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push({ path: path.relative(dir, p).split(path.sep).join('/'), u8: new Uint8Array(fs.readFileSync(p)) }); } })(dir);
PL.project.analyzeProject(files, { repo, sha, at: new Date().toISOString().slice(0, 10) }).then((rep) => {
  const s = JSON.stringify(rep);
  if (outp) fs.writeFileSync(outp, s);
  console.log(rep.counts, rep.meta.built);
  for (const f of rep.findings) console.log(f.sev, f.where, '|', f.title);
}).catch((e) => { console.error(e); process.exit(1); });
