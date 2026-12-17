// Build 89: spec outreach to candidate employer and referee leads. Pure rules, no network.
// Tested in scripts/test-spec-outreach.mjs. The server wires these into the daily job, the Spec Outreach tab and the approvals list.
//
// 1. Every candidate employer and referee lead carries a target role: the job title the candidate held there (read from
//    their CV or the role form), else the role they applied for with us.
// 2. Each weekday the server builds a queue: leads with a checked contact email that are not held, matched against the
//    talent pool on the target role. The top 2 or 3 go as anonymised profiles, from the account owner's mailbox,
//    only after Daniel Brown approves. At most 5 new emails a day. Follow ups on day 4 and day 9, stop on reply.
// 3. Leads with no contact get an automatic deep dive, up to 5 a day, candidate employer leads first.

export const SOURCES = ['Candidate employer', 'Referee company'];
export const DAILY_CAP = 5;          // new spec outreach emails a day
export const DIVES_PER_DAY = 5;      // automatic deep dives a day
export const GAP_DAYS = 60;          // the same company is approached at most once in this many days
export const FOLLOW_DAYS = { 2: 4, 3: 9 };
export const MIN_SCORE = 60;         // a candidate below this is not put forward
export const MAX_CANDIDATES = 3;
export const MIN_CANDIDATES = 1;
export const DIVE_REUSE_DAYS = 30;   // a lead dived in the last 30 days is not dived again automatically
const OPEN_STAGES = ['identified', 'contacted'];
const PERSONAL = /@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|btinternet|btopenworld|sky|talktalk|virginmedia|ntlworld|blueyonder|protonmail|proton|gmx|mail)\.[a-z.]+$/i;

