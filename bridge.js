// Build 77: Perm Bridge rules. Pure functions only (no database, no email), tested in scripts/test-bridge.mjs.
// A bridge placement is a person Live 2 Help employs and pays weekly, invoices to the client weekly,
// and who then moves to the client's payroll as a permanent employee (temp to perm).

import { expectsHours, closeState, isEnding } from './leavers.js'; // build 100

export const DEFAULTS = {
  holiday_pct: 12.07,          // rolled up holiday pay, % of gross
  employer_ni_rate: 0.15,      // 2026/27
  ni_threshold_weekly: 96,     // secondary threshold, weekly (GBP 5,000 a year)
  pension_on: false,           // short fixed term contracts can postpone auto enrolment (accountant to confirm)
  pension_pct: 3,              // employer minimum on qualifying earnings
  pension_lower_weekly: 120,   // qualifying earnings band, weekly
  pension_upper_weekly: 967,
  ot_pay_mult: 1.5,
  ot_charge_mult: 1.5,
  terms_days: 7,
  vat_pct: 0,
  guarantee_weeks: 12,
  default_margin: 3,           // GBP per hour on top of full cost, offered by default
  // build 81: the Agency margin per hour by pay rate (Terms of Engagement v2.1, Schedule 1, 2.1). Up to band 1 top, up to band 2 top, above
  band1_top: 14.99, band1_margin: 3, band2_top: 19.99, band2_margin: 3.5, band3_margin: 4.5,
  ni_covered: false,           // Employment Allowance covers employer NI, so it is not a cash cost
  accountant_fee_run: 20,      // build 78: GBP the accountant charges per weekly payroll run, whoever is in it
  auto_confirm_hour: 17,       // build 78: hours not confirmed or queried by this hour (London) on the Tuesday are taken as confirmed
  // build 92: Statutory Sick Pay (rules in ssp.js). Live 2 Help carries the cost, it is never charged to the client
  ssp_weekly_rate: 123.25,     // flat weekly rate 2026/27, changes each April
  ssp_pct: 80,                 // or 80% of average weekly earnings, whichever is lower
  ssp_hol_accrue: true,        // accrued holiday keeps building up on sick days
};

export const CHARGE_MODES = {
  on_cost_per_hour: 'Per hour on top of full cost (pay, holiday, NI, pension)',
  on_pay_per_hour: 'Per hour on top of the pay rate',
  on_pay_percent: 'Percentage on top of the pay rate',
  fixed_rate: 'Fixed charge rate per hour',
};

const num = (v, d = 0) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : d; };
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const money = n => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- dates (UTC, ISO yyyy-mm-dd) ----
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isISO = s => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const addDaysISO = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); return d.toISOString().slice(0, 10); };
export const isMonday = iso => isISO(iso) && new Date(iso + 'T00:00:00Z').getUTCDay() === 1;
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

// ---- settings: stored values win over defaults, blank means default ----
export function settingsFrom(stored) {
  const s = { ...DEFAULTS };
  const o = stored && typeof stored === 'object' ? stored : {};
  for (const k of Object.keys(DEFAULTS)) {
    if (o[k] === undefined || o[k] === null || o[k] === '') continue;
    s[k] = typeof DEFAULTS[k] === 'boolean' ? (o[k] === true || o[k] === 'true' || o[k] === 'Yes') : num(o[k], DEFAULTS[k]);
  }
  return s;
}

// ---- one week of pay and cost ----
// p: { pay_rate, ot_pay_mult, holiday_pct, ni_exempt, pension_on, pension_pct }
// build 92: ssp is Statutory Sick Pay for the week. It is pay, so employer NI and pension are worked out on it too.
// sickHol is holiday value accrued on sick days (accrued holiday mode), a cost like the rest of the holiday accrual.
export function weekCosts(p, stdHours, otHours, st = DEFAULTS, ssp = 0, sickHol = 0) {
  const rate = num(p.pay_rate), std = Math.max(0, num(stdHours)), ot = Math.max(0, num(otHours));
  const otMult = num(p.ot_pay_mult, st.ot_pay_mult) || st.ot_pay_mult;
  const holPct = p.holiday_pct === '' || p.holiday_pct == null ? st.holiday_pct : num(p.holiday_pct, st.holiday_pct);
  const basic = round2(std * rate);
  const overtime = round2(ot * rate * otMult);
  const gross = round2(basic + overtime);
  const holiday = round2(gross * holPct / 100);
  const sspPay = round2(Math.max(0, num(ssp)));
  const paid = round2(gross + holiday + sspPay);
  const exempt = p.ni_exempt === true || p.ni_exempt === 'Yes' || p.ni_exempt === 'true';
  const empNi = exempt ? 0 : round2(Math.max(0, paid - st.ni_threshold_weekly) * st.employer_ni_rate);
  const penOn = p.pension_on === '' || p.pension_on == null ? st.pension_on : (p.pension_on === true || p.pension_on === 'Yes' || p.pension_on === 'true');
  const penPct = p.pension_pct === '' || p.pension_pct == null ? st.pension_pct : num(p.pension_pct, st.pension_pct);
  const band = Math.max(0, Math.min(paid, st.pension_upper_weekly) - st.pension_lower_weekly);
  const pension = penOn ? round2(band * penPct / 100) : 0;
  const niCash = st.ni_covered ? 0 : empNi;
  const sickHolValue = round2(Math.max(0, num(sickHol)));
  const cost = round2(paid + niCash + pension + sickHolValue);
  return { std, ot, basic, overtime, gross, holiday, paid, empNi, niCash, pension, cost, ssp: sspPay, sick_hol_value: sickHolValue };
}

