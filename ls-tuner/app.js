'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'ls-tuner';
let S = {};
try { S = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { S = {}; }
// The open truck lives in S.set/done/rounds; the others wait in S.parked. Saves from before trucks existed are the Yukon's.
const MINE = ['set', 'done', 'rounds', 'draft', 'cmdUnit'];
if (!Core.TRUCKS[S.truck]) S.truck = 'yukon'; S.parked = S.parked || {};
function fill() { const t = Core.TRUCKS[S.truck].set; S.set = { ...Core.DEFAULTS, ...t, ...S.set, stock: t.stock }; S.done = S.done || {}; S.rounds = S.rounds || []; }
function switchTruck(id) {
  if (id === S.truck || !Core.TRUCKS[id]) return;
  S.parked[S.truck] = Object.fromEntries(MINE.map(k => [k, S[k]])); const next = S.parked[id] || {};
  MINE.forEach(k => { S[k] = next[k]; }); delete S.parked[id]; S.truck = id; fill(); save();
  log = built = res = null; $('#lout').hidden = true; $('#lerr').innerHTML = ''; // a log belongs to the truck it came from
  setTruck(); show(S.tab);
}
function setTruck() {
  $('#truck').value = S.truck; $('#sub').textContent = `${Core.engine(S.set).liters.toFixed(1)}L`;
  $('#mode option[value=ve]').disabled = S.set.stock; $('#mode').value = S.set.stock ? 'maf' : 've';
}
fill(); S.gauges = S.gauges || []; S.learned = S.learned || [];
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage blocked: the app still works for this visit */ } }
async function copy(text, btn) {
  let good = true;
  try { await navigator.clipboard.writeText(text); } catch (e) {
    const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); good = document.execCommand('copy'); t.remove();
  }
  const was = btn.textContent; btn.textContent = good ? 'Copied' : 'Copy failed'; setTimeout(() => { btn.textContent = was; }, 1500);
}

