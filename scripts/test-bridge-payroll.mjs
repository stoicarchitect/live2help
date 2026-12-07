// Build 78 test: Perm Bridge weekly cycle (confirmations, Tuesday auto-confirm, weekly payroll run, emails, reminders).
//   node scripts/test-bridge-payroll.mjs
import assert from 'assert';
import * as w from '../bridge-payroll.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }; const eq = (a, e, m) => { assert.strictEqual(a, e, `${m}: got ${a}, wanted ${e}`); n++; };
const near = (a, e, m, t = 0.011) => { assert.ok(Math.abs(a - e) <= t, `${m}: got ${a}, wanted ${e}`); n++; };

// ---- the cycle for the week Mon 30 Nov to Sun 6 Dec 2026 (Dan's example) ----
const wk = '2026-11-30';
eq(w.confirmAskDate(wk), '2026-12-07', 'confirmation emails on Monday 7 Dec');
eq(w.confirmDeadlineDate(wk), '2026-12-08', 'cut-off on Tuesday 8 Dec');
eq(w.payDateFor(wk, new Set()), '2026-12-11', 'paid on Friday 11 Dec');
eq(w.weekPaidIn('2026-12-11'), wk, 'the week paid on Friday 11 Dec is the week of 30 Nov');
eq(w.runIdFor(wk), 'bw-2026-11-30', 'run id');
ok(/Mon 30 Nov to Sun 6 Dec/.test(w.weekLabel(wk)), 'week label');
// Good Friday 2 Apr 2027: the week of 22 Mar is paid on Thursday 1 Apr
eq(w.payDateFor('2027-03-22', new Set(['2027-04-02'])), '2027-04-01', 'pay day on a bank holiday moves back a day');
// Christmas 2026: Fri 25 Dec bank holiday, week of 14 Dec paid Thu 24 Dec
eq(w.payDateFor('2026-12-14', new Set(['2026-12-25', '2026-12-28'])), '2026-12-24', 'Christmas Day pay moves to Christmas Eve');

// ---- settings ----
eq(w.weekSettings({}).accountant_fee_run, 20, 'accountant fee is GBP 20 a run by default');
eq(w.weekSettings({}).auto_confirm_hour, 17, 'cut-off 17:00 by default');
eq(w.weekSettings({ accountant_fee_run: '25', auto_confirm_hour: '12' }).accountant_fee_run, 25, 'fee can be changed');
eq(w.weekSettings({ auto_confirm_hour: '3' }).auto_confirm_hour, 17, 'silly cut-off hour falls back to 17');

// ---- London time and the cut-off ----
// 8 Dec 2026 is GMT, so 16:59Z is 16:59 London and 17:00Z is 17:00
ok(!w.pastDeadline(wk, new Date('2026-12-08T16:59:00Z')), 'not past the cut-off at 16:59 on Tuesday');
ok(w.pastDeadline(wk, new Date('2026-12-08T17:00:00Z')), 'past the cut-off at 17:00 on Tuesday');
ok(!w.pastDeadline(wk, new Date('2026-12-07T09:00:00Z')), 'not past on Monday');
ok(w.pastDeadline(wk, new Date('2026-12-09T08:00:00Z')), 'past on Wednesday');
// summer time: 16:30Z on Tue 9 Jun 2026 is 17:30 London
ok(w.pastDeadline('2026-06-01', new Date('2026-06-09T16:30:00Z')), 'British Summer Time is used for the cut-off');
eq(w.londonParts(new Date('2026-06-09T23:30:00Z')).date, '2026-06-10', 'London date after midnight in summer');