// cost of one standard hour, used to set a charge rate that does not wobble from week to week
export function costPerHour(p, st = DEFAULTS) {
  const hrs = num(p.hours_per_week, 37.5) || 37.5;
  const w = weekCosts(p, hrs, 0, st);
  return round2(w.cost / hrs);
}

// build 81: what the client's charge is built on. Employer NI is always in the charge (Terms Schedule 1, 2.1), even when the
// Employment Allowance covers it. Before this, ticking that setting also dropped NI out of any charge rate saved afterwards.
export const chargeCostPerHour = (p, st = DEFAULTS) => costPerHour(p, { ...st, ni_covered: false });

// the Agency margin per hour for a pay rate, from the bands in Settings
export function marginFor(payRate, st = DEFAULTS) {
  const pay = num(payRate);
  if (pay < st.band1_top + 0.01 - 1e-9) return round2(st.band1_margin);
  if (pay < st.band2_top + 0.01 - 1e-9) return round2(st.band2_margin);
  return round2(st.band3_margin);
}

// the hourly charge rate for a placement, from the mode and value the owner chose
export function chargeRate(p, st = DEFAULTS) {
  const pay = num(p.pay_rate), v = num(p.charge_value);
  const mode = CHARGE_MODES[p.charge_mode] ? p.charge_mode : 'on_cost_per_hour';
  let r;
  if (mode === 'on_pay_per_hour') r = pay + v;
  else if (mode === 'on_pay_percent') r = pay * (1 + v / 100);
  else if (mode === 'fixed_rate') r = v;
  else r = chargeCostPerHour(p, st) + v;
  return round2(r);
}

// build 81: the charge rate line by line. The lines always add up to the charge rate (NI takes the odd penny of rounding).
export function chargeBreakdown(p, st = DEFAULTS, rate) {
  const hrs = num(p.hours_per_week, 37.5) || 37.5;
  const w = weekCosts(p, hrs, 0, { ...st, ni_covered: false });
  const pay = round2(num(p.pay_rate)), cost = round2(w.cost / hrs), charge = round2(num(rate) || num(p.charge_rate) || chargeRate(p, st));
  const pension = round2(w.pension / hrs);
  const holiday = w.empNi > 0 ? round2(w.holiday / hrs) : round2(cost - pay - pension);
  const ni = w.empNi > 0 ? round2(cost - pay - holiday - pension) : 0;
  return { pay, holiday, holiday_pct: holPctOf(p, st), ni, pension, margin: round2(charge - cost), charge };
}

// build 81: overtime for workers on Terms v2.1 (Schedule 1, 2.2): the enhanced pay rate with its holiday, NI and pension, plus the same margin per hour.
// Workers on ADF terms (before build 81) keep the whole charge rate times the overtime multiplier.
export const onSchedule1 = p => !!p && p.terms_set === 'v21';
export function otChargeRate(p, st = DEFAULTS) {
  const charge = num(p.charge_rate) || chargeRate(p, st);
  if (!onSchedule1(p)) return round2(charge * (num(p.ot_charge_mult, st.ot_charge_mult) || st.ot_charge_mult));
  if (num(p.ot_charge_rate) > 0) return round2(num(p.ot_charge_rate));
  const otPay = num(p.pay_rate) * (num(p.ot_pay_mult, st.ot_pay_mult) || st.ot_pay_mult);
  const paid = otPay * (1 + holPctOf(p, st) / 100);
  const exempt = p.ni_exempt === true || p.ni_exempt === 'Yes' || p.ni_exempt === 'true';
  const penOn = p.pension_on === '' || p.pension_on == null ? st.pension_on : (p.pension_on === true || p.pension_on === 'Yes' || p.pension_on === 'true');
  const pension = penOn ? paid * (p.pension_pct === '' || p.pension_pct == null ? st.pension_pct : num(p.pension_pct, st.pension_pct)) / 100 : 0;
  return round2(paid + (exempt ? 0 : paid * st.employer_ni_rate) + pension + chargeBreakdown(p, st, charge).margin);
}

