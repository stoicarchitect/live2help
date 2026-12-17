// Build 89: spec outreach rules.  node scripts/test-spec-outreach.mjs
import assert from 'assert';
import * as so from '../spec-outreach.js';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// target role
eq(so.appliedRolesFromRef('Jo Bloggs (Project Manager at Acme) | Sam Lee (Buyer)'), ['Project Manager', 'Buyer'], 'roles from candidate_ref');
eq(so.appliedRolesFromRef('Jo Bloggs'), [], 'no role in the ref');
const idx = { employer: 'Venesta Ltd', employer_title: 'CAD Technician', past_employers: 'Acme Engineering; Bolt & Co', past_titles: 'Draughtsman; Apprentice Fitter' };
eq(so.titleAt(idx, 'Venesta'), 'CAD Technician', 'current title by normalised name');
eq(so.titleAt(idx, 'Bolt and Co Limited'), 'Apprentice Fitter', 'past title, same order as past employers');
eq(so.titleAt(idx, 'Nobody Ltd'), '', 'unknown employer');
eq(so.titleAt({ employer: 'Acme', employer_title: 'n/a' }, 'Acme'), '', 'junk title ignored');
eq(so.targetRole({ cvTitle: 'Buyer', appliedRole: 'Senior Buyer' }), { role: 'Buyer', from: 'cv' }, 'CV title first');
eq(so.targetRole({ formTitle: 'Planner', appliedRole: 'X' }), { role: 'Planner', from: 'cv' }, 'form title counts as their title there');
eq(so.targetRole({ appliedRole: 'Senior Buyer' }), { role: 'Senior Buyer', from: 'applied' }, 'applied role next');
eq(so.targetRole({}), { role: '', from: '' }, 'nothing');
ok(so.shouldReplaceTarget({ target_role: 'Buyer', target_role_from: 'applied' }, { role: 'Purchasing Lead', from: 'cv' }), 'CV beats applied');
ok(!so.shouldReplaceTarget({ target_role: 'Buyer', target_role_from: 'cv' }, { role: 'Other', from: 'applied' }), 'applied never beats CV');
ok(!so.shouldReplaceTarget({ target_role: 'Buyer', target_role_from: 'manual' }, { role: 'Other', from: 'cv' }), 'hand typed is kept');
ok(so.shouldReplaceTarget({}, { role: 'Buyer', from: 'applied' }), 'empty is filled');
eq(so.targetLine({ target_role: 'Buyer', target_role_from: 'cv' }), 'Target role: Buyer (from a candidate CV)', 'card line cv');
eq(so.targetLine({ target_role: 'Buyer', target_role_from: 'applied' }), 'Applied for: Buyer', 'card line applied');

// who can be emailed
const today = '2026-12-21';
const lead = { company: 'Acme Ltd', source: 'Candidate employer', stage: 'identified', hold: '', target_role: 'Buyer', email: 'jo@acme.co.uk', email_status: 'found' };
eq(so.whyNotLead(lead, { today, lastSpec: new Map(), openOutreach: new Set(), suppressed: new Set() }), '', 'ready');
ok(/Held/.test(so.whyNotLead({ ...lead, hold: 'yes' }, { today })), 'held stays held');
ok(/Guessed/.test(so.whyNotLead({ ...lead, email_status: 'guess' }, { today })), 'guessed email refused');
ok(/target role/.test(so.whyNotLead({ ...lead, target_role: '' }, { today })), 'needs a target role');
ok(/Personal/.test(so.whyNotLead({ ...lead, email: 'jo@gmail.com' }, { today })), 'personal email refused');
ok(/Not a candidate employer/.test(so.whyNotLead({ ...lead, source: 'Company Finder (2027 Growth)' }, { today })), 'only candidate employer and referee leads');
ok(/Lead is meeting/.test(so.whyNotLead({ ...lead, stage: 'meeting' }, { today })), 'already in conversation');
ok(/Opted out/.test(so.whyNotLead(lead, { today, suppressed: new Set(['jo@acme.co.uk']) })), 'suppressed');
const last = so.lastSpecByCompany({ outreach: [{ company: 'ACME Limited', sent_at: '2026-11-01T10:00:00Z' }], specSends: [{ company: 'Other', at: '2026-12-01' }] });
ok(/next from 2026-12-31/.test(so.whyNotLead(lead, { today, lastSpec: last })), 'same company once in 60 days: ' + so.whyNotLead(lead, { today, lastSpec: last }));
ok(so.whyNotLead(lead, { today: '2027-01-01', lastSpec: last }) === '', 'after 60 days it can go again');
ok(/Already/.test(so.whyNotLead(lead, { today, openOutreach: new Set(['acme']) })), 'one open outreach per company');
eq(so.queueSlots({ pending: 2, sentToday: 1 }), 2, 'cap 5 a day');
eq(so.queueSlots({ pending: 6 }), 0, 'never negative');