/* ---------- Tabs ---------- */
function show(tab) {
  S.tab = tab; save();
  $$('main>section').forEach(s => { s.hidden = s.id !== tab; });
  $$('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  $('#sub').textContent = `${Core.engine(S.set).liters.toFixed(1)}L`;
  if (tab === 'plan') renderPlan(); if (tab === 'rounds') renderRounds();
}
$('nav').onclick = e => { if (e.target.dataset.tab) show(e.target.dataset.tab); };

/* ---------- 1. Base tune ---------- */
const FIELDS = [
  ['bore', 'Bore (in)'], ['stroke', 'Stroke (in)'], ['chamber', 'Chamber (cc)'], ['relief', 'Valve reliefs (cc)'], ['gasketThick', 'Head gasket (in)'], ['gasketBore', 'Gasket bore (in)'], ['deck', 'Piston below deck (in)'],
  ['injectors', 'Injectors in the truck now', [['stock48', 'Stock 4.8'], ['fic42', '42 lb/hr set'], ['other', 'Other']]], ['injFlow', 'Injector flow (lb/hr)'], ['hp', 'Power estimate (crank hp)'],
  ['tireRevs', 'Tire revs per mile'], ['axle', 'Axle ratio'], ['revLimit', 'Rev limit (rpm)'], ['peAfr', 'WOT target (AFR)'], ['peTps', 'WOT starts at (% throttle)'],
  ['idlePark', 'Idle in park (rpm)'], ['idleGear', 'Idle in gear (rpm)'], ['maxEct', 'Coolant alarm (°F)'], ['maxIat', 'Intake air alarm (°F)'], ['maxDuty', 'Injector duty limit (%)'], ['minFuelPsi', 'Fuel pressure alarm (psi)'],
];
const STOCK_FIELDS = [['eng', 'Engine', Object.entries(Core.ENGINES).map(([v, e]) => [v, e.label])]].concat(FIELDS.filter(f => ['tireRevs', 'axle', 'revLimit', 'peAfr', 'peTps', 'maxEct', 'maxIat', 'maxDuty', 'minFuelPsi'].includes(f[0])));
const STOCK_STEPS = [
  ['Before you tune', [
    ['s-eng', 'Confirm the engine', 'Look for the option codes on the glovebox label: LMG or LC9 is a 5.3, L96 is a 6.0. Set it in the truck details above.'],
    ['s-ok', 'Any engine work finished: no leaks, no codes, no misfires', 'A tune can\'t fix a mechanical problem. Listen for lifter tick when warm.'],
    ['s-maint', 'Good plugs, clean air filter, clean MAF sensor, fresh transmission fluid if it is due'],
    ['s-lic', 'HP Tuners credits for this truck', 'It needs its own license, separate from any other vehicle. Check the cost in VCM Editor after the first read, and whether the transmission is included.'],
    ['s-read', 'Stock tune read and saved in two places', 'Keep it untouched. It is your way back.'],
  ]],
  ['Baseline log, still on the stock tune', [
    ['s-chan', 'Log these channels', 'RPM, MAP, throttle, speed, MAF in Hz and in g/s, both short and long fuel trims, commanded fueling, spark, knock retard, coolant and intake temp.'],
    ['s-gas', 'Fill up with 93 and burn most of a tank first', 'Avoid E85 while tuning. A changing ethanol mix changes the fueling.'],
    ['s-drive', 'Log 20 minutes: idle, town, steady highway, two firm 40 to 60 mph pulls'],
    ['s-trim', 'Open the log in tab 3', 'If fuel trims stay within about 5%, leave the MAF curve alone. If they are further off, look for a leak or dirty sensor before correcting it.'],
  ]],
  ['Open it up: one change, one flash, one log', [
    ['s-pedal', 'Throttle response: raise the driver demand table up to 10% in the middle of the pedal', 'Leave the first 10% of pedal and the top alone. This is the change you feel most. It adds response, not power.'],
    ['s-shift', 'Transmission: slightly firmer, slightly later part-throttle shifts', 'Small steps. Keep full throttle shifts below the stock rev limit. Reduce torque management a little at most, never remove it.'],
    ['s-afm', 'Cylinder deactivation (AFM): turn it off if you want', 'Smoother feel, a little more fuel. It won\'t repair a worn lifter, and lifters can still fail with it off.'],
    ['s-spark', 'Spark: add 1° at a time in the high-load cells only, on 93', 'Log after each step. Any knock: go back 1 to 2°. Stop at 2° over stock without a dyno. From then on this truck must have 93.'],
    ['s-wot', 'Full throttle fueling: leave it stock unless you have a wideband', 'The factory oxygen sensors can\'t show whether full throttle is safe.'],
  ]],
  ['Leave these alone', [
    ['s-keep', 'Knock sensors, catalyst protection, emissions monitors, rev limit and fan temperatures stay stock'],
    ['s-speed', 'Speed limiter stays at or below the tires\' speed rating'],
  ]],
  ['Finish', [
    ['s-week', 'Drive a week, then log again', 'Trims within 5%, no knock on a warm engine, no codes. Save the final tune with the date in its name.'],
  ]],
];
const STEPS = [
  ['Tools', [
    ['mpvi', 'MPVI4 connected and VCM Suite installed'],
    ['credits', 'HP Tuners credits for this truck', 'Needed before you can write a tune. Check the cost in VCM Editor after the first read.'],
    ['prolink', 'PROLINK+ cable', 'The MPVI4 needs it to log a wideband through its 0-5 V input. It is sold separately.'],
    ['wb', 'Wideband installed and reading AFR in VCM Scanner', 'Set its transform so the channel logs AFR, not volts.'],
    ['inj', '42 lb/hr injectors installed', 'Enter the maker\'s data for a returnless 58 psi system, not the vacuum-referenced version.'],
    ['read', 'Stock tune read and saved in two places'],
  ]],
  ['Base file', [
    ['lq4', 'Open a stock 2004 LQ4 truck file and compare it to yours', 'Copy main VE, MAF curve, high and low octane spark, idle spark, base running airflow and cranking fuel. Stay in the same OS family.'],
    ['disp', () => `Displacement: ${Core.engine(S.set).liters.toFixed(2)} L`],
    ['injdata', 'Injector flow and voltage offset tables from the injector maker'],
    ['ve', 'Rough VE change for the cam', 'Paste over the LQ4 table with Paste Special, Multiply by %: -40% at 400 rpm, -20% at 800, -10% at 1,200, +5% above that.', 've'],
    ['idle', () => `Idle target: ${S.set.idlePark} rpm in park, ${S.set.idleGear} in gear`],
    ['braf', 'Base running airflow: add 2 to 3 g/s in the warm cells'],
    ['ispark', 'Idle spark: 20 to 24° at idle loads', 'All four idle tables, and the main tables up to 1,200 rpm. Cut over/underspeed correction about 50% near zero error.'],
    ['spark', 'Main spark: LQ4 high octane minus 1 to 2°, 24 to 25° at full throttle', '93 octane. Take out about 2° in high-load cells on 91.'],
    ['pe', () => `Power enrichment: ${S.set.peAfr}:1 at wide open throttle`, () => `That is an EQ ratio of ${(14.7 / S.set.peAfr).toFixed(2)}.`],
    ['rev', () => `Fuel cutoff: ${S.set.revLimit} rpm`],
    ['tire', 'Gear/Tire Wizard: 35" tires and 4.10 gears', 'Turn on Auto Scale Transmission Tables. Run it again when the 37s go on.'],
    ['trans', '4L60E: WOT shifts at 5,800 to 6,000 rpm', 'Set the MPH points 3 to 4 mph low so RPM triggers the shift. Reduce torque management, don\'t remove it.'],
    ['misfire', 'Raise misfire thresholds for the cam', 'A false misfire can unlock the converter. Raise the limits instead of turning detection off.'],
  ]],
  ['First start', [
    ['oil', 'Oil primed to pressure with injectors disabled'], ['fuel', 'Fuel pressure about 58 psi, no leaks'], ['tb', 'Throttle follows the pedal'],
    ['warm', 'Warmed up at 1,500 to 2,000 rpm, watching oil pressure, coolant and leaks'],
  ]],
  ['Tuning order', [
    ['sd', 'Go to speed density: disable the MAF', 'Set MAF fail frequency very low or unplug it. Confirm the logged MAF value really drops out.'],
    ['trimoff', 'Turn off long and short fuel trims'],
    ['t1', 'Idle: set airflow first, then VE in the idle cells'],
    ['t2', 'Light driving: log, correct VE here in tab 3, repeat until most cells are within 3%'],
    ['t3', 'Full throttle: only with the wideband and big injectors', 'Fuel first. Then add timing 1° at a time while knock stays at zero. A dyno session is the best place for this.'],
    ['t4', 'Turn the MAF back on and correct its curve in tab 3'],
    ['t5', 'Trims back on. After a few days they should stay within 5%'],
    ['t6', 'Shift feel and converter lockup'],
  ]],
];
const val = x => typeof x === 'function' ? x() : x;
const fields = list => `<details ${S.open ? 'open' : ''} id="spec"><summary>Truck details and alarm limits</summary><div class="fields" style="margin-top:10px">
    ${list.map(([k, l, o]) => `<label>${l}${o ? `<select data-f="${k}">${o.map(([v, t]) => `<option value="${v}" ${S.set[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select>` : `<input type="number" step="any" data-f="${k}" value="${S.set[k]}">`}</label>`).join('')}
  </div></details>`;
const steps = list => list.map(([t, items]) => `<div class="card"><h3>${t}</h3>${items.map(([id, l, d, act]) => `<div class="check"><input type="checkbox" id="c-${id}" data-c="${id}" ${S.done[id] ? 'checked' : ''}><div><label for="c-${id}">${h(val(l))}</label>${d ? `<div class="small dim">${h(val(d))}</div>` : ''}${act ? '<button id="cpve" style="margin-top:6px">Copy VE change (%)</button>' : ''}</div></div>`).join('')}</div>`).join('');
function renderPlan() {
  if (S.set.stock) {
    const e = Core.engine(S.set);
    $('#plan').innerHTML = `<h2>Street tune: 2011 Suburban, stock engine</h2>
    <p>You make these changes in VCM Editor, then tick them off here.</p>
    <div class="note"><b class="t">Expect a sharper truck, not a much faster one.</b> On a stock engine most of what you feel comes from throttle and shift changes. Never load another truck's tune file into this one.</div>
    <div class="card"><div class="nums"><div><b>${e.liters.toFixed(1)} L</b><span>${e.ci.toFixed(0)} cubic inches</span></div><div><b>${e.rpm70.toFixed(0)}</b><span>rpm at 70 mph in 6th, locked</span></div></div>
    <p class="small dim">Engine, axle and tires are guesses until you check them below.</p>${fields(STOCK_FIELDS)}</div>${steps(STOCK_STEPS)}`;
    return;
  }
  const e = Core.engine(S.set), low = S.set.injectors === 'stock48';
  $('#plan').innerHTML = `
  <h2>Base tune: 2004 Yukon 6.0 swap</h2>
  <p>You make these changes in VCM Editor, then tick them off here.</p>
  <div class="note"><b class="t">These numbers fit one engine:</b> 4.040" bore, 243 heads, Truck Norris cam, 93 octane. For any other engine, change the truck details below and don't copy the starting values.</div>
  ${low ? '<div class="note stop"><b class="t">No full throttle yet.</b> Stock 4.8 injectors run out before peak power on this engine and it will go lean.</div>' : ''}
  <div class="card"><div class="nums">
    <div><b>${e.ci.toFixed(0)} ci</b><span>${e.liters.toFixed(2)} liters</span></div>
    <div><b>${e.cr.toFixed(1)}:1</b><span>compression</span></div>
    <div><b>${e.needLb.toFixed(0)} lb/hr</b><span>injector needed at ${S.set.maxDuty}%</span></div>
    <div><b>${e.duty.toFixed(0)}%</b><span>peak duty with ${S.set.injFlow} lb/hr</span></div>
    <div><b>${e.rpm70.toFixed(0)}</b><span>rpm at 70 mph, locked</span></div>
  </div>
  <details ${S.open ? 'open' : ''} id="spec"><summary>Truck details and alarm limits</summary><div class="fields" style="margin-top:10px">
    ${FIELDS.map(([k, l, o]) => `<label>${l}${o ? `<select data-f="${k}">${o.map(([v, t]) => `<option value="${v}" ${S.set[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select>` : `<input type="number" step="any" data-f="${k}" value="${S.set[k]}">`}</label>`).join('')}
  </div></details></div>
  ${STEPS.map(([t, items]) => `<div class="card"><h3>${t}</h3>${items.map(([id, l, d, act]) => `<div class="check"><input type="checkbox" id="c-${id}" data-c="${id}" ${S.done[id] ? 'checked' : ''}><div><label for="c-${id}">${h(val(l))}</label>${d ? `<div class="small dim">${h(val(d))}</div>` : ''}${act ? '<button id="cpve" style="margin-top:6px">Copy VE change (%)</button>' : ''}</div></div>`).join('')}</div>`).join('')}`;
}
$('#plan').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.c) { S.done[t.dataset.c] = t.checked; save(); }
  if (t.dataset.f) {
    const k = t.dataset.f, v = t.tagName === 'SELECT' ? t.value : Number(t.value);
    if (typeof v === 'number' && !(v > 0 || (v === 0 && ['deck', 'relief'].includes(k)))) { t.value = S.set[k]; return; }
    S.set[k] = v; if (k === 'eng') S.set.bore = Core.ENGINES[v].bore; S.open = true; save(); renderPlan(); $('#sub').textContent = `${Core.engine(S.set).liters.toFixed(1)}L`; analyze();
  }
});
$('#plan').addEventListener('click', e => { if (e.target.id === 'cpve') copy(Core.toTsv(Core.starterVe(S.set), 'pct', S.swap), e.target); });

/* ---------- 3. Log and corrections ---------- */
let log = null, built = null, res = null, isDemo = false, fileName = '', over = {};
$('#log').innerHTML = `
  <h2>Log &amp; corrections</h2>
  <div class="drop" id="drop"><p style="margin:0 auto 10px">Drop a CSV log here. In VCM Scanner, export the log file as CSV.</p>
    <div class="row" style="justify-content:center"><button class="pri" id="pick">Choose a CSV</button><button id="demo">Try made-up data</button><input type="file" id="file" accept=".csv,.txt" hidden></div></div>
  <div id="lerr"></div>
  <div id="lout" hidden>
    <h2 id="lname"></h2><div id="lnotes"></div>
    <details class="card"><summary>Channels</summary><p class="small dim">Matched by name. Fix any that are wrong.</p><div class="fields" id="chan"></div></details>
    <h2>What the log shows</h2><div id="finds"></div>
    <h2>Fueling correction</h2>
    <div class="card"><div class="row end">
      <label class="lab">Correct<select id="mode"><option value="ve">VE table (MAF disabled)</option><option value="maf">MAF curve (MAF on)</option></select></label>
      <label class="lab">Using<select id="src"><option value="wb">Wideband</option><option value="trims">Fuel trims</option></select></label>
      <label class="lab">Strength<select id="str"><option value="1">Full correction</option><option value="0.5">Half correction</option></select></label>
    </div></div>
    <div id="cor"></div>
  </div>`;
$('#pick').onclick = () => $('#file').click();
$('#file').onchange = e => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; };
$('#demo').onclick = () => load(Core.demoCsv(null, { stock: S.set.stock }), 'Made-up data', true);
const drop = $('#drop');
['dragover', 'dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.toggle('on', t === 'dragover'); if (t === 'drop' && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); }));
const fail = m => { $('#lerr').innerHTML = `<div class="note stop" style="margin-top:12px" role="alert">${h(m)}</div>`; };
async function openFile(f) { try { load(await f.text(), f.name, false); } catch (e) { fail(e.message); } }
function load(text, name, demo) {
  $('#lerr').innerHTML = '';
  try { log = Core.parseLog(text); } catch (e) { log = null; $('#lout').hidden = true; fail(e.message); return; }
  fileName = name; isDemo = demo; over = {};
  $('#src').value = log.map.wb !== undefined || log.map.st1 === undefined ? 'wb' : 'trims';
  $('#lout').hidden = false; analyze();
}
function analyze() {
  if (!log) return;
  const map = { ...log.map, ...over }; for (const k in map) if (map[k] < 0) delete map[k];
  $('#lname').textContent = isDemo ? 'Made-up data, not your truck' : fileName;
  $('#chan').innerHTML = Object.entries(Core.CHANNELS).map(([k, d]) => `<label>${d.label}<select data-ch="${k}"><option value="-1">Not logged</option>${log.names.map((n, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${h(n)}${log.units[i] ? ` (${h(log.units[i])})` : ''}</option>`).join('')}</select></label>`).join('')
    + `<label>Commanded fueling is in<select id="cmdu">${[['auto', 'Work it out'], ['afr', 'AFR'], ['lambda', 'Lambda (rich below 1)'], ['eq', 'EQ ratio (rich above 1)']].map(([v, t]) => `<option value="${v}" ${S.cmdUnit === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  try { built = Core.buildRows(log, map, S.cmdUnit); $('#lerr').innerHTML = ''; } catch (e) { built = null; fail(e.message); $('#finds').innerHTML = $('#cor').innerHTML = ''; return; }
  const last = built.rows[built.rows.length - 1].t;
  $('#lnotes').innerHTML = `<p class="dim">${Core.clock(last)} long, ${built.rows.length.toLocaleString()} readings</p>` + built.notes.map(n => `<div class="note">${h(n)}</div>`).join('');
  findings(); correct();
}
$('#chan').onchange = e => { if (e.target.id === 'cmdu') { S.cmdUnit = e.target.value; save(); } else over[e.target.dataset.ch] = Number(e.target.value); analyze(); };
let checks = null;
function findings() {
  checks = Core.checkLog(built, S.set);
  const f = checks.findings;
  $('#finds').innerHTML = (f.some(x => x.level !== 'info') ? '' : `<div class="note info"><b class="t">No problems found</b> in the channels this log has.</div>`)
    + f.map(x => `<div class="note ${x.level}"><b class="t">${h(x.title)}</b> ${x.detail ? h(x.detail) : `${x.count} time${x.count > 1 ? 's' : ''}. Worst: ${h(x.worst.msg)} at ${Core.clock(x.worst.t)}${Number.isFinite(x.worst.rpm) ? `, ${x.worst.rpm.toFixed(0)} rpm` : ''}${Number.isFinite(x.worst.map) ? `, ${x.worst.map.toFixed(0)} kPa` : ''}.`}${x.advice ? `<br>${h(x.advice)}` : ''}</div>`).join('')
    + (checks.missing.length ? `<div class="note"><b class="t">Not checked:</b> ${checks.missing.join(', ')}. ${checks.missing.length > 1 ? 'Those channels are' : 'That channel is'} not in this log.</div>` : '')
    + (checks.knockCells.length ? `<div class="card scroll"><h3>Spark cells to reduce</h3><table class="list"><tr><th>RPM</th><th>Airmass (g/cyl)</th><th>Most knock</th><th>Take out</th><th></th></tr>${checks.knockCells.slice(0, 12).map(k => `<tr><td>${k.rpm}</td><td>${Number.isFinite(k.gcyl) ? k.gcyl.toFixed(2) : 'not logged'}</td><td>${k.max.toFixed(1)}°</td><td>${k.suspect ? 'Check first' : k.pull + '°'}</td><td>${k.suspect}</td></tr>`).join('')}</table><p class="small dim" style="margin:8px 0 0">This app only ever suggests taking timing out. Add timing on a dyno, or 1° at a time with knock at zero.</p></div>` : '');
}
['mode', 'src', 'str'].forEach(i => { $('#' + i).onchange = correct; });
function correct() {
  if (!built) return;
  const out = $('#cor');
  try { res = Core.corrections(built, { ...S.set, strength: Number($('#str').value) }, $('#mode').value, $('#src').value); } catch (e) { res = null; out.innerHTML = `<div class="note">${h(e.message)}</div>`; return; }
  const st = res.stats, sk = Object.entries(res.skipped).filter(x => x[1]);
  const danger = checks.findings.some(f => ['lean', 'psi', 'duty'].includes(f.id) && f.level === 'stop');
  const cell = c => c.kind === 'none' ? '<td></td>' : c.kind === 'few' ? `<td class="few" title="${c.n} readings, not enough">·</td>`
    : `<td class="${c.kind}" style="background:rgba(var(${c.pct > 0 ? '--add' : '--cut'}),${Math.min(0.55, Math.abs(c.pct) / 14).toFixed(2)})" title="${c.kind === 'blend' ? 'Blended from cells beside it' : `${c.n} readings, off by ${c.err.toFixed(1)}%${c.capped ? ', limited' : ''}`}">${c.pct > 0 ? '+' : ''}${c.pct.toFixed(1)}</td>`;
  const ve = res.mode === 've';
  out.innerHTML = res.warnings.map(w => `<div class="note">${h(w)}</div>`).join('')
    + (danger ? '<div class="note stop"><b class="t">Fix the lean or fuel supply problem first.</b> Adding VE can hide a weak pump or wrong injector data.</div>' : '')
    + (!st.cells ? `<div class="note"><b class="t">Not enough steady data.</b> No cell reached ${S.set.minSamples} readings. Hold steady speeds and loads for longer, fully warmed up.</div>` : `
    <div class="card"><div class="nums"><div><b>${st.avg.toFixed(1)}%</b><span>average error</span></div><div><b>${st.within3.toFixed(0)}%</b><span>of cells within 3%</span></div><div><b>${st.worst > 0 ? '+' : ''}${st.worst.toFixed(1)}%</b><span>worst cell</span></div><div><b>${st.cells}</b><span>cells with enough data</span></div></div>
    <p class="small dim">${st.avg <= (S.set.stock ? 5 : 3) ? (S.set.stock ? 'Average error is within 5%, which is normal for a stock truck. Leave the MAF curve alone.' : ve ? 'Close enough to move to the next step in tab 1.' : 'The MAF curve is close. Turn trims back on next.') : 'Apply this, flash, and log the same kind of drive again.'}${st.capped ? ` ${st.capped} cell${st.capped > 1 ? 's were' : ' was'} limited, so expect another round.` : ''}</p>
    <div class="scroll"><table class="heat">${ve ? `<tr><th>kPa \\ rpm</th>${res.xs.map(x => `<th>${x}</th>`).join('')}</tr>${res.ys.map((y, i) => `<tr><th>${y}</th>${res.cells[i].map(cell).join('')}</tr>`).join('')}` : `<tr><th>Hz</th><th>Change %</th></tr>${res.xs.map((x, i) => res.cells[0][i].kind === 'none' ? '' : `<tr><th>${x}</th>${cell(res.cells[0][i])}</tr>`).join('')}`}</table></div>
    <p class="small dim" style="margin-top:8px">Blue adds fuel, orange removes it. Italic cells are blended from their neighbors. A dot means too few readings, so no change.</p>
    <div class="row"><button class="pri" id="cp1">Copy changes (%)</button><button id="cp2">Copy as multipliers</button><label class="row small"><input type="checkbox" id="swap" ${S.swap ? 'checked' : ''}> ${ve ? 'My editor shows RPM down the side' : 'My editor shows frequency down the side'}</label></div>
    <p class="small" style="margin-top:10px">${S.set.stock ? 'Fix leaks and dirty sensors before changing a stock MAF curve. ' : ''}In VCM Editor, select the whole table, then Paste Special, Multiply by %. Check one cell by hand before you save: 100 with +5.0 should become 105.</p>
    <details><summary>Or paste your current table and get the finished one</summary><p class="small dim">Copy the whole ${ve ? 'VE' : 'MAF'} table from VCM Editor and paste it here.</p><textarea id="cur" rows="5" aria-label="Current table"></textarea><div class="row" style="margin-top:8px"><button id="mk">Make the new table</button><span id="mkmsg" class="small" role="status"></span></div></details>
    <details><summary>Table axes</summary><p class="small dim">These must match your editor's row and column labels.</p>${ve ? axis('veRpm', 'RPM') + axis('veMap', 'MAP (kPa)') : axis('mafHz', 'Frequency (Hz)')}</details></div>
    <div class="card"><h3>Save this round</h3><p class="small dim">Keeps the results so you can see whether the next flash helped.</p><textarea id="rnote" rows="2" placeholder="What did you change before this log?" aria-label="Round notes">${h(S.draft || '')}</textarea><div class="row" style="margin-top:8px"><button id="sv" ${isDemo ? 'disabled' : ''}>Save round</button><span class="small dim" id="svmsg" role="status">${isDemo ? 'Made-up data can\'t be saved.' : ''}</span></div></div>`)
    + `<p class="small dim">Used ${res.used.toLocaleString()} readings.${sk.length ? ` Left out: ${sk.map(([k, n]) => `${n.toLocaleString()} ${k}`).join(', ')}.` : ''}</p>`;
}
const axis = (k, l) => `<label class="lab" style="margin-bottom:8px">${l}<input data-ax="${k}" value="${S.set[k].join(', ')}"></label>`;
$('#cor').addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'cp1') copy(Core.toTsv(res, 'pct', S.swap), e.target);
  if (id === 'cp2') copy(Core.toTsv(res, 'factor', S.swap), e.target);
  if (id === 'mk') { try { copy(Core.applyToTable(res, $('#cur').value, S.swap), e.target); $('#mkmsg').textContent = 'The new table is on your clipboard. Paste it over the old one.'; } catch (x) { $('#mkmsg').textContent = x.message; } }
  if (id === 'sv') {
    S.rounds.push({ at: new Date().toISOString(), file: fileName, mode: res.mode, source: res.source, stats: res.stats, note: $('#rnote').value.trim(), problems: checks.findings.filter(f => f.level === 'stop').map(f => f.title) });
    S.draft = ''; save(); e.target.disabled = true; $('#svmsg').textContent = 'Saved. See tab 4.';
  }
});
$('#cor').addEventListener('input', e => { if (e.target.id === 'rnote') { S.draft = e.target.value; save(); } });
$('#cor').addEventListener('change', e => {
  if (e.target.id === 'swap') { S.swap = e.target.checked; save(); }
  const k = e.target.dataset.ax;
  if (k) { const v = e.target.value.split(/[\s,]+/).filter(Boolean).map(Number); if (v.length > 1 && v.every((x, i) => x > 0 && (!i || x > v[i - 1]))) { S.set[k] = v; save(); correct(); } else e.target.value = S.set[k].join(', '); }
});

/* ---------- 4. Rounds ---------- */
const BACKUP = `<details class="card" id="bk"><summary>Back up or move to another device</summary><p class="small dim">Everything is saved only in this browser. This copies the truck picked at the top; do each truck separately. Copy a backup here, then paste it into LS Tuner on the other device.</p><button id="bkcopy">Copy backup</button><textarea id="bkin" rows="3" placeholder="Paste a backup here" aria-label="Backup to restore" style="margin-top:10px"></textarea><div class="row" style="margin-top:8px"><button id="bkload">Restore</button><span id="bkmsg" class="small" role="status">Restoring replaces the truck details and checklist, and adds any missing rounds.</span></div></details>`;
function restore(text) {
  let d; try { d = JSON.parse(text); } catch (e) { throw new Error('That isn\'t a full LS Tuner backup.'); }
  if (!d || d.app !== KEY || typeof d.set !== 'object' || !Array.isArray(d.rounds)) throw new Error('That isn\'t a full LS Tuner backup.');
  const id = d.truck === undefined ? 'yukon' : d.truck; if (!Object.hasOwn(Core.TRUCKS, id)) throw new Error('This backup is for a truck this version doesn\'t know.');
  switchTruck(id);
  const num = v => typeof v === 'number' && Number.isFinite(v);
  for (const [k, def] of Object.entries({ ...Core.DEFAULTS, ...Core.TRUCKS[id].set })) { const v = d.set[k]; if (k === 'stock') continue; if (k === 'eng') { if (Object.hasOwn(Core.ENGINES, v)) S.set.eng = v; continue; } if (Array.isArray(def) ? Array.isArray(v) && v.length > 1 && v.every(num) : k === 'injectors' ? ['stock48', 'fic42', 'other'].includes(v) : typeof v === typeof def && (typeof v !== 'number' || num(v))) S.set[k] = v; }
  S.done = {}; for (const k in d.done || {}) S.done[k] = !!d.done[k];
  const good = d.rounds.filter(r => r && !isNaN(Date.parse(r.at)) && ['ve', 'maf'].includes(r.mode) && r.stats && ['avg', 'worst', 'within3'].every(k => num(r.stats[k])))
    .map(r => ({ at: r.at, file: String(r.file || ''), mode: r.mode, source: r.source === 'trims' ? 'trims' : 'wb', stats: r.stats, note: String(r.note || ''), problems: Array.isArray(r.problems) ? r.problems.map(String) : [] }));
  const add = good.filter(r => !S.rounds.some(q => q.at === r.at)); S.rounds = S.rounds.concat(add).sort((a, b) => a.at < b.at ? -1 : 1); save(); return add.length;
}
$('#rounds').addEventListener('click', e => {
  if (e.target.id === 'bkcopy') copy(JSON.stringify({ app: KEY, truck: S.truck, set: S.set, done: S.done, rounds: S.rounds }), e.target);
  if (e.target.id === 'bkload') { let m; try { const n = restore($('#bkin').value.trim()); renderRounds(); analyze(); m = `Restored. ${n} round${n === 1 ? '' : 's'} added.`; } catch (x) { m = x.message; } $('#bk').open = true; $('#bkmsg').textContent = m; }
});
function renderRounds() {
  const r = S.rounds;
  $('#rounds').innerHTML = `<h2>Rounds: ${Core.TRUCKS[S.truck].name}</h2>` + BACKUP + (!r.length ? '<p>Nothing saved yet. Load a log in tab 3, then save the round. Each later round is compared with the one before it.</p>' : `
  <div class="card scroll"><table class="list"><tr><th>Date</th><th>Table</th><th>Average error</th><th>Within 3%</th><th>Worst</th><th>Problems</th><th>Notes</th><th></th></tr>
  ${r.map((x, i) => { const p = r.slice(0, i).reverse().find(q => q.mode === x.mode && q.source === x.source), d = p ? x.stats.avg - p.stats.avg : 0;
    return `<tr><td>${new Date(x.at).toLocaleDateString()}<div class="small dim">${h(x.file)}</div></td><td>${x.mode === 've' ? 'VE' : 'MAF'}, ${x.source === 'wb' ? 'wideband' : 'trims'}</td><td>${x.stats.avg.toFixed(1)}%${p ? `<div class="small" style="color:var(${d <= 0 ? '--good' : '--stop'})">${Math.abs(d) < 0.05 ? 'no change' : `${Math.abs(d).toFixed(1)} ${d < 0 ? 'better' : 'worse'}`}</div>` : ''}</td><td>${x.stats.within3.toFixed(0)}%</td><td>${x.stats.worst.toFixed(1)}%</td><td>${h(x.problems.join(', ') || 'None')}</td><td>${h(x.note)}</td><td><button data-del="${i}">Delete</button></td></tr>`; }).join('')}</table></div>
  <p class="small dim">Compare logs from the same kind of drive. Saved only in this browser on this computer.</p>`);
}
$('#rounds').onclick = e => { const i = e.target.dataset.del; if (i === undefined) return; if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to delete'; } else { S.rounds.splice(Number(i), 1); save(); renderRounds(); } };

/* ---------- 2. Live watch ---------- */
const LIVE = {
  rpm: { l: 'Engine RPM', r: [0, 9000] }, map: { l: 'MAP', r: [10, 110], u: ['kPa', 'psi'] }, tps: { l: 'Throttle %', r: [0, 101] }, wb: { l: 'Wideband (AFR or lambda)', r: [0.5, 25] },
  kr: { l: 'Knock retard', r: [0, 25] }, ect: { l: 'Coolant temp', r: [-40, 300], u: ['°F', '°C'] }, iat: { l: 'Intake air temp', r: [-40, 250], u: ['°F', '°C'] }, pw: { l: 'Injector pulse width (ms)', r: [0, 40] }, psi: { l: 'Fuel pressure (psi)', r: [0, 100] }, spark: { l: 'Spark advance', r: [-30, 60] },
};
$('#live').innerHTML = `
  <h2>Live watch</h2>
  <div id="hosted" hidden><div class="note"><b class="t">Live watch needs the laptop version.</b> A web link isn't allowed to see your screen. Save the file on the laptop that runs VCM Scanner, then open it in Chrome or Edge. It works without internet.</div><div class="row"><button class="pri" id="dl">Save the laptop version</button><span class="small" id="dlmsg" role="status"></span></div></div>
  <div id="livemain"><p>Shares your VCM Scanner window with this page and warns you about knock, lean fueling, heat and injector limits. Nothing leaves this computer. Someone else should be driving.</p>
  <div id="banner" role="alert">Not watching</div>
  <div class="row" style="margin-bottom:12px"><button class="pri" id="share">Share the VCM Scanner window</button><button id="stopshare" hidden>Stop</button><label class="row small"><input type="checkbox" id="snd" checked> Beep and speak warnings</label><span id="vmsg" class="small dim" role="status"></span></div>
  <div id="lv" hidden>
    <div class="card"><h3>Mark each gauge</h3><p class="small dim">Drag a tight box around just the number, not its label. Bigger gauges read better. Leave room for extra digits.</p><div id="stage"><canvas id="cv"></canvas></div>
    <div class="row" id="addbar" hidden style="margin-top:10px"><label class="lab">This gauge is<select id="gk"></select></label><button class="pri" id="gadd">Add</button><button id="gcan">Cancel</button></div></div>
    <div id="cover"></div><div class="gauges" id="gs"></div>
    <div class="card" id="evc" hidden style="margin-top:14px"><h3>Warnings this session</h3><table class="list" id="ev"></table></div>
  </div></div>`;
// On claude.ai the page sits in a frame that blocks screen capture, so offer the standalone file instead.
if (window.claude && window.claude.use) {
  $('#hosted').hidden = false; $('#livemain').hidden = true;
  const dl = $('#dl'), say = t => { $('#dlmsg').textContent = t; };
  const got = window.claude.use('downloads').catch(() => null);
  got.then(d => { if (!d) { dl.hidden = true; say('Ask whoever shared this page to send you the laptop file.'); } });
  dl.onclick = async () => {
    const d = await got; if (!d) return;
    try { const r = await fetch('ls-tuner-laptop.html'); if (!r.ok) throw new Error('fetch'); await d.save({ filename: 'ls-tuner.html', data: await r.blob() }); say('Saved. Look in your downloads.'); }
    catch (e) { say('It wasn\'t saved. Press the button to try again.'); }
  };
}
const video = document.createElement('video'); video.muted = true; video.playsInline = true;
const frame = document.createElement('canvas'), fx = frame.getContext('2d', { willReadFrequently: true });
const cv = $('#cv'), cx = cv.getContext('2d');
let stream = null, worker = null, base = null, drag = null, box = null, live = {}, held = {}, spoke = {}, events = [], lastSig = '', sigAt = 0, loadAt = NaN, audio = null;

$('#share').onclick = async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { $('#vmsg').textContent = 'This browser can\'t share a window. Use Chrome or Edge on the laptop that runs VCM Scanner.'; return; }
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 10 }, audio: false }); } catch (e) { $('#vmsg').textContent = 'Sharing was cancelled or blocked.'; return; }
  video.srcObject = stream; await video.play();
  stream.getVideoTracks()[0].onended = stopLive;
  base = base || Reader.fontTemplates();
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  // A worker keeps the timer honest when this window is behind VCM Scanner.
  worker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),200)'])));
  worker.onmessage = tick;
  live = {}; held = {}; spoke = {}; lastSig = ''; sigAt = performance.now(); loadAt = NaN;
  $('#lv').hidden = false; $('#stopshare').hidden = false; $('#share').hidden = true; $('#vmsg').textContent = ''; renderGauges();
};
$('#stopshare').onclick = stopLive;
function stopLive() {
  if (worker) worker.terminate(); if (stream) stream.getTracks().forEach(t => t.stop());
  worker = stream = null; $('#stopshare').hidden = true; $('#share').hidden = false; banner('', 'Not watching');
}
function banner(cls, msg, sub) { const b = $('#banner'), html = h(msg) + (sub ? `<small>${h(sub)}</small>` : ''); if (b.className !== cls) b.className = cls; if (b._h !== html) { b.innerHTML = html; b._h = html; } }

const crop = g => { const x = Math.round(g.x * frame.width), y = Math.round(g.y * frame.height); return fx.getImageData(x, y, Math.max(4, Math.round(g.w * frame.width)), Math.max(4, Math.round(g.h * frame.height))); };
// Converts what the gauge shows to the units the checks use.
function toStd(g, v) { if (g.u === 'psi') return v * 6.89476; if (g.u === '°C') return v * 1.8 + 32; if (g.k === 'wb' && v > 7) return v / 14.7; return v; }
function tick() {
  if (!stream || !video.videoWidth) return;
  if (frame.width !== video.videoWidth || frame.height !== video.videoHeight) {
    if (S.size && S.gauges.length && Math.abs(S.size[0] / S.size[1] - video.videoWidth / video.videoHeight) > 0.01) { S.gauges.forEach(g => { g.ok = false; }); $('#vmsg').textContent = 'The window changed shape. Check each gauge box again.'; renderGauges(); }
    S.size = [video.videoWidth, video.videoHeight]; save();
    frame.width = cv.width = video.videoWidth; frame.height = cv.height = video.videoHeight;
  }
  fx.drawImage(video, 0, 0); draw();
  const now = performance.now(), tpl = base.concat(S.learned); let sig = '';
  for (const g of S.gauges) {
    const img = crop(g), r = Reader.read(img, tpl), q = live[g.k] || (live[g.k] = { at: 0 });
    let s = 0; for (let i = 0; i < img.data.length; i += 4) s = (s * 31 + img.data[i] + img.data[i + 1] + img.data[i + 2]) | 0; sig += s + ',';
    let bad = r.text === null ? r.why : '';
    const [lo, hi] = g.u === 'psi' ? [1, 16] : LIVE[g.k].r;
    if (!bad && (r.value < lo || r.value > hi)) bad = `Read ${r.text}, which can't be right`;
    if (!bad && g.dec !== undefined && (r.text.split('.')[1] || '').length !== g.dec) bad = `Read ${r.text}, decimal point looks wrong`;
    q.why = bad; q.raw = r.text;
    if (!bad) { q.text = r.text; q.v = toStd(g, r.value); q.at = now; }
    const el = document.getElementById('v-' + g.k);
    if (el) { el.textContent = bad && now - q.at > 1500 ? '--' : q.text || '--'; $('#w-' + g.k).textContent = bad && now - q.at > 1500 ? bad : ''; const c = $('#p-' + g.k); if (c && !g.frozen) { c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0); } }
  }
  if (sig !== lastSig) { lastSig = sig; sigAt = now; }
  watch(now);
}
function watch(now) {
  const on = S.gauges.filter(g => g.ok), r = {};
  for (const g of on) { const q = live[g.k]; r[g.k] = q && now - q.at < 1500 ? q.v : NaN; }
  if (!Core.loaded(r, S.set)) loadAt = NaN; else if (!Number.isFinite(loadAt)) loadAt = now;
  const hz = Core.hazards(r, S.set).filter(x => x.id !== 'lean' || now - loadAt >= Core.LEAN_WAIT * 1000), ids = new Set(hz.map(x => x.id));
  for (const k in held) if (!ids.has(k)) delete held[k];
  hz.forEach(x => { held[x.id] = (held[x.id] || 0) + 1; });
  const act = hz.filter(x => held[x.id] >= 2).sort((a, b) => (a.level === 'stop' ? 0 : 1) - (b.level === 'stop' ? 0 : 1)); // two reads in a row, so one misread can't trip it
  for (const x of act) if (!(now - spoke[x.id] < 4000)) {
    if (spoke[x.id] === undefined || now - spoke[x.id] > 8000) { events.unshift([new Date().toLocaleTimeString(), x.msg, Number.isFinite(r.rpm) ? r.rpm.toFixed(0) + ' rpm' : '']); $('#evc').hidden = false; $('#ev').innerHTML = events.slice(0, 50).map(e => `<tr>${e.map(c => `<td>${h(c)}</td>`).join('')}</tr>`).join(''); }
    spoke[x.id] = now; alarm(x);
  }
  const blind = on.filter(g => !live[g.k] || now - live[g.k].at > 3000);
  if (act.length) banner(act[0].level, act[0].level === 'stop' ? `Lift off: ${act[0].msg}` : act[0].msg, act.slice(1).map(x => x.msg).join('. '));
  else if (!on.length) banner('', 'Mark and confirm a gauge to start watching');
  else if (now - sigAt > 8000) banner('warn', 'The shared window has stopped changing', 'It may be paused or minimized. Warnings can\'t work until it updates.');
  else if (blind.length) banner('warn', `Can't read ${blind.map(g => LIVE[g.k].l).join(', ')}`, 'You are not covered for this. Make the gauge bigger or mark it again.');
  else banner('', 'Watching, no problems', on.map(g => LIVE[g.k].l).join(', '));
}
function alarm(x) {
  if (!$('#snd').checked) return;
  const n = x.level === 'stop' ? 3 : 1;
  for (let i = 0; i < n; i++) { const o = audio.createOscillator(), a = audio.createGain(); o.frequency.value = n > 1 ? 1100 : 700; a.gain.value = 0.25; o.connect(a).connect(audio.destination); o.start(audio.currentTime + i * 0.2); o.stop(audio.currentTime + i * 0.2 + 0.12); }
  if (window.speechSynthesis) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance((n > 1 ? 'Lift. ' : '') + x.msg)); }
}
function draw() {
  cx.drawImage(frame, 0, 0); const lw = Math.max(2, cv.width / 600); cx.lineWidth = lw; cx.font = `${lw * 6}px sans-serif`;
  const rect = (b, c, t) => { cx.strokeStyle = c; cx.strokeRect(b.x * cv.width, b.y * cv.height, b.w * cv.width, b.h * cv.height); if (t) { cx.fillStyle = c; cx.fillText(t, b.x * cv.width, b.y * cv.height - lw * 2); } };
  S.gauges.forEach(g => rect(g, g.ok ? '#35c46a' : '#ffb02e', LIVE[g.k].l)); if (box) rect(box, '#4aa8ff');
}
const pos = e => { const b = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
cv.onpointerdown = e => { drag = pos(e); cv.setPointerCapture(e.pointerId); };
cv.onpointermove = e => { if (!drag) return; const p = pos(e); box = { x: Math.min(p[0], drag[0]), y: Math.min(p[1], drag[1]), w: Math.abs(p[0] - drag[0]), h: Math.abs(p[1] - drag[1]) }; };
cv.onpointerup = () => {
  drag = null; if (!box || box.w * cv.width < 8 || box.h * cv.height < 8) { box = null; return; }
  $('#gk').innerHTML = Object.entries(LIVE).map(([k, d]) => `<option value="${k}">${d.l}${S.gauges.some(g => g.k === k) ? ' (replace)' : ''}</option>`).join('');
  const next = Object.keys(LIVE).find(k => !S.gauges.some(g => g.k === k)); if (next) $('#gk').value = next;
  $('#addbar').hidden = false;
};
$('#gcan').onclick = () => { box = null; $('#addbar').hidden = true; };
$('#gadd').onclick = () => {
  const k = $('#gk').value; S.gauges = S.gauges.filter(g => g.k !== k); S.gauges.push({ k, ...box, ok: false, u: LIVE[k].u && LIVE[k].u[0] });
  delete live[k]; box = null; $('#addbar').hidden = true; save(); renderGauges();
};
const NEED = [['kr', 'knock'], ['wb', 'lean fueling'], ['tps', 'lean fueling (needs throttle)'], ['ect', 'coolant temp']];
function renderGauges() {
  const miss = NEED.filter(([k]) => !S.gauges.some(g => g.k === k && g.ok)).map(x => x[1]);
  $('#cover').innerHTML = miss.length ? `<div class="note"><b class="t">Not watching yet:</b> ${miss.join(', ')}. Mark and confirm those gauges.</div>` : '';
  $('#gs').innerHTML = S.gauges.map(g => `<div class="card gauge"><div class="row" style="justify-content:space-between"><span>${LIVE[g.k].l}</span><span class="small" style="color:var(${g.ok ? '--good' : '--warn'})">${g.ok ? 'Confirmed' : 'Not confirmed'}</span></div>
    <b class="v" id="v-${g.k}">--</b><div class="small dim" id="w-${g.k}"></div><canvas id="p-${g.k}"></canvas>
    <div class="row">${LIVE[g.k].u ? `<select data-u="${g.k}" aria-label="Unit">${LIVE[g.k].u.map(u => `<option ${g.u === u ? 'selected' : ''}>${u}</option>`).join('')}</select>` : ''}<button data-chk="${g.k}">${g.ok ? 'Correct it' : 'Check reading'}</button><button data-rm="${g.k}">Remove</button></div>
    <form data-fix="${g.k}" hidden style="margin-top:8px"><label class="lab">What does the picture above show?<input inputmode="decimal" required pattern="-?[0-9]+([.][0-9]+)?"></label><div class="row" style="margin-top:6px"><button class="pri">Save</button><span class="small" role="status"></span></div></form></div>`).join('');
  S.gauges.forEach(g => { g.frozen = false; });
}
let snaps = {};
$('#gs').onclick = e => {
  const c = e.target.dataset.chk, rm = e.target.dataset.rm;
  if (rm) { S.gauges = S.gauges.filter(g => g.k !== rm); save(); renderGauges(); }
  if (c) { // freeze the picture so the number can't change while it is being typed
    const g = S.gauges.find(x => x.k === c), img = snaps[c] = crop(g), p = $('#p-' + c); g.frozen = true; p.width = img.width; p.height = img.height; p.getContext('2d').putImageData(img, 0, 0);
    const f = $(`[data-fix="${c}"]`); f.hidden = false; $('input', f).value = Reader.read(img, base.concat(S.learned)).text || ''; $('input', f).focus();
  }
};
$('#gs').onchange = e => { const k = e.target.dataset.u; if (k) { S.gauges.find(g => g.k === k).u = e.target.value; save(); } };
$('#gs').onsubmit = e => {
  e.preventDefault(); const k = e.target.dataset.fix, g = S.gauges.find(x => x.k === k), t = $('input', e.target).value.trim();
  const shapes = Reader.learn(snaps[k], t);
  if (!shapes) { $('span', e.target).textContent = 'That doesn\'t line up with the picture. Mark the box again, tighter around the number, or make the gauge bigger.'; return; }
  S.learned = S.learned.concat(shapes).slice(-300); g.dec = (t.split('.')[1] || '').length; g.ok = true; delete live[k]; save(); renderGauges();
};

$('#truck').innerHTML = Object.entries(Core.TRUCKS).map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('');
$('#truck').onchange = e => switchTruck(e.target.value);
setTruck();
show(['plan', 'live', 'log', 'rounds'].includes(S.tab) ? S.tab : 'plan');
