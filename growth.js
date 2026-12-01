// Build 76: growth engine rules. Pure functions, no network, tested in scripts/test-growth.mjs.
// 76.1 placed candidates protected, 76.2 sector owners, 76.3 backfill and prospect capture,
// 76.4 client care (at risk, forecast, dormant), 76.5 weekly match report.

export const PLACED_STAGES = new Set(['start_date', 'day1', 'week1', 'month1']);
// still moving through a pipeline (rejected, withdrawn and the talent pool are not)
export const IN_PROCESS_STAGES = new Set(['applied', 'ready_to_submit', 'submitted', 'interview_requested', 'interview_scheduled', 'interviewed', 'offer']);
export const PLACED_MONTHS = 12;
export const AT_RISK_DAYS = 60;
export const SPEC_GAP_DAYS = 60;
export const BACKFILL_WORKING_DAYS = 5;

export const lc = v => String(v == null ? '' : v).trim().toLowerCase();
export const normStage = s => lc(s).replace(/\s+/g, '_') || 'applied';
export const normName = s => lc(s).replace(/[^a-z\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = v => String(v || '').slice(0, 10);
export const isISO = v => ISO.test(day(v));

// Default company name normaliser (the server passes its own rfxNormCompany so both agree)
export function normCompany(s) {
  return lc(s).replace(/&/g, ' and ').replace(/\b(limited|ltd|plc|llp|uk|group|holdings|the|co|company)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function addDaysISO(iso, n) {
  const d = new Date(day(iso) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function addMonthsISO(iso, n) {
  const d = new Date(day(iso) + 'T12:00:00Z');
  const want = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(want, last));
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  if (!isISO(a) || !isISO(b)) return null;
  return Math.round((Date.parse(day(b) + 'T12:00:00Z') - Date.parse(day(a) + 'T12:00:00Z')) / 86400000);
}
export function addWorkingDays(iso, n, holidays) {
  const hol = holidays instanceof Set ? holidays : new Set(holidays || []);
  let d = day(iso), left = n;
  while (left > 0) {
    d = addDaysISO(d, 1);
    const wd = new Date(d + 'T12:00:00Z').getUTCDay();
    if (wd !== 0 && wd !== 6 && !hol.has(d)) left--;
  }
  return d;
}
export function quarterOf(iso) {
  const d = day(iso);
  return `${d.slice(0, 4)}Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
}

/* ---------------- 76.1 placed and in process ---------------- */

// One person can have several pipeline rows (one per role). They are matched by email first, then by name.
function personIndex() {
  const byEmail = new Map(), byName = new Map();
  return {
    byEmail, byName,
    get(p) { const e = lc(p && p.email), n = normName(p && p.name); return (e && byEmail.get(e)) || (n && byName.get(n)) || null; },
    put(p, v) { const e = lc(p && p.email), n = normName(p && p.name); if (e) byEmail.set(e, v); if (n) byName.set(n, v); },
  };
}

// pipeline: rows like { name, email, company, role, stage, date, startDate }
// pool: rows like { name, email, company, role, currentStage, inPipeline } (talent pool copies of the pipeline)
// releases: { name, email, kind: 'release' | 'return_on', back_on, reason, at }
// Returns lookup(person) -> { status: 'placed' | 'in_process' | '', client, role, startDate, returnsOn, process: [{company, role, stage}], previous: [client] }
export function candidateStatus({ pipeline = [], pool = [], releases = [], today }) {
  const idx = personIndex();
  const entry = p => { let e = idx.get(p); if (!e) { e = { name: p.name, email: lc(p.email), placements: [], process: [], previous: [] }; } idx.put(p, e); if (!e.email && p.email) { e.email = lc(p.email); idx.put(p, e); } return e; };
  for (const c of pipeline) {
    if (!c || !c.name) continue;
    const st = normStage(c.stage);
    if (PLACED_STAGES.has(st)) {
      const start = isISO(c.startDate) ? day(c.startDate) : (isISO(c.date) ? day(c.date) : '');
      entry(c).placements.push({ client: c.company || '', role: c.role || '', startDate: start, stage: st });
    } else if (IN_PROCESS_STAGES.has(st)) entry(c).process.push({ company: c.company || '', role: c.role || '', stage: st });
  }
  for (const p of pool) {
    if (!p || !p.name || p.inPipeline === false) continue;
    const st = normStage(p.currentStage);
    if (!IN_PROCESS_STAGES.has(st)) continue;
    const e = entry(p);
    if (!e.process.some(x => lc(x.company) === lc(p.company) && lc(x.role) === lc(p.role))) e.process.push({ company: p.company || '', role: p.role || '', stage: st });
  }
  const relIdx = personIndex();
  for (const r of releases) { if (!r) continue; const list = relIdx.get(r) || []; list.push(r); relIdx.put(r, list); }
  const seen = new Set();
  const all = [...idx.byEmail.values(), ...idx.byName.values()].filter(e => (seen.has(e) ? false : (seen.add(e), true)));
  for (const e of all) {
    e.placements.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
    const cur = e.placements[0];
    e.status = ''; e.client = ''; e.role = ''; e.startDate = ''; e.returnsOn = ''; e.releasedReason = '';
    e.previous = e.placements.map(x => x.client).filter(Boolean);
    if (cur) {
      const rel = (relIdx.get(e) || []).filter(r => !cur.startDate || day(r.at) >= cur.startDate).sort((a, b) => String(b.at).localeCompare(String(a.at)));
      const release = rel.find(r => r.kind === 'release');
      const backOn = rel.find(r => r.kind === 'return_on' && isISO(r.back_on));
      let returnsOn = cur.startDate ? addMonthsISO(cur.startDate, PLACED_MONTHS) : '';
      if (backOn) returnsOn = day(backOn.back_on);
      const released = release || (returnsOn && today >= returnsOn);
      if (!released) Object.assign(e, { status: 'placed', client: cur.client, role: cur.role, startDate: cur.startDate, returnsOn });
      else e.releasedReason = release ? (release.reason || 'Released by hand') : 'Back in the pool after 12 months';
    }
    if (!e.status && e.process.length) e.status = 'in_process';
  }
  return {
    lookup: p => idx.get(p) || null,
    all,
  };
}

// The badge text shown in the talent pool and the reason a person is left out of matching
export function protectionOf(st) {
  if (!st || !st.status) return null;
  if (st.status === 'placed') return { kind: 'placed', badge: `Placed with ${st.client || 'a client'} - in role`, why: `Placed with ${st.client || 'a client'} on ${st.startDate || 'their start date'}, back in the pool on ${st.returnsOn || 'release'}` };
  const p = st.process[0] || {};
  return { kind: 'in_process', badge: 'In process', why: `In process for ${p.role || 'a role'}${p.company ? ' at ' + p.company : ''} (${String(p.stage || '').replace(/_/g, ' ')})` };
}

/* ---------------- 76.2 sector owners ---------------- */

export const DEFAULT_SECTOR_OWNERS = {
  'Manufacturing and Industrial': 'ella', 'Engineering and Technical': 'ella', 'Procurement and Supply Chain': 'ella',
  'Construction and Infrastructure': 'ella', 'Driving and Logistics': 'ella', 'Catering and Hospitality': 'ella',
  'Corporate and Executive': 'dan', 'Sales and Business Development': 'dan', 'HR and People Management': 'dan',
  'Accountancy and Finance': 'dan', 'IT and Technology': 'dan', 'AI and Emerging Technologies': 'dan', 'Health and Social Care': 'dan',
};
export const SECTOR_OWNER_PREFIX = 'sector_owner:';

// settings rows { id: 'sector_owner:<sector>', value: '<owner key>' } override the defaults
export function sectorOwnersFrom(settingsRows, validOwner) {
  const out = { ...DEFAULT_SECTOR_OWNERS };
  for (const r of settingsRows || []) {
    if (!r || !String(r.id || '').startsWith(SECTOR_OWNER_PREFIX)) continue;
    const s = String(r.id).slice(SECTOR_OWNER_PREFIX.length), v = lc(r.value);
    if (v && (!validOwner || validOwner(v))) out[s] = v;
  }
  return out;
}

// Owner order: contact owner, company owner, sector owner, then the fallback (Daniel Brown)
export function resolveOwner({ contactOwner, companyOwner, sector, sectors, sectorOwners, fallback = 'dan' }) {
  if (lc(contactOwner)) return { owner: lc(contactOwner), from: 'contact' };
  if (lc(companyOwner)) return { owner: lc(companyOwner), from: 'company' };
  const list = [sector, ...(sectors || [])].filter(Boolean);
  for (const s of list) if (sectorOwners && sectorOwners[s]) return { owner: lc(sectorOwners[s]), from: 'sector' };
  return { owner: lc(fallback), from: 'default' };
}

/* ---------------- 76.3 backfill and prospect capture ---------------- */

const JUNK_EMPLOYER = /^(n\/?a|none|nil|no|-+|\.+|unemployed|currently unemployed|not (currently )?(working|employed)|self[- ]?employed|freelance(r)?|contractor|student|retired|various|agency( work)?|temp(ing)?( work)?|between jobs|career break|full[- ]time (mum|dad|parent|carer)|home ?maker|prefer not to say|confidential)$/i;
export function cleanEmployer(v) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
  if (s.length < 2 || s.length > 120 || JUNK_EMPLOYER.test(s)) return '';
  if (!/[a-z]/i.test(s)) return '';
  return s;
}

// What should happen to one captured company given the candidate's status now
// - held while the candidate is in process
// - released when they start (placed) or leave the process
export function holdFor(st) {
  if (st && st.status === 'in_process') return { held: true, reason: 'Held - candidate in process' };
  return { held: false, reason: '' };
}

/* ---------------- 76.4 client care ---------------- */

// clients: [{ company, status: '' | 'dormant', owner }], lastContact: Map(normCompany -> ISO date)
export function clientCare({ clients = [], lastContact, today, norm = normCompany, atRiskDays = AT_RISK_DAYS }) {
  const q = quarterOf(today);
  const out = { atRisk: [], forecast: [], dormant: [] };
  for (const c of clients) {
    if (!c || !c.company) continue;
    const k = norm(c.company);
    if (lc(c.status) === 'dormant') { out.dormant.push({ ...c, quarter: q }); continue; }
    out.forecast.push({ ...c, quarter: q });
    const last = lastContact && lastContact.get(k);
    const gap = last ? daysBetween(last, today) : null;
    if (gap === null || gap >= atRiskDays) out.atRisk.push({ ...c, last: last || '', days: gap });
  }
  return out;
}

/* ---------------- 76.5 weekly match report ---------------- */

// candidates: [{ poolId, name, email, consentOk, erased, employers: [names], status }]
// targets: [{ key, kind: 'advert' | 'client_role', company, role, owner, rfxId, inPipeline: Set(poolId) }]
// scores: [{ role_key, pool_id, score, negative }]
// specSends: [{ company, at, pool_id }]
export function weeklyMatches({ candidates = [], targets = [], scores = [], specSends = [], today, norm = normCompany, minScore = 65, perCompany = 2, perOwner = 8 }) {
  const cand = new Map(candidates.map(c => [c.poolId, c]));
  const tByKey = new Map(targets.map(t => [t.key, t]));
  const lastSpec = new Map();
  for (const s of specSends) {
    const k = norm(s.company); const d = day(s.at);
    if (k && isISO(d) && (!lastSpec.has(k) || d > lastSpec.get(k))) lastSpec.set(k, d);
  }
  const skipped = { placed: 0, in_process: 0, consent: 0, employer: 0, recent: 0 };
  const pairs = [];
  for (const s of scores) {
    const t = tByKey.get(s.role_key); if (!t) continue;
    const c = cand.get(s.pool_id); if (!c) continue;
    const score = Number(s.score);
    if (!(score >= minScore) || String(s.negative).toUpperCase() === 'TRUE') continue;
    if (c.erased) continue;
    if (!c.consentOk) { skipped.consent++; continue; }
    if (c.status === 'placed') { skipped.placed++; continue; }
    if (c.status === 'in_process') { skipped.in_process++; continue; }
    const tk = norm(t.company);
    if ((c.employers || []).some(e => norm(e) && norm(e) === tk)) { skipped.employer++; continue; }
    if (t.inPipeline && t.inPipeline.has(c.poolId)) continue;
    if (t.kind === 'advert') {
      const last = lastSpec.get(tk);
      if (last && daysBetween(last, today) < SPEC_GAP_DAYS) { skipped.recent++; continue; }
    }
    pairs.push({ owner: lc(t.owner) || 'dan', kind: t.kind, company: t.company, role: t.role, rfxId: t.rfxId || '', poolId: c.poolId, name: c.name, score, reason: s.reason || '' });
  }
  pairs.sort((a, b) => b.score - a.score || a.company.localeCompare(b.company));
  const byOwner = {};
  const perCo = new Map();
  for (const p of pairs) {
    const ok = `${p.owner}|${norm(p.company)}|${lc(p.role)}`;
    const n = perCo.get(ok) || 0;
    if (n >= perCompany) continue;
    const list = byOwner[p.owner] || (byOwner[p.owner] = []);
    if (list.length >= perOwner) continue;
    perCo.set(ok, n + 1);
    list.push(p);
  }
  return { byOwner, skipped, total: Object.values(byOwner).reduce((n, l) => n + l.length, 0) };
}

// Spec send results for the report: sends, replies and meetings in the window
export function specResults(sends, fromISO) {
  const inWin = (sends || []).filter(s => day(s.at) >= fromISO);
  const o = s => lc(s.outcome);
  return {
    sends: inWin.length,
    fromReport: inWin.filter(s => lc(s.via) === 'weekly').length,
    replies: inWin.filter(s => /repl|interest|meeting|interview|placed/.test(o(s))).length,
    meetings: inWin.filter(s => /meeting|interview|placed/.test(o(s))).length,
  };
}