// ---- confirmations ----
const t = { id: 'bt-1', placement_id: 'bp-1', week_start: wk, status: 'draft' };
const c = (who, status, sent = true, extra = {}) => ({ id: `c-${who}`, timesheet_id: 'bt-1', who, status, name: who === 'client' ? 'Shaun Site' : 'Thomas Worker', email: who + '@x.com', sent_at: sent ? '2026-12-07T09:00:00Z' : '', ...extra });
const mon = new Date('2026-12-07T10:00:00Z'), tueLate = new Date('2026-12-08T17:05:00Z');
eq(w.confirmDecision(t, [], mon).action, 'none', 'no confirmations asked yet: nothing happens');
eq(w.confirmDecision(t, [c('client', 'pending'), c('worker', 'pending')], mon).action, 'wait', 'waiting on Monday');
eq(w.confirmDecision(t, [c('client', 'confirmed'), c('worker', 'pending')], mon).action, 'approve', 'site manager confirms: approve straight away');
eq(w.confirmDecision(t, [c('client', 'pending'), c('worker', 'confirmed')], mon).action, 'wait', 'worker alone does not approve');
eq(w.confirmDecision(t, [c('client', 'confirmed'), c('worker', 'queried')], mon).action, 'hold', 'a worker query holds the invoice');
eq(w.confirmDecision(t, [c('client', 'queried'), c('worker', 'pending')], tueLate).action, 'hold', 'a client query is never auto-confirmed');
const auto = w.confirmDecision(t, [c('client', 'pending'), c('worker', 'pending')], tueLate);
eq(auto.action, 'approve', 'no answer by Tuesday 17:00: approved');
eq(auto.auto.length, 2, 'both noted as auto-confirmed');
ok(/Auto-confirmed/.test(w.approvedByText(auto.state, auto.auto)), 'approved by text says auto-confirmed');
eq(w.approvedByText(w.confirmState([c('client', 'confirmed')], 'bt-1'), []), 'Shaun Site (confirmed online)', 'approved by the site manager online');
eq(w.confirmDecision(t, [c('client', 'pending', false), c('worker', 'pending')], tueLate).action, 'not_sent', 'never auto-confirmed if the email was not sent');
eq(w.confirmDecision({ ...t, status: 'approved' }, [c('client', 'pending')], tueLate).action, 'none', 'an approved week is left alone');
eq(w.confirmDecision(t, [c('client', 'confirmed'), c('worker', 'queried', true, { status: 'resolved' })].map(x => x.who === 'worker' ? { ...x, status: 'resolved' } : x), mon).action, 'approve', 'a resolved query no longer holds');
// a week entered after the event: the emails go out on Thursday 10 Dec, so they get until Friday 11 Dec to answer
const lateSent = [c('client', 'pending', true, { sent_at: '2026-12-10T09:00:00Z' }), c('worker', 'pending', true, { sent_at: '2026-12-10T09:00:00Z' })];
eq(w.confirmDecision(t, lateSent, new Date('2026-12-10T15:00:00Z')).action, 'wait', 'late email: not auto-confirmed the same day');
eq(w.confirmDecision(t, lateSent, new Date('2026-12-11T09:30:00Z')).action, 'approve', 'late email: auto-confirmed a day later');
eq(w.lateAutoIds({ ...t, status: 'invoiced' }, [c('worker', 'pending', true, { sent_at: '2026-12-10T09:00:00Z' })], new Date('2026-12-10T12:00:00Z')).length, 0, 'late worker email gets a day too');
eq(w.lateAutoIds({ ...t, status: 'invoiced' }, [c('client', 'confirmed'), c('worker', 'pending')], tueLate).join(), 'c-worker', 'worker still pending after the cut-off is noted as auto');
eq(w.lateAutoIds({ ...t, status: 'invoiced' }, [c('worker', 'pending')], mon).length, 0, 'not before the cut-off');

