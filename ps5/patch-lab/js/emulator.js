/* A "TV" that draws strings the way the game engine will:
   - ltr-raw  (TextMeshPro): code points drawn one by one, left to right, no shaping, wrapping in storage order
   - rtl-raw  (TextMeshPro + RTL): the whole string reversed first, then the same as ltr-raw
   - shaping  (Unreal / Godot 4): the browser shapes and orders the text itself
   Characters the chosen font lacks are drawn as red boxes (or left blank, as most games do). */
(function (PL) {
  'use strict';
  const W = 1280, H = 720;
  const REF_FAMILY = '"IBM Plex Sans Arabic", "Noto Naskh Arabic", "Segoe UI", sans-serif';
  const REF = { id: 'ref', label: 'خط مرجعي (مو من اللعبة)', ttf: null, cover: null };
  const families = new Map();
  const TAG = /<\/?[A-Za-z#][^<>]{0,60}>/g;

  async function familyFor(f) {
    if (!f || !f.ttf) {
      try { await document.fonts.load('40px "IBM Plex Sans Arabic"', 'ﻢﺑ ابت'); } catch (e) { /* offline */ }
      return { css: REF_FAMILY, ok: true };
    }
    if (families.has(f.id)) return families.get(f.id);
    const name = 'PLF_' + f.id.replace(/\W/g, '_');
    let res;
    try {
      const buf = f.ttf.buffer.slice(f.ttf.byteOffset, f.ttf.byteOffset + f.ttf.byteLength);
      const face = new FontFace(name, buf);
      await face.load();
      document.fonts.add(face);
      res = { css: '"' + name + '", ' + REF_FAMILY, ok: true };
    } catch (e) { res = { css: REF_FAMILY, ok: false }; }
    families.set(f.id, res);
    return res;
  }

  function Emulator(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = { profile: 'ltr-raw', missing: 'box', align: 'right', width: 0.86 };
    this.font = REF;
    this.fam = { css: REF_FAMILY, ok: true };
    this.menu = [];
    this.dialog = '';
    this.widths = new Map();
    this.stats = { missing: 0 };
  }
  Emulator.REF = REF;

  Emulator.prototype.setFont = async function (f) {
    this.font = f || REF;
    this.fam = await familyFor(this.font);
    this.widths.clear();
    this.draw();
    return this.fam.ok;
  };
  Emulator.prototype.set = function (o) { Object.assign(this.opts, o); this.widths.clear(); this.draw(); };
  Emulator.prototype.setContent = function (menu, dialog) { this.menu = menu || []; this.dialog = dialog || ''; this.draw(); };

  Emulator.prototype.resize = function () {
    const r = this.c.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.width * 9 / 16 * dpr));
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    this.draw();
  };

  /* ---------- measuring and layout ---------- */
  Emulator.prototype.has = function (cp) { return !this.font.cover || this.font.cover.has(cp); };
  Emulator.prototype.adv = function (ch, size) {
    const k = size + '|' + ch;
    let w = this.widths.get(k);
    if (w === undefined) { this.ctx.font = size + 'px ' + this.fam.css; w = this.ctx.measureText(ch).width; this.widths.set(k, w); }
    return w;
  };
  /* glyph runs in storage order -> lines (greedy wrap at spaces, like TMP does in character order) */
  Emulator.prototype.layoutRaw = function (text, size, maxW) {
    const out = [];
    for (const para of text.split('\n')) {
      const chars = [];
      for (const ch of para) {
        const cp = ch.codePointAt(0);
        if (cp === 0x200B || cp === 0x200C || cp === 0x200D || cp === 0xFEFF) continue;
        const mark = PL.arabic.isTransparent(cp);
        if (ch === ' ') chars.push({ ch, w: size * 0.28, space: true });
        else if (!this.has(cp) && !(cp >= 0x200E && cp <= 0x202E)) chars.push({ ch, w: this.opts.missing === 'box' ? size * 0.55 : 0, miss: true, mark });
        else if (mark) chars.push({ ch, w: 0, mark: true });
        else chars.push({ ch, w: this.adv(ch, size) });
      }
      let line = [], lw = 0, lastSpace = -1;
      for (const g of chars) {
        line.push(g); lw += g.w;
        if (g.space) lastSpace = line.length - 1;
        if (lw > maxW && line.length > 1) {
          let cut = lastSpace > 0 ? lastSpace : line.length - 1;
          const head = line.slice(0, cut), tail = line.slice(cut + (lastSpace > 0 ? 1 : 0));
          out.push(head);
          line = tail; lw = tail.reduce((s, x) => s + x.w, 0); lastSpace = -1;
        }
      }
      out.push(line);
    }
    return out;
  };
  Emulator.prototype.drawRawLine = function (glyphs, x, y, size, color) {
    const ctx = this.ctx;
    ctx.font = size + 'px ' + this.fam.css;
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    let px = x, prevW = 0;
    for (const g of glyphs) {
      if (g.miss) {
        this.stats.missing++;
        if (this.opts.missing === 'box' && !g.mark) {
          ctx.save(); ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = Math.max(1.5, size / 18); ctx.setLineDash([size / 8, size / 10]);
          ctx.strokeRect(px + size * 0.06, y - size * 0.72, g.w - size * 0.12, size * 0.86); ctx.restore();
        }
      } else if (g.mark) {
        ctx.fillStyle = color;
        ctx.fillText(' ' + g.ch, px - prevW / 2 - this.adv(' ', size) / 2, y);
      } else if (!g.space) {
        ctx.fillStyle = color;
        ctx.fillText(g.ch, px, y);
      }
      px += g.w;
      if (!g.mark) prevW = g.w;
    }
  };
  Emulator.prototype.block = function (text, cx, top, maxW, size, align, color, lineGap) {
    const ctx = this.ctx;
    const prof = this.opts.profile;
    const clean = String(text || '').replace(TAG, '');
    const lh = size * (lineGap || 1.45);
    if (prof === 'shaping') {
      ctx.font = size + 'px ' + this.fam.css;
      ctx.direction = 'rtl';
      ctx.textAlign = align === 'center' ? 'center' : align === 'left' ? 'left' : 'right';
      ctx.fillStyle = color;
      let y = top + size, n = 0;
      for (const para of clean.split('\n')) {
        const shown = [...para].map((ch) => { const cp = ch.codePointAt(0); if (this.has(cp) || ch === ' ') return ch; this.stats.missing++; return this.opts.missing === 'box' ? '□' : ''; }).join('');
        const words = shown.split(' ');
        let line = '';
        for (const w of words) {
          const t = line ? line + ' ' + w : w;
          if (line && ctx.measureText(t).width > maxW) { this.fillShaped(line, cx, y, maxW, align); y += lh; n++; line = w; } else line = t;
        }
        this.fillShaped(line, cx, y, maxW, align); y += lh; n++;
      }
      return n * lh;
    }
    let src = clean;
    if (prof === 'rtl-raw') src = clean.split('\n').map((l) => [...l].reverse().join('')).join('\n');
    const lines = this.layoutRaw(src, size, maxW);
    let y = top + size;
    for (const g of lines) {
      const w = g.reduce((s, x) => s + x.w, 0);
      const x = align === 'center' ? cx - w / 2 : align === 'left' ? cx - maxW / 2 : cx + maxW / 2 - w;
      this.drawRawLine(g, x, y, size, color);
      y += lh;
    }
    return lines.length * lh;
  };
  Emulator.prototype.fillShaped = function (line, cx, y, maxW, align) {
    const x = align === 'center' ? cx : align === 'left' ? cx - maxW / 2 : cx + maxW / 2;
    this.ctx.fillText(line, x, y);
  };

  /* ---------- the screen ---------- */
  Emulator.prototype.draw = function () {
    const ctx = this.ctx, c = this.c;
    if (!c.width) return;
    this.stats.missing = 0;
    ctx.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H / 2, W * 0.75);
    g.addColorStop(0, '#20242c'); g.addColorStop(1, '#07080a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 0.05; ctx.fillStyle = '#fff';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
    ctx.globalAlpha = 1;

    /* menu: centered list, first item selected between two ornaments */
    const items = this.menu.slice(0, 5);
    const ms = 44, gap = 70, mTop = 58;
    items.forEach((t, i) => {
      const y = mTop + i * gap;
      const color = i === 0 ? '#ffffff' : '#a9b0bb';
      this.block(t, W / 2, y, 600, ms, 'center', color, 1.2);
      if (i === 0) this.ornaments(y + ms * 0.62);
    });

    /* dialogue box */
    if (this.dialog) {
      const bw = W * this.opts.width, bx = (W - bw) / 2, by = H - 250, bh = 214;
      ctx.fillStyle = 'rgba(8,10,14,0.82)';
      ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2;
      roundRect(ctx, bx, by, bw, bh, 14); ctx.fill(); ctx.stroke();
      ctx.save();
      ctx.beginPath(); ctx.rect(bx + 4, by + 4, bw - 8, bh - 8); ctx.clip();
      this.block(this.dialog, W / 2, by + 20, bw - 64, 31, this.opts.align, '#f2f4f7', 1.45);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.onDraw) this.onDraw(this.stats);
  };
  Emulator.prototype.ornaments = function (y) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(232,220,190,0.85)'; ctx.fillStyle = 'rgba(232,220,190,0.85)'; ctx.lineWidth = 2;
    for (const s of [-1, 1]) {
      const x0 = W / 2 + s * 320;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + s * 70, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x0 - s * 4, y); ctx.lineTo(x0 + s * 8, y - 8); ctx.lineTo(x0 + s * 20, y); ctx.lineTo(x0 + s * 8, y + 8); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(x0 + s * 82, y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  };
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  PL.Emulator = Emulator;
})(globalThis.PL = globalThis.PL || {});
