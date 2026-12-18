// Build 92 test: Statutory Sick Pay for Perm Bridge workers (ssp.js) and how it flows into a week (bridge.js).
//   node scripts/test-ssp.mjs
import assert from 'assert';
import * as s from '../ssp.js';
import * as b from '../bridge.js';
import * as bp from '../bridge-payroll.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }; const eq = (a, e, m) => { assert.strictEqual(a, e, `${m}: got ${a}, wanted ${e}`); n++; };
const near = (a, e, m, t = 0.011) => { assert.ok(Math.abs(a - e) <= t, `${m}: got ${a}, wanted ${e}`); n++; };
const st = b.settingsFrom({});

// ---- settings ----
eq(st.ssp_weekly_rate, 123.25, 'flat weekly rate 2026/27');
eq(st.ssp_pct, 80, '80 percent of AWE');
eq(st.ssp_hol_accrue, true, 'holiday accrues on sick days by default');
eq(b.settingsFrom({ ssp_weekly_rate: '125.10' }).ssp_weekly_rate, 125.1, 'the rate can be changed for next April');

// ---- qualifying days ----
eq(s.qualDays({}).join(','), '1,2,3,4,5', 'Mon to Fri by default');
eq(s.qualDays({ qual_days: '1,3,5' }).join(','), '1,3,5', 'set on the placement');
eq(s.qualDaysText({ qual_days: '6,7' }), 'Sat, Sun', 'names of the days');

// ---- the weekly amount: lower of the flat rate and 80% of AWE ----
eq(s.weeklyRate(600, st), 123.25, 'a 600 week gets the flat rate');
eq(s.weeklyRate(100, st), 80, 'a 100 week gets 80% (lower than the flat rate)');
eq(s.weeklyRate(155, st), 123.25, '155 a week: 80% is 124, so the flat rate');
// ---- pay for days, rounded up to the penny ----
eq(s.payFor(123.25, 1, 5), 24.65, 'one day of five');
eq(s.payFor(123.25, 5, 5), 123.25, 'a whole week');
eq(s.payFor(123.25, 1, 3), 41.09, 'one day of three rounds up (41.0833)');
eq(s.payFor(123.25, 0, 5), 0, 'no days, no pay');

// ---- a worker: 16 an hour, 37.5 hours, started 2 Nov 2026 ----
const p = { id: 'p1', pay_rate: '16', hours_per_week: '37.5', start_date: '2026-11-02', status: 'active', candidate_name: 'Thomas Test', holiday_pct: '' };
const wk = (ws, extra = {}) => ({ id: 't-' + ws, placement_id: 'p1', week_start: ws, status: 'invoiced', cash_pay: '600', gross: '600', ...extra });
const eight = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map(x => wk(x));

// validation
eq(s.validateSick(p, '2026-12-21', ['2026-12-21', '2026-12-22']).length, 0, 'two working days in the week are fine');
ok(s.validateSick(p, '2026-12-21', ['2026-12-26'])[0].includes('not one of their working days'), 'Saturday is not a sick day for a Mon to Fri worker');
ok(s.validateSick(p, '2026-12-21', ['2026-12-28'])[0].includes('not in this week'), 'next week is refused');
ok(s.validateSick(p, '2026-12-21', ['nope']).length > 0, 'nonsense is refused');
ok(s.validateSick({ ...p, start_date: '2026-12-23' }, '2026-12-21', ['2026-12-21'])[0].includes('before they started'), 'not before they started');
ok(s.validateSick({ ...p, join_date: '2026-12-22' }, '2026-12-21', ['2026-12-22'])[0].includes('joined'), 'not after they joined the client payroll');

