// Build 92: Statutory Sick Pay for Perm Bridge workers. Pure functions only (no database, no email), tested in scripts/test-ssp.mjs.
// The rules from 6 April 2026 (Employment Rights Act 2025):
//   - SSP is paid from the first qualifying day of sickness. There are no waiting days.
//   - There is no lower earnings limit. Everyone on our payroll can get it.
//   - The weekly amount is the lower of the flat weekly rate (GBP 123.25 in 2026/27) and 80% of average weekly earnings (AWE).
//   - It is paid for qualifying days only (the days they normally work), at the weekly amount divided by their qualifying days a week.
//   - Spells of sickness 8 weeks (56 days) or less apart are linked. SSP stops after 28 weeks in one linked chain.
//   - They can self-certify for the first 7 calendar days. After that we need a fit note.
// Live 2 Help carries the cost of SSP. It is never invoiced to the client (Daniel Brown, 18 Dec 2026).
// The accountant's payroll is the source of truth. These figures tell the accountant what is due and steer the margin.

export const SSP_DEFAULTS = {
  ssp_weekly_rate: 123.25, // the flat weekly rate, 2026/27. Changes each April
  ssp_pct: 80,             // the percentage of AWE, when that is lower than the flat rate
  ssp_hol_accrue: true,    // accrued holiday keeps building up on sick days (accountant to confirm)
};
export const LINK_DAYS = 56, MAX_WEEKS = 28, SELF_CERT_DAYS = 7, AWE_WEEKS = 8;
export const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const num = (v, d = 0) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : d; };
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isISO = s => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const between = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
export const isoDow = iso => ((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1; // Mon 1 .. Sun 7
export const ukShort = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '') : '');

export function sspSettings(st) {
  const o = st && typeof st === 'object' ? st : {};
  return {
    ssp_weekly_rate: num(o.ssp_weekly_rate, SSP_DEFAULTS.ssp_weekly_rate) || SSP_DEFAULTS.ssp_weekly_rate,
    ssp_pct: num(o.ssp_pct, SSP_DEFAULTS.ssp_pct) || SSP_DEFAULTS.ssp_pct,
    ssp_hol_accrue: o.ssp_hol_accrue === undefined || o.ssp_hol_accrue === '' ? SSP_DEFAULTS.ssp_hol_accrue : (o.ssp_hol_accrue === true || o.ssp_hol_accrue === 'true' || o.ssp_hol_accrue === 'Yes'),
  };
}

// the days of the week a worker normally works, stored on the placement as "1,2,3,4,5" (Mon to Fri is the default)
export function qualDays(p) {
  const list = String((p && p.qual_days) || '').split(/[^0-9]+/).map(Number).filter(n => n >= 1 && n <= 7);
  const out = [...new Set(list)].sort((a, b) => a - b);
  return out.length ? out : [1, 2, 3, 4, 5];
}
export const qualDaysText = p => qualDays(p).map(n => DAY_NAMES[n]).join(', ');

// sick dates as kept on a timesheet: "2026-12-07,2026-12-08"
export function parseDates(v) {
  const arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[^0-9-]+/);
  return [...new Set(arr.map(s => String(s).trim()).filter(isISO))].sort();
}
export const datesText = v => parseDates(v).join(',');

export function validateSick(p, weekStart, dates) {
  const errs = [], ds = parseDates(dates), q = qualDays(p);
  const raw = Array.isArray(dates) ? dates : String(dates == null ? '' : dates).split(/[^0-9-]+/).filter(s => s.trim());
  if (raw.some(s => !isISO(String(s).trim()))) errs.push('A sick day is not a real date.');
  ds.forEach(d => {
    if (d < weekStart || d > addDays(weekStart, 6)) errs.push(`${ukShort(d)} is not in this week.`);
    else if (!q.includes(isoDow(d))) errs.push(`${ukShort(d)} is not one of their working days (${qualDaysText(p)}). Only working days are sick days for SSP.`);
    else if (p && isISO(p.start_date) && d < p.start_date) errs.push(`${ukShort(d)} is before they started.`);
    else if (p && isISO(p.join_date) && d >= p.join_date) errs.push(`${ukShort(d)} is after they joined the client payroll.`);
  });
  return errs;
}

