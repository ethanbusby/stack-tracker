const test = require('node:test'), assert = require('node:assert'), C = require('../core.js');
test('stock truck: trims correct the MAF curve and cam advice stays out', () => {
  const T = { ...C.DEFAULTS, ...C.TRUCKS.suburban.set }, log = C.parseLog(C.demoCsv(() => 4, { stock: true })), b = C.buildRows(log, log.map);
  assert.ok(!b.has.wb && b.has.mafHz && b.has.lt1);
  const r = C.corrections(b, T, 'maf', 'trims'), d = r.cells[0].filter(c => c.kind === 'data');
  assert.ok(d.length > 5 && d.every(c => Math.abs(c.pct - 4) < 0.5), JSON.stringify(d.map(c => c.pct)));
  assert.doesNotMatch(JSON.stringify(C.checkLog(b, T)), /Truck Norris|4\.8|42 lb|running airflow/);
  assert.equal(C.engine(T).liters.toFixed(1), '5.3'); assert.equal(C.engine({ ...T, bore: C.ENGINES[60].bore }).liters.toFixed(1), '6.0');
});
const S = { ...C.DEFAULTS, injectors: 'fic42' };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ''} got ${a}, wanted ${b} ±${tol}`);
const build = csv => C.buildRows(C.parseLog(csv));
const mk = (head, unit, rows) => [head, unit, ...rows].join('\n');

test('engine math matches the build plan', () => {
  const e = C.engine(S); near(e.ci, 371.4, 0.2); near(e.liters, 6.09, 0.01); near(e.cr, 10.75, 0.06); near(e.rpm70, 1920, 15); near(e.maxPw, 17, 0.01);
  near(C.duty(17, 6000), 85, 0.01);
});
test('recovers a known VE error, in the right direction', () => {
  const err = (rpm, map) => rpm > 2200 ? 7 : rpm < 1000 ? -6 : 3, b = build(C.demoCsv(err));
  const r = C.corrections(b, { ...S, blend: false }, 've', 'wb'); let n = 0;
  r.cells.forEach((row, y) => row.forEach((c, x) => { if (c.kind !== 'data' || [2000, 2400].includes(r.xs[x])) return; n++; near(c.err, err(r.xs[x], r.ys[y]), 0.6, `${r.xs[x]}/${r.ys[y]}`); }));
  assert.ok(n > 10, `${n} cells`);
});
test('applying corrections converges', () => {
  let ve = 1; for (let i = 0; i < 3; i++) { const r = C.corrections(build(C.demoCsv(() => (1.15 / ve - 1) * 100)), { ...S, blend: false }, 've', 'wb'); const c = r.cells.flat().find(c => c.kind === 'data' && c.n > 40); ve *= 1 + c.pct / 100; }
  near(ve, 1.15, 0.01);
});
test('limits: cap, half cap when removing fuel under load, no guess from few samples', () => {
  let r = C.corrections(build(C.demoCsv(() => 25)), { ...S, blend: false }, 've', 'wb');
  r.cells.flat().forEach(c => { assert.ok(c.pct <= 10); if (c.kind === 'few') assert.equal(c.pct, 0); });
  r = C.corrections(build(C.demoCsv(() => -20)), S, 've', 'wb');
  r.cells.forEach((row, y) => row.forEach(c => { if (r.ys[y] >= 80) { assert.ok(c.pct >= -5); if (c.kind === 'blend') assert.ok(c.pct >= 0); } }));
});
test('cold data is ignored', () => {
  const rows = []; for (let i = 0; i < 100; i++) rows.push(`${i / 10},2000,50,10,16,14.7,100`);
  const r = C.corrections(build(mk('Offset,Engine RPM,MAP,Throttle Position,Wideband AFR,Commanded AFR,Engine Coolant Temp', 's,rpm,kPa,%,AFR,AFR,°F', rows)), S, 've', 'wb');
  assert.equal(r.used, 0); assert.ok(r.skipped.cold > 50);
});
test('throttle stabs are ignored', () => {
  const rows = []; for (let i = 0; i < 200; i++) rows.push(`${i / 10},2000,${i % 4 < 2 ? 30 : 60},${i % 4 < 2 ? 5 : 40},16,14.7,190`);
  assert.equal(C.corrections(build(mk('Offset,Engine RPM,MAP,Throttle Position,Wideband AFR,Commanded AFR,ECT', 's,rpm,kPa,%,AFR,AFR,°F', rows)), S, 've', 'wb').used, 0);
});
test('units convert: psi, Celsius, lambda, both EQ conventions', () => {
  for (const cmd of [0.85, 1.176]) {
    const rows = []; for (let i = 0; i < 100; i++) rows.push(`${i / 10},4000,14.07,100,0.85,${i < 20 ? 1 : cmd},90`);
    const b = build(mk('Offset,Engine RPM,MAP,Throttle Position,Wideband Lambda,Equivalence Ratio Commanded,ECT', 's,rpm,psi,%,λ,ratio,°C', rows)), q = b.rows[60];
    near(q.map, 97, 0.1); near(q.ect, 194, 0.1); near(q.wb, 0.85, 1e-6); near(q.cmd, 0.85, 0.001, 'cmd');
  }
});
test('wideband logged as volts is refused', () => {
  const rows = []; for (let i = 0; i < 50; i++) rows.push(`${i / 10},2000,50,2.5`);
  const b = build(mk('Offset,Engine RPM,MAP,Wideband', 's,rpm,kPa,V', rows)); assert.equal(b.has.wb, false); assert.match(b.notes.join(), /transform/);
});
test('trims: correction uses short plus long, light load only', () => {
  const rows = []; for (let i = 0; i < 300; i++) rows.push(`${i / 10},${i < 150 ? 2000 : 4400},45,12,3,5,5,3,190`);
  const r = C.corrections(build(mk('Offset,Engine RPM,MAP,Throttle Position,Short Term Fuel Trim Bank 1,Long Term Fuel Trim Bank 1,Short Term Fuel Trim Bank 2,Long Term Fuel Trim Bank 2,ECT', 's,rpm,kPa,%,%,%,%,%,°F', rows)), { ...S, blend: false }, 've', 'trims');
  const c = r.cells.flat().filter(c => c.n); assert.equal(c.length, 1); near(c[0].pct, 8, 0.01);
});
test('MAF mode bins by frequency', () => {
  const rows = []; for (let i = 0; i < 100; i++) rows.push(`${i / 10},2000,50,10,4010,45,15.435,14.7,190`);
  const r = C.corrections(build(mk('Offset,Engine RPM,MAP,Throttle Position,Mass Airflow Frequency,Mass Airflow,Wideband AFR,Commanded AFR,ECT', 's,rpm,kPa,%,Hz,g/s,AFR,AFR,°F', rows)), { ...S, blend: false }, 'maf', 'wb');
  near(r.cells[0][r.xs.indexOf(4000)].pct, 5, 0.01);
});
test('checks: knock, lean, duty, stock injectors, and a clean log stays clean', () => {
  const ids = (r, s) => C.hazards(r, { ...S, ...s }).map(h => h.id);
  assert.deepEqual(ids({ rpm: 5000, map: 98, tps: 100, wb: 0.85, kr: 0, pw: 14, ect: 195 }), []);
  assert.deepEqual(ids({ rpm: 5000, map: 98, tps: 100, wb: 0.97, kr: 2 }), ['kr', 'lean']);
  assert.deepEqual(ids({ rpm: 6000, map: 98, tps: 100, wb: 0.85, pw: 18 }, { injectors: 'stock48' }), ['inj48', 'duty']);
  const bad = C.checkLog(build(C.demoCsv(() => 0)), S); assert.equal(bad.findings[0].id, 'kr'); assert.ok(bad.knockCells.length && bad.knockCells[0].pull >= 2);
  const good = C.checkLog(build(C.demoCsv(() => 0, { knock: false })), S); assert.deepEqual(good.findings.filter(f => f.level !== 'info'), []);
});
test('hunting idle is flagged', () => {
  const rows = []; for (let i = 0; i < 300; i++) rows.push(`${i / 10},${800 + 150 * Math.sin(i / 5)},50,0,0,190`);
  assert.ok(C.checkLog(build(mk('Offset,Engine RPM,MAP,Throttle Position,Vehicle Speed,ECT', 's,rpm,kPa,%,mph,°F', rows)), S).findings.some(f => f.id === 'hunt'));
});
test('new table output keeps shape, swaps, strips labels, rejects wrong size', () => {
  const r = { cells: [[{ pct: 10 }, { pct: 0 }], [{ pct: -5 }, { pct: 0 }], [{ pct: 0 }, { pct: 0 }]] };
  assert.equal(C.applyToTable(r, '100\t100\n100\t100\n100\t100'), '110.00\t100.00\n95.00\t100.00\n100.00\t100.00');
  assert.equal(C.applyToTable(r, '\t400\t800\n15\t100\t100\n20\t100\t100\n25\t100\t100'), '110.00\t100.00\n95.00\t100.00\n100.00\t100.00');
  assert.equal(C.applyToTable(r, '100\t100\t100\n100\t100\t100', true), '110.00\t95.00\t100.00\n100.00\t100.00\t100.00');
  assert.throws(() => C.applyToTable(r, '1\t2'), /Expected 3 rows by 2/);
  assert.equal(C.toTsv(r, 'pct', true).split('\n').length, 2);
});
test('bad files explain themselves', () => { assert.throws(() => C.parseLog('hello\nworld'), /CSV/); });
test('lean needs to last: a tip-in blip is ignored, a sustained one is not', () => {
  const log = lean => { const rows = []; for (let i = 0; i < 100; i++) rows.push(`${i / 10},4000,${i < 20 ? 40 : 98},${i < 20 ? 10 : 100},${i < 20 + lean ? 14.7 : 12.5},${i < 20 ? 14.7 : 12.5},190`); return build(mk('Offset,Engine RPM,MAP,Throttle Position,Wideband AFR,Commanded AFR,ECT', 's,rpm,kPa,%,AFR,AFR,°F', rows)); };
  const has = n => C.checkLog(log(n), S).findings.some(f => f.id === 'lean');
  assert.equal(has(3), false); assert.equal(has(15), true);
});
