/* PCC — générateur PDF minimal, sans dépendance (polices standard Helvetica, encodage WinAnsi).
 * window.PCCPDF.fromBlocks(blocs, { title }) → Uint8Array (A4, pagination, en-têtes de tableau répétés). */
(() => {
  'use strict';
  const W = 595.28, H = 841.89, M = 48, BOTTOM = 56, CW = W - 2 * M;
  const MAUVE = '0.29 0.17 0.31', INK = '0.08 0.08 0.08', MUTE = '0.37 0.37 0.40', LINE = '0.80 0.80 0.83', FILL = '0.95 0.95 0.96';
  const R = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  const SPECIAL = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, 'Œ': 0x8C, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99, 'œ': 0x9C, 'Ÿ': 0x9F };
  const SW = { '•': 350, '–': 556, '—': 1000, '…': 1000, '€': 556, 'œ': 944, 'Œ': 1000, '’': 222, '‘': 222, '“': 333, '”': 333, '«': 556, '»': 556, '°': 400 };
  /** Normalise le texte : espaces insécables → espace, caractères hors WinAnsi → équivalent ou supprimés. */
  const clean = s => String(s ?? '').replace(/[    ]/g, ' ').replace(/[‐‑]/g, '-').replace(/\t/g, '  ')
    .replace(/[^\n\x20-\x7E¡-ÿ€‚„…Œ‘’“”•–—™œŸ]/gu, c => { const b = c.normalize('NFD')[0]; return /[\x20-\x7E]/.test(b) ? b : ''; });
  const cw = (c, bold) => {
    const k = c.charCodeAt(0);
    if (k >= 32 && k <= 126) return (bold ? B : R)[k - 32];
    if (SW[c]) return SW[c];
    const b = c.normalize('NFD')[0], kb = b.charCodeAt(0);
    return kb >= 32 && kb <= 126 ? (bold ? B : R)[kb - 32] : 556;
  };
  const width = (s, size, bold) => { let w = 0; for (const c of s) w += cw(c, bold); return w * size / 1000; };
  const enc = s => {
    let o = '';
    for (const c of s) {
      const k = SPECIAL[c] ?? c.charCodeAt(0);
      if (c === '(' || c === ')' || c === '\\') o += '\\' + c;
      else if (k < 32 || k > 255) o += '?';
      else if (k > 126) o += '\\' + k.toString(8).padStart(3, '0');
      else o += c;
    }
    return o;
  };
  function wrap(text, size, bold, maxW) {
    const out = [];
    for (const para of clean(text).split('\n')) {
      const words = para.split(/ +/); let line = '';
      for (let w of words) {
        while (width(w, size, bold) > maxW) { // mot trop long : coupe
          let i = 1; while (i < w.length && width((line ? line + ' ' : '') + w.slice(0, i + 1), size, bold) <= maxW) i++;
          if (line && width(line + ' ' + w.slice(0, i), size, bold) > maxW) { out.push(line); line = ''; continue; }
          out.push((line ? line + ' ' : '') + w.slice(0, i)); line = ''; w = w.slice(i);
        }
        const t = line ? line + ' ' + w : w;
        if (width(t, size, bold) <= maxW) line = t; else { out.push(line); line = w; }
      }
      out.push(line);
    }
    return out;
  }

  function fromBlocks(blocks, opts = {}) {
    const title = clean(opts.title || (blocks.find(b => b.t === 'h1') || {}).x || 'Rapport');
    const pages = []; let ops, y;
    const newPage = () => { ops = []; pages.push(ops); y = M; };
    const need = h => { if (y + h > H - BOTTOM) newPage(); };
    const text = (x, s, size, bold, color) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color || INK} rg ${x.toFixed(2)} ${(H - y).toFixed(2)} Td (${enc(s)}) Tj ET`);
    const rule = (x1, x2, color, wd) => ops.push(`${color || LINE} RG ${wd || 0.6} w ${x1.toFixed(2)} ${(H - y).toFixed(2)} m ${x2.toFixed(2)} ${(H - y).toFixed(2)} l S`);
    const para = (s, size, bold, color, x = M, maxW = CW, lead = size * 1.42) => {
      for (const l of wrap(s, size, bold, maxW)) { need(lead); y += lead; text(x, l, size, bold, color); }
    };
    newPage();
    for (const b of blocks) {
      if (b.t === 'h1') { para(b.x, 20, true, MAUVE, M, CW, 25); y += 8; rule(M, W - M, MAUVE, 1.2); y += 6; }
      else if (b.t === 'h2') { need(60); y += 14; para(b.x, 13.5, true, MAUVE, M, CW, 18); y += 5; rule(M, W - M); y += 2; }
      else if (b.t === 'h3') { need(40); y += 6; para(b.x, 11.5, true, INK, M, CW, 16); }
      else if (b.t === 'p') { y += 3; para(b.x, 10.5, false, INK); }
      else if (b.t === 'meta' && Array.isArray(b.x)) {
        y += 3;
        for (const [k, v] of b.x) {
          const lab = clean(k) + ' : ', lw = width(lab, 10.5, true);
          const lines = wrap(v, 10.5, false, CW - lw);
          need(15); y += 15; text(M, lab, 10.5, true); text(M + lw, lines[0] || '', 10.5, false);
          for (const l of lines.slice(1)) { need(15); y += 15; text(M + lw, l, 10.5, false); }
        }
      } else if (b.t === 'ul' && Array.isArray(b.x)) {
        y += 2;
        for (const it of b.x) {
          const lines = wrap(it, 10.5, false, CW - 14);
          lines.forEach((l, i) => { need(15); y += 15; if (!i) text(M + 2, '•', 10.5, false, MAUVE); text(M + 14, l, 10.5, false); });
        }
      } else if (b.t === 'table' && Array.isArray(b.cols) && Array.isArray(b.rows)) {
        const n = b.cols.length || 1, fs = n > 6 ? 8 : 9, pad = 4, lead = fs * 1.35;
        const est = b.cols.map((c, k) => Math.max(width(clean(c), fs, true), ...b.rows.slice(0, 80).map(r => Math.min(width(clean(r[k] || ''), fs, false), 220))) + 2 * pad);
        const tot = est.reduce((a, c) => a + c, 0), cols = est.map(c => Math.max(36, c / tot * CW)), sc = CW / cols.reduce((a, c) => a + c, 0);
        const cwid = cols.map(c => c * sc);
        const row = (cells, bold, fill) => {
          const ls = cells.map((c, k) => wrap(c, fs, bold, cwid[k] - 2 * pad)), h = Math.max(...ls.map(l => l.length)) * lead + 2 * pad;
          if (y + h > H - BOTTOM) return false;
          let x = M;
          if (fill) ops.push(`${FILL} rg ${M.toFixed(2)} ${(H - y - h).toFixed(2)} ${CW.toFixed(2)} ${h.toFixed(2)} re f`);
          ops.push(`${LINE} RG 0.6 w ${M.toFixed(2)} ${(H - y - h).toFixed(2)} ${CW.toFixed(2)} ${h.toFixed(2)} re S`);
          ls.forEach((l, k) => {
            if (k) ops.push(`${LINE} RG 0.6 w ${x.toFixed(2)} ${(H - y).toFixed(2)} m ${x.toFixed(2)} ${(H - y - h).toFixed(2)} l S`);
            l.forEach((t, i) => { const yy = y; y = yy + pad + (i + 1) * lead - 2; text(x + pad, t, fs, bold); y = yy; });
            x += cwid[k];
          });
          y += h; return true;
        };
        y += 8; need(40);
        const head = () => row(b.cols.map(clean), true, true);
        head();
        for (const r of b.rows) { const cells = b.cols.map((_, k) => clean(r[k] || '')); if (!row(cells, false, false)) { newPage(); head(); row(cells, false, false); } }
      }
    }
    // pied de page
    pages.forEach((p, i) => {
      ops = p; y = H - 30;
      rule(M, W - M);
      y = H - 18;
      const right = `Page ${i + 1} / ${pages.length}`, left = wrap('PCC · ' + title, 8, false, CW - 80)[0];
      text(M, left, 8, false, MUTE); text(W - M - width(right, 8, false), right, 8, false, MUTE);
    });

    // assemblage
    const objs = [];
    const add = s => { objs.push(s); return objs.length; };
    const cat = add(''), pg = add(''), f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = pages.map(p => {
      const body = p.join('\n'), c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      return add(`<< /Type /Page /Parent ${pg} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`);
    });
    objs[cat - 1] = `<< /Type /Catalog /Pages ${pg} 0 R /Lang (fr-FR) >>`;
    objs[pg - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${enc(title)}) /Producer (PCC) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const off = [];
    objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const u8 = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) u8[i] = out.charCodeAt(i) & 255;
    return u8;
  }
  /** Télécharge le PDF (Blob + lien) ; renvoie le nom du fichier. */
  function download(blocks, opts = {}) {
    const bytes = fromBlocks(blocks, opts);
    const name = (opts.filename || 'rapport').replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return name;
  }
  window.PCCPDF = { fromBlocks, download };
})();