// two sick days are in the same spell when every day between them is a day they do not normally work (a weekend, say)
function spellsOf(dates, q) {
  const spells = [];
  parseDates(dates).forEach(d => {
    const last = spells[spells.length - 1];
    if (last) {
      let joined = true;
      for (let x = addDays(last.end, 1); x < d; x = addDays(x, 1)) if (q.includes(isoDow(x))) { joined = false; break; }
      if (joined) { last.end = d; last.days.push(d); return; }
    }
    spells.push({ start: d, end: d, days: [d] });
  });
  return spells;
}
// spells 56 days or less apart are one linked chain
function chainsOf(spells) {
  const chains = [];
  spells.forEach(s => {
    const last = chains[chains.length - 1];
    if (last && between(last.spells[last.spells.length - 1].end, s.start) <= LINK_DAYS) last.spells.push(s);
    else chains.push({ spells: [s] });
  });
  return chains.map(c => ({ start: c.spells[0].start, end: c.spells[c.spells.length - 1].end, spells: c.spells, days: c.spells.flatMap(s => s.days) }));
}

// what a week counts as earnings for AWE: pay for hours worked plus any holiday pay paid that week. SSP itself is left out.
const weekEarnings = t => round2((num(t.cash_pay) || (num(t.gross) + num(t.holiday_paid))) - num(t.ssp_pay));

// average weekly earnings before the first day of a linked chain
//   8 weeks or more on the bridge: everything paid for the 8 weeks before the week they fell sick, divided by 8
//   fewer: everything paid since they started, divided by the weeks since they started
//   no pay yet (sick in their first week): their contracted weekly pay
export function aweFor(p, timesheets, firstDay) {
  const sickWeek = mondayOf(firstDay), from = addDays(sickWeek, -7 * AWE_WEEKS);
  const mine = (timesheets || []).filter(t => t.placement_id === p.id && t.status !== 'draft' && t.week_start >= from && t.week_start < sickWeek);
  const total = round2(mine.reduce((a, t) => a + weekEarnings(t), 0));
  const start = isISO(p.start_date) ? mondayOf(p.start_date) : from;
  if (start <= from) return { awe: round2(total / AWE_WEEKS), basis: `Pay for the ${AWE_WEEKS} weeks before they fell sick (${total.toFixed(2)} over ${AWE_WEEKS} weeks)`, weeks: AWE_WEEKS, total };
  const weeks = Math.max(0, Math.round(between(start, sickWeek) / 7));
  if (weeks >= 1 && total > 0) return { awe: round2(total / weeks), basis: `Pay since they started (${total.toFixed(2)} over ${weeks} week${weeks === 1 ? '' : 's'})`, weeks, total };
  const contract = round2(num(p.pay_rate) * (num(p.hours_per_week, 37.5) || 37.5));
  return { awe: contract, basis: `No pay before they fell sick, so their contracted weekly pay (${num(p.hours_per_week, 37.5) || 37.5} hours at ${num(p.pay_rate).toFixed(2)})`, weeks: 0, total: 0 };
}

export function weeklyRate(awe, st) {
  const s = sspSettings(st);
  return round2(Math.min(s.ssp_weekly_rate, num(awe) * s.ssp_pct / 100));
}
// SSP for a number of qualifying days, rounded up to the penny as the HMRC tables do
export function payFor(weekly, days, nq) {
  if (!(days > 0) || !(nq > 0)) return 0;
  return Math.ceil(Math.round(num(weekly) * 100 * days / nq * 1e6) / 1e6) / 100;
}

