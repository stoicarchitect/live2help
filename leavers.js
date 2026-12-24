/* Build 100: Perm Bridge leavers - leaver notice, final pay, P45 and the archive (Dec 2026).
   Pure rules and wording only (no database, no email), tested in scripts/test-leavers.mjs.

   Someone is leaving our payroll when a move to the client payroll is planned or done, or when the assignment is ended.
   1. Leaver notice to the accountant: written when the move or the ending is confirmed. Asks them to hold the P45 until final pay has run.
   2. Final pay: the last payroll email is marked FINAL PAY - LEAVER, lists everything owed and asks for the P45.
   3. An assignment only closes once every week up to the leaving date is confirmed and invoiced, or marked "No hours that week".
      The untaken holiday is worked out at that moment, so it always includes the last week.
   4. The P45 is uploaded, emailed to the worker as a private link opened with their date of birth, and the placement is archived.
   Nothing here is ever sent on its own: every email waits in Emails to review.

   Thomas and Jason (the workers on the ADF, terms_set "adf") were told to the accountant by hand, so they get no notice, no
   final pay wording and no reminder. Their P45s can still be uploaded, sent and archived the same way. */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isISO = s => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const lc = s => String(s || '').trim().toLowerCase();
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
export const ukDay = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', '') : '');
const gbp = n => '£' + (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const P45_REMIND_DAYS = 5;   // working days after final pay
export const P45_LINK_DAYS = 30;    // how long the worker's link works, from when the email is sent
export const P45_TRIES = 5;         // wrong dates of birth before the link locks for an hour
export const P45_MAX_FAILS = 15;    // wrong dates of birth in all before a new email is needed

// ---- who is leaving ----
export const isEnding = p => !!p && p.end_status === 'ending';
export const isClosed = p => !!p && ['ended', 'transferred'].includes(p.status);
export const isLeaving = p => !!p && (['planned', 'raising', 'joined'].includes(p.join_status) || isEnding(p) || isClosed(p));
// handled by the dashboard (everyone except the two workers on the ADF)
export const autoLeaver = p => !!p && p.terms_set !== 'adf';
const weekList = p => String((p && p.no_hours_weeks) || '').split(',').map(s => s.trim()).filter(isISO);
export const noHoursWeeks = weekList;

// going straight on to another assignment on our payroll (starting no more than a week after they leave), so not a leaver
const sameWorker = (a, b) => (a.candidate_ref && b.candidate_ref ? a.candidate_ref === b.candidate_ref : lc(a.candidate_name) === lc(b.candidate_name) && (!a.worker_email || !b.worker_email || lc(a.worker_email) === lc(b.worker_email)));
export function movesTo(p, placements) {
  if (!p) return null;
  const leave = isISO(p.leave_date) ? p.leave_date : '9999-12-31';
  return (placements || []).find(o => o.id !== p.id && sameWorker(p, o) && o.status === 'active' && !isLeaving(o) && isISO(o.start_date) && (leave === '9999-12-31' || o.start_date <= addDays(leave, 7))) || null;
}
export const needsNotice = (p, placements) => isLeaving(p) && autoLeaver(p) && !movesTo(p, placements);

// hours are expected for this week (Monday reminders, the payroll warnings, the last week on the overview)
export function expectsHours(p, weekStart) {
  if (!p || p.status !== 'active' || !isISO(p.start_date) || p.start_date > addDays(weekStart, 6)) return false;
  if (isISO(p.join_date) && weekStart >= p.join_date) return false;
  if (isEnding(p) && isISO(p.leave_date) && weekStart > p.leave_date) return false;
  if (p.no_final_week === 'Yes') return false;
  return !weekList(p).includes(weekStart);
}

// check a leaving date typed by Daniel Brown. Returns '' when it is fine
export function leaveDateError(p, date, timesheets) {
  if (!isISO(date)) return 'Choose the leaving date (their last day on our payroll)';
  if (isISO(p.start_date) && date < p.start_date) return `They started on ${ukDay(p.start_date)}, so the leaving date cannot be before that`;
  if (isISO(p.join_date) && p.join_status && date >= p.join_date) return `They join the client payroll on ${ukDay(p.join_date)}, so the leaving date must be before that`;
  const after = (timesheets || []).filter(t => t.placement_id === p.id && t.week_start > date).sort((a, b) => b.week_start.localeCompare(a.week_start))[0];
  return after ? `Hours are already entered for the week of ${ukDay(after.week_start)}, after that date. Check the date, or delete those hours first.` : '';
}

// ---- can the assignment close? Every week up to the last one must be confirmed and invoiced, or marked as no hours ----
export function closeState(p, timesheets) {
  const none = { ready: false, why: '', missing: [] };
  if (!p || p.status !== 'active') return none;
  const joined = p.join_status === 'joined' && isISO(p.join_date), ending = isEnding(p) && isISO(p.leave_date);
  if (!joined && !ending) return none;
  const mine = (timesheets || []).filter(t => t.placement_id === p.id);
  const lastWeek = mondayOf(joined ? addDays(p.join_date, -1) : p.leave_date), first = isISO(p.start_date) ? mondayOf(p.start_date) : lastWeek;
  const skip = weekList(p), have = new Set(mine.map(t => t.week_start));
  const missing = [];
  // the ADF workers keep the rule they had: only the last week is looked for
  for (let w = autoLeaver(p) ? first : (lastWeek < first ? addDays(lastWeek, 7) : lastWeek); w <= lastWeek; w = addDays(w, 7)) if (!have.has(w) && !skip.includes(w) && !(p.no_final_week === 'Yes' && w === lastWeek)) missing.push(w);
  const open = mine.filter(t => t.status === 'draft').length, toInvoice = mine.filter(t => t.status === 'approved' && !t.invoice_number).length;
  const base = { ready: false, lastWeek, missing, kind: joined ? 'joining' : 'ended' };
  if (open) return { ...base, why: `${plural(open, 'week')} still to be confirmed` };
  if (toInvoice) return { ...base, why: `${plural(toInvoice, 'week')} still to be invoiced` };
  if (missing.length) return { ...base, why: missing.length === 1 ? `hours for ${missing[0] === lastWeek ? 'their last week' : 'the week'} (from ${ukDay(missing[0])}) not entered yet` : `hours not entered yet for ${missing.length} weeks (from ${missing.map(ukDay).join(', ')})` };
  return { ...base, ready: true };
}

// ---- final pay ----
const paidStamp = t => !!(t.pay_run || t.payroll_month);
const payoutOwed = p => num(p.holiday_payout_pay) > 0 && !p.holiday_payout_run && !p.holiday_payout_month;
export const unpaidWeeks = (p, timesheets) => (timesheets || []).filter(t => t.placement_id === p.id && !paidStamp(t));
export const nothingLeftToPay = (p, timesheets) => isClosed(p) && !unpaidWeeks(p, timesheets).length && !payoutOwed(p);
// is this run the last pay for this worker? weekIds: the weeks in the run, payout: their holiday payout is in it
export function finalInRun(p, { placements, timesheets, weekIds, payout, runId }) {
  if (!p || !autoLeaver(p) || !isClosed(p) || movesTo(p, placements)) return false;
  if (p.final_pay_run) return p.final_pay_run === runId;
  const inRun = new Set(weekIds || []), left = unpaidWeeks(p, timesheets);
  if (left.some(t => !inRun.has(t.id)) || (payoutOwed(p) && !payout)) return false;
  return left.length > 0 || (payoutOwed(p) && !!payout); // something here is still to be paid, so it is not an old run
}
export const reasonLine = p => (p.leave_kind === 'joining' || (!p.leave_kind && p.join_status) ? `joining ${p.company}'s own payroll from ${ukDay(p.join_date)}` : 'assignment ended');
export const leaverFacts = p => ({ leave_date: p.leave_date || '', reason: reasonLine(p) });

// the final pay lines in the weekly or monthly payroll email, put above and below the worker's usual lines
export function finalPayLines(w, { payDate } = {}) {
  const f = w.final; if (!f) return { head: [], foot: [] };
  const wk = w.weeks || [], t = k => round2(wk.reduce((a, x) => a + num(x[k]), 0));
  const late = wk.filter(x => x.late).length, holTaken = round2(wk.filter(x => x.mode === 'accrued').reduce((a, x) => a + num(x.holiday), 0)), rolled = round2(wk.filter(x => x.mode !== 'accrued').reduce((a, x) => a + num(x.holiday), 0));
  const head = ['FINAL PAY - LEAVER', `- Leaving date: ${ukDay(f.leave_date)}`, `- Reason: ${f.reason}`];
  const foot = [
    'Final pay summary:',
    `- Hours worked: ${t('std')} standard hours, ${gbp(t('basic'))}`,
    `- Overtime: ${t('ot') ? `${t('ot')} hours, ${gbp(t('overtime'))}` : 'none'}`,
    `- Holiday taken: ${holTaken ? gbp(holTaken) : 'none'}${rolled ? ` (rolled up holiday pay ${gbp(rolled)})` : ''}`,
    `- Holiday owed on leaving: ${w.payout ? `${w.payout.hours} hours, ${gbp(w.payout.pay)}` : 'none'}`,
    `- Statutory Sick Pay: ${t('ssp') ? gbp(t('ssp')) : 'none'}`,
    `- Earlier weeks not paid before: ${late ? `${plural(late, 'week')}, included above` : 'none'}`,
    `- Total final gross pay: ${gbp(w.gross)}`,
    `This is everything owed to ${w.name}. Please mark them as a leaver on this payroll, then issue the P45 and send it to me with the payslip.`,
  ];
  return { head, foot };
}

// ---- the emails to the accountant ----
const hello = n => (n ? `Hi ${String(n).trim().split(/\s+/)[0]},` : 'Hi,');
const bye = s => ['', 'Thank you,', s || 'Daniel Brown', 'Live 2 Help Recruitment'];
export function noticeEmail(p, { accountantName, signer, payDate, monthly, correction }) {
  const lines = [hello(accountantName), '',
    correction ? `This corrects the leaver notice I sent you for ${p.candidate_name}. Please use the details below instead.` : `${p.candidate_name} is leaving our payroll. Here are the details, so you have them before the final payroll.`, '',
    `- Name: ${p.candidate_name}`, `- Role: ${p.role} at ${p.company} (Perm Bridge, paid ${monthly ? 'monthly' : 'weekly'})`, `- Leaving date: ${ukDay(p.leave_date)}`, `- Reason: ${reasonLine(p)}`, `- Expected final pay date: ${ukDay(payDate)}`, '',
    'Please do not issue the P45 yet. Their final pay will include any hours, overtime, sick pay and untaken holiday still owed. I will send the figures in the payroll email marked FINAL PAY - LEAVER, and ask for the P45 there.', ...bye(signer)];
  return { subject: `${correction ? 'Correction: leaver' : 'Leaver'} notice - ${p.candidate_name} - leaving ${ukDay(p.leave_date)}`, text: lines.join('\n') };
}
export function cancelEmail(p, { accountantName, signer, stays }) {
  return { subject: `Cancelled: leaver notice - ${p.candidate_name}`, text: [hello(accountantName), '',
    `Please ignore the leaver notice I sent you for ${p.candidate_name} (leaving date ${ukDay(p.leave_notice_date)}).`, '',
    `${stays || 'They are staying on our payroll for now'}, so please carry on paying them as normal and do not issue a P45.`, ...bye(signer)].join('\n') };
}
// they left and everything had already been paid, so no payroll email is coming to carry the request
export function p45RequestEmail(p, { accountantName, signer }) {
  return { subject: `P45 request - ${p.candidate_name} - left ${ukDay(p.leave_date)}`, text: [hello(accountantName), '',
    `${p.candidate_name} has left our payroll and there is no more pay due to them.`, '',
    `- Name: ${p.candidate_name}`, `- Role: ${p.role} at ${p.company} (Perm Bridge)`, `- Leaving date: ${ukDay(p.leave_date)}`, `- Reason: ${reasonLine(p)}`, '- Untaken holiday: none owed', '',
    'Please mark them as a leaver, issue the P45 and send it to me. I will pass it on to them.', ...bye(signer)].join('\n') };
}
// the worker's email: a private link, never the file itself
export function p45Email(p, { link, signer }) {
  const first = String(p.candidate_name || '').trim().split(/\s+/)[0] || 'there', joined = !!p.join_status && p.join_status !== 'planned';
  return { subject: 'Your P45 from Live 2 Help Recruitment', text: [`Hi ${first},`, '',
    `Your P45 for your time with us at ${p.company} is ready. You can view and download it here:`, link, '',
    'You will be asked for your date of birth, because your P45 shows your National Insurance number and your pay.', '',
    `Please download it and keep it safe, as we can only issue it once. ${joined ? `${p.company} will need it to set up your tax, so give them parts 2 and 3 and keep part 1A for your records.` : 'Give parts 2 and 3 to your next employer and keep part 1A for your records.'}`, '',
    `The link works for ${P45_LINK_DAYS} days. If it stops working, or anything on your P45 does not look right, reply to this email or call us on 01902 945444.`, '',
    'Thank you for your work with us.', '', 'Kind regards,', signer || 'Daniel Brown', 'Managing Director, Live 2 Help Recruitment'].join('\n') };
}

// ---- the P45 link ----
export function linkState(r, now = Date.now()) {
  if (!r || !r.file) return 'missing';
  if (!r.emailed_at) return 'not_sent';
  if (num(r.fails) >= P45_MAX_FAILS) return 'blocked';
  if (r.expires_at && Date.parse(r.expires_at) < now) return 'expired';
  if (r.locked_until && Date.parse(r.locked_until) > now) return 'locked';
  return 'ready';
}
export function afterWrongDob(r, now = Date.now()) {
  const fails = num(r.fails) + 1;
  return { fails: String(fails), locked_until: fails % P45_TRIES === 0 ? new Date(now + 3600000).toISOString() : '' };
}

// ---- finishing and the archive ----
// what still has to happen before the card can be archived. runs: Bridge Pay Runs
export function outstanding(p, { timesheets, runs }) {
  const out = [];
  if (!isClosed(p)) { const c = closeState(p, timesheets); out.push(c.why || 'the assignment is still open'); return out; }
  const left = unpaidWeeks(p, timesheets);
  if (left.length) out.push(`${plural(left.length, 'week')} not sent to payroll yet`);
  if (payoutOwed(p)) out.push(`holiday payout of ${gbp(p.holiday_payout_pay)} not sent to payroll yet`);
  const ids = new Set((timesheets || []).filter(t => t.placement_id === p.id && t.pay_run).map(t => t.pay_run).concat(p.holiday_payout_run || []));
  (runs || []).filter(r => ids.has(r.id) && r.status !== 'paid').forEach(r => out.push(`payroll for the week of ${ukDay(r.week_start)} not marked as paid`));
  return out;
}
export const stageOf = p => (p.archived_at ? 'archived' : isClosed(p) || isEnding(p) || ['raising', 'joined'].includes(p.join_status) ? 'finishing' : 'active');
export const canUploadP45 = p => stageOf(p) === 'finishing' || stageOf(p) === 'archived';
// ready to go to the archive on its own: P45 sent, nothing outstanding, and not brought back by hand
export const readyToArchive = (p, p45, ctx) => !p.archived_at && !p.restored_at && isClosed(p) && !!(p45 && p45.emailed_at) && !outstanding(p, ctx).length;

// ---- the reminder when the P45 has not arrived ----
export function addWorkingDays(iso, n, bank) { let d = iso; for (let i = 0; i < n;) { d = addDays(d, 1); const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6 && !(bank && bank.has(d))) i++; } return d; }
export function p45Reminders({ placements, p45s, today, bank }) {
  return (placements || []).filter(p => autoLeaver(p) && isClosed(p) && !p.archived_at && !p.restored_at && isISO(p.final_pay_date) && !(p45s || []).some(x => x.placement_id === p.id) && !movesTo(p, placements) && today >= addWorkingDays(p.final_pay_date, P45_REMIND_DAYS, bank))
    .map(p => ({ key: `bridge-p45-${p.id}`, title: `Chase the accountant for ${p.candidate_name}'s P45`, context: `Final pay was on ${ukDay(p.final_pay_date)} and the P45 has not been uploaded. When it arrives: Perm Bridge > Placements > Finishing > Upload P45.` }));
}
