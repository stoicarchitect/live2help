// Build 81 rules: Perm Bridge Trial and Cover. Pure, no database.  node scripts/test-build-81.mjs
import assert from 'assert';
import fs from 'fs';
import * as b from '../bridge.js';
import * as docs from '../bridge-docs.js';
import { weekRun, mondayTasks } from '../bridge-payroll.js';
import { salesByLine, historicalRatios } from '../targets.js';
import { computeOwnerKpi } from '../kpi-owner.js';
let n = 0; const eq = (a, c, m) => { assert.deepStrictEqual(a, c, m); n++; }; const ok = (c, m) => { assert.ok(c, m); n++; };
const perm = s => { const rate = s <= 22000 ? 0.12 : s <= 30000 ? 0.15 : s <= 40000 ? 0.2 : 0.25; return { rate, fee: Math.round(s * rate * 100) / 100 }; };
const st = b.DEFAULTS;
const P = x => ({ id: 'p1', candidate_name: 'Ann Trial', company: 'Acme', role: 'Operative', pay_rate: '14', hours_per_week: '40', charge_mode: 'on_cost_per_hour', charge_value: '3', start_date: '2027-01-04', status: 'active', terms_set: 'v21', assignment_type: 'trial', ...x });

// margins by pay rate, every edge
eq([12.21, 14.99, 15, 19.99, 20, 35].map(x => b.marginFor(x)), [3, 3, 3.5, 3.5, 4.5, 4.5], 'margin bands');
eq(b.marginFor(16, b.settingsFrom({ band2_margin: '4' })), 4, 'bands come from Settings');
// the published example: 14.00 pay, 40 hours
const ex = b.chargeBreakdown(P({}), st);
eq([ex.pay, ex.holiday, ex.ni, ex.pension, ex.margin, ex.charge], [14, 1.69, 1.99, 0, 3, 20.68], 'the pricing brochure example');
eq(b.chargeRate(P({}), { ...st, ni_covered: true }), 20.68, 'Employment Allowance does not change the charge');
for (const pay of [12.21, 13.37, 14.99, 15, 16.5, 19.99, 20, 27.35]) for (const hrs of [16, 37.5, 40]) for (const pension_on of ['No', 'Yes']) for (const ni_exempt of ['No', 'Yes']) {
  const x = b.chargeBreakdown(P({ pay_rate: pay, hours_per_week: hrs, pension_on, ni_exempt, charge_value: b.marginFor(pay) }), st);
  ok(Math.abs(x.pay + x.holiday + x.ni + x.pension + x.margin - x.charge) < 0.005 && x.margin === b.marginFor(pay) && x.ni >= 0, `lines add up at ${pay}, ${hrs}h ${JSON.stringify(x)}`);
}
// overtime
eq(b.otChargeRate(P({}), st), 30.06, 'Schedule 1: 21.00 + holiday + NI + the same 3.00');
eq(b.otChargeRate(P({ terms_set: 'adf', charge_rate: '23.24' }), st), 34.86, 'ADF: one and a half times the charge rate');
eq(b.weekFigures(P({ terms_set: 'adf', charge_rate: '23.24', pay_rate: 16, hours_per_week: 37.5 }), 37.5, 2, st).net, 941.22, 'ADF week unchanged: 37.5 x 23.24 + 2 x 34.86');

// weeks
const w = d => b.weekCount(P({}), [], d);
eq([w('2027-01-04').week, w('2027-01-10').week, w('2027-01-11').week, w('2027-03-08').week, w('2027-03-22').week, w('2027-03-28').week, w('2027-03-29').week], [1, 1, 2, 10, 12, 12, 13], 'week number');
eq([w('2027-01-04').twelve_weeks_on, w('2027-01-04').equal_pay_from, w('2027-01-04').window_14_weeks], ['2027-03-28', '2027-03-29', '2027-04-12'], 'the dates that matter');
eq(b.firstDayOf(P({}), [P({ id: 'p0', start_date: '2026-11-02', status: 'ended' }), P({ id: 'p9', company: 'Other', start_date: '2026-01-05' })]), '2026-11-02', 'first assignment with the same client, not another client');
eq([b.weeksWorked('2027-01-04', '2027-03-01', ''), b.weeksWorked('2027-01-04', '2027-02-28', ''), b.weeksWorked('2027-01-04', '2027-04-05', '2027-02-26'), b.weeksWorked('2027-01-04', '2027-04-05', '2027-02-25')], [8, 7, 8, 7], 'complete weeks, and a Friday finish counts as a full week');