// what a placement earns on a standard week, and warnings the owner should see before saving
// storedRate: the charge rate saved on a placement, so its card always shows the rate the client is really charged
export function ratePreview(p, st = DEFAULTS, storedRate) {
  const hrs = num(p.hours_per_week, 37.5) || 37.5;
  const cph = costPerHour(p, st), charge = num(storedRate) > 0 ? round2(num(storedRate)) : chargeRate(p, st);
  const w = weekCosts(p, hrs, 0, st);
  const marginHr = round2(charge - cph);
  const warnings = [];
  if (!(num(p.pay_rate) >= 5 && num(p.pay_rate) <= 250)) warnings.push('The hourly pay rate must be between 5 and 250.');
  if (marginHr < 0) warnings.push('The charge rate is below what each hour costs you. You would lose ' + money(-marginHr) + ' an hour.');
  else if (marginHr < 1) warnings.push('The margin is under £1 an hour.');
  if (p.charge_mode === 'on_pay_per_hour' && marginHr < 1) warnings.push('Per hour on top of the pay rate has to cover holiday pay and employer NI before you earn anything.');
  if (num(p.vat_pct, st.vat_pct) > 0) warnings.push('VAT will be added to every invoice at ' + num(p.vat_pct, st.vat_pct) + '%.');
  return {
    pay_rate: round2(num(p.pay_rate)), cost_per_hour: cph, charge_rate: charge, margin_per_hour: marginHr,
    week_hours: hrs, week_cost: w.cost, week_charge: round2(hrs * charge), week_margin: round2(hrs * charge - w.cost),
    margin_pct_of_charge: charge > 0 ? round2(marginHr / charge * 100) : 0, warnings,
    band_margin: marginFor(p.pay_rate, st), breakdown: chargeBreakdown(p, st, charge), ot_charge_rate: otChargeRate({ ...p, charge_rate: charge, ot_charge_rate: '' }, st),
  };
}

// ---- one week: timesheet figures and the invoice that goes with them ----
// holiday: accrued is the default (hours build up at holiday_pct of hours worked, and are paid when taken or at the end).
// rolled up is only for irregular hours or part-year workers, and pays the percentage on every payslip.
// build 78.2: how a bridge worker is paid. Weekly (default): the Perm Bridge Payroll tab, each Friday. Monthly: the monthly team payroll
export const payFrequency = p => (p && p.pay_frequency === 'monthly' ? 'monthly' : 'weekly');
export const holidayMode = p => (p && p.holiday_mode === 'rolled' ? 'rolled' : 'accrued');
export function holPctOf(p, st = DEFAULTS) { return p.holiday_pct === '' || p.holiday_pct == null ? st.holiday_pct : num(p.holiday_pct, st.holiday_pct); }
// hours accrued for the hours worked in a week (overtime hours count too)
export const holidayAccruedHours = (p, std, ot, st = DEFAULTS) => (holidayMode(p) === 'accrued' ? round2((Math.max(0, num(std)) + Math.max(0, num(ot))) * holPctOf(p, st) / 100) : 0);
// the balance: hours accrued less hours taken, over the weeks that are on the timesheets
export function holidayBalance(p, timesheets, st = DEFAULTS) {
  const mine = (timesheets || []).filter(t => t.placement_id === p.id);
  const accrued = round2(mine.reduce((a, t) => a + num(t.hol_accrued_hours), 0));
  const taken = round2(mine.reduce((a, t) => a + num(t.hol_hours), 0));
  const balance = round2(accrued - taken), rate = num(p.pay_rate);
  return { mode: holidayMode(p), accrued, taken, balance, value: round2(balance * rate), rate };
}
// sick (build 92): the result of ssp.sspForWeek for the week, or nothing. SSP is paid to the worker and never invoiced.
export function weekFigures(p, std, ot, st = DEFAULTS, hol = 0, sick = null) {
  const sk = sick && sick.days ? sick : null;
  const sickHolHours = sk ? round2(num(sk.hol_hours)) : 0;
  const c = weekCosts(p, std, ot, st, sk ? sk.pay : 0, round2(sickHolHours * num(p.pay_rate)));
  const mode = holidayMode(p), holH = mode === 'accrued' ? Math.max(0, num(hol)) : 0;
  const holTaken = round2(holH * num(p.pay_rate)), holPaid = mode === 'rolled' ? c.holiday : holTaken;
  const rate = num(p.charge_rate) || chargeRate(p, st);
  const otRate = onSchedule1(p) ? otChargeRate({ ...p, charge_rate: rate }, st) : rate * (num(p.ot_charge_mult, st.ot_charge_mult) || st.ot_charge_mult);
  const stdNet = round2(c.std * rate), otNet = round2(c.ot * otRate);
  const net = round2(stdNet + otNet);
  const vatPct = p.vat_pct === '' || p.vat_pct == null ? st.vat_pct : num(p.vat_pct, st.vat_pct);
  const vat = round2(net * vatPct / 100);
  return { ...c, hol_mode: mode, hol_hours: holH, hol_accrued_hours: round2(holidayAccruedHours(p, c.std, c.ot, st) + sickHolHours), hol_taken_pay: holTaken, holiday_paid: holPaid, cash_pay: round2(c.gross + holPaid + c.ssp),
    sick_dates: sk ? sk.dates : '', ssp_days: sk ? sk.paid_days : 0, ssp_pay: c.ssp, ssp_weekly: sk ? sk.weekly : 0, ssp_awe: sk ? sk.awe : 0, ssp_basis: sk ? sk.basis : '', sick_hol_hours: sickHolHours, charge_rate: rate, ot_charge_rate: round2(otRate), std_net: stdNet, ot_net: otNet, net, vat_pct: vatPct, vat, total: round2(net + vat), margin: round2(net - c.cost) };
}