// the SSP for one week. others: every other timesheet for the worker (any status). dates: this week's sick days.
export function sspForWeek(p, weekStart, dates, others, st) {
  const s = sspSettings(st), q = qualDays(p), nq = q.length;
  const mine = parseDates(dates).filter(d => d >= weekStart && d <= addDays(weekStart, 6));
  const blank = { days: 0, dates: '', paid_days: 0, capped_days: 0, awe: 0, basis: '', weekly: 0, daily: 0, pay: 0, chain_start: '', spell_start: '', spell_days: 0, fit_note: false, hol_hours: 0, nq };
  if (!mine.length) return blank;
  const before = (others || []).filter(t => t.placement_id === p.id && t.week_start !== weekStart);
  const all = parseDates(before.flatMap(t => parseDates(t.sick_dates)).concat(mine));
  const chains = chainsOf(spellsOf(all, q));
  const chain = chains.find(c => c.days.includes(mine[0]));
  const spell = chain.spells.find(x => x.days.includes(mine[mine.length - 1]));
  const a = aweFor(p, before, chain.start);
  const weekly = weeklyRate(a.awe, s);
  const earlier = chain.days.filter(d => d < weekStart).length;
  const maxDays = MAX_WEEKS * nq;
  const paidDays = Math.max(0, Math.min(mine.length, maxDays - earlier));
  const hrsPerDay = (num(p.hours_per_week, 37.5) || 37.5) / nq;
  const holPct = p.holiday_pct === '' || p.holiday_pct == null ? 12.07 : num(p.holiday_pct, 12.07);
  const holHours = s.ssp_hol_accrue && p.holiday_mode !== 'rolled' ? round2(mine.length * hrsPerDay * holPct / 100) : 0;
  const spellDays = between(spell.start, spell.end) + 1;
  return {
    days: mine.length, dates: mine.join(','), paid_days: paidDays, capped_days: mine.length - paidDays, awe: a.awe, basis: a.basis, weekly, daily: round2(weekly / nq),
    pay: payFor(weekly, paidDays, nq), chain_start: chain.start, spell_start: spell.start, spell_days: spellDays, fit_note: spellDays > SELF_CERT_DAYS, hol_hours: holHours, nq,
  };
}

// the line that goes in the payroll email, the hours emails and the timesheet list
export function sickLine(t) {
  const ds = parseDates(t.sick_dates);
  if (!ds.length) return '';
  const pay = num(t.ssp_pay);
  return `Sick ${ds.length} day${ds.length === 1 ? '' : 's'} (${ds.map(ukShort).join(', ')})${pay > 0 ? ', Statutory Sick Pay ' + '£' + pay.toFixed(2) : num(t.ssp_days) === 0 && ds.length ? ', no SSP due (28 week limit reached)' : ''}`;
}

// Needs attention: a spell of more than 7 days needs a fit note, and every spell needs a record of how they reported it
export function sspAlerts({ placements, timesheets }) {
  const out = [];
  (placements || []).filter(p => p.status === 'active' || p.status === 'transferred').forEach(p => {
    const mine = (timesheets || []).filter(t => t.placement_id === p.id && parseDates(t.sick_dates).length);
    if (!mine.length) return;
    const spells = spellsOf(mine.flatMap(t => parseDates(t.sick_dates)), qualDays(p));
    spells.forEach(sp => {
      const weeks = mine.filter(t => parseDates(t.sick_dates).some(d => sp.days.includes(d)));
      const ev = weeks.map(t => t.sick_evidence || '');
      const len = between(sp.start, sp.end) + 1;
      if (len > SELF_CERT_DAYS && !ev.includes('fit_note')) out.push({ id: `pb-fitnote:${p.id}:${sp.start}`, sig: sp.end, level: 'high', kind: 'fitnote', placement_id: p.id,
        title: `Fit note needed for ${p.candidate_name}`, detail: `Off sick from ${ukShort(sp.start)} to ${ukShort(sp.end)} (${len} days). After 7 days we need a fit note from their GP. When you have it: Perm Bridge, Timesheets, Sick record.` });
      else if (!ev.some(Boolean)) out.push({ id: `pb-selfcert:${p.id}:${sp.start}`, sig: sp.end, level: 'med', kind: 'selfcert', placement_id: p.id,
        title: `Record ${p.candidate_name}'s sickness`, detail: `Off sick ${ukShort(sp.start)}${sp.end !== sp.start ? ' to ' + ukShort(sp.end) : ''}. Ask them to self-certify (up to 7 days), then mark it on the week: Perm Bridge, Timesheets, Sick record.` });
    });
  });
  return out;
}
