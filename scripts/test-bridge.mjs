// Build 77 test: Perm Bridge rules (pay, cost, charge rate, margin, invoices, credit notes, summary).
//   node scripts/test-bridge.mjs
import assert from 'assert';
import * as b from '../bridge.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }; const eq = (a, e, m) => { assert.strictEqual(a, e, `${m}: got ${a}, wanted ${e}`); n++; };
const near = (a, e, m, t = 0.011) => { assert.ok(Math.abs(a - e) <= t, `${m}: got ${a}, wanted ${e}`); n++; };

// ---- dates ----
eq(b.mondayOf('2026-12-02'), '2026-11-30', 'Wednesday 2 Dec belongs to the week of Monday 30 Nov');
eq(b.mondayOf('2026-12-06'), '2026-11-30', 'Sunday belongs to the week before');
ok(b.isMonday('2026-12-07') && !b.isMonday('2026-12-08') && !b.isMonday('nope'), 'Monday check');
eq(b.addDaysISO('2026-12-28', 7), '2027-01-04', 'adds across the year end');
eq(b.dueDateFor('2026-12-14', 7), '2026-12-21', 'seven day terms');
eq(b.guaranteeEnd('2026-12-07', 12), '2027-03-01', 'twelve week guarantee');

// ---- a standard week for GBP 16/hr, 37.5 hours ----
const st = b.settingsFrom({});
const p = { pay_rate: '16', hours_per_week: '37.5', charge_mode: 'on_cost_per_hour', charge_value: '3' };
const w = b.weekCosts(p, 37.5, 0, st);
near(w.basic, 600, 'basic pay');
near(w.holiday, 72.42, 'holiday pay 12.07%');
near(w.paid, 672.42, 'pay plus holiday');
near(w.empNi, 86.46, 'employer NI 15% over 96 a week: (672.42 - 96) x 0.15');
eq(w.pension, 0, 'pension off by default');
near(w.cost, 758.88, 'full weekly cost');
near(b.costPerHour(p, st), 20.24, 'cost of one hour');

// ---- charge rate modes ----
near(b.chargeRate(p, st), 23.24, 'cost plus 3 an hour');
near(b.chargeRate({ ...p, charge_mode: 'on_pay_per_hour', charge_value: '5' }, st), 21, 'pay plus 5 an hour');
near(b.chargeRate({ ...p, charge_mode: 'on_pay_percent', charge_value: '40' }, st), 22.4, 'pay plus 40 percent');
near(b.chargeRate({ ...p, charge_mode: 'fixed_rate', charge_value: '24.5' }, st), 24.5, 'fixed rate');
eq(b.chargeRate({ ...p, charge_mode: 'junk' }, st), b.chargeRate(p, st), 'unknown mode falls back to cost plus');

// ---- preview and warnings ----
let pv = b.ratePreview(p, st);
near(pv.margin_per_hour, 3, 'margin per hour');
near(pv.week_margin, 112.62, 'margin on a standard week: 37.5 x 23.24 = 871.50 less cost 758.88 (the rate is rounded to the penny)');
eq(pv.warnings.length, 0, 'no warnings on a healthy rate');
pv = b.ratePreview({ ...p, charge_mode: 'on_pay_per_hour', charge_value: '2' }, st);
ok(pv.margin_per_hour < 0 && pv.warnings.some(x => /below what each hour costs/.test(x)), 'warns when the charge is under cost: ' + JSON.stringify(pv));
ok(b.ratePreview({ ...p, pay_rate: '2' }, st).warnings.some(x => /between 5 and 250/.test(x)), 'rejects silly pay rate');
ok(b.ratePreview({ ...p, vat_pct: '20' }, st).warnings.some(x => /VAT/.test(x)), 'tells you when VAT is added');

// ---- overtime and invoice figures ----
const placement = { ...p, charge_rate: '23.24', ot_pay_mult: '1.5', ot_charge_mult: '1.5' };
const f = b.weekFigures(placement, 37.5, 4, st);
near(f.overtime, 96, 'overtime pay 4 x 16 x 1.5');
near(f.gross, 696, 'gross with overtime');
near(f.std_net, 871.5, 'standard charge 37.5 x 23.24');
near(f.ot_net, 139.44, 'overtime charge 4 x 23.24 x 1.5');
near(f.net, 1010.94, 'net invoice');
eq(f.vat, 0, 'no VAT when not registered');
near(f.total, 1010.94, 'total equals net with no VAT');
ok(f.margin > 0 && f.margin === b.round2(f.net - f.cost), 'margin is net less cost');
const fv = b.weekFigures({ ...placement, vat_pct: '20' }, 37.5, 0, st);
near(fv.vat, 174.3, 'VAT 20 percent of 871.50');
near(fv.total, 1045.8, 'total with VAT');