export function validateTimesheet(p, week, std, ot, existing = [], hol = 0, st = DEFAULTS) {
  const errs = [];
  if (!isMonday(week)) errs.push('The week must start on a Monday.');
  if (p && p.start_date && isISO(week) && addDaysISO(week, 6) < p.start_date) errs.push('That week ends before the placement started.');
  if (p && isISO(p.join_date) && isISO(week) && week >= p.join_date) errs.push('They join the client payroll on ' + ukDay(p.join_date) + ', so there are no Perm Bridge hours for that week.');
  const s = num(std, NaN), o = num(ot, 0);
  if (!Number.isFinite(s) || s < 0 || s > 80) errs.push('Standard hours must be between 0 and 80.');
  if (!Number.isFinite(o) || o < 0 || o > 40) errs.push('Overtime hours must be between 0 and 40.');
  if (Number.isFinite(s) && s + o > 100) errs.push('That is more than 100 hours in one week.');
  if (existing.some(t => t.placement_id === (p && p.id) && t.week_start === week)) errs.push('That week already has a timesheet.');
  const h = num(hol, 0);
  if (h) {
    if (!Number.isFinite(h) || h < 0 || h > 80) errs.push('Holiday hours must be between 0 and 80.');
    else if (p && holidayMode(p) === 'rolled') errs.push('This worker has holiday rolled up into their pay, so there are no holiday hours to take.');
    else if (p) {
      const others = (existing || []).filter(t => t.placement_id === p.id && t.week_start !== week);
      const bal = holidayBalance(p, others, st).balance + holidayAccruedHours(p, std, ot, st);
      if (h > bal + 0.001) errs.push('That is more holiday than they have accrued. They have ' + round2(bal) + ' hours available.');
    }
  }
  return errs;
}

export const dueDateFor = (invoiceDateISO, termsDays) => addDaysISO(invoiceDateISO, Math.max(0, Math.round(num(termsDays, DEFAULTS.terms_days))));
export const guaranteeEnd = (startISO, weeks = DEFAULTS.guarantee_weeks) => (isISO(startISO) ? addDaysISO(startISO, Math.round(num(weeks, DEFAULTS.guarantee_weeks)) * 7) : '');

// a credit note cancels one invoice in full: same lines, negative amounts
export function creditNoteFor(inv, reason, todayISO, number) {
  const net = -Math.abs(round2(num(inv.net))), vat = -Math.abs(round2(num(inv.vat))), total = -Math.abs(round2(num(inv.total)));
  return { ...inv, number, kind: 'credit_note', credits_number: inv.number, date: todayISO, due_date: '', net: String(net), vat: String(vat), total: String(total), status: 'issued', reason: String(reason || '').trim().slice(0, 300), sent_at: '', sent_to: '', paid_at: '' };
}

// invoices still to be paid, net of credit notes
export function owedOn(invoices) {
  const creditedNumbers = new Set(invoices.filter(i => i.kind === 'credit_note').map(i => i.credits_number));
  return round2(invoices.filter(i => i.kind !== 'credit_note' && !creditedNumbers.has(i.number) && !['paid', 'void', 'draft'].includes(i.status)).reduce((a, i) => a + num(i.total), 0));
}

