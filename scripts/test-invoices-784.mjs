// Build 78.4: credited invoices earn no commission and are left out of the money; weekly Perm Bridge invoices are counted
// as their own service line, and what the Perm Bridge workers cost comes off profit. Run with: node scripts/test-invoices-784.mjs
import assert from 'node:assert/strict';
import { computeOwnerKpi } from '../kpi-owner.js';
import { salesByLine, historicalRatios, SERVICE_LINES } from '../targets.js';
import { payrollPack } from '../payroll.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const now = new Date('2026-12-07T12:00:00Z');
const inv = (number, date, amount, status, extra = {}) => ({ number, date, dueDate: '', company: 'MSF', role: 'Polisher', candidateName: 'Thomas', amount, status, paymentDate: '', consultant: 'Ella', commissionAmount: 0, commissionPaidDate: '', ...extra });

// a credited fee invoice that still had commission on it, a paid fee invoice, and two weekly Perm Bridge invoices
const invoices = [
  inv('L2H-2026-010', '2026-11-20', 5000, 'void', { commissionAmount: 750 }),
  inv('L2H-2026-011', '2026-11-25', 4000, 'paid', { paymentDate: '2026-11-30', commissionAmount: 600 }),
  inv('L2H-2026-012', '2026-12-01', 871.5, 'sent', { consultant: '', serviceLine: 'bridge', source: 'bridge', amountDue: 871.5 }),
  inv('L2H-2026-013', '2026-12-02', 871.5, 'void', { consultant: '', serviceLine: 'bridge', source: 'bridge' }),
];
const employees = [{ name: 'Ella Pietrzak', role: 'Consultant', salary: '0', pensionPct: '0', startDate: '2026-01-01', endDate: '', pensionOnComm: false, commissionPct: 15 }];
const base = { now, invoices, candidates: [], roles: [], audit: [], activity: [], comms: [], interviews: [], placements: [], employees, adSpend: [], fin: { manualAd: 0, overheads: 0 }, kpiTargets: [], clientFirstSeen: [], otherSales: [], settings: {}, snapshots: {} };

const k0 = computeOwnerKpi(base);
const k1 = computeOwnerKpi({ ...base, bridgeCosts: [{ date: '2026-11-30', amount: 758.88 }, { date: '2025-11-30', amount: 999 }] });
ok(Math.abs(k1.cost.bridgeWorkerCostYtd - 758.88) < 0.001, 'Perm Bridge worker cost this year: ' + k1.cost.bridgeWorkerCostYtd);
ok(Math.abs((k0.cost.profitYtd - k1.cost.profitYtd) - 758.88) < 0.01, 'profit is reduced by the worker cost');
ok(/Perm Bridge/.test(k1.cost.marginNote), 'the margin note says so');
ok(!(k0.cost.commissionYtd > 600), 'no commission counted on the credited invoice');

// service lines: the weekly invoices are Perm Bridge, not counted as permanent placements
ok(SERVICE_LINES.some(l => l.key === 'bridge'), 'Perm Bridge service line exists');
const live = invoices.filter(i => i.status !== 'void');
const by = salesByLine({ invoices: live, otherSales: [] }, new Date('2026-01-01'), new Date('2027-01-01'));
ok(by.byLine.bridge === 871.5 && by.byLine.perm === 4000, 'sales by line ' + JSON.stringify(by.byLine));
const tagged = salesByLine({ invoices: live, otherSales: [], serviceTags: { 'L2H-2026-012': 'partnership' } }, new Date('2026-01-01'), new Date('2027-01-01'));
ok(tagged.byLine.partnership === 871.5, 'a tag set by hand still wins');
const hr = historicalRatios({ invoices: live, activity: [], comms: [], interviews: [] }, now);
ok(hr.placementsLast12Months === 1, 'weekly invoices are not counted as placements: ' + hr.placementsLast12Months);

// payroll: no commission line, and nothing waiting, for the credited invoice
const pack = payrollPack({ month: '2026-12', payDate: '2026-12-31', employees, invoices: [inv('L2H-2026-010', '2026-11-20', 5000, 'void', { commissionAmount: 750 }), inv('L2H-2026-014', '2026-11-28', 3000, 'pending', { commissionAmount: 450 })], ledger: [], cutoffDay: 25, today: '2026-12-07' });
const txt = JSON.stringify(pack);
ok(!txt.includes('L2H-2026-010'), 'the credited invoice is not in the payroll pack at all');
ok(txt.includes('450'), 'a real unpaid invoice is still listed as waiting');

console.log(`invoices 78.4: ${n} checks passed`);
