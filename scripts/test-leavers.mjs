// Build 100: Perm Bridge leavers, pure rules and wording.   node scripts/test-leavers.mjs
import assert from 'assert'; import fs from 'fs';
import * as L from '../leavers.js'; import * as bp from '../bridge-payroll.js'; import * as b from '../bridge.js'; import * as pay from '../payroll.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, c, m) => { assert.deepStrictEqual(a, c, m); n++; };
const P = x => ({ id: 'p1', candidate_name: 'Amy Smith', candidate_ref: 'c1', worker_email: 'amy@w.test', company: 'Acme', role: 'Packer', status: 'active', start_date: '2027-01-04', pay_rate: '14', terms_set: 'v21', assignment_type: 'cover', ...x });
const T = (w, status = 'invoiced', x = {}) => ({ id: 't' + w, placement_id: 'p1', week_start: w, status, invoice_number: status === 'invoiced' ? 'I' + w : '', std_hours: '40', ot_hours: '2', basic: '560', overtime: '42', gross: '602', hol_mode: 'accrued', hol_hours: '0', holiday_paid: '0', ssp_pay: '0', net: '800', emp_ni: '0', pension: '0', ...x });
const joined = P({ join_status: 'joined', join_date: '2027-01-25', leave_date: '2027-01-24', leave_kind: 'joining' }), ending = P({ end_status: 'ending', leave_date: '2027-01-20', leave_kind: 'ended', end_reason: 'poor attendance' });
// closing: every week settled, holiday can never be short of the last week
const all = [T('2027-01-04'), T('2027-01-11'), T('2027-01-18')];
ok(L.closeState(joined, all).ready && L.closeState(ending, all).ready, 'ready once every week is invoiced');
eq(L.closeState(ending, all.slice(0, 2)).missing, ['2027-01-18'], 'last week missing');
eq(L.closeState(ending, [all[0], all[2]]).missing, ['2027-01-11'], 'a gap in the middle is found');
ok(L.closeState({ ...ending, no_hours_weeks: '2027-01-11' }, [all[0], all[2]]).ready, 'marked as no hours');
ok(/to be confirmed/.test(L.closeState(ending, [...all.slice(0, 2), T('2027-01-18', 'draft')]).why) && /to be invoiced/.test(L.closeState(ending, [...all.slice(0, 2), T('2027-01-18', 'approved')]).why), 'draft or not invoiced stops it');
ok(!L.closeState(P({ join_status: 'planned', join_date: '2027-01-25' }), all).ready && !L.closeState(P(), all).ready, 'not leaving yet');
ok(L.closeState({ ...joined, terms_set: 'adf' }, [all[2]]).ready && !L.closeState({ ...joined, terms_set: 'adf' }, all.slice(0, 2)).ready, 'ADF workers keep the rule they had');
eq([L.expectsHours(ending, '2027-01-18'), L.expectsHours(ending, '2027-01-25'), L.expectsHours(joined, '2027-01-25'), L.expectsHours({ ...ending, no_hours_weeks: '2027-01-18' }, '2027-01-18'), L.expectsHours(P(), '2026-12-28')], [true, false, false, false, false], 'weeks with hours expected');
ok(/started/.test(L.leaveDateError(P(), '2027-01-01', [])) && /already entered/.test(L.leaveDateError(P(), '2027-01-10', all)) && /before that/.test(L.leaveDateError(joined, '2027-01-25', [])) && L.leaveDateError(P(), '2027-01-20', all) === '' && L.leaveDateError(P(), '2027-02-31', []), 'leaving date checks');
// who gets a notice
eq([joined, ending, P({ join_status: 'planned', join_date: '2027-01-25' }), P(), { ...joined, terms_set: 'adf' }].map(p => L.needsNotice(p, [p])), [true, true, true, false, false], 'who gets a notice');
const next = P({ id: 'p2', company: 'Beta', start_date: '2027-01-25' });
ok(!L.needsNotice(ending, [ending, next]) && L.movesTo(ending, [ending, next]).id === 'p2' && L.needsNotice(ending, [ending, { ...next, start_date: '2027-03-01' }]) && L.needsNotice(ending, [ending, { ...next, candidate_ref: 'c9' }]), 'straight on to another assignment is not a leaver');
// final pay in the weekly run
const closed = P({ status: 'ended', leave_date: '2027-01-20', leave_kind: 'ended', holiday_payout_hours: '15.2', holiday_payout_pay: '212.8', holiday_payout_date: '2027-01-26', end_reason: 'poor attendance' });
const ts = [T('2027-01-04', 'invoiced', { pay_run: 'bw-2027-01-04' }), T('2027-01-11', 'invoiced', { pay_run: 'bw-2027-01-11' }), T('2027-01-18', 'invoiced', { ssp_pay: '49.3', ssp_days: '2' })];
const run = (w, pl, t = ts, x = {}) => bp.weekRun({ weekStart: w, payDate: L.addDays(w, 11), placements: pl, timesheets: t, confs: [], invoices: [], starters: [], runs: [], fee: 20, today: '2027-01-26', ...x });
let r = run('2027-01-18', [closed]), em = bp.payrollEmailWeek(r, { accountantName: 'Jo Bloggs' });
ok(r.workers[0].final && r.workers[0].gross === 864.1 && /FINAL PAY - LEAVER\n- Leaving date: Wed 20 Jan 2027\n- Reason: assignment ended/.test(em.text), 'final pay block ' + em.text);
ok(/Holiday owed on leaving: 15.2 hours, £212.80/.test(em.text) && /Overtime: 2 hours, £42.00/.test(em.text) && /Statutory Sick Pay: £49.30/.test(em.text) && /Total final gross pay: £864.10/.test(em.text) && /issue the P45/.test(em.text) && /final pay for Amy Smith/.test(em.subject), 'everything owed is listed');
ok(!/attendance/.test(em.text), 'the private reason is never in the email');
ok(!run('2027-01-11', [closed]).workers[0].final, 'an earlier run is not the final one');
ok(!run('2027-01-18', [ending], ts).workers[0].final && !run('2027-01-18', [{ ...closed, terms_set: 'adf' }]).workers[0].final, 'not closed, or ADF: no final pay wording');
ok(!run('2027-01-18', [closed], ts, { allPlacements: [closed, next] }).workers[0].final, 'moving to another assignment: no P45 asked for');
ok(run('2027-01-25', [{ ...closed, holiday_payout_date: '2027-02-02' }], ts.map(t => ({ ...t, pay_run: t.pay_run || 'bw-2027-01-18' }))).workers[0].final, 'a holiday payout on its own is the final pay');
const stamped = { ...closed, final_pay_run: 'bw-2027-01-18', holiday_payout_run: 'bw-2027-01-18' };
ok(run('2027-01-18', [stamped], ts.map(t => ({ ...t, pay_run: t.pay_run || 'bw-2027-01-18' }))).workers[0].final, 'still marked when the run is opened later');
const csv = b.payFileCsv(b.runPayRows(r, ts)).trim().split('\r\n');
ok(csv.length === 3 && csv[0].endsWith('Holiday owed on leaving (hours),Holiday owed on leaving (pay),Final pay,Leaving date') && csv[1].endsWith(',0,0,Yes,2027-01-20') && /^Amy Smith,Acme,Holiday owed on leaving,/.test(csv[2]) && csv[2].endsWith(',15.2,212.8,Yes,2027-01-20'), 'pay file has the holiday payout ' + csv.join('\n'));
const sum = csv.slice(1).map(x => x.split(',')).reduce((a, c) => a + +c[8] + +c[10] + +c[14] + +c[16], 0); ok(Math.abs(sum - r.totals.gross) < 0.005, 'pay file adds up to the email total');
const adf = run('2027-01-18', [{ ...closed, terms_set: 'adf' }]); ok(/15.2,212.8,No,/.test(b.payFileCsv(b.runPayRows(adf, ts))) && /Holiday payout on leaving \(15.2/.test(bp.payrollEmailWeek(adf).text), 'ADF: payout in the email and now in the pay file');
// monthly
const mp = pay.bridgePayroll([{ ...ts[2], candidate_name: 'Amy Smith', company: 'Acme' }], '2027-01', [{ id: 'p1', name: 'Amy Smith', company: 'Acme', hours: 15.2, pay: 212.8, date: '2027-01-26' }]);
ok(mp.workers.length === 1 && mp.workers[0].placement_id === 'p1', 'monthly worker keeps its placement');
// notices
const nt = L.noticeEmail(joined, { accountantName: 'Jo Bloggs', payDate: '2027-01-29' });
ok(/^Hi Jo,/.test(nt.text) && /joining Acme's own payroll from Mon 25 Jan 2027/.test(nt.text) && /Leaving date: Sun 24 Jan 2027/.test(nt.text) && /do not issue the P45 yet/.test(nt.text) && /Fri 29 Jan 2027/.test(nt.text), 'notice');
ok(/^Correction/.test(L.noticeEmail(joined, { correction: true }).subject) && /ignore/.test(L.cancelEmail({ ...joined, leave_notice_date: '2027-01-24' }, {}).text) && /no more pay due/.test(L.p45RequestEmail(closed, {}).text), 'correction, cancel, request');
const pm = L.p45Email(joined, { link: 'https://x/?t=1' }); ok(/date of birth/.test(pm.text) && /Acme will need it/.test(pm.text) && /next employer/.test(L.p45Email(closed, { link: 'x' }).text), 'worker email');
// link
const t0 = Date.parse('2027-02-01T10:00:00Z'); let lk = { file: 'x', emailed_at: 'y', fails: '0', expires_at: '2027-03-01T00:00:00Z' };
for (let i = 1; i <= 5; i++) lk = { ...lk, ...L.afterWrongDob(lk, t0) };
eq([L.linkState(lk, t0), L.linkState(lk, t0 + 3700000), L.linkState({ ...lk, fails: '15' }, t0 + 9e6), L.linkState({ ...lk }, Date.parse('2027-03-02')), L.linkState({ file: 'x' }, t0), L.linkState(null)], ['locked', 'ready', 'blocked', 'expired', 'not_sent', 'missing'], 'link states');
// archive
const done = ts.map(t => ({ ...t, pay_run: t.pay_run || 'bw-2027-01-18' })), runs = ['04', '11', '18'].map(d => ({ id: 'bw-2027-01-' + d, week_start: '2027-01-' + d, status: 'paid' })), sent = { emailed_at: 'x' };
ok(L.readyToArchive(stamped, sent, { timesheets: done, runs }), 'archives'); ok(!L.readyToArchive(stamped, null, { timesheets: done, runs }) && !L.readyToArchive({ ...stamped, restored_at: 'x' }, sent, { timesheets: done, runs }), 'not without the P45, not after a restore');
ok(/not marked as paid/.test(L.outstanding(stamped, { timesheets: done, runs: runs.map(x => ({ ...x, status: 'emailed' })) })[0]) && L.outstanding(closed, { timesheets: ts, runs }).length === 2, 'what is outstanding');
eq([P(), P({ join_status: 'planned' }), joined, ending, closed, { ...closed, archived_at: 'x' }].map(L.stageOf), ['active', 'active', 'finishing', 'finishing', 'finishing', 'archived'], 'tabs');
// reminder: 5 working days, bank holidays skipped
const fp = { ...stamped, final_pay_date: '2027-03-19' }, bank = new Set(['2027-03-26', '2027-03-29']);
eq(L.addWorkingDays('2027-03-19', 5, bank), '2027-03-30', 'working days'); ok(!L.p45Reminders({ placements: [fp], p45s: [], today: '2027-03-29', bank }).length && L.p45Reminders({ placements: [fp], p45s: [], today: '2027-03-30', bank }).length === 1 && !L.p45Reminders({ placements: [fp], p45s: [{ placement_id: 'p1' }], today: '2027-04-30', bank }).length && !L.p45Reminders({ placements: [{ ...fp, terms_set: 'adf' }], p45s: [], today: '2027-04-30', bank }).length, 'reminder');
ok(!/[\u2013\u2014]/.test(fs.readFileSync(new URL('../leavers.js', import.meta.url), 'utf8')), 'no long dashes');
console.log(`test-leavers: ${n} checks passed`);