// conversion fee: every band, every step
const fee = (joinDate, salary, x = {}, extHire) => b.joinFee(P(x), { placements: [], joinDate, salary, extHire, permFee: perm });
const after = k => b.addDaysISO('2027-01-04', k * 7);
for (const [sal, early, late] of [[25000, 1500, 750], [25001, 2000, 1000], [35000, 2000, 1000], [35001, 3000, 1500]]) {
  for (const [k, f] of [[1, early], [8, early], [9, late], [11, late], [12, 0], [13, 0]]) { const r = fee(after(k), sal); eq([r.weeks, r.fee], [k, f], `${sal} after ${k} weeks`); }
}
eq(fee(b.addDaysISO(after(9), -1), 25000).fee, 1500, 'the day before 9 complete weeks is still 8');
eq(fee(b.addDaysISO(after(12), -1), 25000).fee, 750, 'the day before 12 complete weeks is still 11');
eq(fee(after(6), 29120).fee, 2000, 'the brochure: week 6 at 14.00 an hour is 2,000');
// transfer fee
const C = { assignment_type: 'cover' };
for (const [sal, f] of [[22000, 2640], [22001, 3300.15], [30000, 4500], [30001, 6000.2], [40000, 8000], [40001, 10000.25]]) eq(fee(after(5), sal, C).fee, f, `transfer fee on ${sal}`);
eq(fee(after(5), 30000, { ...C, client_found: 'Yes' }).fee, 0, 'client found this worker');
eq(fee(after(20), 30000, C).fee, 4500, 'still on assignment after 14 weeks: inside the window');
const ended = { ...C, status: 'ended', ended_at: '2027-02-26' }; // 14 weeks from the start is 12 Apr, 8 weeks from the last day is 23 Apr
eq([fee('2027-04-23', 30000, ended).fee, fee('2027-04-24', 30000, ended).fee], [4500, 0], '8 weeks after the last day, whichever is later');
const short = { ...C, status: 'ended', ended_at: '2027-01-08' }; // 8 weeks from the last day is 5 Mar, 14 weeks from the start is 12 Apr
eq([fee('2027-04-12', 30000, short).fee, fee('2027-04-13', 30000, short).fee], [4500, 0], '14 weeks from the first day, whichever is later');
const ext = { ...C, ext_hire_until: '2027-03-26' };
eq([fee('2027-03-26', 30000, ext, 'Yes').fee, fee('2027-03-27', 30000, ext, 'Yes').fee, fee('2027-03-27', 30000, ext).fee], [4500, 0, 4500], 'Extended Hire Period: nil only if chosen and finished');
ok(fee(after(5), 30000, C, 'Yes').errors, 'a Cover Extended Hire Period needs its end date');
eq([fee(after(10), 30000, {}, 'Yes').fee, fee(after(12), 30000, {}, 'Yes').fee], [1000, 0], 'Trial Extended Hire Period ends with week 12');
ok(fee('2027-01-04', 30000).errors && fee('', 30000).errors && fee(after(5), 'abc').errors && fee(after(5), 30000, { assignment_type: '' }).errors, 'bad input is refused');

// Thomas and Jason
const T = P({ candidate_name: 'Thomas', company: 'MSF', terms_set: 'adf', assignment_type: 'cover', client_found: 'No', start_date: '2026-11-30', guarantee_start: '2026-11-30', guarantee_weeks: '12' });
eq(b.joinFee(T, { placements: [], joinDate: '2027-01-04', salary: 31200, permFee: perm }).fee, 6240, 'January transfer fee on 31,200');
eq(b.guaranteeEndFor(T), '2027-02-22', '12 weeks from the first day on site');
eq(b.guaranteeEndFor(P({ guarantee_start: '2027-03-31' })), '2027-06-30', '3 months from joining, month ends handled');
eq(b.addMonthsISO('2026-11-30', 3), '2027-02-28', 'February');