// fewer than 8 weeks on the bridge: pay since they started, divided by weeks since they started
let a = s.aweFor(p, eight, '2026-12-21');
eq(a.weeks, 7, 'seven weeks since they started');
eq(a.awe, 600, 'AWE 600');
// 8 weeks or more: divided by 8, a missing week counts as nothing
const p8 = { ...p, start_date: '2026-10-05' };
a = s.aweFor(p8, eight, '2026-12-21');
eq(a.weeks, 8, 'eight week reference period');
eq(a.awe, 525, '7 weeks of 600 over 8 weeks is 525');
// drafts and the sick week itself do not count
a = s.aweFor(p, [...eight, wk('2026-12-21')], '2026-12-21');
eq(a.awe, 600, 'the week they fell sick is not in the reference period');
a = s.aweFor(p, eight.map(t => t.week_start === '2026-12-14' ? { ...t, status: 'draft' } : t), '2026-12-21');
eq(a.awe, 514.29, 'a draft week counts as nothing (3600 over 7)');
// SSP already paid is not earnings
a = s.aweFor(p, eight.map(t => t.week_start === '2026-12-14' ? { ...t, cash_pay: '624.65', ssp_pay: '24.65' } : t), '2026-12-21');
eq(a.awe, 600, 'SSP is left out of earnings');
// sick in their first week: contracted pay
a = s.aweFor({ ...p, start_date: '2026-12-21' }, [], '2026-12-22');
eq(a.awe, 600, 'contracted weekly pay when nothing has been paid yet');
ok(a.basis.includes('contracted'), 'and it says so');
// a low earner gets 80%
a = s.aweFor({ ...p, start_date: '2026-12-14' }, [wk('2026-12-14', { cash_pay: '100' })], '2026-12-21');
eq(s.weeklyRate(a.awe, st), 80, 'part-timer on 100 a week gets 80 a week');

// ---- one week ----
let r = s.sspForWeek(p, '2026-12-21', ['2026-12-21', '2026-12-22'], eight, st);
eq(r.days, 2, 'two sick days');
eq(r.paid_days, 2, 'both paid, from day one');
eq(r.pay, 49.3, 'two days at 24.65');
eq(r.weekly, 123.25, 'flat rate');
eq(r.daily, 24.65, 'daily rate');
eq(r.fit_note, false, 'two days can be self-certified');
near(r.hol_hours, 2 * 7.5 * 0.1207, 'holiday accrues on the two sick days (7.5 hours a day)');
eq(s.sspForWeek({ ...p, holiday_mode: 'rolled' }, '2026-12-21', ['2026-12-21'], eight, st).hol_hours, 0, 'rolled up holiday: nothing accrues');
eq(s.sspForWeek(p, '2026-12-21', ['2026-12-21'], eight, { ...st, ssp_hol_accrue: false }).hol_hours, 0, 'setting off: nothing accrues');
eq(s.sspForWeek(p, '2026-12-21', [], eight, st).pay, 0, 'no sick days, no SSP');