// ---- NI exempt, pension, Employment Allowance ----
eq(b.weekCosts({ ...p, ni_exempt: 'Yes' }, 37.5, 0, st).empNi, 0, 'NI exempt person has no employer NI');
const pen = b.weekCosts({ ...p, pension_on: 'Yes' }, 37.5, 0, st);
near(pen.pension, (672.42 - 120) * 0.03, 'pension 3 percent of qualifying band');
const ea = b.weekCosts(p, 37.5, 0, b.settingsFrom({ ni_covered: 'true' }));
near(ea.cost, 672.42, 'Employment Allowance takes NI out of the cash cost');
near(ea.empNi, 86.46, 'but the NI is still shown');
eq(b.weekCosts({ ...p, pay_rate: '8' }, 10, 0, st).empNi, 0, 'a small week below the NI threshold has none');

// ---- settings ----
eq(b.settingsFrom({ terms_days: '14', pension_on: 'Yes', vat_pct: '' }).terms_days, 14, 'stored setting wins');
eq(b.settingsFrom({ pension_on: 'Yes' }).pension_on, true, 'boolean setting');
eq(b.settingsFrom({ vat_pct: '' }).vat_pct, 0, 'blank means default');
eq(b.settingsFrom(null).holiday_pct, 12.07, 'null settings give defaults');

// ---- timesheet checks ----
const pl = { id: 'bp1', start_date: '2026-12-07' };
eq(b.validateTimesheet(pl, '2026-12-07', 37.5, 0, []).length, 0, 'a good week passes');
ok(b.validateTimesheet(pl, '2026-12-08', 37.5, 0, []).some(e => /Monday/.test(e)), 'not a Monday');
ok(b.validateTimesheet(pl, '2026-11-23', 37.5, 0, []).some(e => /before the placement/.test(e)), 'before the start');
ok(b.validateTimesheet(pl, '2026-12-07', 90, 0, []).length > 0, 'too many hours');
ok(b.validateTimesheet(pl, '2026-12-07', 'x', 0, []).length > 0, 'not a number');
ok(b.validateTimesheet(pl, '2026-12-07', 37.5, 0, [{ placement_id: 'bp1', week_start: '2026-12-07' }]).some(e => /already/.test(e)), 'duplicate week');

// ---- credit notes ----
const inv = { number: 'L2H-2026-009', kind: 'invoice', net: '871.5', vat: '0', total: '871.5', status: 'sent', due_date: '2026-12-21', company: 'X' };
const cn = b.creditNoteFor(inv, 'Moved to permanent payroll', '2026-12-10', 'CN-L2H-2026-001');
eq(cn.total, '-871.5', 'credit note total is negative');
eq(cn.credits_number, 'L2H-2026-009', 'credit note names the invoice it cancels');
eq(cn.kind, 'credit_note', 'kind');
eq(cn.status, 'issued', 'credit notes are issued, not paid');

// ---- what is owed ----
const invs = [inv, { number: 'L2H-2026-010', kind: 'invoice', total: '500', status: 'sent', due_date: '2026-12-01' }, { number: 'L2H-2026-011', kind: 'invoice', total: '300', status: 'paid' }, { number: 'L2H-2026-012', kind: 'invoice', total: '100', status: 'draft' }, cn];
eq(b.owedOn(invs), 500, 'a credited invoice, a paid one and a draft are not owed');

// ---- summary ----
const ps = [{ id: 'bp1', status: 'active', start_date: '2026-11-30', candidate_name: 'A', company: 'X', guarantee_start: '2026-11-30' }, { id: 'bp2', status: 'transferred', start_date: '2026-11-02', candidate_name: 'B', company: 'X', guarantee_start: '2026-11-02' }];
const ts = [{ placement_id: 'bp1', week_start: '2026-11-30', status: 'approved', invoice_number: '', cost: '700', margin: '100' }, { placement_id: 'bp1', week_start: '2026-12-07', status: 'draft', cost: '0', margin: '0' }];
const sm = b.summarise({ placements: ps, timesheets: ts, invoices: invs, today: '2026-12-09', st });
eq(sm.active, 1, 'one active placement');
eq(sm.awaiting_approval, 1, 'one draft timesheet');
eq(sm.to_invoice, 1, 'one approved week still to invoice');
eq(sm.missing_last_week.length, 0, 'last week (30 Nov) has a timesheet');
eq(sm.owed, 500, 'owed');
eq(sm.overdue_count, 1, 'one overdue');
eq(sm.overdue_total, 500, 'overdue total');
eq(sm.margin_this_month, 0, 'a week starting 30 Nov is November margin, and the 7 Dec week is still a draft');
const smDec = b.summarise({ placements: ps, timesheets: [{ placement_id: 'bp1', week_start: '2026-12-07', status: 'approved', cost: '700', margin: '100' }, { placement_id: 'bp1', week_start: '2026-12-14', status: 'draft', cost: '900', margin: '900' }], invoices: [], today: '2026-12-16', st });
eq(smDec.margin_this_month, 100, 'margin this month counts approved weeks only, not drafts');
eq(sm.guarantee_clocks.length, 2, 'guarantee clocks for both');
eq(sm.guarantee_clocks[0].guarantee_end, '2027-02-22', 'clock end for bp1');
const sm2 = b.summarise({ placements: ps, timesheets: [], invoices: [], today: '2026-12-09', st });
eq(sm2.missing_last_week.length, 1, 'a missing timesheet for last week is flagged');

