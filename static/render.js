/* LinLabel – Etiketten zeichnen (Editor-Ansicht und Druckvorschau in Druckerpunkten).
 * Masse im Modell sind Millimeter; ppm = Pixel pro Millimeter der Zielfläche.
 * Die Logik entspricht dem ZPL-Renderer in linlabel.py (Positionen, Barcode-Module, Bitmap-Schriften). */
"use strict";
(function () {
  const VAR_RE = /\{\{\s*([\wäöüÄÖÜéèà\-]+)\s*\}\}/g;
  const FONTS = {};
  const BUILTIN = ["datum", "zeit", "jahr", "nr", "benutzer", "datum_iso"];
  const TEXT_FONT = "'Roboto Condensed','Arial Narrow','Liberation Sans Narrow','DejaVu Sans Condensed','Helvetica Neue',Arial,sans-serif";

  async function loadFonts(names) {
    await Promise.all(names.map(async (n) => {
      if (FONTS[n]) return;
      const r = await fetch("/static/fonts/" + n + ".json");
      const f = await r.json();
      const bpr = Math.ceil(f.w / 8);
      const glyphs = {};
      for (const [ch, hex] of Object.entries(f.glyphs)) {
        const rows = [];
        for (let y = 0; y < f.h; y++) {
          let v = 0;
          for (let b = 0; b < bpr; b++) v = (v << 8) | parseInt(hex.substr((y * bpr + b) * 2, 2), 16);
          rows.push(v);
        }
        glyphs[ch] = rows;
      }
      FONTS[n] = { w: f.w, h: f.h, bpr, glyphs, name: f.name };
    }));
  }

  function pad2(n) { return String(n).padStart(2, "0"); }
  function builtins(nr, user) {
    const d = new Date();
    return {
      datum: `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`,
      datum_iso: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      zeit: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`, jahr: String(d.getFullYear()),
      nr: String(nr || 1), benutzer: user || "",
    };
  }

  /* Platzhalter ersetzen. raw=true: fehlende Werte bleiben als {{name}} stehen (Editor). */
  function subst(text, tpl, vars, nr, user, raw) {
    const low = {};
    for (const [k, v] of Object.entries(vars || {})) low[k.toLowerCase()] = v;
    const b = builtins(nr, user);
    return String(text ?? "").replace(VAR_RE, (m, name) => {
      const k = name.toLowerCase();
      if (low[k] !== undefined && low[k] !== null && low[k] !== "") return String(low[k]);
      if (k in b) return b[k];
      const def = ((tpl.variables || {})[name] || {}).default;
      if (def) return String(def);
      return raw ? m : "";
    });
  }

  function templateVars(tpl) {
    const names = [];
    for (const el of tpl.elements || []) {
      for (const key of ["text", "data"]) {
        for (const m of String(el[key] ?? "").matchAll(VAR_RE)) {
          const n = m[1];
          if (!BUILTIN.includes(n.toLowerCase()) && !names.includes(n)) names.push(n);
        }
      }
    }
    return names;
  }

  /* ---------- Bitmap-Schrift (ASCII-Elemente) ---------- */
  function asciiScale(el, dpi) {
    if (el.scale === "auto") {
      const f = FONTS[el.font] || FONTS.terminus16;
      if (!f) return 1;
      const lines = String(el.text || "").split("\n");
      const cols = Math.max(1, ...lines.map((l) => [...l].length));
      const dpmm = dpi / 25.4;
      const w = Math.round(el.w * dpmm), h = Math.round(el.h * dpmm);
      return Math.max(1, Math.min(Math.floor(w / (cols * f.w)), Math.floor(h / (lines.length * f.h))));
    }
    return Math.max(1, parseInt(el.scale || 1, 10) || 1);
  }

  /* Liefert ein Canvas mit 1 Pixel = 1 Druckerpunkt (schwarz auf transparent). */
  function asciiCanvas(text, fontName, scale, invert) {
    const f = FONTS[fontName] || FONTS.terminus16;
    const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => [...l]);
    const cols = Math.max(1, ...lines.map((l) => l.length));
    const pad = invert ? 1 : 0;
    const W = (cols * f.w + 2 * pad), H = (lines.length * f.h + 2 * pad);
    const c = document.createElement("canvas");
    c.width = W * scale; c.height = H * scale;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(W, H);
    const set = (x, y) => { const i = (y * W + x) * 4; img.data[i + 3] = 255; };
    lines.forEach((line, li) => line.forEach((ch, ci) => {
      if (ch === " ") return;
      const g = f.glyphs[ch] || f.glyphs["?"];
      if (!g) return;
      for (let gy = 0; gy < f.h; gy++) {
        const row = g[gy];
        if (!row) continue;
        for (let gx = 0; gx < f.w; gx++) if (row & (1 << (f.bpr * 8 - 1 - gx))) set(pad + ci * f.w + gx, pad + li * f.h + gy);
      }
    }));
    if (invert) for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] ? 0 : 255;
    const tmp = document.createElement("canvas");
    tmp.width = W; tmp.height = H;
    tmp.getContext("2d").putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, W * scale, H * scale);
    return c;
  }

  /* ---------- Barcodes (bwip-js) ---------- */
  const BC_CACHE = new Map();
  function barcodeCanvas(sym, data, ecc) {
    const key = sym + "\u0000" + data + "\u0000" + (ecc || "");
    if (BC_CACHE.has(key)) return BC_CACHE.get(key);
    const map = { code128: "code128", code39: "code39", ean13: "ean13", qr: "qrcode", datamatrix: "datamatrix" };
    let res;
    try {
      if (!window.bwipjs) throw new Error("Barcode-Bibliothek fehlt");
      const opts = {};
      let text = data;
      if (sym === "qr") opts.eclevel = ecc || "M";
      if (sym === "ean13") {
        const d = data.replace(/\D/g, "");
        if (d.length !== 12 && d.length !== 13) throw new Error("EAN-13 braucht 12 Ziffern");
        text = d.slice(0, 12);
      }
      if (sym === "code39") text = data.toUpperCase();
      // Rohdaten (Module) statt toCanvas: exakte Modulanzahl für die Umrechnung in Druckerpunkte
      const raw = window.bwipjs.raw(map[sym] || "code128", text, opts)[0];
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      if (raw.pixs) {
        c.width = raw.pixx; c.height = raw.pixy;
        const img = ctx.createImageData(raw.pixx, raw.pixy);
        for (let i = 0; i < raw.pixs.length; i++) if (raw.pixs[i]) img.data[i * 4 + 3] = 255;
        ctx.putImageData(img, 0, 0);
      } else {
        const total = raw.sbs.reduce((a, b) => a + b, 0);
        c.width = Math.max(1, Math.round(total)); c.height = 1;
        ctx.fillStyle = "#000";
        let x = 0;
        raw.sbs.forEach((w, i) => { if (i % 2 === 0) ctx.fillRect(x, 0, w, 1); x += w; });
      }
      res = { canvas: c, mw: c.width, mh: c.height };
    } catch (e) {
      res = { error: String(e.message || e).replace(/^bwipp\.\w+#?\d*:?\s*/, "") };
    }
    if (BC_CACHE.size > 300) BC_CACHE.clear();
    BC_CACHE.set(key, res);
    return res;
  }

  /* ---------- Bilder ---------- */
  const IMG_CACHE = new WeakMap();
  function grayCanvas(img) {
    if (IMG_CACHE.has(img)) return IMG_CACHE.get(img);
    const bin = atob(img.gray || "");
    const c = document.createElement("canvas");
    c.width = img.w; c.height = img.h;
    const ctx = c.getContext("2d");
    const d = ctx.createImageData(img.w, img.h);
    for (let i = 0; i < img.w * img.h; i++) {
      const v = bin.charCodeAt(i) || 255;
      d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
    IMG_CACHE.set(img, c);
    return c;
  }

  /* Floyd-Steinberg wie gray_to_bitmap() im Server. */
  function ditherCanvas(img, tw, th, threshold, dither, invert) {
    tw = Math.max(1, Math.round(tw)); th = Math.max(1, Math.round(th));
    const bin = atob(img.gray || "");
    const vals = new Float32Array(tw * th);
    for (let y = 0; y < th; y++) {
      const sy = Math.min(img.h - 1, Math.floor((y + 0.5) * img.h / th));
      for (let x = 0; x < tw; x++) {
        const sx = Math.min(img.w - 1, Math.floor((x + 0.5) * img.w / tw));
        vals[y * tw + x] = bin.charCodeAt(sy * img.w + sx);
      }
    }
    const c = document.createElement("canvas");
    c.width = tw; c.height = th;
    const ctx = c.getContext("2d");
    const out = ctx.createImageData(tw, th);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const i = y * tw + x, old = vals[i], nw = old < threshold ? 0 : 255;
      let black = nw === 0;
      if (invert) black = !black;
      if (black) out.data[i * 4 + 3] = 255;
      if (dither) {
        const err = old - nw;
        if (x + 1 < tw) vals[i + 1] += err * 7 / 16;
        if (y + 1 < th) {
          if (x > 0) vals[i + tw - 1] += err * 3 / 16;
          vals[i + tw] += err * 5 / 16;
          if (x + 1 < tw) vals[i + tw + 1] += err / 16;
        }
      }
    }
    ctx.putImageData(out, 0, 0);
    return c;
  }

  /* ---------- Text (^A0 + ^FB) ---------- */
  function wrapLines(ctx, text, maxW) {
    const out = [];
    for (const para of String(text).split("\n")) {
      const words = para.split(/(\s+)/);
      let line = "";
      for (const w of words) {
        const cand = line + w;
        if (ctx.measureText(cand.trimEnd()).width <= maxW || !line.trim()) {
          if (!line.trim() && ctx.measureText(w).width > maxW) {      // überlanges Wort umbrechen
            let part = "";
            for (const ch of w) {
              if (ctx.measureText(part + ch).width > maxW && part) { out.push(part); part = ""; }
              part += ch;
            }
            line = part;
          } else line = cand;
        } else { out.push(line.trimEnd()); line = w.trimStart(); }
      }
      out.push(line.trimEnd());
    }
    return out;
  }

  function dotsOf(mm, dpi) { return Math.round((+mm || 0) * dpi / 25.4); }

  /* Zeichnet ein Element in seine lokale (unrotierte) Box. u = Millimeter→Pixel. */
  function drawElement(ctx, el, o) {
    const { ppm, dpi, mode } = o;
    const dmm = 25.4 / dpi;                      // 1 Druckerpunkt in mm
    const q = (mm) => (o.snapDots ? dotsOf(mm, dpi) * dmm : +mm || 0);
    const rot = ((+el.rotate || 0) % 360 + 360) % 360;
    const W = q(el.w), H = q(el.h);
    const lw = rot === 90 || rot === 270 ? H : W, lh = rot === 90 || rot === 270 ? W : H;
    ctx.save();
    ctx.translate(q(el.x) * ppm, q(el.y) * ppm);
    if (rot === 90) { ctx.translate(W * ppm, 0); ctx.rotate(Math.PI / 2); }
    else if (rot === 180) { ctx.translate(W * ppm, H * ppm); ctx.rotate(Math.PI); }
    else if (rot === 270) { ctx.translate(0, H * ppm); ctx.rotate(-Math.PI / 2); }
    ctx.fillStyle = "#000"; ctx.strokeStyle = "#000";
    let drawn = null;
    const t = el.type;
    if (t === "text") {
      const txt = subst(el.text, o.tpl, o.vars, o.nr, o.user, mode === "design");
      const ch = Math.max(10, dotsOf(el.size_mm || 3.5, dpi)) * dmm;
      const wp = (+el.width_pct || 100) / 100;
      const lines = Math.max(1, +el.lines || Math.max(1, Math.floor(dotsOf(lh, dpi) / Math.max(10, dotsOf(el.size_mm || 3.5, dpi)))));
      if (el.invert) { ctx.fillRect(0, 0, lw * ppm, lh * ppm); ctx.fillStyle = "#fff"; }
      ctx.font = `bold ${ch * ppm * 0.98}px ${TEXT_FONT}`;
      ctx.textBaseline = "top";
      const maxW = lw * ppm / (wp * 0.92);
      const ls = wrapLines(ctx, txt, maxW).slice(0, lines);
      ls.forEach((line, i) => {
        const w = ctx.measureText(line).width * wp * 0.92;
        let x = 0;
        if (el.align === "C") x = (lw * ppm - w) / 2; else if (el.align === "R") x = lw * ppm - w;
        ctx.save();
        ctx.translate(x, (i * ch + ch * 0.06) * ppm);
        ctx.scale(wp * 0.92, 1);
        ctx.fillText(line, 0, 0);
        ctx.restore();
      });
    } else if (t === "barcode") {
      const data = subst(el.data, o.tpl, o.vars, o.nr, o.user, false) || (mode === "design" ? "12345678" : "");
      if (data) {
        const sym = el.symbology || "code128";
        const bc = barcodeCanvas(sym, data, el.ecc);
        const mod = Math.max(1, dotsOf(el.module_mm || 0.25, dpi));
        if (bc.error) {
          ctx.fillStyle = "rgba(200,40,40,.15)"; ctx.fillRect(0, 0, lw * ppm, lh * ppm);
          ctx.fillStyle = "#b00"; ctx.font = `${Math.max(9, 2.2 * ppm)}px sans-serif`; ctx.textBaseline = "top";
          ctx.fillText("Barcode: " + bc.error, 2, 2);
        } else {
          ctx.imageSmoothingEnabled = ppm < dpi / 25.4 / 1.5;
          if (sym === "qr" || sym === "datamatrix") {
            const m = sym === "qr" ? Math.max(1, Math.min(10, mod)) : mod;
            const size = bc.mw * m * dmm, sizeH = bc.mh * m * dmm;
            ctx.drawImage(bc.canvas, 0, 0, size * ppm, sizeH * ppm);
            drawn = [size, sizeH];
          } else {
            const barH = Math.max(10, Math.floor(dotsOf(lh, dpi) * (el.hri ? 0.75 : 1))) * dmm;
            const bw = bc.mw * mod * dmm;
            ctx.drawImage(bc.canvas, 0, 0, bc.mw, 1, 0, 0, bw * ppm, barH * ppm);
            if (el.hri) {
              const fh = Math.min(lh - barH, Math.max(1.6, mod * dmm * 9)) ;
              ctx.font = `${fh * ppm * 0.95}px ${TEXT_FONT}`; ctx.textBaseline = "top";
              const label = sym === "ean13" ? data.replace(/\D/g, "").slice(0, 12) : (sym === "code39" ? `*${data.toUpperCase()}*` : data);
              const tw = ctx.measureText(label).width;
              ctx.fillText(label, Math.max(0, (bw * ppm - tw) / 2), (barH + 0.3) * ppm);
            }
            drawn = [bw, lh];
          }
        }
      }
    } else if (t === "box" || t === "ellipse") {
      const th = el.fill ? Math.min(lw, lh) : Math.max(1, dotsOf(el.thickness_mm || 0.4, dpi)) * dmm;
      ctx.lineWidth = th * ppm;
      const x0 = th / 2, y0 = th / 2, w = Math.max(0, lw - th), h = Math.max(0, lh - th);
      ctx.beginPath();
      if (t === "ellipse") ctx.ellipse((x0 + w / 2) * ppm, (y0 + h / 2) * ppm, Math.max(0.01, w / 2 * ppm), Math.max(0.01, h / 2 * ppm), 0, 0, Math.PI * 2);
      else {
        const r = Math.min(8, Math.max(0, +el.radius || 0)) / 8 * Math.min(lw, lh) / 2;
        if (ctx.roundRect) ctx.roundRect(x0 * ppm, y0 * ppm, w * ppm, h * ppm, Math.max(0, r - th / 2) * ppm);
        else ctx.rect(x0 * ppm, y0 * ppm, w * ppm, h * ppm);
      }
      if (el.fill) { ctx.fill(); if (t === "box") ctx.fillRect(0, 0, lw * ppm, lh * ppm); }
      else ctx.stroke();
    } else if (t === "line") {
      const th = Math.max(1, dotsOf(el.thickness_mm || 0.3, dpi)) * dmm;
      const or = el.orient || "h";
      if (or === "v") ctx.fillRect(0, 0, th * ppm, lh * ppm);
      else if (or === "d" || or === "u") {
        ctx.lineWidth = th * ppm; ctx.beginPath();
        if (or === "d") { ctx.moveTo(0, 0); ctx.lineTo(lw * ppm, lh * ppm); } else { ctx.moveTo(0, lh * ppm); ctx.lineTo(lw * ppm, 0); }
        ctx.stroke();
      } else ctx.fillRect(0, 0, lw * ppm, th * ppm);
    } else if (t === "ascii") {
      const txt = subst(el.text, o.tpl, o.vars, o.nr, o.user, mode === "design");
      if (txt.trim()) {
        const sc = asciiScale(el, dpi);
        const c = asciiCanvas(txt, el.font || "terminus16", sc, !!el.invert);
        ctx.imageSmoothingEnabled = ppm < dpi / 25.4;   // verkleinert (Vorschaubild): glätten, sonst pixelgenau
        ctx.drawImage(c, 0, 0, c.width * dmm * ppm, c.height * dmm * ppm);
        drawn = [c.width * dmm, c.height * dmm];
      }
    } else if (t === "image" && el.image) {
      ctx.imageSmoothingEnabled = mode === "design";
      if (mode === "print") {
        const c = ditherCanvas(el.image, dotsOf(lw, dpi), dotsOf(lh, dpi), +el.threshold || 128, el.dither !== false, !!el.invert);
        ctx.drawImage(c, 0, 0, lw * ppm, lh * ppm);
      } else {
        ctx.drawImage(grayCanvas(el.image), 0, 0, lw * ppm, lh * ppm);
        if (el.invert) { ctx.globalCompositeOperation = "difference"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, lw * ppm, lh * ppm); }
      }
    }
    ctx.restore();
    if (drawn) {
      // tatsächliche Grösse in Seitenkoordinaten (für Auswahlrahmen / Warnungen)
      el._dw = rot === 90 || rot === 270 ? drawn[1] : drawn[0];
      el._dh = rot === 90 || rot === 270 ? drawn[0] : drawn[1];
    } else { delete el._dw; delete el._dh; }
  }

  /* Ganzes Etikett zeichnen. Ursprung = linke obere Ecke des Etiketts. */
  function drawTemplate(ctx, tpl, o) {
    const ppm = o.ppm;
    ctx.save();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, tpl.width_mm * ppm, tpl.height_mm * ppm);
    ctx.beginPath(); ctx.rect(0, 0, tpl.width_mm * ppm, tpl.height_mm * ppm); ctx.clip();
    if (+tpl.orientation === 180) { ctx.translate(tpl.width_mm * ppm, tpl.height_mm * ppm); ctx.rotate(Math.PI); }
    for (const el of tpl.elements || []) {
      if (el.hidden) continue;
      try { drawElement(ctx, el, Object.assign({ tpl }, o)); } catch (e) { console.warn(e); }
    }
    ctx.restore();
  }

  /* Druckvorschau: 1 Pixel = 1 Druckerpunkt, schwarz/weiss wie auf dem Etikett. */
  function printCanvas(tpl, dpi, vars, nr, user) {
    const dpmm = dpi / 25.4;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(tpl.width_mm * dpmm));
    c.height = Math.max(1, Math.round(tpl.height_mm * dpmm));
    const ctx = c.getContext("2d");
    drawTemplate(ctx, tpl, { ppm: dpmm, dpi, vars, nr, user, mode: "print", snapDots: true });
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    let black = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      const b = v < 128 ? 0 : 255;
      if (!b) black++;
      d[i] = d[i + 1] = d[i + 2] = b; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    c.dataset.black = String(black);
    return c;
  }

  window.LLRender = { loadFonts, subst, templateVars, drawTemplate, drawElement, printCanvas, asciiCanvas, asciiScale, FONTS, BUILTIN };
})();
