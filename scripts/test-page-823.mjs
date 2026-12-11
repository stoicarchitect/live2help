// Build 82.3 page test: bulk submission (one role, several candidates, one email), run in a sandbox with stubbed calls.
//   node scripts/test-page-823.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const code = s.slice(s.indexOf('let SUBS = [];'), s.indexOf('/* ---------- hooks into the existing dashboard'));
const bulk = s.slice(s.indexOf('var BULK = {on:false'), s.indexOf('function bkOverlay('));
const els = {}; const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', style: {}, textContent: '', classList: { add() {}, remove() {}, toggle() {} }, insertAdjacentHTML(p, h) { this.innerHTML = h + this.innerHTML; } });
const toasts = []; const posted = [];
const role = 'Bench Joiner', co = 'MSF';
const cands = [
  { id: 'a', name: 'Adam Smith', stage: 'ready_to_submit' }, { id: 'b', name: 'Bella Jones', stage: 'ready_to_submit' },
  { id: 'c', name: 'Carl Brown', stage: 'ready_to_submit' }, { id: 'd', name: 'Dee Gray', stage: 'ready_to_submit' }, { id: 'e', name: 'Eve Long', stage: 'applied' },
];
const ctx = {
  document: { getElementById: el, querySelectorAll: () => [], body: { classList: { toggle() {} } } },
  esc: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  showToast: m => toasts.push(m), console, Date, Math, JSON, Promise, Object, Array, String,
  DATA: { [co]: { [role]: cands }, Other: { Fitter: [{ id: 'z', name: 'Zed Q', stage: 'ready_to_submit' }] } },
  boardScope: { all: false }, currentCompany: co, currentRole: role, signedInUser: { key: 'dan' }, OPS: { roles: [] },
  B2: { templates: [] }, tplMerge: (t, v) => ({ text: t.replace(/\{\{(\w+)\}\}/g, (m, k) => v[k] == null ? '' : v[k]) }),
  senderProfile: () => ({ name: 'Daniel Brown', email: 'd@x', phone: '1', signature: 'Daniel' }),
  resolveClientContact: () => ({ name: 'Shaun Hill', email: 'shaun@msf.test' }), clientContactsFor: () => [{ contactName: 'Shaun Hill', email: 'shaun@msf.test' }],
  b2Same: (a, b) => String(a).toLowerCase() === String(b).toLowerCase(), logActivity() {}, renderBoard() {}, b2List: x => x,
  b2Api: async u => {
    if (u === '/api/templates') return [];
    const id = decodeURIComponent(u.split('/').pop()); const r = ctx.SUBS.find(x => x.id === id);
    return { data: { ...r, submission_json: JSON.stringify({ email_summary: 'Strong joiner for ' + id }), cv_json: JSON.stringify({ sections: [] }) } };
  },
  b2Post: async (u, body) => { posted.push([u, body]); const r = ctx.SUBS.find(x => x.id === body.id) || {}; return { data: { ...r, ...body } }; },
  bulkFinish() {}, closeModal() {}, findCandidate: id => cands.find(c => c.id === id), confirm: () => true,
};
ctx.window = ctx;
vm.createContext(ctx); vm.runInContext(code + '\n;' + bulk + '\n;this.SUB = SUB; this.setSubs = v => { SUBS = v; }; this.getSubs = () => SUBS;', ctx);
Object.defineProperty(ctx, 'SUBS', { get: () => ctx.getSubs() });
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const rec = (c, status) => ({ id: 'sd-' + c.id, candidate_name: c.name, role, company: co, status, approved_at: status === 'draft' ? '' : '2026-12-11' });
ctx.setSubs([rec(cands[0], 'approved'), rec(cands[1], 'approved'), rec(cands[2], 'draft')]);
const SUB = ctx.SUB;

// button is always visible with counts
ctx.subUpdateSendButton();
ok(els.subSendBtn.style.display === 'inline-block', 'button shown');
ok(els.subSendBtn.textContent === 'Bulk submission (2 ready, 1 to review, 1 no draft)', 'counts: ' + els.subSendBtn.textContent);
ctx.boardScope = { all: true }; vm.runInContext('boardScope = {all:true}', ctx); ctx.subUpdateSendButton();
ok(els.subSendBtn.textContent === 'Bulk submission (5 in Ready to Submit)', 'all view: ' + els.subSendBtn.textContent);

