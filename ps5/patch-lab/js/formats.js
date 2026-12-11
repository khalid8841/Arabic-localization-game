/* Translation file readers: JSON (flat, nested, inventory records), CSV/TSV, PO, XML (HK-style entries,
   Android strings, XLIFF), and key=value / plain text. Every result is a list of {key, text, en?}. */
(function (PL) {
  'use strict';

  function decodeText(u8) {
    if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return { text: new TextDecoder('utf-8').decode(u8.subarray(3)), bom: 'UTF-8 BOM' };
    if (u8[0] === 0xFF && u8[1] === 0xFE) return { text: new TextDecoder('utf-16le').decode(u8.subarray(2)), bom: 'UTF-16 LE' };
    if (u8[0] === 0xFE && u8[1] === 0xFF) return { text: new TextDecoder('utf-16be').decode(u8.subarray(2)), bom: 'UTF-16 BE' };
    const s = PL.decodeUtf8(u8, true);
    if (s !== null) return { text: s, bom: null };
    return { text: null, bom: null };
  }
  PL.decodeText = (u8) => { const d = decodeText(u8); return d.text; };

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const AR_KEYS = ['display_ar', 'ar_display', 'display', 'ar', 'arabic', 'Arabic', 'AR', 'ar-SA', 'ar_SA', 'translation', 'target', 'text_ar', 'value_ar', 'logical_ar'];
  const EN_KEYS = ['en', 'english', 'English', 'EN', 'en-US', 'en_US', 'source', 'src', 'original', 'text_en', 'value_en', 'orig'];
  const ID_KEYS = ['key', 'Key', 'id', 'ID', 'Id', 'name', 'term', 'Term', 'msgid', '__key'];
  const pick = (r, keys) => { for (const k of keys) if (typeof r[k] === 'string') return r[k]; return undefined; };

  function fromJson(v) {
    const recs = Array.isArray(v) ? v : isObj(v) ? Object.entries(v).map(([k, x]) => (isObj(x) ? Object.assign({ __key: k }, x) : null)) : null;
    if (recs && recs.length && recs.every(isObj) && recs.some((r) => pick(r, AR_KEYS) !== undefined)) {
      return recs.map((r, i) => {
        const id = pick(r, ID_KEYS);
        const e = { key: id !== undefined ? id : String(i), text: pick(r, AR_KEYS) || '' };
        const en = pick(r, EN_KEYS);
        if (en !== undefined) e.en = en;
        if (typeof r.logical_ar === 'string' && typeof r.display_ar === 'string') e.logical = r.logical_ar;
        return e;
      });
    }
    const out = [];
    (function walk(x, path) {
      if (typeof x === 'string') out.push({ key: path || '(root)', text: x });
      else if (Array.isArray(x)) x.forEach((y, i) => walk(y, path ? path + '[' + i + ']' : String(i)));
      else if (isObj(x)) for (const k of Object.keys(x)) walk(x[k], path ? path + '/' + k : k);
    })(v, '');
    return out;
  }

  function parseCsv(text, delim) {
    const rows = [];
    let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"' && f === '') q = true;
      else if (c === delim) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((x) => x !== ''));
  }
  function fromTable(rows) {
    if (!rows.length) return [];
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const find = (names) => head.findIndex((h) => names.includes(h));
    let ki = find(['key', 'id', 'name', 'term', 'msgid']), ai = find(['ar', 'arabic', 'العربية', 'translation', 'target', 'ar-sa', 'ar_sa']), ei = find(['en', 'english', 'source', 'original', 'en-us', 'en_us']);
    let body = rows.slice(1);
    if (ai < 0) {
      body = rows;
      const n = rows[0].length;
      ki = 0; ai = n - 1; ei = n >= 3 ? 1 : -1;
      const arCol = rows[0].findIndex((x) => PL.arabic.AR_LETTER.test(x));
      if (arCol > 0) ai = arCol;
    }
    return body.map((r, i) => {
      const e = { key: ki >= 0 && r[ki] !== undefined ? r[ki] : String(i + 1), text: r[ai] || '' };
      if (ei >= 0 && ei !== ai && r[ei] !== undefined) e.en = r[ei];
      return e;
    });
  }

  function fromPo(text) {
    const out = [];
    let cur = {}, last = null;
    const unq = (s) => s.replace(/^"|"$/g, '').replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const flush = () => { if (cur.msgid !== undefined && (cur.msgid || cur.msgctxt)) out.push({ key: cur.msgctxt || cur.msgid, text: cur.msgstr || '', en: cur.msgid }); cur = {}; };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) { if (!line) { flush(); last = null; } continue; }
      const m = /^(msgctxt|msgid|msgstr(?:\[0\])?)\s+(".*")$/.exec(line);
      if (m) { last = m[1].replace('[0]', ''); if (last === 'msgctxt' && cur.msgid !== undefined) flush(); cur[last] = unq(m[2]); }
      else if (/^".*"$/.test(line) && last) cur[last] += unq(line);
    }
    flush();
    return out;
  }

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] !== undefined ? ENT[e] : m));
  function fromXml(text) {
    const out = [];
    const tu = /<trans-unit\b[^>]*\bid="([^"]*)"[^>]*>([\s\S]*?)<\/trans-unit>/g;
    let m;
    while ((m = tu.exec(text))) {
      const s = /<source[^>]*>([\s\S]*?)<\/source>/.exec(m[2]), t = /<target[^>]*>([\s\S]*?)<\/target>/.exec(m[2]);
      out.push({ key: unxml(m[1]), text: t ? unxml(t[1]) : '', en: s ? unxml(s[1]) : undefined });
    }
    if (out.length) return out;
    const el = /<([A-Za-z_][\w.-]*)\b[^>]*?\b(?:name|id|key)\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g;
    while ((m = el.exec(text))) { if (!/<[A-Za-z]/.test(m[3].replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ''))) out.push({ key: unxml(m[2]), text: unxml(m[3]) }); }
    return out;
  }

  function fromLines(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*[#;]/.test(l));
    const kv = lines.filter((l) => /^[\w.\-/\[\]]+\s*(=|\t|:)\s*/.test(l)).length;
    if (lines.length && kv / lines.length > 0.8) {
      return lines.map((l) => { const m = /^([\w.\-/\[\]]+)\s*(?:=|\t|:)\s*(.*)$/.exec(l); return m ? { key: m[1], text: m[2] } : { key: '', text: l }; });
    }
    return lines.map((l, i) => ({ key: 'سطر ' + (i + 1), text: l }));
  }

  /* returns {kind, entries, notes[]} */
  function parse(text, name) {
    const notes = [];
    const ext = (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1];
    const t = text.replace(/^﻿/, '');
    if (t !== text) notes.push({ sev: 'warn', msg: 'الملف يبدأ بـBOM: بعض الأدوات والألعاب ما تقرأه' });
    const s = t.trimStart();
    if (ext === 'json' || s[0] === '{' || s[0] === '[') {
      try { return { kind: 'JSON', entries: fromJson(JSON.parse(t)), notes }; }
      catch (e) { notes.push({ sev: 'fail', msg: 'JSON غير صالح: ' + e.message }); return { kind: 'JSON', entries: [], notes }; }
    }
    if (ext === 'po' || ext === 'pot' || /^msgid\s+"/m.test(t)) return { kind: 'PO', entries: fromPo(t), notes };
    if (ext === 'xml' || ext === 'xlf' || ext === 'xliff' || s.startsWith('<')) return { kind: 'XML', entries: fromXml(t), notes };
    const first = t.split(/\r?\n/, 1)[0];
    if (ext === 'tsv' || (ext !== 'csv' && first.split('\t').length >= 2 && first.split('\t').length >= first.split(',').length)) return { kind: 'TSV', entries: fromTable(parseCsv(t, '\t')), notes };
    if (ext === 'csv') return { kind: 'CSV', entries: fromTable(parseCsv(t, ',')), notes };
    return { kind: 'نص', entries: fromLines(t), notes };
  }

  function arabicRatio(entries) {
    if (!entries.length) return 0;
    let a = 0;
    for (const e of entries) if (PL.arabic.AR_LETTER.test(e.text || '')) a++;
    return a / entries.length;
  }

  PL.formats = { decodeText, parse, arabicRatio, parseCsv };
})(globalThis.PL = globalThis.PL || {});
