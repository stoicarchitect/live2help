// Build 83 page test: the payment in drop down shows Transfer once saved, and Your own accounts lists remembered payers.
//   node scripts/test-page-83.mjs [page]   (default: the preview page)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const a = s.indexOf('async function k63LoadTx('), b = s.indexOf('async function k63Tag(');
const c = s.indexOf('/* build 83: your own accounts.'), d = s.indexOf('async function k63Poll(');
ok(a > 0 && b > a && c > 0 && d > c, 'bank item and own account functions found');

const hosts = {};
const el = id => (hosts[id] = hosts[id] || { innerHTML: '', id });
let txRows = [], own = [], posted = [];
const ctx = {
  K63: { rules: [], txView: 'latest' }, console, String, encodeURIComponent,
  document: { getElementById: el },
  esc: x => String(x == null ? '' : x).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
  k63Day: x => x, k63Gbp: x => '£' + x, k63BucketOptions: () => '', k63RoleOptions: () => '',
  k62Table: (head, rows, empty) => '<table>' + (rows.length ? rows.join('') : empty) + '</table>',
  b2Api: async p => p.startsWith('/api/bank/transactions') ? { data: txRows } : p === '/api/bank/own-payers' ? { data: own } : { data: [] },
  b2Post: async (p, body) => { posted.push([p, body]); return { ok: true }; },
  showToast: () => {}, k62Load: () => {},
};
vm.createContext(ctx); vm.runInContext(s.slice(a, b) + '\n' + s.slice(c, d), ctx);

const row = kind => ({ id: 'x-' + kind, direction: 'IN', kind, amount: '100', counterparty: 'MR D BROWN', reference: 'TOP UP', date: '2026-12-01', match_status: '' });
const selected = html => (html.match(/<option value="(\w+)" selected>/) || [])[1];
el('k63Tx');
for (const kind of ['client_payment', 'refund', 'transfer']) {
  txRows = [row(kind)];
  await ctx.k63LoadTx();
  ok(selected(hosts.k63Tx.innerHTML) === kind, kind + ' shows as the selected choice after a reload, got ' + selected(hosts.k63Tx.innerHTML));
}
ok((hosts.k63Tx.innerHTML.match(/ selected>/g) || []).length === 1, 'only one choice is selected');

el('k63Own');
own = [];
await ctx.k63LoadOwn();
ok(/None yet/.test(hosts.k63Own.innerHTML), 'empty list explains how payers get added');
own = ["MR D BROWN", "O'NEIL SAVINGS"];
await ctx.k63LoadOwn();
ok(/MR D BROWN/.test(hosts.k63Own.innerHTML) && /Remove/.test(hosts.k63Own.innerHTML), 'remembered payer listed with Remove');
ok(hosts.k63Own.innerHTML.includes('data-name="O&#39;NEIL SAVINGS" onclick="k63RemoveOwn(this.dataset.name)"'), 'the name goes in a data attribute, so an apostrophe cannot break the Remove button');
await ctx.k63RemoveOwn('MR D BROWN');
ok(posted.some(([p, body]) => p === '/api/bank/own-payers/remove' && body.name === 'MR D BROWN'), 'Remove posts the name');
ok(!/—/.test(s.slice(c, d)), 'no em dash in build 83 page code');
console.log(`test-page-83: ${n} checks passed`);
