/* Build 99: who a Perm Bridge email goes to (Dec 2026). Pure logic, tested in scripts/test-bridge-address.mjs.

   What was wrong
   - A weekly invoice email is written to Emails to review when the week is approved, with the placement's invoice contact
     at that moment. Changing the contact on the placement afterwards did not touch the email already waiting.
   - Prepare email on an invoice with a waiting email opened that waiting email, so the old address came back.
   - Choosing a different address wrote a second waiting copy, but Review and send still opened the first one.
   - The review pop-up showed the address but had no way to change it.

   How it works now
   - Every Perm Bridge email that is sent to an address of Daniel's choosing (invoices, credit notes, fee invoices, starter links)
     can have its To and Cc changed in the review pop-up. What he types there is where it goes.
   - Only one waiting copy of the same email is kept: a newer one with a different address replaces the older one.
   - Changing the invoice contact on a placement moves every invoice email for that placement that is still waiting
     and still going to the old contact. Credit notes keep going to whoever had the original invoice.
   - Send again on an invoice goes to the placement's invoice contact, so a corrected contact is used from then on. */

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const lc = s => String(s || '').trim().toLowerCase();
export const splitAddr = s => String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean);

// the emails whose address Daniel chooses, so the review pop-up lets him change it
export const ADDRESSABLE = ['invoice', 'fee_invoice', 'starter'];
export const canReaddress = pl => !!pl && ADDRESSABLE.includes(pl.mail) && typeof pl.to === 'string';

// check and tidy a To and Cc typed by hand. Returns { to, cc } or { error }
export function cleanAddresses(to, cc) {
  const t = splitAddr(to), c = splitAddr(cc);
  if (!t.length) return { error: 'Enter the email address to send it to' };
  if (t.length > 1) return { error: 'Put one address in To. Anyone else goes in Cc' };
  if ([...t, ...c].some(a => !EMAIL_RE.test(a))) return { error: 'One of the email addresses does not look right' };
  const seen = new Set([lc(t[0])]);
  const ccOut = c.filter(a => { const k = lc(a); if (seen.has(k)) return false; seen.add(k); return true; });
  return { to: t[0], cc: ccOut.join(', ') };
}

// the same email whatever address it is going to (used so one waiting copy replaces another)
export function mailIdentity(pl) {
  const { to, cc, ...rest } = pl || {};
  return JSON.stringify(Object.keys(rest).sort().reduce((o, k) => { o[k] = rest[k]; return o; }, {}));
}

export const readdress = (pl, to, cc) => ({ ...pl, to, cc: cc || '' });

// waiting invoice emails for a placement that should follow a new invoice contact.
// outbox rows: { id, kind, status, payload (JSON text) }; invoices: { id, kind, placement_id }
export function followContact({ outbox, invoices, placementId, oldEmail, newEmail }) {
  if (!EMAIL_RE.test(String(newEmail || '').trim()) || lc(oldEmail) === lc(newEmail)) return [];
  const mine = new Set((invoices || []).filter(i => i.placement_id === placementId && i.kind !== 'credit_note').map(i => i.id));
  const out = [];
  for (const o of outbox || []) {
    if (o.kind !== 'bridge_mail' || o.status !== 'pending') continue;
    let pl; try { pl = JSON.parse(o.payload || '{}'); } catch (e) { continue; }
    if (pl.mail !== 'invoice' || !mine.has(pl.number)) continue;
    // only an email still going to the old contact (or with no address) moves. One Daniel already re-addressed by hand stays
    if (pl.to && lc(pl.to) !== lc(oldEmail)) continue;
    out.push({ id: o.id, number: pl.number, from: pl.to || '', payload: readdress(pl, String(newEmail).trim(), pl.cc || '') });
  }
  return out;
}
