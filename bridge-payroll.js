// Build 78: Perm Bridge weekly cycle and weekly payroll. Pure functions only (no database, no email), tested in scripts/test-bridge-payroll.mjs.
//
// The week (Monday to Sunday) that has been worked runs like this:
//   Monday after the week:  the hours Daniel Brown entered go to the worker and to the site manager to confirm (each email reviewed first)
//   Tuesday after the week: anyone who has not answered by the cut-off hour (17:00 London by default) is taken as confirmed, and that is noted.
//                           A Query from either of them stops that. Once confirmed, the invoice is raised and waits to be reviewed and sent,
//                           then the payroll email for the week waits for review to go to the accountant.
//   Friday after the week:  pay day. Daniel Brown marks the run paid, then adds each payslip, which is emailed to the worker after review.
// Example: week Mon 30 Nov to Sun 6 Dec 2026, emails on Mon 7 Dec, auto-confirm on Tue 8 Dec, paid on Fri 11 Dec.

import { expectsHours, finalInRun, finalPayLines, leaverFacts } from './leavers.js'; // build 100

export const WEEK_DEFAULTS = {
  accountant_fee_run: 20,   // GBP the accountant charges for one weekly payroll run, whoever is in it
  auto_confirm_hour: 17,    // hours not confirmed or queried by this hour (London) on the Tuesday are taken as confirmed
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const num = (v, d = 0) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : d; };
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const isISO = s => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const dow = iso => new Date(iso + 'T00:00:00Z').getUTCDay();

export function weekSettings(stored) {
  const o = stored && typeof stored === 'object' ? stored : {};
  const fee = num(o.accountant_fee_run, WEEK_DEFAULTS.accountant_fee_run);
  const hr = Math.round(num(o.auto_confirm_hour, WEEK_DEFAULTS.auto_confirm_hour));
  return { accountant_fee_run: fee >= 0 ? round2(fee) : WEEK_DEFAULTS.accountant_fee_run, auto_confirm_hour: hr >= 9 && hr <= 23 ? hr : WEEK_DEFAULTS.auto_confirm_hour };
}