// needs a contact and dives
const leads = [
  { id: 'a', source: 'Company Finder (2027 Growth)', stage: 'identified', created_at: '2026-01-01' },
  { id: 'b', source: 'Referee company', stage: 'identified', created_at: '2026-01-02' },
  { id: 'c', source: 'Candidate employer', stage: 'contacted', created_at: '2026-01-03', hold: 'yes' },
  { id: 'd', source: 'Candidate employer', stage: 'identified', created_at: '2026-01-04' },
  { id: 'e', source: 'Candidate employer', stage: 'identified', created_at: '2026-01-05', email: 'x@e.com', email_status: 'found' },
  { id: 'f', source: 'Candidate employer', stage: 'lost', created_at: '2026-01-06' },
  { id: 'g', source: 'Candidate employer', stage: 'identified', created_at: '2026-01-07', email: 'g@g.com', email_status: 'guess' },
];
const list = so.needsContact(leads, { today, divedAt: l => (l.id === 'g' ? '2026-12-10' : '') });
eq(list.map(l => l.id), ['d', 'g', 'c', 'b', 'a'], 'candidate employer first, held last of them, guessed email still needs a contact');
eq(so.diveTargets(list, 5).map(l => l.id), ['d', 'b'], 'not held, not dived in the last 30 days, candidate employer and referee only');
eq(so.diveTargets(list, 1).map(l => l.id), ['d'], 'daily cap');
eq(so.pickDiveContact({ people: [{ name: 'A Boss', title: 'Managing Director', email: 'a@x.com', email_status: 'published' }, { name: 'H R', title: 'HR Manager', email: 'h@x.com', email_status: 'found on website' }, { name: 'G', title: 'HR', email: 'g@x.com', email_status: 'guess' }] }).name, 'H R', 'HR person with a found address');
eq(so.pickDiveContact({ people: [{ name: 'G', title: 'HR', email: 'g@x.com', email_status: 'pattern' }] }), null, 'no guessed or pattern contacts');

// candidates
const items = [
  { poolId: 'p1', name: 'Source Person', email: 'src@x.com', score: 95, hasCv: true, employers: [] },
  { poolId: 'p2', name: 'Ex Staff', email: 'ex@x.com', score: 90, hasCv: true, employers: ['Acme Limited'] },
  { poolId: 'p3', name: 'No Cv', score: 88, hasCv: false, employers: [] },
  { poolId: 'p4', name: 'Good One', score: 80, hasCv: true, employers: ['Other plc'] },
  { poolId: 'p5', name: 'Good Two', score: 70, hasCv: true, employers: [] },
  { poolId: 'p6', name: 'Red Flag', score: 85, hasCv: true, negative: true, employers: [] },
  { poolId: 'p7', name: 'Good Three', score: 61, hasCv: true, employers: [] },
  { poolId: 'p8', name: 'Good Four', score: 60, hasCv: true, employers: [] },
  { poolId: 'p9', name: 'Low', score: 40, hasCv: true, employers: [] },
];
const pc = so.pickCandidates(items, { company: 'ACME', exclude: [{ name: 'source person', email: 'SRC@x.com' }] });
eq(pc.picked.map(c => c.poolId), ['p4', 'p5', 'p7'], 'top 3 after exclusions');
eq(pc.picked.map(c => c.alias), ['Candidate A', 'Candidate B', 'Candidate C'], 'aliases');
eq(pc.skipped, { source: 1, employer: 1, noCv: 1, low: 1 }, 'skipped reasons');
eq(so.pickCandidates(items.filter(i => i.score < 60)).picked.length, 0, 'nobody good enough');

