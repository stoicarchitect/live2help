// Build 76.6: credit check on new clients from Companies House. Pure scoring, no network, tested in scripts/test-credit-check.mjs.
// Green: proceed. Amber: Daniel Brown reviews before terms go. Red: terms are blocked unless the client pays proforma (upfront).

export const BAD_STATUS = new Set(['dissolved', 'liquidation', 'receivership', 'administration', 'voluntary-arrangement', 'converted-closed', 'insolvency-proceedings', 'closed', 'removed']);
export const YOUNG_YEARS = 2;
export const DIRECTOR_WINDOW_MONTHS = 12;
export const DIRECTOR_CHANGES_AMBER = 2;

const day = v => String(v || '').slice(0, 10);
const ok = v => /^\d{4}-\d{2}-\d{2}$/.test(day(v));
function monthsBack(today, n) {
  const d = new Date(day(today) + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
}
function yearsBetween(a, b) {
  if (!ok(a) || !ok(b)) return null;
  return (Date.parse(day(b)) - Date.parse(day(a))) / (365.25 * 86400000);
}

// profile: Companies House /company/{n}; charges: /company/{n}/charges; officers: /company/{n}/officers (items include resigned)
export function scoreCredit({ profile, charges, officers, today }) {
  const reasons = [];
  const add = (level, text) => reasons.push({ level, text });
  if (!profile) {
    add('amber', 'Company not found on Companies House, so it could not be checked. Add the company number and check again.');
    return { rating: 'amber', reasons, facts: {} };
  }
  const status = String(profile.company_status || '').toLowerCase();
  const created = day(profile.date_of_creation);
  const age = yearsBetween(created, today);
  const acc = profile.accounts || {}, cs = profile.confirmation_statement || {};
  const outstanding = ((charges && charges.items) || []).filter(c => String(c.status || '').toLowerCase() === 'outstanding');
  const since = monthsBack(today, DIRECTOR_WINDOW_MONTHS);
  const isDirector = o => /director/i.test(String(o.officer_role || ''));
  const items = ((officers && officers.items) || []).filter(isDirector);
  const changes = items.filter(o => (ok(o.appointed_on) && day(o.appointed_on) >= since) || (ok(o.resigned_on) && day(o.resigned_on) >= since));

  if (BAD_STATUS.has(status) || (status && status !== 'active' && status !== 'open')) add('red', `Company status is ${status.replace(/-/g, ' ')}`);
  if (profile.has_insolvency_history === true) add('red', 'Insolvency history on record');
  if (acc.overdue === true) add('amber', `Accounts overdue${acc.next_due ? ' (were due ' + day(acc.next_due) + ')' : ''}`);
  if (cs.overdue === true) add('amber', `Confirmation statement overdue${cs.next_due ? ' (was due ' + day(cs.next_due) + ')' : ''}`);
  if (age !== null && age < YOUNG_YEARS) add('amber', `Young company: incorporated ${created} (under ${YOUNG_YEARS} years)`);
  if (outstanding.length) add('amber', `${outstanding.length} outstanding charge${outstanding.length > 1 ? 's' : ''} (secured lending) registered`);
  if (changes.length >= DIRECTOR_CHANGES_AMBER) add('amber', `${changes.length} director changes in the last ${DIRECTOR_WINDOW_MONTHS} months`);

  const rating = reasons.some(r => r.level === 'red') ? 'red' : reasons.some(r => r.level === 'amber') ? 'amber' : 'green';
  if (rating === 'green') add('green', `Active${created ? ' since ' + created : ''}, filings up to date, no insolvency history`);
  return {
    rating, reasons,
    facts: {
      number: profile.company_number || '', name: profile.company_name || '', status, created, ageYears: age === null ? null : Math.round(age * 10) / 10,
      accountsOverdue: acc.overdue === true, accountsNextDue: day(acc.next_due), confirmationOverdue: cs.overdue === true,
      insolvencyHistory: profile.has_insolvency_history === true, outstandingCharges: outstanding.length, directorChanges: changes.length,
    },
  };
}

// Can the terms (onboarding pack) go to this client?
// red blocks unless the client is on proforma; amber needs Daniel Brown's review first; no check yet means run one first.
export function termsGate(check, { proforma }) {
  if (!check || !check.rating) return { ok: false, code: 'CREDIT_NOT_CHECKED', error: 'Run the credit check on this client before the terms are sent.' };
  if (check.rating === 'red' && !proforma) return { ok: false, code: 'CREDIT_RED', error: 'Credit check is red, so terms are blocked. Terms can only go if the client is set to proforma (payment upfront).' };
  if (check.rating === 'amber' && !check.reviewed_at && !proforma) return { ok: false, code: 'CREDIT_AMBER', error: 'Credit check is amber. Daniel Brown needs to review it before the terms are sent.' };
  return { ok: true };
}

// A change worth alerting on at the monthly re-check
export function worsened(prev, next) {
  const rank = { green: 0, amber: 1, red: 2 };
  if (!prev || !prev.rating) return false;
  return (rank[next.rating] || 0) > (rank[prev.rating] || 0);
}