// ---- accountant pay file ----
const csv = b.payFileCsv([{ candidate_name: 'Smith, A', company: 'X', week_start: '2026-11-30', std_hours: 37.5, ot_hours: 0, pay_rate: 16, basic: 600, overtime: 0, gross: 600, holiday: 72.42, emp_ni: 86.46, pension: 0, cost: 758.88 }]);
ok(csv.startsWith('Worker,Client,Week commencing'), 'csv header');
ok(csv.includes('"Smith, A"'), 'commas are quoted');
ok(csv.endsWith('\r\n'), 'csv ends with a new line');
ok(!/Employer NI|86\.46|758\.88/.test(csv), 'pay file has no employer NI or internal cost (build 79.1)');


// ---- accrued holiday (the default) ----
{
  const pa = { id: 'h1', pay_rate: 16, hours_per_week: 37.5, holiday_pct: '12.07', charge_mode: 'on_cost_per_hour', charge_value: 3, ot_pay_mult: 1.5, ot_charge_mult: 1.5 };
  eq(b.holidayMode(pa), 'accrued', 'accrued is the default');
  eq(b.holidayMode({ holiday_mode: 'rolled' }), 'rolled', 'rolled only when chosen');
  near(b.holidayAccruedHours(pa, 37.5, 0, st), 4.53, 'a 37.5 hour week accrues 4.53 hours');
  const w1 = b.weekFigures(pa, 37.5, 0, st, 0);
  eq(w1.holiday_paid, 0, 'no holiday paid in a week where none is taken');
  eq(w1.cash_pay, 600, 'cash pay is just the gross in a normal accrued week');
  near(w1.hol_accrued_hours, 4.53, 'the week accrues hours');
  const w2 = b.weekFigures(pa, 29.5, 0, st, 8);
  eq(w2.hol_taken_pay, 128, 'taken holiday is paid at the normal rate (8 x 16)');
  eq(w2.cash_pay, 472 + 128, 'cash pay is hours worked plus holiday taken');
  ok(Math.abs(w1.cost - b.weekFigures({ ...pa, holiday_mode: 'rolled' }, 37.5, 0, st).cost) < 0.011, 'the cost to Live 2 Help is the same in either mode');
  const rolled = b.weekFigures({ ...pa, holiday_mode: 'rolled' }, 37.5, 0, st, 8);
  eq(rolled.hol_hours, 0, 'rolled up workers take no holiday hours');
  near(rolled.holiday_paid, 72.42, 'rolled up pays the percentage every week');
  const sheets = [{ placement_id: 'h1', week_start: '2026-11-02', hol_accrued_hours: 4.53, hol_hours: 0 }, { placement_id: 'h1', week_start: '2026-11-09', hol_accrued_hours: 4.53, hol_hours: 0 }];
  const bal = b.holidayBalance(pa, sheets, st);
  near(bal.balance, 9.06, 'balance is hours accrued less hours taken');
  near(bal.value, 144.96, 'balance value at the pay rate');
  eq(b.validateTimesheet(pa, '2026-11-16', 37.5, 0, sheets, 8, st).length, 0, 'holiday within the balance is allowed');
  ok(b.validateTimesheet(pa, '2026-11-16', 30, 0, sheets, 40, st).some(e => /more holiday/.test(e)), 'holiday over the balance is refused');
  ok(b.validateTimesheet({ ...pa, holiday_mode: 'rolled' }, '2026-11-16', 37.5, 0, sheets, 8, st).some(e => /rolled up/.test(e)), 'no holiday hours for rolled up workers');
}

console.log(`bridge: ${n} checks passed`);
