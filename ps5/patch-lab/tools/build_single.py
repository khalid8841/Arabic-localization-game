#!/usr/bin/env python3
"""Builds one self-contained HTML file of Patch Lab (all scripts and the project report inlined).
usage: python3 tools/build_single.py out.html"""
import re, sys, json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text(encoding='utf-8')
def inline(m):
    js = (root / m.group(1)).read_text(encoding='utf-8').replace('</script', '<\\/script')
    return '<script>\n' + js + '\n</script>'
html = re.sub(r'<script src="(js/[^"]+)"></script>', inline, html)
rep = json.loads((root / 'data/project-axxx503.json').read_text(encoding='utf-8'))
data = json.dumps(rep, ensure_ascii=False).replace('</', '<\\/')
html = html.replace('</body>', '<script type="application/json" id="pdata">' + data + '</script>\n</body>', 1)
# the inline data must come before the scripts that read it
html = html.replace('<script type="application/json" id="pdata">' + data + '</script>\n</body>', '</body>')
html = html.replace('<script>\n/* Patch Lab: views', '<script type="application/json" id="pdata">' + data + '</script>\n<script>\n/* Patch Lab: views', 1)
assert 'id="pdata"' in html and 'src="js/' not in html
pathlib.Path(sys.argv[1]).write_text(html, encoding='utf-8')
print(len(html.encode()), 'bytes')