// London date and hour for a moment in time
export function londonParts(now = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

// ---- the dates of one week's cycle ----
const working = (iso, bank) => { const d = dow(iso); return d !== 0 && d !== 6 && !(bank && bank.has(iso)); };
export const confirmAskDate = weekStart => addDays(weekStart, 7);   // the Monday after
export const confirmDeadlineDate = weekStart => addDays(weekStart, 8); // the Tuesday after
// pay day is the Friday after the week; on a bank holiday it moves back to the working day before
export function payDateFor(weekStart, bank) {
  let d = addDays(weekStart, 11);
  for (let i = 0; i < 7 && !working(d, bank); i++) d = addDays(d, -1);
  return d;
}
// the week that is paid on or around a date: the week that ended on the Sunday before the Monday of that date's week
export const weekPaidIn = iso => addDays(mondayOf(iso), -7);
export function pastDeadline(weekStart, now, st = WEEK_DEFAULTS) {
  const l = londonParts(now), dl = confirmDeadlineDate(weekStart);
  return l.date > dl || (l.date === dl && l.hour >= weekSettings(st).auto_confirm_hour);
}
export const runIdFor = weekStart => 'bw-' + weekStart;
export function weekLabel(weekStart) {
  const f = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
  return `${f(weekStart)} to ${f(addDays(weekStart, 6))}`;
}
export const ukDate = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', '') : '');
const gbp = n => '£' + (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- confirmations: one for the site manager (client) and one for the worker, per timesheet ----
// status: pending (waiting), confirmed, queried, auto (no answer by the cut-off), resolved (a query Daniel Brown has dealt with)
export function confirmState(confs, timesheetId) {
  const mine = (confs || []).filter(c => c.timesheet_id === timesheetId);
  const of = who => mine.find(c => c.who === who) || null;
  const client = of('client'), worker = of('worker');
  const open = mine.filter(c => c.status === 'queried');
  return {
    client, worker,
    asked: mine.length > 0,
    sent: mine.some(c => c.sent_at),
    allSent: mine.length > 0 && mine.every(c => c.sent_at || ['confirmed', 'queried'].includes(c.status)),
    queried: open.length > 0,
    clientDone: !!client && ['confirmed', 'auto'].includes(client.status),
    pending: mine.filter(c => c.status === 'pending'),
  };
}
// what happens to a draft week once the site manager answers or the cut-off passes
//   'approve' - approve the week (then invoice and payroll follow)
//   'hold'    - a query is open, nothing moves until Daniel Brown deals with it
//   'wait'    - still waiting for answers
//   'not_sent' - the confirmation emails have not been sent, so nothing can be taken as confirmed
export function confirmDecision(t, confs, now, st = WEEK_DEFAULTS) {
  if (!t || t.status !== 'draft') return { action: 'none' };
  const s = confirmState(confs, t.id);
  if (!s.asked) return { action: 'none' };
  if (s.queried) return { action: 'hold', state: s };
  // the site manager's confirmation is what the invoice rests on, so it does not wait for the worker
  if (s.clientDone) return { action: 'approve', state: s, auto: [] };
  if (!pastDeadline(t.week_start, now, st)) return { action: 'wait', state: s };
  if (!s.allSent) return { action: 'not_sent', state: s };
  // an email sent late (for example a week entered after the event) still gets a full day to be answered
  if (s.pending.some(c => tooFresh(c, now))) return { action: 'wait', state: s, fresh: true };
  // past the cut-off: everyone still pending is taken as confirmed
  return { action: 'approve', state: s, auto: s.pending.map(c => c.id) };
}
export const GRACE_HOURS = 24;
const tooFresh = (c, now) => !!c.sent_at && (new Date(now).getTime() - Date.parse(c.sent_at)) < GRACE_HOURS * 3600 * 1000;
// after the cut-off, anyone still pending on a week that has already moved on is noted as auto-confirmed
export function lateAutoIds(t, confs, now, st = WEEK_DEFAULTS) {
  if (!t || t.status === 'draft' || !pastDeadline(t.week_start, now, st)) return [];
  return (confs || []).filter(c => c.timesheet_id === t.id && c.status === 'pending' && c.sent_at && !tooFresh(c, now)).map(c => c.id);
}
export function approvedByText(s, autoIds) {
  const c = s.client;
  if (!c) return 'Confirmed';
  if ((autoIds || []).includes(c.id)) return `Auto-confirmed: ${c.name || 'site manager'} did not confirm or query by the Tuesday cut-off`;
  return `${c.name || c.email} (confirmed online)`;
}

// ---- the weekly payroll run ----
// The run for week W pays every approved or invoiced week up to W that has not been paid in a monthly payroll (payroll_month)
// or in another weekly run (pay_run), so a week that was confirmed late is never missed. Holiday payouts on leaving go in the
// first run whose pay date is on or after the payout date.
export function weekRun({ weekStart, payDate, placements, allPlacements, timesheets, confs, invoices, starters, runs, fee, today }) {
  const id = runIdFor(weekStart);
  const prior = (runs || []).find(r => r.id === id) || null;
  const pl = id2 => (placements || []).find(p => p.id === id2) || {};
  const rows = (timesheets || []).filter(t => t.status !== 'draft' && t.week_start <= weekStart && !t.payroll_month && (!t.pay_run || t.pay_run === id));
  const payouts = (placements || []).filter(p => num(p.holiday_payout_pay) > 0 && isISO(p.holiday_payout_date) && p.holiday_payout_date <= payDate && !p.holiday_payout_month && (!p.holiday_payout_run || p.holiday_payout_run === id));
  const by = new Map();
  const get = p => { if (!by.has(p.id)) by.set(p.id, { placement_id: p.id, name: p.candidate_name || '', company: p.company || '', role: p.role || '', email: p.worker_email || '', pay_rate: num(p.pay_rate), weeks: [], payout: null }); return by.get(p.id); };
  rows.forEach(t => {
    const p = pl(t.placement_id); if (!p.id) return;
    const accrued = t.hol_mode === 'accrued';
    const holiday = accrued ? round2(num(t.holiday_paid)) : round2(num(t.holiday));
    const c = confirmState(confs, t.id);
    const ssp = round2(num(t.ssp_pay)); // build 92: Statutory Sick Pay is pay, so it is in gross
    const sickDates = String(t.sick_dates || '').split(',').filter(Boolean);
    get(p).weeks.push({ id: t.id, weekStart: t.week_start, std: num(t.std_hours), ot: num(t.ot_hours), basic: round2(num(t.basic)), overtime: round2(num(t.overtime)), holiday, holidayHours: accrued ? num(t.hol_hours) : 0, mode: accrued ? 'accrued' : 'rolled',
      ssp, sickDates, sspDays: num(t.ssp_days),
      gross: round2(num(t.gross) + holiday + ssp), employerNi: round2(num(t.emp_ni)), pension: round2(num(t.pension)), net: round2(num(t.net)), invoice: t.invoice_number || '', late: t.week_start < weekStart,
      confirmedBy: t.approved_by || '', auto: !!t.auto_confirmed_at || (c.client && c.client.status === 'auto'), workerQueried: !!(c.worker && c.worker.status === 'queried') });
  });
  payouts.forEach(p => { get(p).payout = { hours: num(p.holiday_payout_hours), pay: round2(num(p.holiday_payout_pay)), date: p.holiday_payout_date }; });
  const workers = [...by.values()].map(w => {
    w.weeks.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    const t = k => round2(w.weeks.reduce((a, x) => a + x[k], 0));
    const po = w.payout ? w.payout.pay : 0;
    const gross = round2(t('gross') + po);
    const p = pl(w.placement_id); // build 100: is this the last pay for someone who has left?
    const final = finalInRun(p, { placements: allPlacements || placements, timesheets, weekIds: w.weeks.map(x => x.id), payout: !!w.payout, runId: id }) ? leaverFacts(p) : null;
    return { ...w, final, hours: round2(t('std') + t('ot')), holidayHours: t('holidayHours'), holiday: round2(t('holiday') + po), ssp: t('ssp'), gross, employerNi: t('employerNi'), pension: t('pension'), charged: t('net') };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const tot = k => round2(workers.reduce((a, w) => a + w[k], 0));
  const accountantFee = workers.length ? round2(num(fee, WEEK_DEFAULTS.accountant_fee_run)) : 0;
  const gross = tot('gross'), employerNi = tot('employerNi'), pension = tot('pension'), charged = tot('charged');
  const employerCost = round2(gross + employerNi + pension);
  const totals = { workers: workers.length, hours: tot('hours'), holidayHours: tot('holidayHours'), holiday: tot('holiday'), ssp: tot('ssp'), gross, employerNi, pension, employerCost, accountantFee, totalCost: round2(employerCost + accountantFee), charged, margin: round2(charged - employerCost - accountantFee) };

  // what still needs doing before this week can be paid
  const warnings = [];
  const active = (placements || []).filter(p => expectsHours(p, weekStart)); // build 81: not once they are on the client payroll
  active.forEach(p => {
    const t = (timesheets || []).find(x => x.placement_id === p.id && x.week_start === weekStart);
    if (!t) warnings.push({ level: 'red', text: `No hours entered for ${p.candidate_name} for this week.` });
    else if (t.status === 'draft') {
      const c = confirmState(confs, t.id);
      if (c.queried) warnings.push({ level: 'red', text: `${p.candidate_name}: hours queried by ${[c.client, c.worker].filter(x => x && x.status === 'queried').map(x => x.who === 'client' ? 'the site manager' : 'the worker').join(' and ')}. Not paid or invoiced until you sort it.` });
      else if (!c.asked) warnings.push({ level: 'amber', text: `${p.candidate_name}: hours entered but not sent to be confirmed yet.` });
      else if (!c.allSent) warnings.push({ level: 'amber', text: `${p.candidate_name}: the confirmation emails are still waiting in Emails to review.` });
      else warnings.push({ level: 'amber', text: `${p.candidate_name}: waiting for the hours to be confirmed (taken as confirmed at the Tuesday cut-off).` });
    }
  });
  workers.forEach(w => {
    w.weeks.forEach(x => {
      if (!x.invoice) warnings.push({ level: 'amber', text: `${w.name}, week of ${ukDate(x.weekStart)}: no invoice raised yet.` });
      else {
        const inv = (invoices || []).find(i => i.id === x.invoice || i.number === x.invoice);
        if (inv && inv.status === 'draft') warnings.push({ level: 'amber', text: `${w.name}: invoice ${x.invoice} is raised but not sent to the client yet.` });
      }
      if (x.workerQueried) warnings.push({ level: 'amber', text: `${w.name} queried the hours for the week of ${ukDate(x.weekStart)}. Check before paying.` });
    });
    const s = (starters || []).find(r => r.placement_id === w.placement_id);
    if (!s || !s.submitted_at) warnings.push({ level: 'red', text: `${w.name} has not sent their starter details (P45 or starter checklist and bank details).` });
    else if (!s.accountant_sent_at) warnings.push({ level: 'amber', text: `${w.name}'s starter details have not been sent to the accountant yet.` });
  });
  const late = workers.flatMap(w => w.weeks.filter(x => x.late).map(x => `${w.name}, week of ${ukDate(x.weekStart)}`));
  if (late.length) warnings.push({ level: 'info', text: `Includes earlier weeks not paid before: ${late.join('; ')}.` });

  return {
    id, weekStart, weekEnd: addDays(weekStart, 6), label: weekLabel(weekStart), payDate, workers, totals, warnings,
    timesheetIds: rows.map(t => t.id), payoutIds: payouts.map(p => p.id),
    status: prior ? prior.status : (workers.length ? 'ready' : 'empty'), prior,
    overdue: !!(prior ? prior.status !== 'paid' : workers.length) && !!today && today > payDate,
  };
}

// the figures kept when the payroll email goes, so a later change shows up as a difference
export const runFingerprint = run => [run.totals.gross, run.totals.employerNi, run.totals.pension, run.timesheetIds.slice().sort().join(','), run.payoutIds.slice().sort().join(',')].concat(run.workers.some(w => w.final) ? [run.workers.filter(w => w.final).map(w => `${w.placement_id}:${w.final.leave_date}`).sort().join(',')] : []).join('|');

// ---- the email to the accountant (opened for review, never sent from here) ----
export function payrollEmailWeek(run, { signer, accountantName } = {}) {
  const hi = accountantName ? `Hi ${String(accountantName).split(/\s+/)[0]},` : 'Hi,';
  const lines = [hi, '', `Please process the weekly payroll for our temporary workers (Perm Bridge) for the week ${run.label}, to be paid on ${ukDate(run.payDate)}.`, ''];
  run.workers.forEach(w => {
    const fin = finalPayLines(w);
    lines.push(`${w.name}${w.role ? ' (' + w.role + ')' : ''}, placed with ${w.company}`, ...fin.head);
    w.weeks.forEach(x => {
      const parts = [`${x.std} standard hours`]; if (x.ot) parts.push(`${x.ot} overtime hours`);
      lines.push(`- Week commencing ${ukDate(x.weekStart)}${x.late ? ' (earlier week, not paid before)' : ''}: ${parts.join(' and ')}, basic ${gbp(x.basic)}${x.overtime ? ', overtime ' + gbp(x.overtime) : ''}${x.mode === 'accrued' ? (x.holidayHours ? `, holiday taken ${x.holidayHours} hours paid ${gbp(x.holiday)}` : '') : ', holiday pay (rolled up) ' + gbp(x.holiday)}${x.ssp ? `, Statutory Sick Pay ${gbp(x.ssp)} for ${x.sspDays} day${x.sspDays === 1 ? '' : 's'}` : ''}, gross pay ${gbp(x.gross)}`);
      if (x.sickDates && x.sickDates.length) lines.push(`  Off sick: ${x.sickDates.map(sickDay).join(', ')}${x.ssp ? '' : ' (no SSP due, 28 week limit reached)'}`);
    });
    if (w.payout) lines.push(`- Holiday payout on leaving (${w.payout.hours} untaken accrued hours): ${gbp(w.payout.pay)}`);
    lines.push(`- Total gross pay: ${gbp(w.gross)}${w.holiday || w.ssp ? ' (includes ' + [w.holiday ? gbp(w.holiday) + ' holiday pay' : '', w.ssp ? gbp(w.ssp) + ' Statutory Sick Pay' : ''].filter(Boolean).join(' and ') + ')' : ''}`);
    if (w.pension) lines.push(`- Employer pension: ${gbp(w.pension)}`);
    if (fin.foot.length) lines.push('', ...fin.foot);
    lines.push('');
  });
  lines.push(`Total gross pay this week: ${gbp(run.totals.gross)}`);
  // build 79.1: no employer NI is paid on these workers (covered by the Employment Allowance, confirmed by the accountant 7 Dec 2026)
  lines.push('', 'Employer National Insurance is covered by our Employment Allowance, so no employer NI is due for these workers.');
  if (run.totals.ssp) lines.push('', `Statutory Sick Pay this week: ${gbp(run.totals.ssp)}. It is paid from the first day of sickness at the lower of the weekly rate or 80% of average weekly earnings, for the days they normally work. Please put it through as SSP on the payslip.`);
  lines.push('', 'The pay file is attached. They are paid for the hours worked. Holiday accrues as hours and is only paid when taken, or as a payout of any untaken balance when they leave.');
  lines.push('', 'Please send the payslips back to me once the run is done and I will pass them on.');
  lines.push('', 'Thank you,', signer || 'Daniel Brown', 'Live 2 Help Recruitment');
  const leavers = run.workers.filter(w => w.final).map(w => w.name);
  return { subject: `Weekly payroll - Perm Bridge - week ${run.label} - pay date ${ukDate(run.payDate)}${leavers.length ? ` - final pay for ${leavers.join(' and ')}` : ''}`, text: lines.join('\n') };
}

// ---- the hours confirmation email (to the site manager and to the worker) ----
export function confirmEmail({ payFrequency, who, name, worker, company, role, weekStart, std, ot, hol, sick, link, deadlineHour, sender }) {
  const sickDays = String(sick || '').split(',').filter(Boolean); // build 92
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const hrs = [`Hours worked: ${num(std)}${num(ot) ? '' : ' (not including breaks, which are unpaid)'}`, num(ot) ? `Overtime hours: ${num(ot)}` : '', num(ot) ? `Total: ${round2(num(std) + num(ot))} hours worked, not including breaks, which are unpaid` : '', num(hol) ? `Holiday taken: ${num(hol)} hours` : '', sickDays.length ? `Off sick: ${sickDays.map(sickDay).join(', ')}` : ''].filter(Boolean).join('\n');
  const tue = ukDate(confirmDeadlineDate(weekStart));
  const h = String(deadlineHour == null ? WEEK_DEFAULTS.auto_confirm_hour : deadlineHour).padStart(2, '0') + ':00';
  const text = who === 'client'
    ? `Hi ${first || 'there'},\n\nPlease confirm the hours ${worker}${role ? ' (' + role + ')' : ''} worked at ${company} for the week ${weekLabel(weekStart)}:\n\n${hrs}\n\nConfirm them here, or if they are not right, enter the hours actually worked:\n${link}\n\nIf we have not heard from you by ${h} on ${tue}, the hours are taken as confirmed, as set out in the placement confirmation, and the invoice follows.\n\nKind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment`
    : `Hi ${first || 'there'},\n\nThese are the hours we have for you at ${company} for the week ${weekLabel(weekStart)}:\n\n${hrs}\n\nPlease check them and confirm, or if they are not right, enter the hours you actually worked:\n${link}\n\nIf we have not heard from you by ${h} on ${tue}, we will take them as right and they will be paid ${payFrequency === 'monthly' ? 'in the monthly payroll on the last working day of the month' : 'on ' + ukDate(addDays(weekStart, 11))}.\n\nKind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment`;
  return { subject: `${who === 'client' ? 'Please confirm hours' : 'Your hours'} - ${worker} - week ${weekLabel(weekStart)}`, text };
}

// build 92: "Mon 21 Dec"
const sickDay = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '') : iso);

export function payslipEmail({ name, weekLabel: wl, payDate, sender }) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return { subject: `Your payslip - pay date ${ukDate(payDate)}`, text: `Hi ${first},\n\nPlease find your payslip attached for the week ${wl}, paid on ${ukDate(payDate)}.\n\nIf anything does not look right, reply to this email and we will look into it.\n\nKind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment` };
}

// ---- reminders: what Daniel Brown sees on Today and gets as a task ----
// runs: Bridge Pay Runs. weeks: [{ weekStart, workers, payDate }] for weeks that have someone to pay (from weekRun).
export function bridgeBanner({ today, runs, weeks }) {
  const out = [];
  (weeks || []).forEach(w => {
    if (!w.workers) return;
    const r = (runs || []).find(x => x.id === runIdFor(w.weekStart));
    const st = r ? r.status : 'ready';
    if (st === 'paid') return;
    const deadline = confirmDeadlineDate(w.weekStart);
    if (st !== 'emailed' && today >= deadline) out.push({ key: `bridge-payroll-email-${w.weekStart}`, level: today > w.payDate ? 'overdue' : today === w.payDate ? 'today' : 'soon', weekStart: w.weekStart, payDate: w.payDate,
      text: `Perm Bridge payroll for the week ${weekLabel(w.weekStart)} has not gone to the accountant yet. Pay date ${ukDate(w.payDate)}.` });
    else if (st === 'emailed' && today >= w.payDate) out.push({ key: `bridge-payroll-paid-${w.weekStart}`, level: today > w.payDate ? 'overdue' : 'today', weekStart: w.weekStart, payDate: w.payDate,
      text: `Perm Bridge pay day ${ukDate(w.payDate)} for the week ${weekLabel(w.weekStart)}: mark it paid once the money has gone, then add the payslips.` });
  });
  const rank = { overdue: 0, today: 1, soon: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.weekStart.localeCompare(b.weekStart));
}

// tasks for the daily job (keys make each one once only; the auto task sweep closes them when the thing is done)
export function mondayTasks({ today, placements, timesheets, confs }) {
  const tasks = [];
  if (dow(today) !== 1) return tasks;
  const wk = addDays(today, -7);
  (placements || []).filter(p => expectsHours(p, wk)).forEach(p => {
    const t = (timesheets || []).find(x => x.placement_id === p.id && x.week_start === wk);
    if (!t) tasks.push({ key: `bridge-hours-${p.id}-${wk}`, title: `Enter last week's hours for ${p.candidate_name} (${p.company})`, context: 'Perm Bridge > Timesheets. Adding the hours prepares the confirmation emails to the site manager and the worker for you to review and send.' });
    else if (t.status === 'draft' && !confirmState(confs, t.id).allSent) tasks.push({ key: `bridge-confirm-${t.id}`, title: `Send the hours confirmation emails for ${p.candidate_name}`, context: 'Home > Emails to review. They are taken as confirmed at the Tuesday cut-off only once they have been sent.' });
  });
  return tasks;
}