// the numbers for the top of the Perm Bridge page
export function summarise({ placements, timesheets, invoices, today, st = DEFAULTS }) {
  const active = placements.filter(p => p.status === 'active');
  const credited = new Set(invoices.filter(i => i.kind === 'credit_note').map(i => i.credits_number));
  const live = invoices.filter(i => i.kind !== 'credit_note' && !credited.has(i.number) && i.status !== 'void');
  const unpaid = live.filter(i => i.status !== 'paid' && i.status !== 'draft');
  const overdue = unpaid.filter(i => i.due_date && i.due_date < today);
  const wagesCost = round2(timesheets.filter(t => t.status !== 'draft').reduce((a, t) => a + num(t.cost), 0));
  const paidIn = round2(live.filter(i => i.status === 'paid').reduce((a, i) => a + num(i.total), 0));
  const thisMonth = today.slice(0, 7);
  const monthMargin = round2(timesheets.filter(t => t.status !== 'draft' && String(t.week_start).slice(0, 7) === thisMonth).reduce((a, t) => a + num(t.margin), 0));
  const lastMon = addDaysISO(mondayOf(today), -7);
  const missing = active.filter(p => expectsHours(p, lastMon) && !timesheets.some(t => t.placement_id === p.id && t.week_start === lastMon));
  const clocks = placements.filter(p => p.guarantee_start && p.status !== 'ended').map(p => {
    const end = guaranteeEndFor(p, st);
    return { id: p.id, candidate_name: p.candidate_name, company: p.company, guarantee_start: p.guarantee_start, guarantee_end: end, days_left: end ? daysBetween(today, end) : null };
  });
  return {
    active: active.length,
    awaiting_approval: timesheets.filter(t => t.status === 'draft').length,
    to_invoice: timesheets.filter(t => t.status === 'approved' && !t.invoice_number).length,
    missing_last_week: missing.map(p => ({ id: p.id, candidate_name: p.candidate_name, company: p.company, week_start: lastMon })),
    owed: owedOn(invoices), overdue_count: overdue.length, overdue_total: round2(overdue.reduce((a, i) => a + num(i.total), 0)),
    wages_out: wagesCost, paid_in: paidIn, outlay_not_recovered: round2(Math.max(0, wagesCost - paidIn)),
    margin_this_month: monthMargin, guarantee_clocks: clocks,
  };
}

/* ======================================================================
   Build 81: Perm Bridge Trial and Cover (Terms of Engagement v2.1, Schedule 1)
   terms_set on a placement: 'v21' = Schedule 1 (every worker added from build 81), anything else = the ADF (Thomas and Jason at MSF).
   ====================================================================== */
