// Build 77: Perm Bridge rules. Pure functions only (no database, no email), tested in scripts/test-bridge.mjs.
// A bridge placement is a person Live 2 Help employs and pays weekly, invoices to the client weekly,
// and who then moves to the client's payroll as a permanent employee (temp to perm).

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
  ni_covered: false,           // Employment Allowance covers employer NI, so it is not a cash cost
  accountant_fee_run: 20,      // build 78: GBP the accountant charges per weekly payroll run, whoever is in it
  auto_confirm_hour: 17,       // build 78: hours not confirmed or queried by this hour (London) on the Tuesday are taken as confirmed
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
export function weekCosts(p, stdHours, otHours, st = DEFAULTS) {
  const rate = num(p.pay_rate), std = Math.max(0, num(stdHours)), ot = Math.max(0, num(otHours));
  const otMult = num(p.ot_pay_mult, st.ot_pay_mult) || st.ot_pay_mult;
  const holPct = p.holiday_pct === '' || p.holiday_pct == null ? st.holiday_pct : num(p.holiday_pct, st.holiday_pct);
  const basic = round2(std * rate);
  const overtime = round2(ot * rate * otMult);
  const gross = round2(basic + overtime);
  const holiday = round2(gross * holPct / 100);
  const paid = round2(gross + holiday);
  const exempt = p.ni_exempt === true || p.ni_exempt === 'Yes' || p.ni_exempt === 'true';
  const empNi = exempt ? 0 : round2(Math.max(0, paid - st.ni_threshold_weekly) * st.employer_ni_rate);
  const penOn = p.pension_on === '' || p.pension_on == null ? st.pension_on : (p.pension_on === true || p.pension_on === 'Yes' || p.pension_on === 'true');
  const penPct = p.pension_pct === '' || p.pension_pct == null ? st.pension_pct : num(p.pension_pct, st.pension_pct);
  const band = Math.max(0, Math.min(paid, st.pension_upper_weekly) - st.pension_lower_weekly);
  const pension = penOn ? round2(band * penPct / 100) : 0;
  const niCash = st.ni_covered ? 0 : empNi;
  const cost = round2(paid + niCash + pension);
  return { std, ot, basic, overtime, gross, holiday, paid, empNi, niCash, pension, cost };
}

// cost of one standard hour, used to set a charge rate that does not wobble from week to week
export function costPerHour(p, st = DEFAULTS) {
  const hrs = num(p.hours_per_week, 37.5) || 37.5;
  const w = weekCosts(p, hrs, 0, st);
  return round2(w.cost / hrs);
}

// the hourly charge rate for a placement, from the mode and value the owner chose
export function chargeRate(p, st = DEFAULTS) {
  const pay = num(p.pay_rate), v = num(p.charge_value);
  const mode = CHARGE_MODES[p.charge_mode] ? p.charge_mode : 'on_cost_per_hour';
  let r;
  if (mode === 'on_pay_per_hour') r = pay + v;
  else if (mode === 'on_pay_percent') r = pay * (1 + v / 100);
  else if (mode === 'fixed_rate') r = v;
  else r = costPerHour(p, st) + v;
  return round2(r);
}

// what a placement earns on a standard week, and warnings the owner should see before saving
export function ratePreview(p, st = DEFAULTS) {
  const hrs = num(p.hours_per_week, 37.5) || 37.5;
  const cph = costPerHour(p, st), charge = chargeRate(p, st);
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
export function weekFigures(p, std, ot, st = DEFAULTS, hol = 0) {
  const c = weekCosts(p, std, ot, st);
  const mode = holidayMode(p), holH = mode === 'accrued' ? Math.max(0, num(hol)) : 0;
  const holTaken = round2(holH * num(p.pay_rate)), holPaid = mode === 'rolled' ? c.holiday : holTaken;
  const rate = num(p.charge_rate) || chargeRate(p, st);
  const otCharge = num(p.ot_charge_mult, st.ot_charge_mult) || st.ot_charge_mult;
  const stdNet = round2(c.std * rate), otNet = round2(c.ot * rate * otCharge);
  const net = round2(stdNet + otNet);
  const vatPct = p.vat_pct === '' || p.vat_pct == null ? st.vat_pct : num(p.vat_pct, st.vat_pct);
  const vat = round2(net * vatPct / 100);
  return { ...c, hol_mode: mode, hol_hours: holH, hol_accrued_hours: holidayAccruedHours(p, c.std, c.ot, st), hol_taken_pay: holTaken, holiday_paid: holPaid, cash_pay: round2(c.gross + holPaid), charge_rate: rate, std_net: stdNet, ot_net: otNet, net, vat_pct: vatPct, vat, total: round2(net + vat), margin: round2(net - c.cost) };
}

export function validateTimesheet(p, week, std, ot, existing = [], hol = 0, st = DEFAULTS) {
  const errs = [];
  if (!isMonday(week)) errs.push('The week must start on a Monday.');
  if (p && p.start_date && isISO(week) && addDaysISO(week, 6) < p.start_date) errs.push('That week ends before the placement started.');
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
  const missing = active.filter(p => p.start_date <= addDaysISO(lastMon, 6) && !timesheets.some(t => t.placement_id === p.id && t.week_start === lastMon));
  const clocks = placements.filter(p => p.guarantee_start && p.status !== 'ended').map(p => {
    const end = guaranteeEnd(p.guarantee_start, p.guarantee_weeks || st.guarantee_weeks);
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

// CSV for the accountant: one row per approved week
export function payFileCsv(rows) {
  const head = ['Worker', 'Client', 'Week commencing', 'Standard hours', 'Overtime hours', 'Pay rate', 'Basic pay', 'Overtime pay', 'Gross pay', 'Holiday hours taken', 'Holiday pay paid this week', 'Employer pension']; // build 79.1: no employer NI column (Employment Allowance covers it) and no internal cost column
  const q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [head, ...rows.map(r => [r.candidate_name, r.company, r.week_start, r.std_hours, r.ot_hours, r.pay_rate, r.basic, r.overtime, r.gross, r.hol_mode === 'accrued' ? (r.hol_hours || 0) : '', r.hol_mode === 'accrued' ? (r.holiday_paid || 0) : r.holiday, r.pension])]
    .map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
