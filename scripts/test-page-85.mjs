// Build 85 page test: Library > Sales and client documents, run in a sandbox with stubbed calls.
//   node scripts/test-page-85.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const code = s.slice(s.indexOf('const LIB85 = {'), s.indexOf('/* ================= build 42 ================= */'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const els = {}; const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', style: {}, textContent: '', classList: { add() {}, remove() {} } });
const posted = [], toasts = [], reviewed = [];
const handlers = {};
const docs = [
  { id: 'lib-prospectus', name: 'Live 2 Help Recruitment Prospectus', group_name: 'Client documents', description: 'No prices', audience: 'everyone', source: 'drive', ext: 'pdf', version: '1', updated_at: '2026-10-23', public_url: 'https://careers.live2helprecruitment.co.uk/prospectus/', versions: [] },
  { id: 'sys-terms', name: 'Terms of Engagement', group_name: 'Client documents', description: 'Fees', audience: 'owner', source: 'system', ext: 'pdf', version: '2.1 - December 2026', versions: [] },
  { id: 'lib-old', name: 'Old <Brochure>', group_name: 'Templates', description: '', audience: 'everyone', source: 'drive', ext: 'docx', version: '3', versions: [{ version: '2', updated_at: '2026-11-01' }, { version: '1', updated_at: '2026-09-01' }] },
];
function run(admin) {
  const ctx = {
    $: el, h: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    isAdmin41: () => admin, fmt41: d => d, toast41: m => toasts.push(m), me41: () => ({ key: admin ? 'dan' : 'ella', name: admin ? 'Daniel Brown' : 'Ella' }),
    api41: async () => ({ data: admin ? docs : docs.filter(d => d.audience === 'everyone').map(d => ({ ...d, versions: [] })), groups: ['Client documents', 'Candidate documents', 'Templates', 'Brand'], canManage: admin }),
    post41: async (u, b) => { posted.push([u, b]); return { ok: true, outbox_id: 'ob-1' }; }, outboxReview: id => reviewed.push(id), obxLoad() {},
    BMS: { tab: 'sales' }, document: { addEventListener: (k, f) => { (handlers[k] = handlers[k] || []).push(f); } }, console, Date, JSON, Promise, String, URL, fetch: async () => ({}), API_BASE: '',
  };
  vm.createContext(ctx); vm.runInContext(code + '\n;this.lib85Load = lib85Load; this.lib85MailForm = lib85MailForm; this.lib85EditForm = lib85EditForm; this.LIB85 = LIB85;', ctx);
  return ctx;
}
let c = run(true);
await c.lib85Load();
let html = els.lib41Pane.innerHTML;
ok(/Owner only/.test(html) && /Terms of Engagement/.test(html) && /Always current|v2\.1/.test(html), 'Dan sees owner documents marked');
ok(/data-lib85edit="lib-prospectus"/.test(html) && !/data-lib85edit="sys-terms"/.test(html), 'only Drive documents can be edited');
ok(/Earlier versions \(2\)/.test(html) && /Download as PDF/.test(html), 'old versions and PDF for Word');
ok(/Old &lt;Brochure&gt;/.test(html) && !/Old <Brochure>/.test(html), 'names are escaped');
ok(/Copy web link/.test(html) && /\+ Add document/.test(els.lib41Admin.innerHTML), 'web link and add button');
ok(/Candidate documents/.test(html), 'empty groups show for Dan so he can fill them');
c.lib85MailForm('lib-prospectus');
ok(/Please find attached our Live 2 Help Recruitment Prospectus/.test(els['lib85f-lib-prospectus'].innerHTML) && /Daniel/.test(els['lib85f-lib-prospectus'].innerHTML), 'email form filled');
const form = { closest: sel => sel === '[data-lib85mailf]' ? { dataset: { lib85mailf: 'lib-prospectus' } } : null, querySelector: () => ({ disabled: false }), to: { value: 'a@b.test' }, company: { value: 'B' }, subject: { value: 'S' }, text: { value: 'T' } };
for (const f of handlers.submit) await f({ target: form, preventDefault() {} });
ok(posted[0][0] === '/api/library/files/lib-prospectus/email' && posted[0][1].to === 'a@b.test' && reviewed[0] === 'ob-1', 'goes to review');
c = run(false);
await c.lib85Load();
html = els.lib41Pane.innerHTML;
ok(!/Terms of Engagement/.test(html) && !/Owner only/.test(html) && /Prospectus/.test(html), 'Ella does not see priced documents');
ok(!/data-lib85edit/.test(html) && !/Earlier versions/.test(html) && els.lib41Admin.innerHTML === '', 'Ella cannot change anything');
ok(!/Candidate documents/.test(html), 'empty groups hidden for Ella');
console.log('page 85 test passed:', n, 'checks');