// guarantee
const J = P({ perm_start_date: '2027-03-01', guarantee_start: '2027-03-01', join_fee: '2000' });
const I = (number, due_date, status, paid_at) => ({ number, placement_id: 'p1', kind: 'invoice', due_date, status, paid_at });
const g = (p, invoices, feeInvoice, today = '2027-03-10') => b.guaranteeCheck(p, { invoices, feeInvoice, today });
const F = { number: 'F1', due: '2027-03-15', status: 'sent', paid: '' }, paidF = { ...F, status: 'paid', paid: '2027-03-15' };
eq(b.guaranteeCheck(P({}), { invoices: [], today: '2027-03-10' }).state, 'not_started', 'not before they join');
eq(g(J, [I('A', '2027-02-01', 'paid', '2027-02-01T10:00:00Z')], paidF).state, 'valid', 'all paid on time');
eq(g(J, [I('A', '2027-02-01', 'paid', '2027-02-02')], paidF).late, ['A'], 'one day late');
eq(g(J, [I('A', '2027-02-01', 'sent', '')], paidF).late, ['A'], 'overdue and unpaid');
eq(g(J, [I('A', '2027-03-10', 'sent', '')], paidF).state, 'pending', 'due today is not late');
eq(g(J, [{ ...I('A', '2027-02-01', 'void', '') }], paidF).state, 'valid', 'credited invoices are ignored');
eq(g(J, [], F, '2027-03-16').late, ['F1'], 'fee invoice overdue');
eq(g(J, [], null).state, 'pending', 'a fee is owed but not invoiced');
eq(g({ ...J, join_fee: '0' }, [], null).state, 'valid', 'nil fee');
eq(g({ ...J, terms_set: 'adf' }, [I('A', '2027-02-01', 'paid', '2027-02-20')], paidF).state, 'valid', 'ADF: a late weekly invoice does not count');

// alerts
const kinds = (p, today, ts = []) => b.bridgeAlerts({ placements: [p], timesheets: ts, today }).map(a => a.kind);
eq([kinds(P({}), '2027-03-07'), kinds(P({}), '2027-03-08'), kinds(P({}), '2027-03-21'), kinds(P({}), '2027-03-22'), kinds(P({}), '2027-03-29')], [[], ['week10'], ['week10'], ['week12'], ['week13']], 'Trial alerts, week by week');
eq([kinds(P(C), '2027-03-28'), kinds(P(C), '2027-03-29')], [[], ['window', 'week13']], 'Cover: 2 weeks before the 14 week date');
eq(kinds(P({ ...C, client_found: 'Yes' }), '2027-03-28'), [], 'no transfer fee, no window alert');
eq(kinds(P({ comparator_rate: '15' }), '2027-04-05'), [], 'comparator entered');
eq(kinds(P({ join_status: 'planned', join_date: '2027-03-29' }), '2027-03-22'), [], 'already joining: no chasing');
eq(kinds(P({ assignment_type: '' }), '2027-01-05'), ['type'], 'type missing');
eq(kinds(P({ join_status: 'joined', join_date: '2027-03-01' }), '2027-03-02'), ['close'], 'last week still to finish');

// closing
const TS = (week_start, status, invoice_number) => ({ placement_id: 'p1', week_start, status, invoice_number });
const JD = P({ join_status: 'joined', join_date: '2027-03-01' });
eq([b.joinClose(JD, []).missing, b.joinClose(JD, [TS('2027-02-22', 'draft', '')]).ready, b.joinClose(JD, [TS('2027-02-22', 'approved', '')]).ready, b.joinClose(JD, [TS('2027-02-22', 'invoiced', 'X')]).ready, b.joinClose({ ...JD, no_final_week: 'Yes' }, []).ready], [true, false, false, true, true], 'closes only when the last week is done');
ok(b.validateTimesheet(JD, '2027-03-01', 40, 0).some(e => /join the client payroll/.test(e)) && !b.validateTimesheet(JD, '2027-02-22', 40, 0).length, 'no hours from the week they join');
const run = wk => weekRun({ weekStart: wk, payDate: b.addDaysISO(wk, 11), placements: [JD], timesheets: [], confs: [], invoices: [], starters: [], runs: [], fee: 20, today: wk }).warnings.length;
eq([run('2027-02-22'), run('2027-03-01')], [1, 0], 'payroll stops asking for hours after they join');
eq(mondayTasks({ today: '2027-03-08', placements: [JD], timesheets: [], confs: [] }).length, 0, 'and so do the Monday tasks');

