// Build 84 test: the VAT threshold watch counts bank payments with no invoice in the workspace and income added by hand, never twice.
//   node scripts/test-vat-84.mjs
import assert from 'assert';
import { computeOwnerKpi, vatExtraIncome } from '../kpi-owner.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

const now = new Date('2026-12-15T10:00:00Z');
const row = (id, date, amount, extra = {}) => ({ id, date, direction: 'IN', amount: String(amount), counterparty: 'VENESTA LTD', kind: 'client_payment', status: 'SETTLED', match_status: '', ...extra });
const bank = {
  connected: true, balance: { amount: 10000, at: now.toISOString() }, settings: {}, status: {},
  rows: [
    row('b1', '2026-03-10', 6000),                                            // Venesta, before the dashboard: counted
    row('b2', '2026-05-20', 4500),                                            // counted
    row('b3', '2026-11-20', 3872.7, { match_status: 'matched' }),             // paid an invoice in the workspace: not counted again
    row('b4', '2026-11-25', 500, { match_status: 'confirm' }),                // waiting in Confirm match: not counted yet
    row('b5', '2026-11-26', 2000, { kind: 'transfer', counterparty: 'MR D BROWN' }), // own transfer: never counted
    row('b6', '2026-11-27', 120, { kind: 'refund' }),                         // refund of a cost: never counted
    row('b7', '2026-11-28', 900, { kind: 'stripe_payout' }),                  // Stripe payout: Talent Suite is counted from orders instead
    row('b8', '2026-12-01', 800, { status: 'PENDING' }),                      // not settled: not counted
    row('b9', '2026-12-02', 250, { match_status: 'ignored' }),                // Not an invoice payment: still client income, counted
    row('b10', '2025-11-01', 999),                                            // older than 12 months: not counted
    { id: 'o1', date: '2025-10-20', direction: 'OUT', amount: '10', counterparty: 'STARLING', kind: 'cost', status: 'SETTLED' },
  ],
};
const manual = [
  { id: 'v1', date: '2026-01-15', client: 'Venesta Ltd', amount: '3000', note: 'paid before the bank history' },
  { id: 'v2', date: '2025-06-01', client: 'Old Client', amount: '700' },     // older than 12 months: listed but not counted
];

const x = vatExtraIncome(bank, manual);
eq(x.bank.map(i => i.amount).sort((a, b) => a - b), [250, 999, 4500, 6000], 'only unmatched settled client payments in');
eq(x.bankFrom.toISOString().slice(0, 10), '2025-10-20', 'bank history starts at the first settled item');
eq(vatExtraIncome({ connected: false, rows: bank.rows }, []).bank.length, 0, 'nothing from the bank when it is not connected');

const invoices = [{ number: 'RS241126', date: '2026-11-18', company: 'Multi-surface Fabrications Ltd', amount: 3872.7, status: 'paid', paymentDate: '2026-11-20' }];
const otherSales = [{ date: '2026-10-01', amount: '25', kind: 'Talent Suite order' }];
const k = computeOwnerKpi({ invoices, otherSales, bank, vatManual: manual, now, settings: {} });
const v = k.vat;
eq(v.invoices, 3872.7, 'invoice counted once, at its net amount');
eq(v.bankNotInvoiced, 10750, 'bank payments with no invoice: 6000 + 4500 + 250');
eq(v.manualIncome, 3000, 'income added by hand inside the 12 months');
eq(v.otherSales, 25, 'Talent Suite unchanged');
eq(v.turnover12m, 3872.7 + 10750 + 3000 + 25, 'turnover is the sum of all four, nothing twice');
ok(v.bankCoversYear === true, 'bank history from Oct 2025 covers the 12 months');
eq(v.manualItems.find(i => i.id === 'v2').counted, false, 'old manual entry shown as not counted');
eq(v.bankItems.length, 3, 'three bank items listed for the panel');
const monthSum = Math.round(v.monthly.reduce((a, m) => a + m.amount, 0) * 100) / 100;
eq(monthSum, v.turnover12m, 'month by month bars add up to the turnover');
eq(v.monthly.find(m => m.month === '2026-03').amount, 6000, 'March shows the early Venesta payment');

