// Build 95 page test: the self-certification line and buttons on Perm Bridge weeks, in a sandbox. Also checks every inline script parses.
//   node scripts/test-page-95.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
// every inline script parses
const scripts = [...s.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
scripts.forEach((c, i) => { try { new vm.Script(c); } catch (e) { throw new Error('inline script ' + i + ': ' + e.message); } });
ok(scripts.length > 30, 'inline scripts parse (' + scripts.length + ')');
const start = s.indexOf('/* ---------------- Perm Bridge (build 77) ---------------- */');
const code = s.slice(start, s.indexOf('const NEW_VIEWS41', start));
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', checked: false, style: {}, textContent: '', classList: { toggle() {}, add() {}, remove() {} } });
const posts = [];
const win = {}; const ctx = { document: { getElementById: el, querySelectorAll: () => [], createElement: () => el('x' + Math.random()), body: { appendChild() {} } }, window: win, console, JSON, Promise, String, Number, Math, Date, encodeURIComponent, setTimeout: (f) => 0,
  esc: x => String(x == null ? '' : x), h: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), $: id => el(id), b2Api: async () => ({}), api41: async () => ({}),
  post41: async (u, b) => { posts.push([u, b]); return { ok: true }; }, toast41() {}, showToast() {}, confirm: () => true, prompt: () => 'checked with Shaun', signedInUser: { admin: true }, invContactsFor: () => [], invBridgeCard: () => '', inv78FromBridge: x => x, outboxReview() {}, authUrl: x => x, API_BASE: '' };
vm.createContext(ctx);
vm.runInContext(code + '\n;this.PB = PB; this.pbTimesheets = pbTimesheets; this.pb77 = window.pb77;', ctx);
const PB = ctx.PB;
PB.pl = [{ id: 'p1', candidate_name: 'Thomas', company: 'MSF', status: 'active', qual_days: '1,2,3,4,5', worker_email: 't@w.test' }];
PB.st = { auto_confirm_hour: 17 };
PB.ts = [{ id: 't1', placement_id: 'p1', week_start: '2026-12-21', std_hours: '22.5', ot_hours: '0', status: 'approved', cost: '500', net: '455', margin: '-45', sick_dates: '2026-12-21,2026-12-22', ssp_pay: '49.3', ssp_days: '2' },
         { id: 't2', placement_id: 'p1', week_start: '2026-12-28', std_hours: '37.5', ot_hours: '0', status: 'draft', cost: '758', net: '759', margin: '1' }];
const spell = { start: '2026-12-21', end: '2026-12-22', days: ['2026-12-21', '2026-12-22'], length: 2, timesheet_ids: ['t1'] };
PB.sc = { data: [], weeks: [{ timesheet_id: 't1', can_send: true, reason: '', spell, cert: null, worker_email: 't@w.test' }] };
let o = ctx.pbTimesheets();
ok(/pb77.scSend\('t1'\)">Send self-certify form/.test(o), 'send button on a sick week');
ok(!/scSend\('t2'\)/.test(o), 'no button on a week without sick days');
ok(/Self-certification: not sent yet/.test(o), 'not sent line');
const cert = st => ({ id: 'sc1', state: st, state_label: { draft: 'Waiting for you to review', sent: 'Sent', opened: 'Opened', completed: 'Completed', expired: 'Expired', cancelled: 'Cancelled' }[st], sent_to: 't@w.test', sent_at: '2026-12-21T09:00:00Z', expires_at: '2027-01-04T09:00:00Z', outbox_id: st === 'draft' ? 'ob1' : '' });
PB.sc.weeks[0] = { ...PB.sc.weeks[0], can_send: false, reason: 'A form has already been prepared or sent for this spell.', cert: cert('draft') };
o = ctx.pbTimesheets();
ok(/Email waiting in Emails to review/.test(o) && /pb77.review\('ob1'\)">Review and send form/.test(o) && /scCancel\('sc1'\)/.test(o) && !/scSend/.test(o), 'draft: review and cancel');
PB.sc.weeks[0].cert = cert('opened'); o = ctx.pbTimesheets();
ok(/>Opened</.test(o) && /link works until 04\/01\/2027/.test(o) && /scRemind\('t1'\)/.test(o), 'opened: remind and expiry');
PB.sc.weeks[0].cert = { ...cert('completed'), submitted_at: '2026-12-23T10:00:00Z', dates_differ: true, differ_text: 'They said Mon 21 Dec to Wed 23 Dec.', work_accident: true, summary: { first_day: '2026-12-21', last_day: '2026-12-23', reason: 'Cold, flu or a virus', signature: 'Thomas P' } };
o = ctx.pbTimesheets();
ok(/>Completed</.test(o) && /scPdf\('sc1'\)">View form/.test(o) && /Dates differ: They said/.test(o) && /Accident at work reported/.test(o), 'completed with alerts');
ok(/scChecked\('sc1', 'dates'\)/.test(o) && /scChecked\('sc1', 'accident'\)/.test(o) && /Send their copy/.test(o), 'checked buttons and copy');
ok(!/scCancel/.test(o), 'no cancel once completed');
PB.sc.weeks[0] = { ...PB.sc.weeks[0], cert: null, can_send: false, reason: 'Off sick for 9 days in a row, so a fit note from their doctor is needed instead.' };
o = ctx.pbTimesheets(); ok(/fit note from their doctor is needed/.test(o) && !/scSend/.test(o), 'over 7 days: no button, fit note line');
// actions
PB.sc.weeks[0] = { timesheet_id: 't1', can_send: true, spell, cert: null, worker_email: 't@w.test' };
await ctx.pb77.scSend('t1'); await new Promise(r => setImmediate(r));
ok(posts.some(p => p[0] === '/api/bridge/timesheets/t1/selfcert'), 'send posts');
await ctx.pb77.scCancel('sc1'); await new Promise(r => setImmediate(r));
ok(posts.some(p => p[0] === '/api/bridge/selfcerts/sc1/cancel'), 'cancel posts');
ctx.pb77.scChecked('sc1', 'dates'); await new Promise(r => setImmediate(r));
ok(posts.some(p => p[0] === '/api/bridge/selfcerts/sc1/checked' && p[1].what === 'dates' && p[1].note === 'checked with Shaun'), 'dates checked posts');
ok(!/—/.test(code.slice(code.indexOf('page build 95'))), 'no em dashes in the new page code');
console.log('page 95 checks passed: ' + n);