// all view opens the role chooser, choosing a role opens the list
ctx.subOpenSendForCurrentRole();
ok(SUB.view === 'rolepick' && /Bench Joiner/.test(els.subBody.innerHTML) && /Fitter/.test(els.subBody.innerHTML), 'role chooser lists roles');
const i = SUB.rolesList.findIndex(x => x.role === role); ctx.subRolePickGo(i);
ok(SUB.view === 'pick', 'list opened');
let h = els.subBody.innerHTML;
ok(/Adam S/.test(h) && /Dee G/.test(h) && !/Eve L/.test(h), 'only Ready to Submit people listed');
ok(/Review<\/button>/.test(h) && /Generate<\/button>/.test(h), 'review and generate buttons');
ok(/Continue to the email \(2\)/.test(h), 'approved ones ticked by default');

// untick one, continue: one email with only the ticked people
ctx.subPickTick('b', false);
ok(/Continue to the email \(1\)/.test(els.subBody.innerHTML), 'untick');
ctx.subPickTick('b', true);
await ctx.subPickContinue();
ok(SUB.view === 'email', 'email screen');
let chosen = ctx.subChosen().map(x => x.c.id);
assert.deepStrictEqual(chosen, ['a', 'b']); n++;
ok(/Adam S and Bella J|Adam S, Bella J|Adam S & Bella J/.test(SUB.subject) || (/Adam S/.test(SUB.subject) && /Bella J/.test(SUB.subject)), 'both in subject: ' + SUB.subject);
ok(/Strong joiner for sd-a/.test(SUB.body) && /Strong joiner for sd-b/.test(SUB.body), 'a summary per candidate');
ok(SUB.to === 'shaun@msf.test', 'contact filled');
ok(/Add others and send together/.test(els.subBody.innerHTML), 'add others link');

// back to the list keeps the contact, review a draft from the list, approve returns to the list ticked
SUB.to = 'other@msf.test'; el('subTo').value = 'other@msf.test'; el('subSubject').value = SUB.subject; el('subEmailBody').value = SUB.body;
await ctx.subBackToPick();
ok(SUB.view === 'pick', 'back to list');
ctx.subPickOpen('c');
await new Promise(r => setTimeout(r, 0));
ok(SUB.view === 'review' && SUB.returnToPick, 'review opened from list');
ok(/Back to the bulk submission list/.test(els.subBody.innerHTML), 'back link on review');
vm.runInContext('subCollect = function(){}', ctx);
await ctx.subApprove();
ok(SUB.view === 'pick', 'approve returns to the list');
ok(/Continue to the email \(3\)/.test(els.subBody.innerHTML), 'approved draft now ticked');
await ctx.subPickContinue();
assert.deepStrictEqual(ctx.subChosen().map(x => x.c.id), ['a', 'b', 'c']); n++;
ok(SUB.to === 'other@msf.test', 'contact kept after going back');

// single approve from a card still sends only that candidate by default, others can be added
ctx.setSubs([rec(cands[0], 'approved'), rec(cands[1], 'approved')]);
Object.assign(SUB, { ctx: { company: co, role, id: 'b', name: 'Bella Jones' }, pickKey: '' });
await ctx.subOpenEmail(['b']);
assert.deepStrictEqual(ctx.subChosen().map(x => x.c.id), ['b']); n++;

// card button opens the list with that candidate ticked
vm.runInContext("boardScope = {all:false}; openCandidateId = 'a'", ctx);
ctx.subBulkFromCard();
ok(SUB.view === 'pick' && SUB.pickSel.a, 'card button');

// Select mode: one role only
vm.runInContext("BULK.sel = {}; BULK.sel['MSF||Bench Joiner||a'] = 1; BULK.sel['Other||Fitter||z'] = 1;", ctx);
toasts.length = 0; ctx.bulkSubmitOpen();
ok(/one role only/.test(toasts[0] || ''), 'mixed roles refused');
vm.runInContext("BULK.sel = {}; BULK.sel['MSF||Bench Joiner||b'] = 1; BULK.sel['MSF||Bench Joiner||d'] = 1; BULK.sel['MSF||Bench Joiner||e'] = 1;", ctx);
toasts.length = 0; ctx.bulkSubmitOpen();
ok(SUB.view === 'pick' && SUB.pickSel.b && SUB.pickSel.d && !SUB.pickSel.a, 'select mode opens the list with the picked people');
ok(/1 not in Ready to Submit left out/.test(toasts[0] || ''), 'non ready left out');
ok(/ticked once approved/.test(els.subBody.innerHTML), 'no-draft pick is remembered');
console.log('build 82.3 page test: ' + n + ' checks passed');