// emails
eq(so.pluralRole('Project Manager'), 'Project Managers', 'plural');
eq(so.pluralRole('Head of Sales'), 'Heads of Sales', 'plural of');
eq(so.pluralRole('Delivery Driver (HGV)'), 'Delivery Drivers (HGV)', 'plural brackets');
eq(so.pluralRole('Quality Inspector'), 'Quality Inspectors', 'plural 2');
eq(so.pluralRole('Business Secretary'), 'Business Secretaries', 'plural y');
eq(so.pluralRole('Bench Joiner'), 'Bench Joiners', 'plural 3');
eq(so.pluralRole('Warehouse Foreman'), 'Warehouse Foremen', 'plural man');
eq(so.pluralRole('Coach'), 'Coaches', 'plural ch');
const e1 = so.firstEmail({ role: 'Buyer', company: 'Acme Ltd', contactName: 'jo bloggs', owner: { fullName: 'Ella Pietrzak', title: 'Recruitment Consultant', phone: '01902 000000' },
  candidates: [{ alias: 'Candidate A', titles: 'Senior Buyer; Buyer', strengths: 'SAP purchasing; Supplier negotiation at Acme; Cost savings', employers: ['Acme Ltd'] }, { alias: 'Candidate B', titles: '', strengths: [] }] });
ok(e1.subject === 'Screened Buyers available now', 'subject: ' + e1.subject);
ok(e1.text.startsWith('Hi Jo,\n\nWe have screened Buyers available now'), 'opening line: ' + e1.text.slice(0, 80));
ok(/- Candidate A: Senior Buyer, SAP purchasing, cost savings\n/.test(e1.text) && !/at Acme/.test(e1.text), 'strength naming an employer dropped: ' + e1.text);
ok(/Two stand out/.test(e1.text) && /profiles are attached/.test(e1.text) && /Ella Pietrzak/.test(e1.text), 'count, attachments line, signature');
ok(!/[\u2013\u2014]/.test(e1.text + e1.subject), 'no long dashes');
const f2 = so.followUpEmail(2, { role: 'Buyer', contactName: 'Jo', owner: {}, firstSubject: e1.subject });
ok(f2.subject === 'Re: Screened Buyers available now' && /still available/.test(f2.text), 'day 4 follow up');
const f3 = so.followUpEmail(3, { role: 'Buyer', contactName: '', owner: {}, firstSubject: 'Re: ' + e1.subject });
ok(f3.subject === 'Re: Screened Buyers available now' && /^Hello,/.test(f3.text) && /last note/.test(f3.text), 'day 9 follow up');

// schedule
eq(so.dueStep({ stage: 'Queued' }, today), 1, 'queued is email 1');
eq(so.dueStep({ stage: 'Active', step: '1', next_due: '2026-12-21' }, today), 2, 'day 4 due');
eq(so.dueStep({ stage: 'Active', step: '2', next_due: '2026-12-22' }, today), 0, 'not due yet');
eq(so.dueStep({ stage: 'Replied', step: '1', next_due: '2026-12-01' }, today), 0, 'stops on reply');
eq(so.dueStep({ stage: 'Active', step: '3' }, today), 0, 'finished after 3');
eq(so.nextDueAfter(1, '2026-12-17', '2026-12-17'), '2026-12-21', 'day 4');
eq(so.nextDueAfter(2, '2026-12-17', '2026-12-21'), '2026-12-26', 'day 9');
eq(so.nextDueAfter(2, '2026-12-01', '2026-12-21'), '2026-12-22', 'late follow up next day');

// replies
eq(so.replyInterest('Re: x', 'Yes please send the CVs over\n\nOn Mon, Dan wrote: ...'), 'interested', 'send the CVs');
eq(so.replyInterest('Re: x', 'Could you give me a call tomorrow?'), 'interested', 'asks for a call');
eq(so.replyInterest('Re: x', 'How did you get my email address?'), 'reply', 'a question waits for a person');
eq(so.replyInterest('Re: x', 'Happy to have a call, when are you free?'), 'interested', 'call');
eq(so.replyInterest('Re: x', 'We are not hiring at the moment, thanks'), 'reply', 'not hiring is not interest');
eq(so.replyInterest('Re: x', 'Interested in Candidate A'), 'interested', 'interested');

// stats
const rows = [
  { stage: 'Queued' }, { stage: 'Active', sent_at: '2026-12-21T09:00:00Z' }, { stage: 'Replied', sent_at: '2026-12-02T09:00:00Z' },
  { stage: 'Interested', outcome: 'meeting', sent_at: '2026-11-20T09:00:00Z' }, { stage: 'Interested', outcome: 'won', sent_at: '2026-12-05T09:00:00Z' },
];
eq(so.stats(rows, { today }), { queued: 1, sentToday: 1, sentMonth: 3, sentTotal: 4, active: 1, replies: 3, repliesMonth: 2, meetings: 2, won: 1 }, 'stats');

console.log(`spec outreach: ${n} checks passed`);