// a spell over a weekend is one spell, and over 7 days needs a fit note
const w1 = wk('2026-12-21', { sick_dates: '2026-12-23,2026-12-24,2026-12-25' });
r = s.sspForWeek(p, '2026-12-28', ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'], [...eight, w1], st);
eq(r.spell_start, '2026-12-23', 'Wednesday to the next Thursday, over the weekend, is one spell');
eq(r.spell_days, 9, '9 calendar days');
eq(r.fit_note, true, 'so a fit note is needed');
eq(r.chain_start, '2026-12-23', 'the chain starts on the first sick day');
eq(r.awe, 600, 'AWE is taken from before the first sick day, not the second week');

// linked spells: 56 days or less apart are one chain and keep the first AWE
const sickWeeks = [];
for (let i = 0; i < 28; i++) sickWeeks.push({ ...wk(b.addDaysISO('2027-01-04', i * 7)), cash_pay: '123.25', ssp_pay: '123.25', sick_dates: [0, 1, 2, 3, 4].map(d => b.addDaysISO('2027-01-04', i * 7 + d)).join(',') });
r = s.sspForWeek(p, b.addDaysISO('2027-01-04', 28 * 7), [0, 1].map(d => b.addDaysISO('2027-01-04', 28 * 7 + d)), [...eight, ...sickWeeks], st);
eq(r.paid_days, 0, 'after 28 weeks in one chain, no more SSP');
eq(r.capped_days, 2, 'two days over the limit');
eq(r.pay, 0, 'nothing to pay');
ok(s.sickLine({ sick_dates: r.dates, ssp_pay: 0, ssp_days: 0 }).includes('28 week limit'), 'the line says why');
// 27 weeks and 3 days, then a 5 day week: only 2 are paid
const partial = sickWeeks.slice(0, 27).concat([{ ...wk('2027-07-12'), sick_dates: '2027-07-12,2027-07-13,2027-07-14' }]);
r = s.sspForWeek(p, '2027-07-19', ['2027-07-19', '2027-07-20', '2027-07-21', '2027-07-22', '2027-07-23'], [...eight, ...partial], st);
eq(r.paid_days, 2, 'two days left of the 28 weeks');
// more than 56 days apart: a new chain
const old = [{ ...wk('2026-11-09'), sick_dates: '2026-11-10' }];
r = s.sspForWeek(p, '2027-01-11', ['2027-01-11'], [...eight.filter(t => t.week_start !== '2026-11-09'), ...old, wk('2026-12-21'), wk('2026-12-28'), wk('2027-01-04')], st);
eq(r.chain_start, '2027-01-11', 'a spell 62 days later starts a new chain');
r = s.sspForWeek(p, '2026-12-28', ['2026-12-28'], [...eight.filter(t => t.week_start !== '2026-11-09'), ...old, wk('2026-12-21')], st);
eq(r.chain_start, '2026-11-10', '48 days later is linked to the earlier spell');

// ---- the week: SSP is pay, never invoiced ----
const sick = s.sspForWeek(p, '2026-12-21', ['2026-12-21', '2026-12-22'], eight, st);
const plain = b.weekFigures({ ...p, charge_rate: '20.24' }, 22.5, 0, st);
const f = b.weekFigures({ ...p, charge_rate: '20.24' }, 22.5, 0, st, 0, sick);
eq(f.ssp_pay, 49.3, 'SSP on the week');
eq(f.cash_pay, round(plain.cash_pay + 49.3), 'the worker is paid the SSP');
eq(f.net, plain.net, 'the client is not charged for it');
ok(f.margin < plain.margin, 'it comes off the margin');
near(plain.margin - f.margin, f.cost - plain.cost, 'by exactly the extra cost');
ok(f.cost - plain.cost >= 49.3, 'the extra cost is at least the SSP (plus NI and holiday on it)');
eq(f.sick_dates, '2026-12-21,2026-12-22', 'the dates are kept');
eq(f.ssp_days, 2, 'days paid kept');
near(f.hol_accrued_hours, plain.hol_accrued_hours + sick.hol_hours, 'holiday accrued includes the sick days');
const noSick = b.weekFigures({ ...p, charge_rate: '20.24' }, 37.5, 0, st);
eq(noSick.cost, 758.88, 'a week with no sickness costs the same as before');
eq(noSick.ssp_pay, 0, 'and has no SSP');

// ---- pay file and payroll ----
const csv = b.payFileCsv([{ candidate_name: 'Thomas Test', company: 'MSF', week_start: '2026-12-21', std_hours: 22.5, ot_hours: 0, pay_rate: 16, basic: 360, overtime: 0, gross: 360, hol_mode: 'accrued', hol_hours: 0, holiday_paid: 0, pension: 0, sick_dates: '2026-12-21,2026-12-22', ssp_days: 2, ssp_pay: 49.3 }]);
ok(csv.split('\r\n')[0].includes('Sick days,SSP days paid,Statutory Sick Pay,Went home sick hours (not paid)'), 'pay file has the SSP columns');
ok(csv.split('\r\n')[1].includes('2026-12-21 2026-12-22,2,49.3,0'), 'and the figures');
const ts = { ...wk('2026-12-21'), status: 'approved', std_hours: '22.5', ot_hours: '0', basic: '360', overtime: '0', gross: '360', holiday: '43.45', hol_mode: 'accrued', hol_hours: '0', holiday_paid: '0', emp_ni: '0', pension: '0', net: '455.40', sick_dates: '2026-12-21,2026-12-22', ssp_days: '2', ssp_pay: '49.3' };
const run = bp.weekRun({ weekStart: '2026-12-21', payDate: '2027-01-01', placements: [{ ...p, company: 'MSF' }], timesheets: [ts], confs: [], invoices: [], starters: [], runs: [], fee: 20, today: '2026-12-29' });
eq(run.workers[0].ssp, 49.3, 'the run carries the SSP');
eq(run.workers[0].gross, 409.3, 'and it is in gross pay');
eq(run.totals.ssp, 49.3, 'run total SSP');
const mail = bp.payrollEmailWeek(run, { signer: 'Daniel Brown' });
ok(mail.text.includes('Statutory Sick Pay'), 'the accountant email mentions SSP');
ok(mail.text.includes('Mon 21 Dec, Tue 22 Dec'), 'with the sick days');
ok(!/\u2014/.test(mail.text), 'no em dashes');
const ce = bp.confirmEmail({ who: 'client', name: 'Shaun', worker: 'Thomas Test', company: 'MSF', weekStart: '2026-12-21', std: 22.5, ot: 0, hol: 0, sick: '2026-12-21,2026-12-22', link: 'x', sender: 'Daniel Brown' });
ok(ce.text.includes('Off sick: Mon 21 Dec, Tue 22 Dec'), 'the hours email shows the sick days');

// ---- alerts ----
let al = s.sspAlerts({ placements: [p], timesheets: [{ ...wk('2026-12-21'), sick_dates: '2026-12-21' }] });
eq(al.length, 1, 'one spell with no record');
eq(al[0].kind, 'selfcert', 'asks for a self-certification');
al = s.sspAlerts({ placements: [p], timesheets: [{ ...wk('2026-12-21'), sick_dates: '2026-12-21', sick_evidence: 'self_cert' }] });
eq(al.length, 0, 'self-certified: nothing to do');
al = s.sspAlerts({ placements: [p], timesheets: [w1, { ...wk('2026-12-28'), sick_dates: '2026-12-28,2026-12-29,2026-12-30,2026-12-31', sick_evidence: 'self_cert' }] });
eq(al[0].kind, 'fitnote', 'over 7 days needs a fit note');
eq(al[0].level, 'high', 'and it is high');
al = s.sspAlerts({ placements: [p], timesheets: [w1, { ...wk('2026-12-28'), sick_dates: '2026-12-28,2026-12-29,2026-12-30,2026-12-31', sick_evidence: 'fit_note' }] });
eq(al.length, 0, 'fit note recorded: nothing to do');

// ---- build 92.1: went home sick part way through a day (recorded only) ----
const ce2 = bp.confirmEmail({ who: 'worker', name: 'Thomas', worker: 'Thomas Test', company: 'MSF', weekStart: '2026-12-21', std: 31.5, ot: 0, hol: 0, home: 6, link: 'x', sender: 'Daniel Brown' });
ok(ce2.text.includes('Went home sick: 6 hours not worked'), 'hours email shows went home sick');
const run2 = bp.weekRun({ weekStart: '2026-12-21', payDate: '2027-01-01', placements: [{ ...p, company: 'MSF' }], timesheets: [{ ...ts, sick_dates: '', ssp_pay: '0', ssp_days: '0', sick_home_hours: '6' }], confs: [], invoices: [], starters: [], runs: [], fee: 20, today: '2026-12-29' });
ok(bp.payrollEmailWeek(run2, {}).text.includes('Went home sick: 6 hours not worked. Not paid and no SSP'), 'accountant email shows went home sick');
eq(run2.workers[0].ssp, 0, 'no SSP for part days');
ok(b.payFileCsv([{ sick_home_hours: '6' }]).split('\r\n')[1].endsWith(',6'), 'pay file has went home sick hours');

function round(x) { return Math.round(x * 100) / 100; }
console.log(`test-ssp: ${n} checks passed`);