export const TYPES = { trial: 'Trial', cover: 'Cover' };
export const typeOf = p => (p && TYPES[p.assignment_type] ? p.assignment_type : '');
const yes = v => v === true || v === 'Yes' || v === 'true';
const ukDay = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
// the same day n months later, or the last day of that month
export function addMonthsISO(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
// is this a week they work on the bridge (not before they start, not once they are on the client's payroll)
export const worksWeek = (p, weekStart) => !!p && isISO(p.start_date) && p.start_date <= addDaysISO(weekStart, 6) && !(isISO(p.join_date) && weekStart >= p.join_date);

export const GUARANTEE_MONTHS = 3;
// Schedule 1 workers: 3 months from the day they join the client payroll (clause 7 and paragraph 10). ADF workers: their weeks from the first day on site.
export function guaranteeEndFor(p, st = DEFAULTS) {
  if (!p || !isISO(p.guarantee_start)) return '';
  return onSchedule1(p) ? addMonthsISO(p.guarantee_start, GUARANTEE_MONTHS) : guaranteeEnd(p.guarantee_start, p.guarantee_weeks || st.guarantee_weeks);
}

const nameKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sameWorker = (a, b) => nameKey(a.company) === nameKey(b.company) && ((a.candidate_ref && a.candidate_ref === b.candidate_ref) || nameKey(a.candidate_name) === nameKey(b.candidate_name));
// the first day of the worker's first assignment with this client
export function firstDayOf(p, placements) {
  const all = [p, ...(placements || [])].filter(x => x && isISO(x.start_date) && sameWorker(x, p)).map(x => x.start_date).sort();
  return all[0] || '';
}

export const TRIAL_WEEKS = 12, WINDOW_FROM_START = 14 * 7, WINDOW_FROM_END = 8 * 7;
// where a worker is today: complete weeks, the week they are in, and the dates that matter
export function weekCount(p, placements, today) {
  const first = firstDayOf(p, placements);
  if (!first || !isISO(today)) return null;
  const days = daysBetween(first, today);
  const complete = Math.max(0, Math.floor(days / 7));
  return { first, complete, week: days < 0 ? 0 : complete + 1, twelve_weeks_on: addDaysISO(first, TRIAL_WEEKS * 7 - 1), equal_pay_from: addDaysISO(first, TRIAL_WEEKS * 7), window_14_weeks: addDaysISO(first, WINDOW_FROM_START) };
}

// complete weeks on assignment when they join. Someone still on assignment works up to the day before. Someone whose assignment has
// already ended is counted to their last day, and a working week that finished on the Friday is a complete week.
export function weeksWorked(first, joinDate, lastDay) {
  if (!isISO(first) || !isISO(joinDate) || joinDate <= first) return 0;
  if (isISO(lastDay) && addDaysISO(lastDay, 3) < joinDate) return Math.max(0, Math.floor((daysBetween(first, lastDay) + 3) / 7));
  return Math.floor(daysBetween(first, joinDate) / 7);
}

// the Conversion Fee table (Schedule 1, 9.2)
export const CONVERSION = [
  { upTo: 25000, label: 'up to and including £25,000', early: 1500, late: 750 },
  { upTo: 35000, label: '£25,001 to £35,000', early: 2000, late: 1000 },
  { upTo: Infinity, label: '£35,001 and above', early: 3000, late: 1500 },
];
export const FULL_FEE_WEEKS = 8;

// the fee when a worker joins the client's payroll. permFee(salary) gives { rate, fee } from clause 3.3 (server.js calculatePlacementFee).
// kind: 'conversion' (Trial), 'transfer' (Cover) or 'none'. Every answer says how it was reached.
export function joinFee(p, { placements, joinDate, salary, extHire, permFee }) {
  const type = typeOf(p), first = firstDayOf(p, placements), pay = num(salary);
  const errors = [];
  if (!type) errors.push('Choose Trial or Cover on the worker first (Edit rate and terms)');
  if (!isISO(joinDate)) errors.push('Enter the date they join the client payroll');
  else if (first && joinDate <= p.start_date) errors.push('The join date must be after their first day on site');
  if (!(pay >= 8000 && pay <= 300000)) errors.push('Enter the annual salary they join on, as one figure');
  if (errors.length) return { errors };
  const lastDay = p.status === 'ended' && isISO(p.ended_at) ? p.ended_at : addDaysISO(joinDate, -1);
  const weeks = weeksWorked(first, joinDate, lastDay);
  const a = addDaysISO(first, WINDOW_FROM_START), b = addDaysISO(lastDay, WINDOW_FROM_END), windowEnd = a > b ? a : b;
  const out = { type, weeks, first, last_day: lastDay, window_end: windowEnd, salary: round2(pay), kind: 'none', fee: 0, rate: 0, terms: onSchedule1(p) ? 'v21' : 'adf' };
  const wk = `${weeks} complete week${weeks === 1 ? '' : 's'}`;
  if (joinDate > windowEnd) return { ...out, reason: `No fee: they join after the fee window ended on ${ukDay(windowEnd)}.` };
  if (type === 'trial') {
    if (weeks >= TRIAL_WEEKS) return { ...out, reason: `No fee: they have worked ${wk}, and the Conversion Fee is nil after ${TRIAL_WEEKS}.` };
    const band = CONVERSION.find(x => pay <= x.upTo), early = weeks <= FULL_FEE_WEEKS;
    return { ...out, kind: 'conversion', fee: early ? band.early : band.late, reason: `Conversion Fee: ${wk} worked (${early ? 'weeks 1 to 8' : 'weeks 9 to 12'} rate), salary ${band.label}.${yes(extHire) ? ' They chose the Extended Hire Period, but it runs to the end of week 12 and is not finished, so the fee applies.' : ''}` };
  }
  if (yes(p.client_found)) return { ...out, reason: 'No fee: the client found this worker.' };
  if (yes(extHire)) {
    if (!isISO(p.ext_hire_until)) return { errors: ['Enter the Extended Hire Period end date on the worker first (Edit rate and terms)'] };
    if (joinDate > p.ext_hire_until) return { ...out, reason: `No fee: the Extended Hire Period finished on ${ukDay(p.ext_hire_until)}.` };
  }
  const f = permFee(pay), pct = round2(f.rate * 100);
  return { ...out, kind: 'transfer', fee: round2(f.fee), rate: pct, reason: `Transfer Fee: the permanent placement fee, ${pct}% of ${money(pay)}.${yes(extHire) ? ` They chose the Extended Hire Period, but it runs to ${ukDay(p.ext_hire_until)}, so the fee applies.` : ''}` };
}

// can the assignment close: they have joined, and every week up to then is entered, confirmed and invoiced
export function joinClose(p, timesheets) {
  if (!p || p.status !== 'active' || p.join_status !== 'joined' || !isISO(p.join_date)) return { ready: false, why: '' };
  const mine = (timesheets || []).filter(t => t.placement_id === p.id);
  const open = mine.filter(t => t.status === 'draft').length, toInvoice = mine.filter(t => t.status === 'approved' && !t.invoice_number).length;
  const lastWeek = mondayOf(addDaysISO(p.join_date, -1));
  const have = mine.some(t => t.week_start === lastWeek) || lastWeek < mondayOf(p.start_date) || p.no_final_week === 'Yes';
  if (open) return { ready: false, why: `${open} week${open === 1 ? '' : 's'} still to be confirmed`, lastWeek };
  if (toInvoice) return { ready: false, why: `${toInvoice} week${toInvoice === 1 ? '' : 's'} still to be invoiced`, lastWeek };
  if (!have) return { ready: false, why: `hours for their last week (from ${ukDay(lastWeek)}) not entered yet`, lastWeek, missing: true };
  return { ready: true, why: '', lastWeek };
}

// the guarantee after joining (Schedule 1, 10.1): every Perm Bridge invoice and the fee invoice paid within terms.
// Workers on the ADF: only the fee invoice counts. feeInvoice: { number, due, paid, status }, or null.
export function guaranteeCheck(p, { invoices, feeInvoice, today, st = DEFAULTS }) {
  if (!p || !p.perm_start_date) return { state: 'not_started', late: [], waiting: [] };
  const start = p.guarantee_start, end = guaranteeEndFor(p, st);
  const list = [];
  if (onSchedule1(p)) (invoices || []).filter(i => i.placement_id === p.id && i.kind !== 'credit_note' && i.status !== 'void').forEach(i => list.push({ number: i.number || i.id, due: i.due_date, paid: i.status === 'paid' ? String(i.paid_at || '').slice(0, 10) : '', isPaid: i.status === 'paid' }));
  if (feeInvoice && !/^(void|cancelled)$/i.test(feeInvoice.status || '')) list.push({ number: feeInvoice.number, due: feeInvoice.due, paid: String(feeInvoice.paid || '').slice(0, 10), isPaid: /^paid$/i.test(feeInvoice.status || '') });
  const late = list.filter(i => isISO(i.due) && (i.isPaid ? isISO(i.paid) && i.paid > i.due : today > i.due)).map(i => i.number);
  const waiting = list.filter(i => !i.isPaid && !late.includes(i.number)).map(i => i.number);
  const feeOwed = num(p.join_fee) > 0 && !(feeInvoice && !/^(void|cancelled)$/i.test(feeInvoice.status || ''));
  const state = late.length ? 'void' : waiting.length || feeOwed ? 'pending' : 'valid';
  const text = state === 'void' ? `Guarantee void - invoice paid late: ${late.join(', ')}` : state === 'pending' ? `Depends on payment${waiting.length ? ': ' + waiting.join(', ') + ' not paid yet' : ': the fee invoice has not been raised'}` : 'Guarantee valid';
  return { state, text, late, waiting, start, end };
}

// Needs attention items for Daniel Brown. level: high or med. sig changes when the situation does, so a dismissed item comes back.
export function bridgeAlerts({ placements, timesheets, today }) {
  const out = [];
  (placements || []).filter(p => p.status === 'active').forEach(p => {
    const who = `${p.candidate_name} at ${p.company}`, w = weekCount(p, placements, today), type = typeOf(p);
    if (!type) out.push({ id: `pb-type:${p.id}`, sig: 'type', level: 'med', kind: 'type', placement_id: p.id, title: `Choose Trial or Cover for ${p.candidate_name}`, detail: `${p.company}. Perm Bridge, Placements, Edit rate and terms.` });
    if (p.join_status === 'joined' || isEnding(p)) { // build 100: ending an assignment early waits for the last hours too
      const c = closeState(p, timesheets);
      if (!c.ready && (p.join_status === 'joined' || today >= p.leave_date)) out.push({ id: `pb-close:${p.id}`, sig: c.why.slice(0, 50), level: 'med', kind: 'close', placement_id: p.id, title: `Finish the last week for ${p.candidate_name}`, detail: `${p.join_status === 'joined' ? `Joined ${p.company}'s payroll on ${ukDay(p.join_date)}` : `Leaving on ${ukDay(p.leave_date)}`}. Still to do: ${c.why}.` });
      return;
    }
    if (!w || w.week < 1) return;
    const planned = p.join_status === 'planned' && isISO(p.join_date);
    if (type === 'trial' && w.week >= 10 && w.week < 12 && !planned) out.push({ id: `pb-week10:${p.id}`, sig: 'w10', level: 'med', kind: 'week10', placement_id: p.id, title: `Decision due - ${who} reaches 12 weeks on ${ukDay(w.twelve_weeks_on)}`, detail: 'A check-in email to the client is prepared in Emails to review. Nothing is sent until you press Send.' });
    if (type === 'trial' && w.week === 12 && !(planned && p.join_date <= w.equal_pay_from)) out.push({ id: `pb-week12:${p.id}`, sig: 'w12', level: 'high', kind: 'week12', placement_id: p.id, title: `${who}: equal pay applies from next week`, detail: `Equal pay applies from ${ukDay(w.equal_pay_from)} unless they join the client's payroll.` });
    if (type === 'cover' && !yes(p.client_found) && !planned && today >= addDaysISO(w.window_14_weeks, -14)) out.push({ id: `pb-window:${p.id}`, sig: today > w.window_14_weeks ? 'past14' : 'near14', level: 'med', kind: 'window', placement_id: p.id, title: `${who}: not transferred yet, 14 weeks on ${ukDay(w.window_14_weeks)}`, detail: 'The transfer fee still applies while they are on assignment, and for 8 weeks after their last day. Agree the transfer date with the client.' });
    if (needsComparator(p, placements, today)) out.push({ id: `pb-week13:${p.id}`, sig: 'w13', level: 'high', kind: 'week13', placement_id: p.id, title: `${who}: enter the comparator pay rate`, detail: `They are in week ${w.week}. Equal pay has applied since ${ukDay(w.equal_pay_from)}. Enter the rate the client pays its own staff before the next payroll run.` });
  });
  return out;
}
// week 13 or later and no comparator pay rate entered
export function needsComparator(p, placements, today) {
  if (!p || p.status !== 'active' || p.join_status === 'joined' || num(p.comparator_rate) > 0) return false;
  const w = weekCount(p, placements, today);
  return !!w && w.week > TRIAL_WEEKS && !(isISO(p.join_date) && p.join_date <= w.equal_pay_from);
}

// the week 10 check-in to the client (Trial). Written to Emails to review, never sent from here.
export function week10Email(p, { placements, today, name, sender, perm }) {
  const w = weekCount(p, placements, today), first = String(p.candidate_name || '').split(/\s+/)[0];
  const hi = String(name || '').trim().split(/\s+/)[0] || 'there';
  const feeNow = perm && perm.fee > 0 ? `- Take ${first} on before then. The conversion fee at this stage is ${money(perm.fee)}, based on a salary of ${money(perm.salary)}.` : `- Take ${first} on before then. I will confirm the conversion fee for the salary you have in mind.`;
  const text = `Hi ${hi},\n\n${p.candidate_name} is now in week ${w.week} with you as ${p.role}, and completes 12 weeks on ${ukDay(w.twelve_weeks_on)}. I wanted to give you good time to decide what happens next.\n\nYour options are:\n\n${feeNow}\n- Take ${first} on once the 12 weeks are complete, from ${ukDay(w.equal_pay_from)}, with no conversion fee.\n- Keep ${first} on Perm Bridge after that. From ${ukDay(w.equal_pay_from)} the law gives agency workers the same basic pay and conditions as your own staff in the role, so I would need those details from you first.\n\nHow has ${first} been getting on, and which option suits you best?\n\nIf you decide to take ${first} on, please give me at least 5 working days' notice with the start date and salary.\n\nKind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment`;
  return { subject: `${p.candidate_name} at ${p.company}: 12 weeks on ${ukDay(w.twelve_weeks_on)}`, text };
}

// Build 81: when someone on Perm Bridge counts as a placement.
// Schedule 1 workers count on the day they join the client payroll (nil fee or not), and not before. ADF workers stay counted where they were.
// Returns null when nobody on the bridge matches, else { on_bridge, join_date, adf_start, guarantee_start, guarantee_end }.
export function bridgeFor(c, placements, st = DEFAULTS) {
  const mine = (placements || []).filter(p => sameWorker({ company: c.company, candidate_ref: c.id, candidate_name: c.name }, p)).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
  const p = mine[0]; if (!p) return null;
  return { placement_id: p.id, type: typeOf(p), schedule1: onSchedule1(p), status: p.status, joined: isISO(p.perm_start_date) ? p.perm_start_date : '', start_date: p.start_date, guarantee_start: p.guarantee_start || '', guarantee_end: guaranteeEndFor(p, st), no_fee: isISO(p.perm_start_date) && num(p.join_fee) === 0 && p.join_status === 'joined' };
}

// CSV for the accountant: one row per approved week
// build 100: the rows of a weekly run for the pay file. A holiday payout has a line of its own, and a leaver's final pay is marked
export function runPayRows(run, timesheets) {
  return (run.workers || []).flatMap(w => {
    const who = { candidate_name: w.name, company: w.company, pay_rate: w.pay_rate, final_pay: w.final ? 'Yes' : 'No', leave_date: w.final ? w.final.leave_date : '' };
    const rows = w.weeks.map(x => ({ ...((timesheets || []).find(t => t.id === x.id) || {}), ...who }));
    if (w.payout) rows.push({ ...who, week_start: 'Holiday owed on leaving', std_hours: 0, ot_hours: 0, basic: 0, overtime: 0, gross: 0, hol_mode: 'accrued', hol_hours: 0, holiday_paid: 0, pension: 0, payout_hours: w.payout.hours, payout_pay: w.payout.pay });
    return rows;
  });
}
export function payFileCsv(rows) {
  const head = ['Worker', 'Client', 'Week commencing', 'Standard hours', 'Overtime hours', 'Pay rate', 'Basic pay', 'Overtime pay', 'Gross pay', 'Holiday hours taken', 'Holiday pay paid this week', 'Employer pension', 'Sick days', 'SSP days paid', 'Statutory Sick Pay', 'Holiday owed on leaving (hours)', 'Holiday owed on leaving (pay)', 'Final pay', 'Leaving date']; // build 100: the last four // build 79.1: no employer NI column (Employment Allowance covers it) and no internal cost column
  const q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [head, ...rows.map(r => [r.candidate_name, r.company, r.week_start, r.std_hours, r.ot_hours, r.pay_rate, r.basic, r.overtime, r.gross, r.hol_mode === 'accrued' ? (r.hol_hours || 0) : '', r.hol_mode === 'accrued' ? (r.holiday_paid || 0) : r.holiday, r.pension, String(r.sick_dates || '').split(',').filter(Boolean).join(' '), r.ssp_days || 0, r.ssp_pay || 0, r.payout_hours || 0, r.payout_pay || 0, r.final_pay || 'No', r.leave_date || ''])] // build 92: SSP columns
    .map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
