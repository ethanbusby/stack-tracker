// Drives the packed app in Chromium with a simulated VCM Scanner window. Run: node test/e2e.js [screenshot folder]
const { chromium } = require('playwright'), assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), C = require('../core.js');
const shots = process.argv[2], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lst-')), file = path.join(dir, 'ls-tuner.html');
require('child_process').execFileSync(process.execPath, [path.join(__dirname, '../build.js'), file]);
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }), errs = [];
  await ctx.addInitScript(() => {
    window.clip = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.clip = t; } } });
    window.G = { rpm: '2450', wb: '14.7', kr: '0.0', tps: '18.2', ect: '192' }; window.paused = false;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 1200; c.height = 500; const x = c.getContext('2d');
      const paint = () => { if (window.paused) return; x.fillStyle = '#1c1f24'; x.fillRect(0, 0, 1200, 500); Object.keys(G).forEach((k, i) => { x.fillStyle = '#8a929c'; x.font = '16px sans-serif'; x.fillText(k, 40 + i * 220, 90); x.fillStyle = k === 'kr' ? '#ff6b5e' : '#e8f0ff'; x.font = '34px sans-serif'; x.fillText(G[k], 40 + i * 220, 160); }); if (!window.still) { x.fillStyle = '#1c1f24'; } };
      paint(); setInterval(paint, 50); setInterval(() => { if (!window.still && !window.hold) G.rpm = String(2400 + Math.floor(Math.random() * 90)); }, 400); return c.captureStream(20);
    };
  });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shot = async n => { if (shots) await p.screenshot({ path: path.join(shots, n + '.png'), fullPage: true }); };
  await p.goto('file://' + file);

  // Base tune
  assert.match(await p.textContent('#plan'), /371 ci/); await p.check('#c-read'); await p.click('#cpve');
  let g = (await p.evaluate(() => clip)).split('\n'); assert.equal(g.length, 19); assert.equal(g[0].split('\t').length, 20); assert.ok(g[0].startsWith('-40.00\t-20.00\t-10.00\t5.00'));
  assert.match(await p.textContent('#plan'), /No full throttle yet/); await shot('plan');
  await p.click('#spec summary'); await p.selectOption('[data-f=injectors]', 'fic42'); assert.doesNotMatch(await p.textContent('#plan'), /No full throttle yet/);

  // Bad file, then a real CSV with a known +6% error
  await p.click('nav [data-tab=log]');
  await p.setInputFiles('#file', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('nope') }); assert.match(await p.textContent('#lerr'), /CSV/);
  await p.setInputFiles('#file', { name: 'drive1.csv', mimeType: 'text/csv', buffer: Buffer.from(C.demoCsv(() => 6)) });
  assert.match(await p.textContent('#finds'), /Knock/); assert.match(await p.textContent('#cor'), /average error/); await shot('log');
  await p.click('#cp1'); g = (await p.evaluate(() => clip)).split('\n').map(r => r.split('\t').map(Number)); assert.equal(g.length, 19);
  const hot = g.flat().filter(v => v > 5); assert.ok(hot.length > 10); assert.ok(hot.every(v => Math.abs(v - 6) < 0.7), String(hot));
  await p.selectOption('#str', '0.5'); await p.click('#cp1'); assert.ok(Math.abs(Math.max(...(await p.evaluate(() => clip)).split(/[\t\n]/).map(Number)) - 3) < 0.4); await p.selectOption('#str', '1');
  await p.click('#cor details:nth-of-type(1) summary'); await p.fill('#cur', Array(19).fill(Array(20).fill('100').join('\t')).join('\n')); await p.click('#mk');
  assert.ok((await p.evaluate(() => clip)).split(/[\t\n]/).some(v => Math.abs(v - 106) < 0.7));
  await p.fill('#rnote', 'First <b>VE</b> pass'); await p.click('#sv');
  await p.setInputFiles('#file', { name: 'drive2.csv', mimeType: 'text/csv', buffer: Buffer.from(C.demoCsv(() => 1, { knock: false })) }); await p.click('#sv');
  await p.click('nav [data-tab=rounds]'); assert.match(await p.textContent('#rounds'), /5\.\d better/); assert.equal(await p.locator('#rounds td b').count(), 0); await shot('rounds');

  // Live watch
  await p.click('nav [data-tab=live]'); await p.click('#share'); await p.waitForFunction(() => document.querySelector('#cv').width === 1200);
  const box = await p.locator('#cv').boundingBox(), k = box.width / 1200;
  const names = ['rpm', 'wb', 'kr', 'tps', 'ect'];
  for (let i = 0; i < names.length; i++) {
    const bb = await p.locator('#cv').boundingBox(), x = bb.x + (30 + i * 220) * k, y = bb.y + 122 * k;
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 130 * k, y + 50 * k, { steps: 4 }); await p.mouse.up(); await p.selectOption('#gk', names[i]); await p.click('#gadd');
  }
  assert.match(await p.textContent('#cover'), /knock/); assert.match(await p.textContent('#banner'), /confirm a gauge/i);
  await p.evaluate(() => { window.hold = true; }); await p.waitForTimeout(500);
  for (const n of names) { await p.click(`[data-chk=${n}]`); const v = await p.evaluate(n => G[n], n); assert.equal(await p.inputValue(`[data-fix=${n}] input`), v, n); await p.click(`[data-fix=${n}] .pri`); }
  await p.evaluate(() => { window.hold = false; });
  await p.waitForFunction(() => /Watching, no problems/.test(document.querySelector('#banner').textContent)); await shot('live');
  const set = o => p.evaluate(o => Object.assign(G, o), o), sees = (re, t = 4000) => p.waitForFunction(s => new RegExp(s).test(document.querySelector('#banner').textContent), re, { timeout: t });
  await set({ kr: '3.5' }); await sees('Lift off: Knock retard 3.5'); await shot('alarm'); await set({ kr: '0.0' }); await sees('no problems');
  await set({ tps: '99.8', wb: '14.9' }); await sees('Lean under load: 14.9'); await set({ wb: '12.5' }); await sees('no problems'); await set({ tps: '18.2', wb: '14.7' });
  await set({ ect: '231' }); await sees('Coolant 231'); await set({ ect: '192' }); await sees('no problems');
  await set({ kr: '##' }); await sees("Can't read Knock", 8000); await set({ kr: '0.0' }); await sees('no problems');
  await p.evaluate(() => { window.paused = true; }); await sees('stopped changing', 12000); await p.evaluate(() => { window.paused = false; }); await sees('no problems');
  await p.click('#stopshare'); assert.match(await p.textContent('#banner'), /Not watching/);
  await p.reload(); assert.ok(await p.isChecked('#c-read')); assert.equal(await p.evaluate(() => S.gauges.length), 5);
  await p.setViewportSize({ width: 390, height: 800 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 391), 'phone width overflow'); 
  assert.deepEqual(errs, []); console.log('e2e ok'); await b.close(); fs.rmSync(dir, { recursive: true });
})().catch(e => { console.error(e); process.exit(1); });