// ---- the weekly run ----
const placements = [
  { id: 'bp-1', candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', worker_email: 't@x.com', pay_rate: '16', status: 'active', start_date: '2026-11-16' },
  { id: 'bp-2', candidate_name: 'Jason Joiner', company: 'MSF', role: 'Bench Joiner', worker_email: 'j@x.com', pay_rate: '15', status: 'active', start_date: '2026-11-30' },
];
const ts = (id, pid, week, status, extra = {}) => ({ id, placement_id: pid, week_start: week, status, std_hours: '37.5', ot_hours: '0', basic: '600', overtime: '0', gross: '600', holiday: '72.42', hol_mode: 'accrued', hol_hours: '0', holiday_paid: '0', emp_ni: '75.6', pension: '0', net: '871.5', invoice_number: status === 'invoiced' ? 'L2H-2026-0' + id.slice(-1) : '', ...extra });
const timesheets = [
  ts('bt-a', 'bp-1', '2026-11-23', 'invoiced', { payroll_month: '2026-11' }), // paid in the November monthly payroll
  ts('bt-b', 'bp-1', wk, 'invoiced'),
  ts('bt-c', 'bp-2', wk, 'approved', { basic: '562.5', gross: '562.5', emp_ni: '69.98', net: '800', hol_hours: '7.5', holiday_paid: '112.5' }),
  ts('bt-d', 'bp-1', '2026-11-16', 'invoiced'), // an earlier week never paid
  ts('bt-e', 'bp-1', '2026-12-07', 'draft'), // next week, not part of this run
];
const invoices = [{ id: 'L2H-2026-0b', status: 'draft' }, { id: 'L2H-2026-0d', status: 'sent' }];
const starters = [{ placement_id: 'bp-1', submitted_at: 'x', accountant_sent_at: 'y' }, { placement_id: 'bp-2', submitted_at: 'x', accountant_sent_at: '' }];
const run = w.weekRun({ weekStart: wk, payDate: '2026-12-11', placements, timesheets, confs: [], invoices, starters, runs: [], fee: 20, today: '2026-12-08' });
eq(run.id, 'bw-2026-11-30', 'run id');
eq(run.workers.length, 2, 'two workers');
eq(run.timesheetIds.sort().join(), 'bt-b,bt-c,bt-d', 'this week and the unpaid earlier week, not the monthly-paid week or next week');
const tom = run.workers.find(x => x.name === 'Thomas Polisher'), jay = run.workers.find(x => x.name === 'Jason Joiner');
eq(tom.weeks.length, 2, 'Thomas has two weeks');
ok(tom.weeks[0].late && !tom.weeks[1].late, 'earlier week marked late');
near(tom.gross, 1200, 'Thomas gross: two weeks, no holiday taken (accrued)');
near(jay.gross, 675, 'Jason gross includes 7.5 hours holiday taken');
near(jay.holiday, 112.5, 'Jason holiday pay');
near(run.totals.gross, 1875, 'total gross');
near(run.totals.employerNi, 221.18, 'employer NI');
eq(run.totals.accountantFee, 20, 'accountant fee once per run, not per worker');
near(run.totals.employerCost, 2096.18, 'employer cost');
near(run.totals.totalCost, 2116.18, 'cost with the accountant fee');
near(run.totals.charged, 2543, 'charged to the client');
near(run.totals.margin, 426.82, 'margin after wages, NI and the accountant fee');
ok(run.warnings.some(x => /invoice L2H-2026-0b is raised but not sent/.test(x.text)), 'warns about the invoice not sent');
ok(run.warnings.some(x => /Jason Joiner, week of .*no invoice raised/.test(x.text)), 'warns about the week with no invoice');
ok(run.warnings.some(x => /Jason Joiner's starter details have not been sent to the accountant/.test(x.text)), 'warns about starter details not sent on');
ok(run.warnings.some(x => x.level === 'info' && /earlier weeks/.test(x.text)), 'notes the late week');
eq(run.status, 'ready', 'ready to send');
ok(!run.overdue, 'not overdue before pay day');
ok(w.weekRun({ weekStart: wk, payDate: '2026-12-11', placements, timesheets, confs: [], invoices, starters, runs: [], fee: 20, today: '2026-12-12' }).overdue, 'overdue after pay day while not paid');
// a week already paid in another run is not paid again
const after = w.weekRun({ weekStart: '2026-12-07', payDate: '2026-12-18', placements, timesheets: timesheets.map(x => (['bt-b', 'bt-c', 'bt-d'].includes(x.id) ? { ...x, pay_run: 'bw-2026-11-30' } : x)), confs: [], invoices, starters, runs: [], fee: 20, today: '2026-12-14' });
eq(after.workers.length, 0, 'nothing paid twice (next week is still a draft)');
eq(after.totals.accountantFee, 0, 'no fee when nobody is paid');
ok(after.warnings.some(x => /Thomas Polisher: hours entered but not sent/.test(x.text)), 'next week: hours entered but not sent');
ok(after.warnings.some(x => x.level === 'red' && /No hours entered for Jason Joiner/.test(x.text)), 'next week: Jason missing');
// the same run, rebuilt after its email went, still contains its own weeks
const same = w.weekRun({ weekStart: wk, payDate: '2026-12-11', placements, timesheets: timesheets.map(x => (['bt-b', 'bt-c', 'bt-d'].includes(x.id) ? { ...x, pay_run: 'bw-2026-11-30' } : x)), confs: [], invoices, starters, runs: [{ id: 'bw-2026-11-30', status: 'emailed' }], fee: 20, today: '2026-12-10' });
eq(same.timesheetIds.length, 3, 'a run keeps its own weeks');
eq(same.status, 'emailed', 'status comes from the stored run');
eq(w.runFingerprint(same), w.runFingerprint(run), 'fingerprint unchanged when nothing changed');
// holiday payout on leaving
const pl2 = placements.map(p => (p.id === 'bp-2' ? { ...p, status: 'transferred', holiday_payout_pay: '68', holiday_payout_hours: '4.5', holiday_payout_date: '2026-12-09' } : p));
const withPayout = w.weekRun({ weekStart: wk, payDate: '2026-12-11', placements: pl2, timesheets, confs: [], invoices, starters, runs: [], fee: 20, today: '2026-12-08' });
near(withPayout.workers.find(x => x.name === 'Jason Joiner').gross, 743, 'holiday payout added to gross');
eq(withPayout.payoutIds.join(), 'bp-2', 'payout recorded on the run');
eq(w.weekRun({ weekStart: wk, payDate: '2026-12-11', placements: pl2.map(p => (p.id === 'bp-2' ? { ...p, holiday_payout_month: '2026-11' } : p)), timesheets, confs: [], invoices, starters, runs: [], fee: 20 }).payoutIds.length, 0, 'payout already in a monthly payroll is not paid again');
// queried week shows red
const q = w.weekRun({ weekStart: '2026-12-07', payDate: '2026-12-18', placements, timesheets, confs: [{ id: 'q1', timesheet_id: 'bt-e', who: 'client', status: 'queried', sent_at: 'x' }], invoices, starters, runs: [], fee: 20 });
ok(q.warnings.some(x => x.level === 'red' && /queried by the site manager/.test(x.text)), 'queried hours are red');

// ---- emails ----
const em = w.payrollEmailWeek(run, { signer: 'Daniel Brown', accountantName: 'Sam Smith' });
ok(/^Hi Sam,/.test(em.text), 'greets the accountant by first name');
ok(/to be paid on Fri 11 Dec 2026/.test(em.text), 'pay date in the email');
ok(/earlier week, not paid before/.test(em.text), 'late week flagged for the accountant');
ok(/holiday taken 7.5 hours paid £112.50/.test(em.text), 'holiday taken in the email');
ok(/Total gross pay this week: £1,875.00/.test(em.text), 'total gross');
ok(/Pay date Fri 11 Dec 2026/i.test(em.subject) || /pay date Fri 11 Dec 2026/.test(em.subject), 'pay date in the subject');
ok(!/—|–/.test(em.text + em.subject), 'no em or en dashes in the payroll email');
ok(!/Employer National Insurance: £/.test(em.text) && /covered by our Employment Allowance, so no employer NI is due/.test(em.text), 'no employer NI amount in the accountant email, Employment Allowance noted (build 79.1)');
const ce = w.confirmEmail({ who: 'client', name: 'Shaun Site', worker: 'Thomas Polisher', company: 'MSF', role: 'Polisher', weekStart: wk, std: 37.5, ot: 2, hol: 0, link: 'https://x/y', deadlineHour: 17, sender: 'Daniel Brown' });
ok(/^Hi Shaun,/.test(ce.text) && /Hours worked: 37.5/.test(ce.text) && /Overtime hours: 2/.test(ce.text) && /Total: 39.5 hours worked, not including breaks, which are unpaid/.test(ce.text) && !/Holiday taken/.test(ce.text), 'client email lists the hours and says breaks are unpaid');
ok(/enter the hours actually worked/.test(ce.text), 'client email says they can enter the actual hours');
ok(/17:00 on Tue 8 Dec 2026/.test(ce.text), 'client email gives the cut-off');
ok(/taken as confirmed, as set out in the placement confirmation/.test(ce.text), 'client email points to the ADF');
const we = w.confirmEmail({ who: 'worker', name: 'Thomas Polisher', worker: 'Thomas Polisher', company: 'MSF', weekStart: wk, std: 37.5, ot: 0, hol: 7.5, link: 'https://x/z', sender: 'Daniel Brown' });
ok(/Holiday taken: 7.5 hours/.test(we.text) && /paid on Fri 11 Dec 2026/.test(we.text) && /Hours worked: 37.5 \(not including breaks, which are unpaid\)/.test(we.text), 'worker email lists hours without breaks, holiday and pay day');
ok(!/—|–/.test(ce.text + we.text + ce.subject + we.subject), 'no em or en dashes in the confirmation emails');
const wm = w.confirmEmail({ payFrequency: 'monthly', who: 'worker', name: 'Thomas Polisher', worker: 'Thomas Polisher', company: 'MSF', weekStart: wk, std: 37.5, ot: 0, hol: 0, link: 'https://x/z', sender: 'Daniel Brown' });
ok(/paid in the monthly payroll on the last working day of the month/.test(wm.text) && !/Fri 11 Dec/.test(wm.text), 'monthly worker email says monthly pay');
import('../bridge-docs.js').then(d => {
  const base = { company: 'MSF', candidate_name: 'T', role: 'P', hours_per_week: 37.5, pay_rate: 16, charge_rate: 23 };
  const st = { ot_pay_mult: 1.5, holiday_pct: 12.07, guarantee_weeks: 12, ot_charge_mult: 1.5, terms_days: 7, vat_pct: 0 };
  const txt = f => JSON.stringify(d.buildDoc('contract', d.docVars({ placement: { ...base, pay_frequency: f }, settings: st, today: '2026-12-04' })));
  assert.ok(/weekly in arrears \(each Friday\)/.test(txt('weekly')) && !/monthly in arrears/.test(txt('weekly')), 'weekly contract says weekly');
  assert.ok(/monthly in arrears/.test(txt('monthly')) && /Monthly through our payroll/.test(txt('monthly')), 'monthly contract says monthly');
  console.log('contract pay frequency wording: 2 checks passed');
});
const ps = w.payslipEmail({ name: 'Thomas Polisher', weekLabel: w.weekLabel(wk), payDate: '2026-12-11', sender: 'Daniel Brown' });
ok(/^Hi Thomas,/.test(ps.text) && /Fri 11 Dec 2026/.test(ps.subject), 'payslip email');

// ---- reminders ----
const weeks = [{ weekStart: wk, workers: 2, payDate: '2026-12-11' }];
eq(w.bridgeBanner({ today: '2026-12-07', runs: [], weeks }).length, 0, 'no banner on Monday');
const b1 = w.bridgeBanner({ today: '2026-12-08', runs: [], weeks });
eq(b1.length, 1, 'banner from Tuesday when the payroll email has not gone');
eq(b1[0].level, 'soon', 'soon on Tuesday');
eq(w.bridgeBanner({ today: '2026-12-11', runs: [], weeks })[0].level, 'today', 'today on pay day');
eq(w.bridgeBanner({ today: '2026-12-14', runs: [], weeks })[0].level, 'overdue', 'overdue after pay day');
eq(w.bridgeBanner({ today: '2026-12-10', runs: [{ id: 'bw-2026-11-30', status: 'emailed' }], weeks }).length, 0, 'no banner once emailed, before pay day');
ok(/mark it paid/.test(w.bridgeBanner({ today: '2026-12-11', runs: [{ id: 'bw-2026-11-30', status: 'emailed' }], weeks })[0].text), 'pay day banner asks to mark it paid');
eq(w.bridgeBanner({ today: '2026-12-14', runs: [{ id: 'bw-2026-11-30', status: 'paid' }], weeks }).length, 0, 'gone once paid');
eq(w.bridgeBanner({ today: '2026-12-14', runs: [], weeks: [{ weekStart: wk, workers: 0, payDate: '2026-12-11' }] }).length, 0, 'no banner when nobody to pay');
const mt = w.mondayTasks({ today: '2026-12-14', placements, timesheets, confs: [] });
eq(mt.length, 2, 'Monday: one task each');
ok(mt.some(x => /Send the hours confirmation emails for Thomas/.test(x.title)), 'Thomas has hours but emails not sent');
ok(mt.some(x => /Enter last week's hours for Jason/.test(x.title)), 'Jason has no hours');
eq(w.mondayTasks({ today: '2026-12-15', placements, timesheets, confs: [] }).length, 0, 'only on Mondays');
eq(w.mondayTasks({ today: '2026-12-14', placements, timesheets, confs: [{ id: 'z', timesheet_id: 'bt-e', who: 'client', status: 'pending', sent_at: 'x' }] }).length, 1, 'no task once the emails have gone');

console.log(`test-bridge-payroll: ${n} checks passed`);