// documents
const vars = (p, f) => docs.docVars({ placement: p, billing: {}, settings: st, fee: f, today: '2027-01-01', breakdown: b.chargeBreakdown(p, st), otRate: b.otChargeRate(p, st) });
const text = (k, p, f) => JSON.stringify(docs.buildDoc(k, vars(p, f)));
const tt = text('confirm', P({ charge_rate: '20.68' })), cf = text('confirm', P({ ...C, charge_rate: '20.68' }), { fee: 4368, rate: 15, salary: 29120 }), cn = text('confirm', P({ ...C, client_found: 'Yes', charge_rate: '20.68' }), { fee: 4368, rate: 15, salary: 29120 });
ok(/Conversion Fee/.test(tt) && /£750 in weeks 9 to 12/.test(tt) && !/Transfer Fee/.test(tt), 'Trial document');
ok(/Transfer Fee applies/.test(cf) && /£4,368.00/.test(cf) && /To be agreed in writing/.test(cf), 'Cover document');
ok(/no Transfer Fee is payable/.test(cn) && !/4,368/.test(cn), 'Cover, client found');
ok(/may take you on/.test(text('contract', P({}))) && /plans to take you on/.test(text('contract', P(C))), 'contract wording by type');
for (const s of [tt, cf, cn, text('contract', P({})), b.week10Email(P({}), { placements: [], today: '2027-03-08', name: 'Sam Site', sender: 'Daniel Brown', perm: fee('2027-03-08', 29120) }).text]) ok(!/[–—]|undefined|NaN/.test(s), 'no long dashes or gaps in the wording');

// reporting
const inv = [{ number: '1', date: '2027-02-02', amount: 827.2, source: 'bridge', serviceLine: 'bridge', bridgeType: 'trial' }, { number: '2', date: '2027-02-02', amount: 900, source: 'bridge', serviceLine: 'bridge', bridgeType: 'cover' }, { number: '3', date: '2027-02-03', amount: 6000, feePercentage: '20%' }, { number: '4', date: '2027-02-03', amount: 4000, feePercentage: '15%' }, { number: '5', date: '2027-02-03', amount: 5000, feePercentage: '15%' }, { number: '6', date: '2027-02-03', amount: 750, feePercentage: 'Conversion fee' }];
const sold = salesByLine({ invoices: inv }, new Date('2027-01-01'), new Date('2028-01-01'));
eq([sold.bridge, sold.byLine.bridge, sold.byLine.perm], [{ trial: 827.2, cover: 900 }, 1727.2, 15750], 'split, and the conversion fee is placement revenue');
eq(historicalRatios({ invoices: inv }, new Date('2027-03-01T12:00:00Z')).ratios.avgFee, 5000, 'conversion fees do not pull the average fee down');
const cand = x => ({ id: 'c', name: 'A', role: 'R', company: 'Acme', stage: 'start_date', date: '2027-01-05', ...x });
const fm = (c, now) => { const k = computeOwnerKpi({ invoices: [], candidates: [c], roles: [], audit: [], now: new Date(now) }).pipeline.rolesFilled.month; return typeof k === 'object' ? (k.value !== undefined ? k.value : k.now !== undefined ? k.now : k.current) : k; };
eq([fm(cand({ onBridge: true, bridgeJoined: '' }), '2027-01-20T12:00:00Z'), fm(cand({ bridgeJoined: '2027-03-01' }), '2027-01-20T12:00:00Z'), fm(cand({ bridgeJoined: '2027-03-01' }), '2027-03-20T12:00:00Z'), fm(cand({}), '2027-01-20T12:00:00Z')], [0, 0, 1, 1], 'a conversion is a placement in the month they join');
console.log(`test-build-81: ${n} checks passed`);