// a short bank history is flagged
const short = { ...bank, rows: bank.rows.filter(r => r.date >= '2026-06-01') };
const k2 = computeOwnerKpi({ invoices, otherSales, bank: short, vatManual: [], now, settings: {} });
ok(k2.vat.bankCoversYear === false && k2.vat.bankFrom > k2.vat.periodFrom, 'history that starts inside the 12 months is flagged: ' + k2.vat.bankFrom);
// no bank, no manual: same as before build 84
const k3 = computeOwnerKpi({ invoices, otherSales, now, settings: {} });
eq(k3.vat.turnover12m, 3872.7 + 25, 'without the bank or manual income the figure is as before');
ok(!/—/.test(v.note), 'no em dash in the note');
// this year at a glance (top of Finance)
const yb = { ...bank, rows: bank.rows.concat([
  { id: 'c1', date: '2026-06-01', direction: 'OUT', amount: '1200', counterparty: 'INDEED', kind: 'cost', cost_bucket: 'Advertising', status: 'SETTLED' },
  { id: 'c2', date: '2026-07-01', direction: 'OUT', amount: '3000', counterparty: 'D BROWN', kind: 'cost', cost_bucket: 'Director payments', status: 'SETTLED' },
  { id: 'c3', date: '2026-08-01', direction: 'OUT', amount: '500', counterparty: 'MY TSB', kind: 'transfer', status: 'SETTLED' },
  { id: 'c4', date: '2025-12-20', direction: 'OUT', amount: '80', counterparty: 'GOOGLE', kind: 'cost', cost_bucket: 'Software', status: 'SETTLED' },
]) };
const y = computeOwnerKpi({ invoices, otherSales, bank: yb, vatManual: manual, now, settings: {} }).yearSummary;
eq(y.from, '2026-01-01', 'calendar year to date');
eq(y.turnoverParts, { invoices: 3872.7, bankNoInvoice: 10750, manual: 3000, talentSuite: 25 }, 'turnover parts this year');
eq(y.turnover, 17647.7, 'turnover leaves out the 2000 personal transfer and last year items');
eq(y.transfersIn, 2000, 'personal transfers in shown on their own');
eq(y.spending, 1080, 'spending: 1200 Indeed less 120 refund; director payments, own transfers out and last year left out');
eq(y.directorPayments, 3000, 'director payments shown separately');
eq(y.made, 16567.7, 'made less spent');
ok(computeOwnerKpi({ invoices, otherSales, now, settings: {} }).yearSummary.bankConnected === false, 'no bank flagged');

// the page draws both panels without errors
import fs from 'fs'; import vm from 'vm';
const pg = fs.readFileSync(new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const pa = pg.indexOf('/* build 84: this year at a glance'), pb = pg.indexOf('/* build 83: your own accounts.');
ok(pa > 0 && pb > pa, 'build 84 page functions found');
const ctx = { esc: t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])), ukDate: d => String(d), k62Money: n => n == null ? '-' : '£' + Math.round(n), k62Tile: (l, v2, o) => '<tile>' + l + ' ' + v2 + ' ' + ((o || {}).sub || '') + '</tile>', k62Table: (h, r, e) => '<table>' + (r.length ? r.join('') : e) + '</table>' };
vm.createContext(ctx); vm.runInContext(pg.slice(pa, pb), ctx);
const glance = ctx.k84YearGlance({ yearSummary: y });
ok(/Turnover £17648/.test(glance) && /Personal transfers in £2000/.test(glance) && /Spending £1080/.test(glance) && /Made less spent £16568/.test(glance), 'four tiles drawn: ' + glance.slice(0, 300));
const panel = ctx.k84VatIncome(v);
ok(/covers the whole 12 months/.test(panel) && /VENESTA LTD/.test(panel) && /Venesta Ltd/.test(panel) && /Older than 12 months, not counted/.test(panel), 'VAT income panel lists bank and manual income');
ok(/only goes back to/.test(ctx.k84VatIncome(k2.vat)), 'short history warning shown');
ok(!/—/.test(pg.slice(pa, pb)), 'no em dash in build 84 page code');
console.log(`test-vat-84: ${n} checks passed`);
