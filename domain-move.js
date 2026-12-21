/* Build 96: move a client's contact email addresses to a new domain (Venesta to @cintergroup.co.uk, Dec 2026).
   Pure planning logic, tested in scripts/test-domain-move.mjs. The server reads every source, calls planDomainMove,
   emails the dry run to Daniel Brown and only writes once the move is switched on (DOMAIN_MOVE_APPLY in server.js).

   Rules
   - The addresses to move are the ones on the target company's contact rows (Clients and Lead Clients).
     The part before the @ is kept, only the domain changes. Addresses already on the new domain are left alone.
   - Excluded companies (MSF) are never changed, even where the same address appears on one of their rows.
     Those rows are listed as notes so Daniel can decide later.
   - Every other place the same address appears is moved with it (contact links, audience, prospects,
     billing and onboarding contacts for the target company). Suppression entries are copied, never removed. */

const lc = s => String(s || '').trim().toLowerCase();
const domainOf = e => lc(e).split('@')[1] || '';
const localOf = e => lc(e).split('@')[0] || '';
const isEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());

export function planDomainMove(src, opts) {
  const newDomain = lc(opts.newDomain);
  const exclude = opts.exclude || /$^/; // build 99: nothing excluded unless given
  const isTarget = c => opts.target.test(String(c || '')) && !exclude.test(String(c || ''));
  const isExcluded = c => exclude.test(String(c || ''));
  // build 99: only some people (onlyName), and some addresses never move (keep), e.g. MSF: Shaun only, accounts@ stays
  const keep = new Set((opts.keep || []).map(lc));
  const named = n => !opts.onlyName || opts.onlyName.test(String(n || ''));
  const map = new Map(); // old email -> { old, new, name, company }
  const add = (email, name, company) => {
    const e = lc(email);
    if (!isEmail(e) || domainOf(e) === newDomain || map.has(e) || keep.has(e) || !named(name)) return;
    map.set(e, { old: e, new: `${localOf(e)}@${newDomain}`, name: name || '', company: company || '' });
  };
  (src.clientRows || []).forEach(r => { if (isTarget(r.company)) add(r.email, r.contactName, r.company); });
  (src.leadRows || []).forEach(r => { if (isTarget(r.company)) add(r.email, r.contactName, r.company); });

  const changes = [], notes = [];
  const moved = e => map.get(lc(e));

  ['clientRows', 'leadRows'].forEach(kind => (src[kind] || []).forEach((r, i) => {
    const m = moved(r.email);
    if (!m) return;
    if (isExcluded(r.company)) { notes.push(`${r.contactName || m.old} is also a contact at ${r.company} with ${m.old}. That row is left as it is.`); return; }
    changes.push({ where: kind === 'clientRows' ? 'Clients' : 'Lead Clients', index: i, name: r.contactName, company: r.company, old: m.old, new: m.new });
  }));
  (src.contactLinks || []).forEach(l => { const m = moved(l.email); if (m) changes.push({ where: 'Contact Links', id: l.id, name: l.name, company: l.companies, old: m.old, new: m.new }); });
  (src.audience || []).forEach(a => {
    const m = moved(a.email);
    if (!m) return;
    const clash = (src.audience || []).find(x => lc(x.email) === m.new);
    changes.push({ where: 'Audience', id: a.id, name: m.name, company: a.company, old: m.old, new: m.new, mergeInto: clash ? clash.id : '' });
  });
  (src.prospects || []).forEach(p => {
    const m = moved(p.email);
    if (!m || isExcluded(p.company)) return;
    changes.push({ where: 'Lead Pipeline', id: p.id, name: p.contact_name, company: p.company, old: m.old, new: m.new });
  });
  (src.suppression || []).forEach(s => {
    const m = moved(s.email);
    if (!m) return;
    if ((src.suppression || []).some(x => lc(x.email) === m.new)) return;
    changes.push({ where: 'Do not email', id: s.id, name: m.name, company: s.company, old: m.old, new: m.new, copy: true });
  });
  (src.billing || []).forEach(b => {
    if (!isTarget(b.company)) return;
    ['billing_email', 'ap_email'].forEach(f => { const m = moved(b[f]); if (m) changes.push({ where: 'Billing', id: b.client_id, field: f, name: m.name, company: b.company, old: m.old, new: m.new }); });
  });
  (src.onboarding || []).forEach(o => {
    if (!isTarget(o.company)) return;
    const rec = o.recipients || {};
    ['signatory', 'welcome'].forEach(f => { const m = rec[f] && moved(rec[f].email); if (m) changes.push({ where: 'Onboarding', id: o.client_id, field: f, name: rec[f].name || m.name, company: o.company, old: m.old, new: m.new }); });
  });
  // build 99: Perm Bridge placements (invoice contact and who confirms the hours) and Perm Bridge emails still waiting
  (src.bridgePlacements || []).forEach(p => {
    ['billing_email', 'hours_confirm_email'].forEach(f => { const m = moved(p[f]); if (m) changes.push({ where: 'Perm Bridge', id: p.id, field: f, name: p.candidate_name ? `${m.name || m.old} (for ${p.candidate_name})` : m.name, company: p.company, old: m.old, new: m.new }); });
  });
  (src.waitingMail || []).forEach(o => {
    let pl; try { pl = JSON.parse(o.payload || '{}'); } catch (e) { return; }
    const m = moved(pl.to) || moved(o.to);
    if (m) changes.push({ where: 'Emails to review', id: o.id, name: m.name, company: o.company || '', old: m.old, new: m.new });
  });
  return { addresses: [...map.values()], changes, notes };
}

// Plain text for the dry run email
export function domainMoveText(plan, newDomain) {
  const lines = [`Addresses to move to @${newDomain}: ${plan.addresses.length}`, ''];
  plan.addresses.forEach(a => lines.push(`- ${a.name || '(no name)'}, ${a.company}: ${a.old} -> ${a.new}`));
  lines.push('', `Places that will change: ${plan.changes.length}`);
  plan.changes.forEach(c => lines.push(`- ${c.where}${c.field ? ' (' + c.field.replace('_', ' ') + ')' : ''}: ${c.name || c.old}, ${c.company || ''}${c.copy ? ' (blocked address copied to the new one)' : ''}`));
  if (plan.notes.length) { lines.push('', 'Left alone:'); plan.notes.forEach(n => lines.push('- ' + n)); }
  return lines.join('\n');
}