const lc = v => String(v == null ? '' : v).trim().toLowerCase();
const day = v => String(v || '').slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const dash = s => String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-');
export function normCompany(s) {
  return lc(s).replace(/&/g, ' and ').replace(/\b(limited|ltd|plc|llp|uk|group|holdings|the|co|company)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
export function addDaysISO(iso, n) {
  const d = new Date(day(iso) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  if (!ISO.test(day(a)) || !ISO.test(day(b))) return null;
  return Math.round((Date.parse(day(b) + 'T12:00:00Z') - Date.parse(day(a) + 'T12:00:00Z')) / 86400000);
}

/* ---------------- 1. Target role ---------------- */

// A tidy job title: trimmed, no long dashes, sensible length. Empty when it is not a real title.
export function cleanTitle(v) {
  const s = dash(v).replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '');
  if (s.length < 2 || s.length > 80) return '';
  if (!/[a-z]/i.test(s) || /^(n\/?a|none|nil|unknown|various|not (stated|known|given)|-+)$/i.test(s)) return '';
  return s;
}

// candidate_ref on a lead is "Name (Role at Client) | Name2 (Role2)". Returns the roles, newest last.
export function appliedRolesFromRef(ref) {
  return String(ref || '').split(' | ').map(x => {
    const m = x.match(/\(([^)]*)\)\s*$/);
    if (!m) return '';
    return cleanTitle(m[1].replace(/\s+at\s+[^()]*$/i, ''));
  }).filter(Boolean);
}

// The job title the candidate held at one employer, from a CV index row:
// { employer, employer_title, past_employers: 'A; B', past_titles: 'x; y' } (past lists are in the same order)
export function titleAt(idx, employer, norm = normCompany) {
  if (!idx || !employer) return '';
  const want = norm(employer);
  if (!want) return '';
  const same = name => { const n = norm(name); return !!n && (n === want || (n.length > 3 && want.length > 3 && (n.startsWith(want + ' ') || want.startsWith(n + ' ')))); };
  if (same(idx.employer) && cleanTitle(idx.employer_title)) return cleanTitle(idx.employer_title);
  const emps = String(idx.past_employers || '').split(';').map(s => s.trim());
  const titles = String(idx.past_titles || '').split(';').map(s => s.trim());
  for (let i = 0; i < emps.length; i++) if (same(emps[i]) && cleanTitle(titles[i])) return cleanTitle(titles[i]);
  return '';
}

// The role to aim at: the candidate's title there, else the role they applied for. { role, from: 'cv' | 'applied' | '' }
export function targetRole({ cvTitle, formTitle, appliedRole } = {}) {
  const t = cleanTitle(cvTitle) || cleanTitle(formTitle);
  if (t) return { role: t, from: 'cv' };
  const a = cleanTitle(appliedRole);
  if (a) return { role: a, from: 'applied' };
  return { role: '', from: '' };
}

// Whether a new target should replace what the lead has. A hand typed one is never replaced; a CV title beats an applied role.
export function shouldReplaceTarget(lead, next) {
  if (!next || !next.role) return false;
  const from = lc(lead && lead.target_role_from);
  if (from === 'manual') return false;
  if (!lead || !cleanTitle(lead.target_role)) return true;
  if (from === 'applied' && next.from === 'cv') return true;
  if (from === next.from && lc(lead.target_role) !== lc(next.role)) return next.from === 'cv';
  return false;
}

// The line on the lead card and panel
export function targetLine(lead) {
  const r = cleanTitle(lead && lead.target_role);
  if (!r) return '';
  const from = lc(lead.target_role_from);
  if (from === 'cv') return `Target role: ${r} (from a candidate CV)`;
  if (from === 'applied') return `Applied for: ${r}`;
  return `Target role: ${r}`;
}

/* ---------------- 2. Who can be emailed ---------------- */

export function emailChecked(lead) {
  const e = lc(lead && lead.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return false;
  return lc(lead.email_status) !== 'guess';
}

// When this company last had a spec email from us (spec outreach or a Role Finder spec send)
export function lastSpecByCompany({ outreach = [], specSends = [], norm = normCompany } = {}) {
  const m = new Map();
  const put = (company, at) => { const k = norm(company); const d = day(at); if (!k || !ISO.test(d)) return; if (!m.has(k) || d > m.get(k)) m.set(k, d); };
  outreach.forEach(o => { if (o.sent_at) put(o.company, o.sent_at); });
  specSends.forEach(s => put(s.company, s.at));
  return m;
}

// Why a lead cannot get spec outreach today ('' means it can)
export function whyNotLead(lead, { today, lastSpec, openOutreach, suppressed, norm = normCompany } = {}) {
  if (!lead) return 'Lead not found';
  if (!SOURCES.includes(lead.source)) return 'Not a candidate employer or referee lead';
  if (!OPEN_STAGES.includes(lc(lead.stage))) return 'Lead is ' + (lc(lead.stage) || 'closed');
  if (lead.hold === 'yes') return lead.hold_reason || 'Held - candidate in process';
  if (!cleanTitle(lead.target_role)) return 'No target role yet';
  if (!lc(lead.email)) return 'No contact email yet';
  if (!emailChecked(lead)) return 'Guessed email address: check it first';
  if (PERSONAL.test(lc(lead.email))) return 'Personal email address';
  if (suppressed && (suppressed.has(lc(lead.email)) || suppressed.has(norm(lead.company)))) return 'Opted out';
  const k = norm(lead.company);
  if (openOutreach && openOutreach.has(k)) return 'Already in spec outreach';
  const last = lastSpec && lastSpec.get(k);
  if (last && daysBetween(last, today) < GAP_DAYS) return `Spec email sent on ${last}, next from ${addDaysISO(last, GAP_DAYS)}`;
  return '';
}

// How many new emails can be added to the queue today
export function queueSlots({ pending = 0, sentToday = 0, cap = DAILY_CAP } = {}) {
  return Math.max(0, cap - pending - sentToday);
}

// Order for the "Needs a contact" list and the automatic dives: candidate employer leads first, then referee companies, then the rest; oldest first
export function needsContact(leads = [], { divedAt, today } = {}) {
  const rank = s => (s === 'Candidate employer' ? 0 : s === 'Referee company' ? 1 : 2);
  return leads.filter(l => l && OPEN_STAGES.includes(lc(l.stage)) && !emailChecked(l))
    .map(l => {
      const at = divedAt ? divedAt(l) : '';
      const recent = !!(at && today && daysBetween(at, today) !== null && daysBetween(at, today) < DIVE_REUSE_DAYS);
      return { ...l, dived_at: at || '', dived_recently: recent };
    })
    .sort((a, b) => rank(a.source) - rank(b.source) || (a.hold === 'yes') - (b.hold === 'yes') || String(a.created_at || '').localeCompare(String(b.created_at || '')));
}
// The ones the daily job dives: candidate employer and referee leads, not held, not dived in the last 30 days
export function diveTargets(list, n = DIVES_PER_DAY) {
  return list.filter(l => SOURCES.includes(l.source) && l.hold !== 'yes' && !l.dived_recently).slice(0, Math.max(0, n));
}

// After a deep dive: the person to use as the contact, only when their address was found, not guessed
export function pickDiveContact(dive) {
  const people = ((dive && dive.people) || []).filter(p => p && p.name && p.email && ['found on website', 'published'].includes(p.email_status));
  if (!people.length) return null;
  const score = p => {
    const t = lc(p.title);
    if (/\b(hr|human resources|people|talent|recruit|resourcing|hiring)\b/.test(t)) return 0;
    if (/\b(managing director|owner|founder|ceo|chief executive|general manager)\b/.test(t)) return 1;
    if (/\b(director|head|manager)\b/.test(t)) return 2;
    return 3;
  };
  return people.slice().sort((a, b) => score(a) - score(b))[0];
}

/* ---------------- Choosing candidates ---------------- */

// items: [{ poolId, name, email, score, negative, hasCv, employers: [names], strengths, reason, titles }]
// exclude: { people: [{ name, email }] } the source candidates of the lead
export function pickCandidates(items = [], { company, exclude = [], norm = normCompany, minScore = MIN_SCORE, max = MAX_CANDIDATES } = {}) {
  const k = norm(company);
  const exEmails = new Set(exclude.map(p => lc(p.email)).filter(Boolean));
  const exNames = new Set(exclude.map(p => lc(p.name).replace(/\s+/g, ' ')).filter(Boolean));
  const skipped = { source: 0, employer: 0, noCv: 0, low: 0 };
  const out = [];
  for (const it of items.slice().sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))) {
    if (exEmails.has(lc(it.email)) || exNames.has(lc(it.name).replace(/\s+/g, ' '))) { skipped.source++; continue; }
    if ((it.employers || []).some(e => { const n = norm(e); return n && (n === k || (n.length > 3 && k.length > 3 && (n.startsWith(k + ' ') || k.startsWith(n + ' ')))); })) { skipped.employer++; continue; }
    if (!it.hasCv) { skipped.noCv++; continue; }
    if (it.negative || !(Number(it.score) >= minScore)) { skipped.low++; continue; }
    out.push(it);
    if (out.length >= max) break;
  }
  return { picked: out.map((c, i) => ({ ...c, alias: 'Candidate ' + String.fromCharCode(65 + i) })), skipped };
}

