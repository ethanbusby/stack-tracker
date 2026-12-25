/* Tuning math and log parsing. No DOM, so it runs in the browser and under node --test. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const STOICH = 14.7; // wideband gauges display AFR on a 14.7 scale whatever the pump gas is
  const range = (a, b, s) => { const r = []; for (let v = a; v <= b; v += s) r.push(v); return r; };
  const ok = Number.isFinite;

  const DEFAULTS = {
    bore: 4.040, stroke: 3.622, chamber: 64, relief: 2, gasketBore: 4.100, gasketThick: 0.055, deck: 0,
    injectors: 'stock48', injFlow: 42, hp: 435, bsfc: 0.52,
    tireRevs: 576, axle: 4.10, od: 0.696,
    revLimit: 6300, peAfr: 12.5, peTps: 75, strength: 1, maxDuty: 85, maxEct: 225, maxIat: 140, minFuelPsi: 52,
    minEct: 160, minSamples: 25, cap: 10, delayMs: 150, blend: true,
    idlePark: 875, idleGear: 800,
    veRpm: range(400, 8000, 400), veMap: range(15, 105, 5), mafHz: range(1500, 12000, 125),
  };

  // Each truck's differences from DEFAULTS. `stock` = unmodified engine with a working MAF: no VE tuning, no cam advice.
  const TRUCKS = {
    yukon: { name: '2004 Yukon, 6.0 swap', set: { stock: false } },
    suburban: { name: '2011 Suburban, stock', set: { stock: true, eng: '53', bore: 3.780, injectors: 'other', tireRevs: 657, axle: 3.42, od: 0.667, revLimit: 6000, idlePark: 600, idleGear: 550 } },
  };
  const ENGINES = { 53: { bore: 3.780, label: '5.3 (1500)' }, 60: { bore: 4.000, label: '6.0 (2500)' } };

  /* ---------- Log parsing ---------- */
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map(r => r.map(x => x.trim()));
  }
  function num(s) {
    if (s === undefined || s === '') return NaN;
    if (/^\d+:\d+(:\d+)?(\.\d+)?$/.test(s)) return s.split(':').reduce((a, x) => a * 60 + Number(x), 0);
    return Number(s);
  }
  const mostlyText = r => { const f = r.filter(x => x !== ''); return f.length > 1 && f.filter(x => !ok(num(x))).length > f.length / 2; };

  const CHANNELS = {
    time:  { label: 'Time', re: [/^offset$/i, /^(elapsed )?time/i] },
    rpm:   { label: 'Engine RPM', re: [/^engine (rpm|speed)/i, /^rpm\b/i] },
    map:   { label: 'MAP', re: [/manifold (absolute )?pressure/i, /^map\b/i] },
    tps:   { label: 'Throttle', re: [/^(absolute )?throttle position/i, /throttle position/i, /^(tps|etc)\b/i] },
    speed: { label: 'Vehicle speed', re: [/vehicle speed/i, /^(vss|speed)\b/i] },
    maf:   { label: 'MAF airflow', re: [/(mass air ?flow|^maf\b)/i], unit: u => !/hz/i.test(u) },
    mafHz: { label: 'MAF frequency', re: [/(mass air ?flow|^maf\b)/i], unit: (u, n) => /hz/i.test(u) || /freq/i.test(n) },
    dyn:   { label: 'Dynamic airflow', re: [/dynamic (cyl\w* )?air ?flow/i] },
    wb:    { label: 'Wideband', re: [/wide ?band|^wb\b|\bwb (afr|eq|lambda)/i, /(aem|innovate|lc-?[12]|mtx|x-series)/i, /^(measured )?(afr|lambda|air.?fuel ratio)/i], not: /command|desired|target|error|volt/i },
    cmd:   { label: 'Commanded fueling', re: [/(commanded|desired|target).*(afr|lambda|eq|equivalence|fuel ratio)/i, /(afr|lambda|eq|equivalence|fuel ratio).*(commanded|desired|target)/i], not: /error/i },
    st1:   { label: 'Short trim bank 1', re: [/short.*(trim).*1/i, /^stft.*1/i] },
    st2:   { label: 'Short trim bank 2', re: [/short.*(trim).*2/i, /^stft.*2/i] },
    lt1:   { label: 'Long trim bank 1', re: [/long.*(trim).*1/i, /^ltft.*1/i] },
    lt2:   { label: 'Long trim bank 2', re: [/long.*(trim).*2/i, /^ltft.*2/i] },
    spark: { label: 'Spark advance', re: [/(timing|spark) advance/i, /^(spark|timing)\b/i], not: /knock|retard/i },
    kr:    { label: 'Knock retard', re: [/knock retard/i, /^(total )?kr\b/i] },
    ect:   { label: 'Coolant temp', re: [/coolant temp/i, /^ect\b/i] },
    iat:   { label: 'Intake air temp', re: [/intake air temp/i, /^iat\b/i] },
    pw:    { label: 'Injector pulse width', re: [/inj\w*.*(pulse|pw|on.?time)/i, /^(ipw|pulse ?width)/i] },
    psi:   { label: 'Fuel pressure', re: [/fuel (rail )?pressure/i] },
  };
  // How long a value may be carried forward when the scanner leaves a cell blank (seconds).
  const HOLD = { ect: 30, iat: 30, lt1: 5, lt2: 5, speed: 2, psi: 2 };

  function autoMap(names, units) {
    const out = {}, used = new Set();
    for (const [key, d] of Object.entries(CHANNELS)) {
      find: for (const re of d.re) for (let i = 0; i < names.length; i++) {
        if (used.has(i) || !re.test(names[i]) || (d.not && d.not.test(names[i]))) continue;
        if (d.unit && !d.unit(units[i] || '', names[i])) continue;
        if (key === 'maf' && /freq/i.test(names[i])) continue;
        out[key] = i; used.add(i); break find;
      }
    }
    return out;
  }

  function parseLog(text) {
    const rows = parseCsv(text.replace(/^\uFEFF/, ''));
    let names, units, start;
    const d = rows.findIndex(r => /^\[channel data\]/i.test(r[0] || ''));
    if (d >= 0) {
      const c = rows.findIndex(r => /^\[channel information\]/i.test(r[0] || ''));
      const info = rows.slice(c + 1, d).filter(mostlyText);
      names = info[0]; units = info[1]; start = d + 1;
    } else {
      const h = rows.findIndex(r => r.length > 2 && r.some(x => /rpm/i.test(x)) && mostlyText(r));
      if (h >= 0) {
        names = rows[h]; start = h + 1;
        if (rows[h + 1] && mostlyText(rows[h + 1])) { units = rows[h + 1]; start++; }
      }
    }
    if (!names) throw new Error('No channel names found. Export the log from VCM Scanner as a CSV file, not an .hpl file.');
    units = names.map((n, i) => (units && units[i]) || (n.match(/\(([^)]*)\)\s*$/) || [])[1] || '');
    const data = rows.slice(start).filter(r => r.length > 1 && r.some(x => x !== '')).map(r => names.map((_, i) => num(r[i])));
    if (data.length < 2) throw new Error('That file has channel names but no data rows.');
    return { names, units, data, map: autoMap(names, units) };
  }

  const quant = (a, q) => { const s = a.filter(ok).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) * q)] : NaN; };

  /* Turns raw columns into rows in fixed units: kPa, °F, mph, g/s, lambda. */
  function buildRows(log, map, cmdUnit) {
    map = map || log.map;
    const notes = [], N = log.data.length, col = {}, fresh = {};
    if (map.rpm === undefined) throw new Error('No engine RPM channel found. Pick it under "Channels".');
    for (const key of Object.keys(CHANNELS)) {
      const i = map[key]; if (i === undefined || i < 0) continue;
      const u = log.units[i] || '', n = log.names[i] || '';
      let raw = log.data.map(r => r[i]);
      const mul = f => { raw = raw.map(v => v * f); };
      if (key === 'map') { if (/psi/i.test(u)) mul(6.89476); else if (/in.?hg/i.test(u)) mul(3.38639); else if (/^bar/i.test(u)) mul(100); }
      if (key === 'speed' && /k(m|p)/i.test(u)) mul(0.621371);
      if (key === 'maf' || key === 'dyn') { if (/lb/i.test(u)) mul(7.55987); else if (/kg/i.test(u)) mul(1 / 3.6); }
      if (key === 'psi' && /kpa/i.test(u)) mul(0.145038);
      if (key === 'ect' || key === 'iat') {
        if (/c$/i.test(u.replace(/elsius/i, ''))) raw = raw.map(v => v * 1.8 + 32);
        else if (!/f/i.test(u)) notes.push(`${CHANNELS[key].label} has no unit in this file, so it is treated as °F.`);
      }
      if (key === 'wb' || key === 'cmd') {
        const med = quant(raw, 0.5);
        const isAfr = key === 'cmd' && cmdUnit && cmdUnit !== 'auto' ? cmdUnit === 'afr' : med > 7;
        if (isAfr) mul(1 / STOICH);
        else if (key === 'wb' && (/^m?v(olts?)?$/i.test(u) || med < 0.55 || med > 1.6)) {
          notes.push(`"${n}" doesn't look like AFR or lambda (typical value ${ok(med) ? med.toFixed(2) : 'none'}). Set up the wideband transform in VCM Scanner so it logs AFR.`);
          continue;
        } else if (key === 'cmd') {
          // "EQ ratio" is used both ways: rich above 1 (editor) or rich below 1 (scanner lambda). Rich extremes give it away.
          const lo = quant(raw, 0.01), hi = quant(raw, 0.99);
          if (cmdUnit === 'eq' || ((!cmdUnit || cmdUnit === 'auto') && hi - 1 > 0.05 && hi - 1 > 1 - lo)) {
            raw = raw.map(v => 1 / v);
            notes.push('Commanded fueling reads above 1 when rich, so it was flipped to lambda.');
          }
        }
      }
      col[key] = raw;
    }
    if (!col.time) { col.time = log.data.map((_, i) => i * 0.1); notes.push('No time channel found; assuming 10 readings a second.'); }
    const rows = new Array(N), last = {};
    let t0 = NaN;
    for (let i = 0; i < N; i++) {
      let t = col.time[i]; if (!ok(t)) t = i ? rows[i - 1].t : 0;
      if (!ok(t0)) t0 = t;
      const r = { t: t - t0, fresh: {} };
      for (const key in col) {
        if (key === 'time') continue;
        const v = col[key][i];
        if (ok(v)) { last[key] = [r.t, v]; r[key] = v; r.fresh[key] = true; }
        else r[key] = last[key] && r.t - last[key][0] <= (HOLD[key] || 1) ? last[key][1] : NaN;
      }
      rows[i] = r;
    }
    return { rows, notes, has: Object.fromEntries(Object.keys(CHANNELS).map(k => [k, !!col[k] && col[k].some(ok)])) };
  }

  /* ---------- Fueling corrections ---------- */
  function nearest(axis, v) {
    if (!ok(v)) return -1;
    let b = 0; for (let i = 1; i < axis.length; i++) if (Math.abs(axis[i] - v) < Math.abs(axis[b] - v)) b = i;
    const step = axis.length > 1 ? Math.abs(axis[b === 0 ? 1 : b] - axis[b === 0 ? 0 : b - 1]) : 1;
    return Math.abs(axis[b] - v) <= step / 2 + 1e-9 ? b : -1;
  }
  const mean2 = (a, b) => ok(a) && ok(b) ? (a + b) / 2 : ok(a) ? a : ok(b) ? b : NaN;
  const trim = r => { const s = mean2(r.st1, r.st2), l = mean2(r.lt1, r.lt2); return ok(s) || ok(l) ? (s || 0) + (l || 0) : NaN; };

  // The lambda the PCM was asking for; NaN when it can't be known.
  function target(r, s) {
    if (ok(r.cmd)) return r.cmd;
    if (ok(r.tps)) return r.tps >= s.peTps ? s.peAfr / STOICH : r.tps < 50 ? 1 : NaN;
    return r.map < 75 ? 1 : NaN;
  }

  /* mode: 've' (MAF disabled) or 'maf'. source: 'wb' or 'trims'. */
  function corrections(built, s, mode, source) {
    const { rows, has } = built, warnings = [];
    const need = mode === 've' ? [['map', 'MAP']] : [['mafHz', 'MAF frequency (Hz)']];
    if (source === 'wb') need.push(['wb', 'a wideband']);
    for (const [k, n] of need) if (!has[k]) throw new Error(`This log has no usable ${n} channel, which this correction needs.`);
    if (source === 'trims' && !(has.st1 || has.st2 || has.lt1 || has.lt2)) throw new Error('This log has no fuel trim channels.');
    if (!has.ect) warnings.push('No coolant temp in this log, so cold-engine data could not be left out.');
    if (!has.tps) warnings.push('No throttle channel in this log, so sudden throttle changes are only caught by MAP.');
    if (source === 'wb' && !has.cmd) warnings.push('No commanded fueling channel. Assuming 14.7 at light throttle and your WOT target at full throttle; log commanded AFR/EQ for better accuracy.');
    if (mode === 've' && has.mafHz) {
      const hz = quant(rows.map(r => r.mafHz), 0.5);
      if (hz > 500) warnings.push('The MAF was still reading in this log. VE corrections are only right with the MAF disabled, so confirm the PCM is in speed density before using this table.');
    }
    if (source === 'trims') {
      warnings.push('Fuel trims only work at light load below 3,500 rpm. Use the wideband for everything above that.');
      if (rows.every(r => !trim(r))) warnings.push('Every trim reads zero. Trims look disabled, so use the wideband instead.');
    }
    const xs = mode === 've' ? s.veRpm : s.mafHz, ys = mode === 've' ? s.veMap : [0];
    const acc = ys.map(() => xs.map(() => ({ n: 0, sum: 0, sq: 0 })));
    const skipped = { cold: 0, unsteady: 0, 'fuel cut or bad reading': 0, 'unknown target': 0, 'outside table': 0 };
    let used = 0, w0 = 0, j = 0;
    const key = source === 'wb' ? ['wb'] : ['st1', 'st2', 'lt1', 'lt2'];
    for (let i = 0; i < rows.length; i++) {
      const m = rows[i];
      if (!key.some(k => m.fresh[k])) continue;
      const at = m.t - (source === 'wb' ? s.delayMs / 1000 : 0); // exhaust takes time to reach the sensor
      while (j + 1 < rows.length && rows[j + 1].t <= at) j++;
      const r = rows[j]; if (r.t > at + 1e-6 || !(r.rpm > 400)) continue;
      if (ok(r.ect) && r.ect < s.minEct) { skipped.cold++; continue; }
      while (rows[w0].t < at - 0.5) w0++;
      let tl = Infinity, th = -Infinity, pl = Infinity, ph = -Infinity;
      for (let k = w0; k <= i; k++) { const q = rows[k]; if (q.tps < tl) tl = q.tps; if (q.tps > th) th = q.tps; if (q.map < pl) pl = q.map; if (q.map > ph) ph = q.map; }
      if (th - tl > 5 || ph - pl > 10) { skipped.unsteady++; continue; }
      let mult;
      if (source === 'wb') {
        const cmd = target(r, s);
        if (!ok(cmd)) { skipped['unknown target']++; continue; }
        if (!(m.wb > 0.6 && m.wb < 1.3)) { skipped['fuel cut or bad reading']++; continue; }
        mult = m.wb / cmd * (1 + (trim(r) || 0) / 100);
      } else {
        const v = trim(r);
        const open = ok(r.cmd) ? Math.abs(r.cmd - 1) > 0.02 : r.tps > 50 || r.map > 80;
        if (!ok(v) || r.rpm > 3500 || open) { skipped['unknown target']++; continue; }
        mult = 1 + v / 100;
      }
      const x = nearest(xs, mode === 've' ? r.rpm : r.mafHz), y = mode === 've' ? nearest(ys, r.map) : 0;
      if (x < 0 || y < 0) { skipped['outside table']++; continue; }
      const c = acc[y][x]; c.n++; c.sum += mult; c.sq += mult * mult; used++;
    }
    const cells = acc.map((row, y) => row.map(c => {
      if (!c.n) return { n: 0, kind: 'none', pct: 0 };
      const mean = c.sum / c.n, err = (mean - 1) * 100, sd = Math.sqrt(Math.max(0, c.sq / c.n - mean * mean)) * 100;
      if (c.n < s.minSamples) return { n: c.n, err, sd, kind: 'few', pct: 0 };
      // Taking fuel out under load is the risky direction, so it gets half the limit.
      const floor = mode === 've' && ys[y] >= 80 ? -s.cap / 2 : -s.cap;
      const pct = Math.max(floor, Math.min(s.cap, err * (s.strength || 1)));
      return { n: c.n, err, sd, kind: 'data', pct, capped: Math.abs(pct - err * (s.strength || 1)) > 1e-9 };
    }));
    const good = cells.flat().filter(c => c.kind === 'data');
    if (s.blend) blend(cells, mode === 've' ? ys : null);
    const total = good.reduce((a, c) => a + c.n, 0);
    return {
      mode, source, xs, ys, cells, warnings, skipped, used,
      stats: {
        cells: good.length,
        avg: total ? good.reduce((a, c) => a + Math.abs(c.err) * c.n, 0) / total : NaN,
        worst: good.length ? good.reduce((a, c) => Math.abs(c.err) > Math.abs(a) ? c.err : a, 0) : NaN,
        within3: good.length ? good.filter(c => Math.abs(c.err) <= 3).length / good.length * 100 : NaN,
        capped: good.filter(c => c.capped).length,
      },
    };
  }
  // Cells beside logged ones get half their neighbours' average so the table has no cliffs.
  function blend(cells, ys) {
    const add = [];
    cells.forEach((row, y) => row.forEach((c, x) => {
      if (c.kind === 'data') return;
      const nb = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const q = cells[y + dy] && cells[y + dy][x + dx]; if (q && q.kind === 'data') nb.push(q.pct); }
      if (!nb.length) return;
      let p = nb.reduce((a, b) => a + b, 0) / nb.length / 2;
      if (p < 0 && (!ys || ys[y] >= 80)) p = 0; // never remove fuel from a loaded cell that wasn't logged
      if (Math.abs(p) >= 0.05) add.push([c, p]);
    }));
    add.forEach(([c, p]) => { c.kind = 'blend'; c.pct = p; });
  }

  function toTsv(res, format, swap) {
    let g = res.cells.map(r => r.map(c => format === 'factor' ? (1 + c.pct / 100).toFixed(4) : c.pct.toFixed(2)));
    if (swap) g = g[0].map((_, x) => g.map(r => r[x]));
    return g.map(r => r.join('\t')).join('\n');
  }
  // Applies corrections to a table copied out of VCM Editor (with or without axis labels).
  function applyToTable(res, text, swap) {
    let g = text.replace(/\r/g, '').split('\n').filter(l => l.trim()).map(l => l.split('\t').map(x => x.trim()));
    let H = res.cells.length, W = res.cells[0].length; if (swap) [H, W] = [W, H];
    if (g.length === H + 1) g = g.slice(1);
    g = g.map(r => r.length > W ? r.slice(r.length - W) : r);
    if (g.length !== H || g.some(r => r.length !== W)) throw new Error(`Expected ${H} rows by ${W} columns but got ${g.length} by ${g[0] ? g[0].length : 0}. Check the axes or the "RPM down the side" option.`);
    return g.map((r, y) => r.map((v, x) => {
      const n = Number(v.replace(/,/g, '')); if (v === '' || !ok(n)) throw new Error(`"${v}" in row ${y + 1} is not a number.`);
      const dec = Math.max(2, (v.split('.')[1] || '').length), c = swap ? res.cells[x][y] : res.cells[y][x];
      return (n * (1 + c.pct / 100)).toFixed(dec);
    }).join('\t')).join('\n');
  }

  /* ---------- Safety and drivability checks ---------- */
  const duty = (pw, rpm) => pw * rpm / 1200; // % of the 720° cycle
  const gcyl = r => { const a = ok(r.dyn) ? r.dyn : r.maf; return ok(a) && r.rpm > 0 ? a * 15 / r.rpm : NaN; };
  const LEAN_WAIT = 0.6;
  const loaded = (r, s) => r.tps >= s.peTps || r.map >= 85;

  // One moment's problems. Used for both the live screen and logs.
  function hazards(r, s) {
    const out = [], add = (id, level, msg) => out.push({ id, level, msg });
    const load = loaded(r, s), pe = s.peAfr / STOICH;
    if (r.kr >= 0.5) add('kr', r.kr >= 3 || load ? 'stop' : 'warn', `Knock retard ${r.kr.toFixed(1)}°`);
    if (load && ok(r.wb)) {
      const want = ok(r.cmd) ? Math.min(r.cmd, 1) : pe;
      if (r.wb > Math.max(0.92, want + 0.04) && (r.tps >= s.peTps || want < 0.95)) add('lean', 'stop', `Lean under load: ${(r.wb * STOICH).toFixed(1)} AFR`);
      else if (r.wb > want + 0.04 && want < 0.95) add('lean', 'warn', `Leaner than target: ${(r.wb * STOICH).toFixed(1)} AFR`);
    }
    if (r.tps >= s.peTps && s.injectors === 'stock48') add('inj48', 'stop', 'Full throttle on stock 4.8 injectors');
    if (ok(r.pw) && ok(r.rpm)) { const d = duty(r.pw, r.rpm); if (d > s.maxDuty) add('duty', d > 95 ? 'stop' : 'warn', `Injector duty ${d.toFixed(0)}%`); }
    if (r.ect > s.maxEct) add('ect', r.ect > s.maxEct + 10 ? 'stop' : 'warn', `Coolant ${r.ect.toFixed(0)}°F`);
    if (r.iat > s.maxIat) add('iat', 'warn', `Intake air ${r.iat.toFixed(0)}°F`);
    if (r.rpm > s.revLimit) add('rpm', 'stop', `RPM ${r.rpm.toFixed(0)} over the ${s.revLimit} limit`);
    if (ok(r.psi) && r.psi < s.minFuelPsi && r.rpm > 400) add('psi', load ? 'stop' : 'warn', `Fuel pressure ${r.psi.toFixed(0)} psi`);
    return out;
  }
  const ADVICE = {
    kr: 'Take timing out of the spark cells listed below, on both octane tables, and re-log.',
    lean: 'Stay out of full throttle. Check fuel pressure, injector data and the VE/MAF cells at this load first.',
    inj48: 'The stock 4.8 injectors run out before peak power on this engine. Wait for the 42 lb/hr set.',
    duty: 'Back off. Check that the injector flow data is right and that fuel pressure holds under load.',
    ect: 'Let it cool. Purge air from the cooling system and check fan on temperatures.',
    iat: 'Heat soak. Data and knock from this section will not match normal driving.',
    rpm: 'Lower the shift RPM or the fuel cutoff.',
    psi: 'Suspect the pump or the filter/regulator. Fix this before tuning fuel.',
  };
  const TITLES = { kr: 'Knock', lean: 'Lean under load', inj48: 'Full throttle on stock injectors', duty: 'Injectors near their limit', ect: 'Coolant too hot', iat: 'Hot intake air', rpm: 'Over the rev limit', psi: 'Low fuel pressure' };

  function checkLog(built, s) {
    const { rows, has } = built, by = {}, out = [], knock = {};
    let loadT = NaN;
    rows.forEach(r => {
      if (!loaded(r, s)) loadT = NaN; else if (!ok(loadT)) loadT = r.t;
      for (const h of hazards(r, s)) {
        // Right after the throttle opens the wideband is still reading the old mixture.
        if (h.id === 'lean' && r.t - loadT < LEAN_WAIT) continue;
        const b = by[h.id] || (by[h.id] = { id: h.id, level: 'warn', events: [], last: -9, rank: -1 });
        if (h.level === 'stop') b.level = 'stop';
        const rank = { kr: r.kr, lean: r.wb, duty: duty(r.pw, r.rpm), ect: r.ect, iat: r.iat, rpm: r.rpm, psi: -r.psi, inj48: r.tps }[h.id];
        if (r.t - b.last > 1) b.events.push({ t: r.t, rpm: r.rpm, map: r.map, msg: h.msg, rank });
        else { const e = b.events[b.events.length - 1]; if (rank > e.rank) Object.assign(e, { rpm: r.rpm, map: r.map, msg: h.msg, rank }); }
        b.last = r.t;
      }
      if (r.kr >= 0.5 && r.fresh.kr) {
        const g = Math.round(gcyl(r) / 0.04) * 0.04, k = `${Math.round(r.rpm / 400) * 400}|${ok(g) ? g.toFixed(2) : ''}`;
        const q = knock[k] || (knock[k] = { rpm: Math.round(r.rpm / 400) * 400, gcyl: ok(g) ? Number(g.toFixed(2)) : NaN, n: 0, max: 0, cold: 0, light: 0 });
        q.n++; q.max = Math.max(q.max, r.kr); if (r.ect < s.minEct) q.cold++; if (r.map < 60) q.light++;
      }
    });
    for (const b of Object.values(by)) {
      const worst = b.events.reduce((a, e) => e.rank > a.rank ? e : a);
      out.push({ id: b.id, level: b.level, title: TITLES[b.id], count: b.events.length, worst, events: b.events, advice: ADVICE[b.id] });
    }
    const knockCells = Object.values(knock).map(k => ({ ...k, suspect: k.cold === k.n ? 'Only when cold: may be piston noise' : k.light === k.n ? 'Only at light load: may be valvetrain noise' : '',
      pull: Math.max(2, Math.ceil(k.max)) })).sort((a, b) => b.max - a.max);
    out.push(...drivability(rows, s));
    const missing = ['kr', 'wb', 'ect', 'pw', 'tps', 'map'].filter(k => !has[k]).map(k => CHANNELS[k].label);
    out.sort((a, b) => ({ stop: 0, warn: 1, info: 2 })[a.level] - ({ stop: 0, warn: 1, info: 2 })[b.level]);
    return { findings: out, knockCells, missing };
  }

  function drivability(rows, s) {
    const out = [], segs = []; let cur = null;
    for (const r of rows) {
      const idle = r.rpm > 300 && r.rpm < 1300 && (ok(r.tps) ? r.tps < 3 : r.map < 65) && !(r.speed > 1) && !(r.ect < s.minEct);
      if (idle) { (cur || (cur = [])).push(r); } else if (cur) { segs.push(cur); cur = null; }
    }
    if (cur) segs.push(cur);
    // Skip the first seconds of each segment: RPM is still settling from the throttle lift.
    const idle = segs.map(g => g.filter(r => r.t - g[0].t > 3)).filter(g => g.length > 10 && g[g.length - 1].t - g[0].t > 5);
    if (idle.length) {
      const all = idle.flat(), a = k => { const v = all.map(r => r[k]).filter(ok); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
      const rpm = a('rpm'), swing = quant(all.map(r => r.rpm), 0.95) - quant(all.map(r => r.rpm), 0.05), sp = a('spark');
      const sum = `Warm idle averages ${rpm.toFixed(0)} rpm${ok(a('map')) ? `, ${a('map').toFixed(0)} kPa` : ''}${ok(sp) ? `, ${sp.toFixed(0)}° spark` : ''}, swinging about ${swing.toFixed(0)} rpm.`;
      if (swing > 150) out.push({ id: 'hunt', level: 'warn', title: 'Idle is hunting', detail: sum, advice: s.stock ? 'On a stock engine, look for a vacuum leak, dirty throttle body or worn parts before touching the tune.' : 'Set base running airflow first, then VE in the idle cells. Only after that, soften the idle over/underspeed spark correction.' });
      else if (rpm < s.idleGear - 75) out.push({ id: 'lowidle', level: 'warn', title: s.stock ? 'Idle is low' : 'Idle is low for this cam', detail: sum, advice: s.stock ? 'Check for a dirty throttle body or vacuum leak first. The stock idle settings should work.' : `Your plan starts at ${s.idlePark} rpm in park and ${s.idleGear} in gear. Add base running airflow in small steps.` });
      else out.push({ id: 'idle', level: 'info', title: 'Idle looks steady', detail: sum, advice: '' });
      if (!s.stock && ok(sp) && (sp < 17 || sp > 27)) out.push({ id: 'idlespark', level: 'info', title: 'Idle spark is outside your plan', detail: `It averages ${sp.toFixed(0)}°. The plan for the Truck Norris is 20 to 24°.`, advice: 'Check the idle spark tables for park and in gear, both octane tables.' });
    }
    let dips = 0, last = -9, where;
    rows.forEach((r, i) => { if (i && r.rpm < 500 && r.rpm > 50 && r.t - last > 3) { const p = rows.find((q, k) => k < i && q.t >= r.t - 2); if (p && p.rpm > 900) { dips++; where = where || r.t; } last = r.t; } });
    if (dips) out.push({ id: 'stall', level: 'warn', title: 'RPM drops toward a stall', detail: `${dips} time${dips > 1 ? 's' : ''}, first at ${clock(where)}.`, advice: s.stock ? 'On a stock engine this is usually a mechanical or sensor problem. Scan for codes first.' : 'Add base running airflow, then slow the throttle follower decay so it catches the engine when you lift.' });
    return out;
  }
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  /* ---------- Engine math ---------- */
  function engine(s) {
    const cc = 16.387064, area = b => Math.PI / 4 * b * b;
    const swept = area(s.bore) * s.stroke * cc, clear = s.chamber + s.relief + area(s.gasketBore) * s.gasketThick * cc + area(s.bore) * s.deck * cc;
    return { ci: swept * 8 / cc, liters: swept * 8 / 1000, cr: (swept + clear) / clear,
      needLb: s.hp * s.bsfc / 8 / (s.maxDuty / 100), duty: s.hp * s.bsfc / 8 / s.injFlow * 100,
      rpm70: 70 * s.tireRevs * s.axle * s.od / 60, maxPw: s.maxDuty * 1200 / 6000 };
  }
  // First-start change to a stock LQ4 VE table, from the tuning plan.
  function starterVe(s) {
    const f = r => r <= 400 ? -40 : r <= 800 ? -20 : r <= 1200 ? -10 : 5;
    return { mode: 've', xs: s.veRpm, ys: s.veMap, cells: s.veMap.map(() => s.veRpm.map(r => ({ pct: f(r), kind: 'data', n: 0 }))) };
  }

  /* Made-up drive with a known VE error, for the demo and tests. */
  function demoCsv(errFn, opts) {
    const o = Object.assign({ knock: true, minutes: 12 }, opts), err = errFn || ((rpm, map) => rpm > 2200 ? 7 : rpm < 1000 ? -6 : map > 60 ? 4 : 2);
    let seed = 7; const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 2;
    const L = ['HP Tuners CSV Log File', 'Version: 1.0', '', '[Log Information]', 'Notes: made-up demo data', '', '[Channel Information]',
      '0,12,11,17,13,16,50001,50030,14,20,5,15,3',
      'Offset,Engine RPM,Intake Manifold Absolute Pressure,Throttle Position,Vehicle Speed,Mass Airflow,Wideband AFR,Commanded AFR,Timing Advance,Knock Retard,Engine Coolant Temp,Intake Air Temp,Injector Pulse Width',
      's,rpm,kPa,%,mph,g/s,AFR,AFR,°,°,°F,°F,ms', '', '[Channel Data]'];
    const hist = [];
    for (let i = 0, n = o.minutes * 600; i < n; i++) {
      const t = i / 10, seg = Math.floor(t / 6), p = t % 6; let rpm, map, tps, mph;
      if (seg % 10 === 0) { rpm = 860 + 25 * Math.sin(t * 2) + rnd() * 10; map = 48 + rnd(); tps = 0.5; mph = 0; }
      else if (seg % 25 === 24) { rpm = 2600 + p * 560; map = 97 + rnd(); tps = 100; mph = 40 + p * 6; }
      else { rpm = 1200 + (seg * 7 % 9) * 250 + rnd() * 25; map = 32 + (seg * 5 % 11) * 4.5 + rnd(); tps = 8 + map / 5; mph = rpm / 38; }
      const wot = tps > 75, cmd = wot ? 12.5 : 14.7;
      hist.push(cmd * (1 + err(rpm, map) / 100) * (1 + rnd() * 0.008));
      const wb = hist[Math.max(0, i - 1)], gps = rpm * map / 1000 * 1.15, pw = map / 100 * 13.5;
      const kr = o.knock && wot && rpm > 4200 && rpm < 4800 ? 2.5 : 0, ect = Math.min(192, 120 + t);
      const f = (v, d) => v.toFixed(d);
      L.push([f(t, 3), f(rpm, 0), f(map, 1), f(tps, 1), i % 5 ? '' : f(mph, 0), f(gps, 1), f(wb, 2), f(cmd, 2), f(wot ? 24 : tps < 1 ? 22 : 34, 1), f(kr, 1), i % 10 ? '' : f(ect, 0), i % 10 ? '' : '88', f(pw, 2)].join(','));
    }
    if (!o.stock) return L.join('\n');
    // Stock truck: no wideband, but MAF frequency and fuel trims.
    return L.map((l, i) => {
      if (i < 7 || i === 10 || i === 11) return l;
      const c = l.split(','), extra = i === 7 ? [5030, 6, 7, 8, 9] : i === 8 ? ['Mass Airflow Frequency', 'Short Term Fuel Trim Bank 1', 'Long Term Fuel Trim Bank 1', 'Short Term Fuel Trim Bank 2', 'Long Term Fuel Trim Bank 2'] : i === 9 ? ['Hz', '%', '%', '%', '%'] : (() => {
        const hz = 1500 + 600 * Math.sqrt(Number(c[5])), wot = Number(c[3]) > 75, e = wot ? 0 : (errFn ? errFn(hz) : hz > 6000 ? 4 : 1.5);
        return [hz.toFixed(0), (rnd() * 0.8).toFixed(1), e.toFixed(1), (rnd() * 0.8).toFixed(1), e.toFixed(1)];
      })();
      c.splice(6, 1); return c.concat(extra).join(',');
    }).join('\n');
  }

  return { STOICH, DEFAULTS, TRUCKS, ENGINES, CHANNELS, parseLog, buildRows, corrections, toTsv, applyToTable, checkLog, hazards, engine, starterVe, demoCsv, duty, nearest, clock, loaded, LEAN_WAIT };
});
