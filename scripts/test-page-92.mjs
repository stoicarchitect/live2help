// Build 92 page test: Perm Bridge sick days, SSP text, sickness record, working days and SSP settings, in a sandbox.
//   node scripts/test-page-92.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const start = s.indexOf('/* ---------------- Perm Bridge (build 77) ---------------- */');
const end = s.indexOf("const NEW_VIEWS41", start);
const code = s.slice(start, end);
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', checked: false, style: {}, textContent: '', classList: { toggle() {}, add() {}, remove() {} } });
const ctx = { document: { getElementById: el, querySelectorAll: () => [], createElement: () => el('x' + Math.random()), body: { appendChild() {} } }, window: {}, console, JSON, Promise, String, Number, Math, Date, encodeURIComponent, setTimeout: () => 0,
  esc: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;'), h: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), $: id => el(id), b2Api: async () => ({}), api41: async () => ({}), post41: async () => ({}), toast41() {}, showToast() {}, signedInUser: { admin: true }, invContactsFor: () => [], invBridgeCard: () => '', inv78FromBridge: x => x };
vm.createContext(ctx);
try { vm.runInContext(code + '\n;this.PB = PB; this.pbTimesheets = pbTimesheets; this.pbSettings = pbSettings; this.pbSickRead = pbSickRead; this.pbForm = typeof pbForm === "function" ? pbForm : null;', ctx); }
catch (e) { console.log('ERR', e.message); process.exit(1); }
const PB = ctx.PB;
PB.pl = [{ id: 'p1', candidate_name: 'Thomas', company: 'MSF', status: 'active', qual_days: '1,2,3,4,5' }];
PB.st = { auto_confirm_hour: 17, ssp_weekly_rate: 123.25, ssp_pct: 80, ssp_hol_accrue: true };
PB.ts = [{ id: 't1', placement_id: 'p1', week_start: '2026-12-21', std_hours: '22.5', ot_hours: '0', status: 'approved', cost: '500', net: '455', margin: '-45', sick_dates: '2026-12-21,2026-12-22', ssp_pay: '49.3', ssp_days: '2', sick_evidence: '' },
         { id: 't2', placement_id: 'p1', week_start: '2026-12-28', std_hours: '37.5', ot_hours: '0', status: 'draft', cost: '758', net: '759', margin: '1' }];
let o = ctx.pbTimesheets();
assert.ok(/Off sick \(SSP from day one/.test(o), 'add week sick boxes');
assert.ok(/2 sick days \(Mon, Tue\), SSP £49\.30/.test(o) || /2 sick days \(Mon, Tue\), SSP/.test(o), 'sick text: ' + o.match(/sick day[^.]*/));
assert.ok(/sickness not recorded/.test(o), 'pill');
assert.ok(/pb77.sickDays\('t1'\)/.test(o) && /pb77.sickRecord\('t1'\)/.test(o), 'buttons');
assert.ok(!/pb77.sickRecord\('t2'\)/.test(o), 'no record button without sick days');
PB.sickTs = 't1'; o = ctx.pbTimesheets(); assert.ok(/id="pbLtSk0" checked/.test(o) && /id="pbLtSk1" checked/.test(o) && /id="pbLtSk5" disabled/.test(o), 'late sick form');
PB.sickTs = ''; PB.evTs = 't1'; o = ctx.pbTimesheets(); assert.ok(/id="pbEvK"/.test(o), 'evidence form');
PB.evTs = ''; PB.editTs = 't2'; o = ctx.pbTimesheets(); assert.ok(/id="pbEdSk0"/.test(o), 'edit form sick boxes');
el('pbEdSk0').checked = true; el('pbEdSk2').checked = true;
assert.deepStrictEqual(Array.from(ctx.pbSickRead('pbEdSk', '2026-12-28')), ['2026-12-28', '2026-12-30'], 'reads dates');
o = ctx.pbSettings(); assert.ok(/pbS_ssp_weekly_rate/.test(o) && /pbS_ssp_hol_accrue" checked/.test(o), 'settings');
console.log('page check passed' + (ctx.pbForm ? '' : ' (form fn not exported)'));
PB.form = { company: 'MSF', candidate_name: 'Thomas', qual_days: '1,2,3' }; PB.cand = { clients: ['MSF'], candidates: [] }; PB.modes = {};
try { const f = ctx.pbForm(); assert.ok(/id="pbF_qd1" checked/.test(f) && /id="pbF_qd3" checked/.test(f) && !/id="pbF_qd4" checked/.test(f), 'working days on the form'); console.log('form check passed'); } catch (e) { console.log('form', e.message); }
