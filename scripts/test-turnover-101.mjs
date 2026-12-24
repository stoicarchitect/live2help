// Build 101: turnover year to date on the KPI Overview, and one payer held under two names in Top payers. Run: node scripts/test-turnover-101.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { computeOwnerKpi } from '../kpi-owner.js';
import { topCounterparties } from '../bank.js';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const row = (id, date, counterparty, amount, x = {}) => ({ id, date, counterparty, amount, direction: 'IN', status: 'SETTLED', kind: 'client_payment', match_status: 'none', reference: '', cost_bucket: '', stripe_fee: '', ...x });
const rows = [
  row('1', '2026-03-10', 'VENESTA WASHROOM S', 10000), row('2', '2026-05-10', 'VENESTA WASHROOM S', 8350), row('3', '2026-07-10', 'Venesta', 6400),
  row('4', '2026-12-10', 'MULTISURFACE FABRI', 2176, { match_status: 'matched' }), row('5', '2026-06-01', 'D BROWN', 500, { kind: 'transfer' }), row('6', '2025-12-28', 'Venesta', 0.01, { status: 'DECLINED' }),
];
const inv = (number, amount, status) => ({ number, company: 'MSF', amount, status, date: '2026-12-05', dueDate: '2026-12-31', paymentDate: status === 'paid' ? '2026-12-10' : '' });
const base = { now: '2026-12-24T12:00:00Z', invoices: [inv('A1', 2176, 'paid'), inv('A2', 1592, 'pending')], candidates: [], roles: [], audit: [] };
const bank = { connected: true, mode: 'live', balance: { amount: 1000, at: '2026-12-24T09:00:00Z' }, rows, settings: {}, status: {} };
const k = computeOwnerKpi({ ...base, bank });
eq(k.money.turnoverYtd.total, 28518); eq(k.money.turnoverYtd.total, k.yearSummary.turnover, 'Overview equals Finance');
eq(k.money.turnoverYtd.paidIn, 26926); eq(k.money.turnoverYtd.parts.bankNoInvoice, 24750);
eq(k.money.invoiced.ytd.now, 3768, 'invoiced figure itself is unchanged'); eq(k.money.paid.ytd.now, 2176);
eq(k.bank.topPayers.map(p => [p.name, p.count, p.total]), [['Venesta', 3, 24750], ['MULTISURFACE FABRI', 1, 2176]]);
const off = computeOwnerKpi(base).money.turnoverYtd;
eq([off.total, off.paidIn, off.bankConnected], [3768, 2176, false]);
const more = computeOwnerKpi({ ...base, bank, vatManual: [{ id: 'm', date: '2026-02-01', amount: 100, client: 'X' }], otherSales: [{ date: '2026-08-01', amount: 50 }] }).money.turnoverYtd;
eq([more.total, more.paidIn], [28668, 27076]);
const names = (list, dir = 'IN') => topCounterparties(list.map((c, i) => row(String(i), '2026-06-01', c, 10, { direction: dir, kind: dir === 'IN' ? 'client_payment' : 'cost' })), dir, '2026-01-01').length;
eq(names(['National', 'National Grid', 'National Express']), 3, 'unclear short name is not joined');
eq(names(['Venesta', 'Venestaria Foods']), 2, 'whole words only'); eq(names(['Google', 'Google Ads'], 'OUT'), 2, 'payees are left alone');
for (const f of ['dashboard', 'dashboard-next']) {
  const page = fs.readFileSync(new URL(`../${f}/index.html`, import.meta.url), 'utf8');
  const src = page.slice(page.indexOf('function k101TurnoverTile'), page.indexOf('function k62Render(k){'));
  const ctx = { k62Money: x => '£' + Math.round(x).toLocaleString('en-GB'), k62Tile: (a, b, o) => [a, b, o.sub].join('|') };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  eq(ctx.k101TurnoverTile(k.money), 'Turnover year to date|£28,518|Paid in: £26,926. Made up of 2 workspace invoices £3,768, bank payments with no workspace invoice £24,750');
  eq(ctx.k101TurnoverTile({ ...k.money, turnoverYtd: undefined }).split('|')[0], 'Invoiced year to date');
  let i = 0; for (const m of page.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) if (!/json|module/.test(m[1])) { new vm.Script(m[2]); i++; }
  assert.ok(i > 0); n++;
}
console.log(n + ' checks passed');
