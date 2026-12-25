/* Reads numbers off a captured screen by matching digit shapes. Offline, no AI service. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Reader = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const GW = 10, GH = 14, INK = 0.45;

  /* Splits an image of one number into glyphs. Returns [] when it can't. */
  function segment(img) {
    const { data, width: w, height: h } = img, n = w * h;
    // Background is the most common colour, so light-on-dark, dark-on-light and coloured text all work.
    const bins = new Map();
    for (let i = 0; i < n; i++) { const k = (data[i * 4] >> 4) << 8 | (data[i * 4 + 1] >> 4) << 4 | data[i * 4 + 2] >> 4; bins.set(k, (bins.get(k) || 0) + 1); }
    let bk = 0, bc = -1; bins.forEach((c, k) => { if (c > bc) { bc = c; bk = k; } });
    let r = 0, g = 0, b = 0, m = 0;
    for (let i = 0; i < n; i++) if (((data[i * 4] >> 4) << 8 | (data[i * 4 + 1] >> 4) << 4 | data[i * 4 + 2] >> 4) === bk) { r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2]; m++; }
    r /= m; g /= m; b /= m;
    const v = new Float32Array(n); let max = 0;
    for (let i = 0; i < n; i++) { v[i] = Math.max(Math.abs(data[i * 4] - r), Math.abs(data[i * 4 + 1] - g), Math.abs(data[i * 4 + 2] - b)); if (v[i] > max) max = v[i]; }
    if (max < 50) return [];
    for (let i = 0; i < n; i++) v[i] /= max;

    const segs = []; let s = -1;
    for (let x = 0; x <= w; x++) {
      let ink = false;
      if (x < w) for (let y = 0; y < h; y++) if (v[y * w + x] > INK) { ink = true; break; }
      if (ink && s < 0) s = x;
      if (!ink && s >= 0) {
        let t = h, bot = -1;
        for (let y = 0; y < h; y++) for (let q = s; q < x; q++) if (v[y * w + q] > INK) { if (y < t) t = y; if (y > bot) bot = y; }
        const seg = { x: s, y: t, w: x - s, h: bot - t + 1 };
        const border = (seg.h >= h - 1 && seg.w <= 3) || (seg.x === 0 && seg.w <= 2) || (seg.x + seg.w === w && seg.w <= 2 && seg.h > h * 0.8);
        if (!border) segs.push(seg);
        s = -1;
      }
    }
    if (!segs.length) return [];
    const tall = segs.reduce((a, q) => q.h > a.h ? q : a), H = tall.h, base = tall.y + tall.h;
    if (H < 7) return [];
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      const q = segs[i];
      if (out.length && q.x - (segs[i - 1].x + segs[i - 1].w) > H * 0.75) break; // units after a gap
      const low = q.y + q.h > base - H * 0.2;
      if (q.h <= H * 0.38 && low) { out.push({ kind: '.', ...q }); continue; }
      if (q.h <= H * 0.3 && q.w >= q.h) { out.push({ kind: '-', ...q }); continue; }
      out.push({ kind: 'digit', ...q, aspect: q.w / q.h, bmp: sample(v, w, q), wide: q.w > H * 0.95, short: q.h < H * 0.8 });
    }
    return out;
  }
  function sample(v, w, q) {
    const o = new Float32Array(GW * GH);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      const x0 = q.x + gx * q.w / GW, x1 = q.x + (gx + 1) * q.w / GW, y0 = q.y + gy * q.h / GH, y1 = q.y + (gy + 1) * q.h / GH;
      let sum = 0, area = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
        const a = (Math.min(x + 1, x1) - Math.max(x, x0)) * (Math.min(y + 1, y1) - Math.max(y, y0));
        sum += v[y * w + x] * a; area += a;
      }
      o[gy * GW + gx] = area ? sum / area : 0;
    }
    return o;
  }
  function score(g, t) {
    let d = 0; for (let i = 0; i < g.bmp.length; i++) { const e = g.bmp[i] - t.bmp[i]; d += e * e; }
    return 1 - Math.sqrt(d / g.bmp.length) - 0.25 * Math.abs(Math.log(g.aspect / t.aspect)) + (t.learned ? 0.02 : 0);
  }
  /* Returns { text, value, conf } or { text: null, why }. */
  function read(img, templates) {
    const gs = segment(img);
    if (!gs.length) return { text: null, why: 'No number found' };
    let text = '', conf = 1;
    for (const g of gs) {
      if (g.kind !== 'digit') { text += g.kind; continue; }
      if (g.wide) return { text: null, why: 'Digits touch each other. Make the gauge bigger.' };
      if (g.short) return { text: null, why: 'Unclear' };
      const best = {};
      for (const t of templates) { const s = score(g, t); if (!(best[t.ch] >= s)) best[t.ch] = s; }
      const rank = Object.entries(best).sort((a, b) => b[1] - a[1]);
      if (!rank.length) return { text: null, why: 'No digit shapes' };
      const margin = rank[0][1] - (rank[1] ? rank[1][1] : 0);
      if (rank[0][1] < 0.66 || margin < 0.025) return { text: null, why: 'Unclear', guess: text + rank[0][0] };
      text += rank[0][0]; conf = Math.min(conf, rank[0][1]);
    }
    if (!/^-?\d+(\.\d+)?$/.test(text)) return { text: null, why: 'Not a number' };
    return { text, value: Number(text), conf };
  }
  /* Learns digit shapes from a crop whose value the user typed. */
  function learn(img, text) {
    const gs = segment(img), ch = [...text.trim()];
    if (gs.length !== ch.length || gs.some((g, i) => (g.kind === 'digit') !== /\d/.test(ch[i]) || g.wide)) return null;
    return gs.map((g, i) => g.kind === 'digit' ? { ch: ch[i], aspect: g.aspect, bmp: Array.from(g.bmp, x => Math.round(x * 100) / 100), learned: true } : null).filter(Boolean);
  }
  /* Starting shapes, drawn from fonts Windows apps commonly use. */
  function fontTemplates(fonts) {
    const out = [], c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    c.width = 60; c.height = 60;
    for (const f of fonts || ['"Segoe UI"', 'Tahoma', 'Arial', 'Verdana', 'Calibri', 'Consolas', '"Courier New"', 'sans-serif', 'monospace'])
      for (const wt of [400, 700]) for (const size of [14, 40]) for (const ch of '0123456789') {
        x.fillStyle = '#fff'; x.fillRect(0, 0, 60, 60); x.fillStyle = '#000'; x.font = `${wt} ${size}px ${f}`; x.fillText(ch, 10, 48);
        const g = segment(x.getImageData(0, 0, 60, 60)); if (g.length === 1 && g[0].kind === 'digit') out.push({ ch, aspect: g[0].aspect, bmp: g[0].bmp });
      }
    return out;
  }
  return { segment, read, learn, fontTemplates };
});