/* ---------------- The emails (no AI: filled from the match) ---------------- */

// "Project Manager" -> "Project Managers", "Head of Sales" -> "Heads of Sales", "Delivery Driver (HGV)" -> "Delivery Drivers (HGV)"
export function pluralRole(role) {
  const r = cleanTitle(role);
  if (!r) return 'candidates';
  const ofAt = r.match(/^(.+?)(\s+(?:of|for|in|to)\s+.+)$/i);
  const paren = r.match(/^(.+?)(\s*\(.*\))$/);
  const [head, tail] = ofAt ? [ofAt[1], ofAt[2]] : paren ? [paren[1], paren[2]] : [r, ''];
  const words = head.split(' ');
  const last = words.pop();
  let p;
  if (/(staff|personnel|crew|team|support|cover)$/i.test(last)) p = last;
  else if (/[^aeiou]y$/i.test(last)) p = last.slice(0, -1) + 'ies';
  else if (/(s|x|z|ch|sh)$/i.test(last)) p = last + 'es';
  else if (/man$/i.test(last) && !/(human|german)$/i.test(last)) p = last.slice(0, -3) + 'men';
  else p = last + 's';
  return [...words, p].join(' ') + tail;
}
const firstName = n => { const f = String(n || '').trim().split(/\s+/)[0] || ''; return /^[a-z][a-z'-]+$/i.test(f) && f.length > 1 ? f.charAt(0).toUpperCase() + f.slice(1) : ''; };
// a phrase that names a company the candidate worked for is dropped, so nobody can be identified
export function safeStrength(s, employers = []) {
  const t = dash(s).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const low = ' ' + normCompany(t) + ' ';
  if (employers.some(e => { const n = normCompany(e); return n.length > 2 && low.includes(' ' + n + ' '); })) return '';
  return t.slice(0, 90);
}
export function candidateLine(c) {
  const bits = [];
  const title = cleanTitle(String(c.titles || '').split(';')[0]);
  if (title) bits.push(title);
  (Array.isArray(c.strengths) ? c.strengths : String(c.strengths || '').split(';')).map(s => safeStrength(s, c.employers || [])).filter(Boolean).slice(0, 2).forEach(s => bits.push(/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s));
  return `- ${c.alias}: ${bits.join(', ') || 'screened and interviewed by us'}`;
}
export function signature(o = {}) {
  return `Kind regards,\n\n${o.fullName || 'Live 2 Help Recruitment'}\n${o.title ? o.title + '\n' : ''}Live 2 Help Recruitment\n${o.phone ? o.phone + ' | ' : ''}live2helprecruitment.co.uk`;
}
// The first email. Never names or hints at the candidate the lead came from.
export function firstEmail({ role, company, contactName, owner = {}, candidates = [] }) {
  const roles = pluralRole(role);
  const hi = firstName(contactName) ? `Hi ${firstName(contactName)},` : 'Hello,';
  const n = candidates.length;
  const subject = `Screened ${roles} available now`.slice(0, 70);
  const body = `${hi}\n\nWe have screened ${roles} available now, and I thought they could be useful to ${company || 'you'}.\n\n` +
    `${n === 1 ? 'One stands out' : `${n === 2 ? 'Two' : 'Three'} stand out`} for a ${cleanTitle(role) || 'role'} position with you:\n\n${candidates.map(candidateLine).join('\n')}\n\n` +
    `${n === 1 ? 'Their anonymised profile is' : 'Their anonymised profiles are'} attached. Each person has been interviewed by us and is available now, so we can arrange interviews within days.\n\n` +
    `Would a quick call this week be useful, or is someone else looking after hiring?\n\n${signature(owner)}`;
  return { subject: dash(subject), text: dash(body) };
}
export function followUpEmail(step, { role, contactName, owner = {}, firstSubject }) {
  const hi = firstName(contactName) ? `Hi ${firstName(contactName)},` : 'Hello,';
  const roles = pluralRole(role);
  const subject = 'Re: ' + String(firstSubject || `Screened ${roles} available now`).replace(/^Re:\s*/i, '');
  const body = step === 2
    ? `${hi}\n\nJust checking the ${cleanTitle(role) || 'candidate'} profiles I sent reached you. They are still available, and good people at this level do not stay on the market for long.\n\nWould a 10 minute call be useful? A one line reply is plenty.\n\n${signature(owner)}`
    : `${hi}\n\nI won't keep filling your inbox, so this is my last note on these.\n\nIf you need ${roles} later in the year, just reply and I will send you the latest screened profiles. And if someone else looks after recruitment, I would be grateful for a pointer.\n\n${signature(owner)}`;
  return { subject: dash(subject), text: dash(body) };
}

// Which email is due for one outreach row today: 1 (waiting for approval), 2 or 3 (follow ups), or 0
export function dueStep(row, today) {
  if (!row) return 0;
  if (row.stage === 'Queued') return 1;
  if (row.stage !== 'Active') return 0;
  const step = Number(row.step) || 0;
  if (step < 1 || step >= 3) return 0;
  return String(row.next_due || '') <= today ? step + 1 : 0;
}
export function nextDueAfter(step, startedAt, today) {
  if (step >= 3) return '';
  let d = addDaysISO(startedAt || today, FOLLOW_DAYS[step + 1]);
  if (d <= today) d = addDaysISO(today, 1);
  return d;
}

// A reply that shows interest makes the contact Warm. Anything else waits for a person to read it.
export function replyInterest(subject, body) {
  let top = String(body || '').split(/\r?\n\s*(?:from:|on .{5,80} wrote:|-----\s*original message|_{5,}|>)/i)[0] || '';
  top = top.replace(/\s+/g, ' ').trim().slice(0, 600).toLowerCase();
  if (!top) return 'reply';
  if (/\b(not (interested|looking|hiring|recruiting|required|needed)|no (vacancies|requirement|need|thanks)|we('| a)re not|don'?t need|do not need|no longer|filled|not at (this|the moment|present))\b/.test(top)) return 'reply';
  if (/\b(interested|keen|love to|happy to (chat|talk|speak|have a call|meet)|send (me |us |over )?(the |their |full )?(cv|cvs|details|profile)|call me|give me a (call|ring)|arrange (a |an )?(call|interview|meeting|chat)|(book|set up) (a |an )?(call|meeting|interview)|interview|when are you free|what are your (fees|terms|rates)|available (for|to) (a )?(call|chat))\b/.test(top)) return 'interested';
  return 'reply';
}

/* ---------------- Figures for the tab and KPI Reporting ---------------- */
export function stats(rows = [], { today, month } = {}) {
  const m = month || String(today || '').slice(0, 7);
  const sent = rows.filter(r => r.sent_at);
  const inMonth = r => String(r.sent_at || '').slice(0, 7) === m;
  const has = (r, re) => re.test(lc(r.outcome)) || re.test(lc(r.stage));
  return {
    queued: rows.filter(r => r.stage === 'Queued').length,
    sentToday: sent.filter(r => day(r.sent_at) === today).length,
    sentMonth: sent.filter(inMonth).length,
    sentTotal: sent.length,
    active: rows.filter(r => r.stage === 'Active').length,
    replies: sent.filter(r => has(r, /repl|interest|meeting|won/)).length,
    repliesMonth: sent.filter(r => inMonth(r) && has(r, /repl|interest|meeting|won/)).length,
    meetings: sent.filter(r => has(r, /meeting|won/)).length,
    won: sent.filter(r => has(r, /won/)).length,
  };
}
