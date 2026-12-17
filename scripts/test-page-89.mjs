// Build 89 page test: Lead Generation > Spec Outreach, run in a sandbox with stubbed calls.
//   node scripts/test-page-89.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const start = s.indexOf('/* ---------------- Page build 89: Lead Generation > Spec Outreach');
const code = s.slice(start, s.indexOf('/* ---------------- Page build 82: Marketing > Client Gifts', start));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
ok(start > 0 && code.length > 1000, 'block found');
ok(/tabs:\['roleFinder','companyFinder','specOutreach','competitors'\]/.test(s), 'tab under Lead Generation');
ok(/specOutreach:'Spec Outreach'/.test(s) && /'permBridge','specOutreach'\]/.test(s) && /if\(tab === 'specOutreach'\) so89Load\(\)/.test(s), 'label, view and loader wired');
ok(/function lpx89Target/.test(s) && /lpxTarget/.test(s) && /patch\.target_role = b2Val\('lpxTarget'\)/.test(s), 'target role on the lead card and panel');
ok(/j\.spec \? '<div style="padding:6px 0;/.test(s) && /switchTab\(\\'specOutreach\\'\)/.test(s), 'approvals pop-up');
ok(/Spec emails sent this month/.test(s) && /Roles won/.test(s), 'KPI tiles');
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', checked: false, style: {}, textContent: '', disabled: false, classList: { toggle() {}, contains: () => true }, appendChild() {} });
const posted = [], toasts = [], switched = [], modals = [], downloads = [];
const row = (o) => ({ id: 'so-1', lead_id: 'lp-1', company: 'Acme <Ltd>', contact_name: 'Jo Bloggs', contact_email: 'jo@acme.test', owner: 'ella', role: 'Buyer', role_from: 'cv', subject: 'Screened Buyers available now', text: 'Hi Jo,\n\nWe have screened Buyers available now', stage: 'Queued', step: '0', due: 1,
  candidates: [{ alias: 'Candidate A', name: 'Sam Lee', poolId: 'p1', score: 82, reason: 'Strong SAP buyer' }, { alias: 'Candidate B', name: 'Ann Fox', poolId: 'p2', score: 70, reason: '' }], ...o });
const data = {
  today: '2026-12-21', canSend: true, canRun: true, preview: false, sendHours: [8, 18], cap: 5, divesCap: 5, divesUsed: 2, gapDays: 60, minScore: 60,
  stats: { queued: 1, sentToday: 0, sentMonth: 3, sentTotal: 4, active: 2, replies: 2, repliesMonth: 1, meetings: 1, won: 1 },
  queue: [row({}), row({ id: 'so-2', company: 'Bolt Co', stage: 'Active', step: '1', due: 2 })],
  sent: [row({ id: 'so-3', stage: 'Interested', outcome: 'won', sent_at: '2026-12-02T09:00:00Z', step: '1' }), row({ id: 'so-4', stage: 'Not interested', sent_at: '2026-12-03T09:00:00Z', step: '2' })],
  noMatch: [{ id: 'so-nm-lp-9', company: 'Nobody Ltd', role: 'Welder', queued_at: '2026-12-20', note: 'No one in the talent pool scored 60' }],
  needsContact: [{ id: 'lp-5', company: 'Held Co', source: 'Candidate employer', hold: 'yes', hold_reason: 'Held - candidate in process', target_role: 'Planner', target_role_from: 'applied', email: '', dived_at: '' },
    { id: 'lp-6', company: 'Dived Co', source: 'Referee company', target_role: '', email: 'x@dived.test', email_status: 'guess', dived_at: '2026-12-18', dived_recently: true }],
  ready: 3, waiting: [{ id: 'lp-7', company: 'Wait Co', source: 'Candidate employer', target_role: 'Fitter', target_role_from: 'cv', contact_name: '', email: '', why: 'No contact email yet' }],
  running: false, last: { stopped: 'Anthropic spending limit reached' }, backfill: { done: false, missing: 4 },
};
const ctx = {
  document: { getElementById: el, querySelectorAll: () => [] }, esc: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  switchTab: t => switched.push(t), b2Api: async (u) => (u.includes('/cv?') ? { fileName: 'Candidate A Anonymised CV Buyer.docx', base64: 'AAAA' } : JSON.parse(JSON.stringify(data))),
  b2Post: async (u, b) => { posted.push([u, b]); if (u.endsWith('/send')) return { ok: true, sent: 2, skipped: 0, failed: 0, notes: [], errors: [] }; return { ok: true }; },
  b2Val: id => el(id).value, showToast: m => toasts.push(m), mk57Css() {}, gbModal: h => modals.push(h), gbClose() {}, subDownloadBase64: (f, b) => downloads.push(f), rfxFmt: d => d,
  mk57Table: (heads, rows, empty) => rows.length ? '<table>' + heads.join('|') + rows.map(r => '<tr>' + r.join('|') + '</tr>').join('') + '</table>' : '<empty>' + empty + '</empty>',
  confirm: () => true, prompt: () => 'Not now', setTimeout: () => 0, clearTimeout() {}, LPX: { list: [] }, lpxLoad: async () => {}, lpxOpen: id => switched.push('open:' + id),
  console, JSON, Promise, String, encodeURIComponent,
};
vm.createContext(ctx);
vm.runInContext(code + '\n;this.so89Load = so89Load; this.so89Tab = so89Tab; this.so89Send = so89Send; this.so89Out = so89Out; this.so89Dive = so89Dive; this.so89Cv = so89Cv; this.so89Edit = so89Edit; this.so89EditGo = so89EditGo; this.so89Dismiss = so89Dismiss; this.so89OpenLead = so89OpenLead; this.so89Run = so89Run; this.so89Tick = so89Tick; this.SO = SO;', ctx);
await ctx.so89Load();
let body = els.so89Body.innerHTML;
ok(/2 waiting for approval/.test(body) && /1 new, 1 follow-up/.test(body), 'queue tile: ' + body.slice(0, 300));
ok(/3 sent this month/.test(body) && /1 role won/.test(body) && /2 of 5 automatic deep dives today/.test(body), 'tiles');
ok(/stopped early: Anthropic spending limit reached/.test(body), 'spend limit note');
ok(/being read again/.test(body), 'backfill note');
ok(/Acme &lt;Ltd&gt;/.test(body) && /Candidate A<\/b> = Sam Lee/.test(body) && /From ella/.test(body), 'queue row escaped, with real names for the approver');
ok(/First email, profiles attached/.test(body) && /Follow-up \(day 4\)/.test(body) && /Short follow up, no attachments/.test(body), 'steps');
ok(/Approve and send the ticked emails/.test(els.so89Add.innerHTML) && /Build today/.test(els.so89Add.innerHTML), 'buttons for Daniel Brown');
ctx.so89Tick('so-2', false);
await ctx.so89Send({ disabled: false, textContent: '' });
const sendCall = posted.find(p => p[0] === '/api/spec-outreach/send');
ok(sendCall && sendCall[1].items.length === 1 && sendCall[1].items[0].id === 'so-1', 'only the ticked email is sent');
ok(/2 sent/.test(toasts.pop()), 'result toast');
ctx.so89Edit('so-1');
ok(/Screened Buyers available now/.test(modals.pop()), 'edit opens the email');
el('so89ES').value = 'New subject'; el('so89ET').value = 'New text';
await ctx.so89EditGo('so-1', { disabled: false });
ok(posted.some(p => p[0] === '/api/spec-outreach/so-1/save' && p[1].subject === 'New subject'), 'edit saved on the server');
await ctx.so89Cv('so-1', 'p1');
ok(downloads[0] === 'Candidate A Anonymised CV Buyer.docx', 'profile downloads');
ctx.so89Tab('sent'); body = els.so89Body.innerHTML;
ok(/Role won/.test(body) && /Nobody Ltd/.test(body) && /No match yet/.test(body), 'sent tab with outcome and no match list');
ok((body.match(/so89Out\(/g) || []).length === 4, 'outcome buttons only on rows that can still change');
await ctx.so89Out('so-3', 'meeting');
ok(posted.some(p => p[0] === '/api/spec-outreach/so-3/outcome' && p[1].outcome === 'meeting'), 'outcome recorded');
ctx.so89Tab('contacts'); body = els.so89Body.innerHTML;
ok(/Held Co/.test(body) && /Held - candidate in process/.test(body) && /guessed: check it/.test(body) && /Open the lead and Use this contact/.test(body), 'needs a contact list');
ok(/role applied for/.test(body) && /No target role yet/.test(body), 'target role shown');
await ctx.so89Dive('lp-5', { disabled: false, textContent: '' });
ok(posted.some(p => p[0] === '/api/lead-pipeline/lp-5/deep-dive'), 'deep dive from the list');
await ctx.so89OpenLead('lp-6');
ok(switched.includes('leadPipeline') && switched.includes('open:lp-6'), 'open lead');
ctx.so89Tab('leads'); body = els.so89Body.innerHTML;
ok(/3 leads are ready/.test(body) && /Wait Co/.test(body) && /No contact email yet/.test(body), 'leads waiting and why');
ctx.so89Tab('how'); body = els.so89Body.innerHTML;
ok(/We have screened \[role\]s available now/.test(body) && /never mentions the source candidate/.test(body), 'how it works');
await ctx.so89Dismiss('so-1', false);
ok(posted.some(p => p[0] === '/api/spec-outreach/so-1/dismiss' && p[1].reason === 'Not now'), 'dismiss');
await ctx.so89Run({ disabled: false, textContent: '' });
ok(posted.some(p => p[0] === '/api/spec-outreach/run'), 'run now');
// someone other than Daniel Brown sees the queue but cannot send
data.canSend = false; data.canRun = false;
ctx.SO.tab = 'queue'; await ctx.so89Load(true);
ok(/Waiting for Daniel Brown to approve/.test(els.so89Add.innerHTML) && !/Approve and send/.test(els.so89Add.innerHTML), 'only Daniel Brown approves');
console.log(`page 89: ${n} checks passed`);
