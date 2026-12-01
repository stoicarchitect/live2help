// Build 76: growth engine rules. Run: node scripts/test-growth.mjs
import { candidateStatus, protectionOf, resolveOwner, sectorOwnersFrom, cleanEmployer, holdFor, clientCare, weeklyMatches, specResults,
  addWorkingDays, addMonthsISO, quarterOf, DEFAULT_SECTOR_OWNERS } from '../growth.js';
import { scoreCredit, termsGate, worsened } from '../credit-check.js';
let n = 0; const ok = (c, m) => { n++; if (!c) { console.log('FAIL', m); process.exitCode = 1; } };
const today = '2026-12-01';

// 76.1 placed and in process
const pipeline = [
  { name: 'Jo Smith', email: 'jo@x.com', company: 'Acme', role: 'Fitter', stage: 'week1', startDate: '2026-11-20' },
  { name: 'Sam Lee', email: 'sam@x.com', company: 'Beta', role: 'Planner', stage: 'interview_scheduled' },
  { name: 'Old Hand', email: 'old@x.com', company: 'Gamma', role: 'Welder', stage: 'month1', startDate: '2025-10-01' },
  { name: 'Rel Eased', email: 'rel@x.com', company: 'Delta', role: 'Driver', stage: 'start_date', startDate: '2026-11-01' },
  { name: 'Back Date', email: 'bd@x.com', company: 'Eps', role: 'Clerk', stage: 'day1', startDate: '2026-06-01' },
  { name: 'Gone Away', email: 'ga@x.com', company: 'Zeta', role: 'Clerk', stage: 'rejected' },
];
const pool = [{ name: 'Pool Only', email: 'po@x.com', company: 'Kappa', role: 'Tester', currentStage: 'submitted', inPipeline: true },
  { name: 'Pool Out', email: 'pout@x.com', company: 'Kappa', role: 'Tester', currentStage: 'submitted', inPipeline: false }];
const releases = [{ name: 'Rel Eased', email: 'rel@x.com', kind: 'release', reason: 'Probation failed', at: '2026-11-25' },
  { name: 'Back Date', email: 'bd@x.com', kind: 'return_on', back_on: '2026-11-30', reason: 'Temporary contract ended', at: '2026-11-10' }];
const st = candidateStatus({ pipeline, pool, releases, today });
ok(st.lookup({ email: 'JO@x.com' }).status === 'placed', 'placed by stage, matched by email ignoring case');
ok(st.lookup({ name: 'jo smith' }).returnsOn === '2027-11-20', 'returns 12 months after start');
ok(protectionOf(st.lookup({ name: 'Jo Smith' })).badge === 'Placed with Acme - in role', 'badge text');
ok(st.lookup({ name: 'Sam Lee' }).status === 'in_process', 'interview stage is in process');
ok(protectionOf(st.lookup({ name: 'Sam Lee' })).badge === 'In process', 'in process badge');
ok(st.lookup({ name: 'Old Hand' }).status === '', 'back in the pool after 12 months');
ok(st.lookup({ name: 'Old Hand' }).previous.includes('Gamma'), 'previous employer kept after release');
ok(st.lookup({ name: 'Rel Eased' }).status === '' && /Probation/.test(st.lookup({ name: 'Rel Eased' }).releasedReason), 'released by hand with a reason');
ok(st.lookup({ name: 'Back Date' }).status === '', 'a hand-set return date earlier than 12 months frees them');
ok(!st.lookup({ name: 'Gone Away' }), 'rejected is neither placed nor in process');
ok(st.lookup({ email: 'po@x.com' }).status === 'in_process', 'pool row in a live pipeline is in process');
ok(!st.lookup({ email: 'pout@x.com' }), 'pool row no longer in the pipeline is ignored');
const st2 = candidateStatus({ pipeline: [...pipeline, { name: 'Rel Eased', email: 'rel@x.com', company: 'Omega', role: 'Driver', stage: 'start_date', startDate: '2026-11-28' }], releases, today });
ok(st2.lookup({ name: 'Rel Eased' }).status === 'placed' && st2.lookup({ name: 'Rel Eased' }).client === 'Omega', 'a new placement after a release protects them again');

// 76.2 owners
const so = sectorOwnersFrom([{ id: 'sector_owner:IT and Technology', value: 'ella' }, { id: 'sector_owner:Health and Social Care', value: 'nobody' }], k => ['dan', 'ella'].includes(k));
ok(so['IT and Technology'] === 'ella' && so['Health and Social Care'] === 'dan', 'settings override sector owners, unknown owners ignored');
ok(DEFAULT_SECTOR_OWNERS['Catering and Hospitality'] === 'ella' && Object.keys(DEFAULT_SECTOR_OWNERS).length === 13, 'all 13 sectors have an owner');
ok(resolveOwner({ contactOwner: 'ella', companyOwner: 'dan', sector: 'IT and Technology', sectorOwners: so }).from === 'contact', 'contact owner first');
ok(resolveOwner({ companyOwner: 'dan', sector: 'Driving and Logistics', sectorOwners: so }).owner === 'dan', 'company owner second');
ok(resolveOwner({ sector: 'Driving and Logistics', sectorOwners: so }).owner === 'ella', 'sector owner third');
ok(resolveOwner({ sectorOwners: so }).owner === 'dan', 'Daniel Brown last');

// 76.3 capture
ok(cleanEmployer('  Jaguar Land Rover Ltd. ') === 'Jaguar Land Rover Ltd', 'employer cleaned');
['N/A', 'unemployed', 'Self-employed', '-', 'Not currently working', 'agency'].forEach(v => ok(cleanEmployer(v) === '', 'junk employer dropped: ' + v));
ok(holdFor(st.lookup({ name: 'Sam Lee' })).held === true, 'held while in process');
ok(holdFor(st.lookup({ name: 'Jo Smith' })).held === false, 'released once started');
ok(holdFor(null).held === false, 'released when they leave the process');
ok(addWorkingDays('2026-11-27', 5) === '2026-12-04', 'five working days skips the weekend');
ok(addWorkingDays('2026-12-23', 5, ['2026-12-25', '2026-12-28']) === '2027-01-01', 'bank holidays skipped');
ok(addMonthsISO('2026-01-31', 1) === '2026-02-28', 'month end handled');

// 76.4 client care
const lastContact = new Map([['acme', '2026-11-25'], ['beta', '2026-09-01']]);
const care = clientCare({ clients: [{ company: 'Acme' }, { company: 'Beta' }, { company: 'Ceasefire', status: 'dormant' }, { company: 'New Co' }], lastContact, today, norm: s => s.toLowerCase() });
ok(care.atRisk.map(x => x.company).join() === 'Beta,New Co', '60 days or no contact is at risk');
ok(!care.atRisk.some(x => x.company === 'Ceasefire') && care.dormant.length === 1, 'dormant is not at risk and gets its own check-in');
ok(care.forecast.length === 3 && care.forecast[0].quarter === '2026Q4', 'forecast task per active client per quarter');
ok(quarterOf('2027-01-05') === '2027Q1', 'quarter key');

// 76.5 weekly matches
const candidates = [
  { poolId: 'p1', name: 'A', consentOk: true, employers: ['Acme Ltd'], status: '' },
  { poolId: 'p2', name: 'B', consentOk: true, employers: [], status: 'placed' },
  { poolId: 'p3', name: 'C', consentOk: false, employers: [], status: '' },
  { poolId: 'p4', name: 'D', consentOk: true, employers: [], status: '' },
  { poolId: 'p5', name: 'E', consentOk: true, employers: [], status: 'in_process' },
];
const targets = [{ key: 'acme|fitter', kind: 'advert', company: 'Acme', role: 'Fitter', owner: 'ella', rfxId: 'r1' },
  { key: 'beta|planner', kind: 'advert', company: 'Beta', role: 'Planner', owner: 'dan', rfxId: 'r2' },
  { key: 'gamma|clerk', kind: 'client_role', company: 'Gamma', role: 'Clerk', owner: 'dan', inPipeline: new Set(['p4']) }];
const sc = (k, p, s, neg) => ({ role_key: k, pool_id: p, score: String(s), negative: neg ? 'TRUE' : 'FALSE' });
const scores = [sc('acme|fitter', 'p1', 90), sc('acme|fitter', 'p4', 80), sc('acme|fitter', 'p2', 95), sc('acme|fitter', 'p3', 95), sc('acme|fitter', 'p5', 95),
  sc('beta|planner', 'p4', 88), sc('beta|planner', 'p1', 40), sc('gamma|clerk', 'p4', 99), sc('gamma|clerk', 'p1', 70, true)];
const wm = weeklyMatches({ candidates, targets, scores, specSends: [{ company: 'Beta Limited', at: '2026-11-01' }], today, norm: s => s.toLowerCase().replace(/ (ltd|limited)$/, '') });
ok(wm.byOwner.ella && wm.byOwner.ella.length === 1 && wm.byOwner.ella[0].poolId === 'p4', 'only the eligible candidate is paired for Acme');
ok(wm.skipped.employer === 1, 'never pitched to their own employer');
ok(wm.skipped.placed === 1 && wm.skipped.in_process === 1 && wm.skipped.consent === 1, 'placed, in process and no consent left out');
ok(!wm.byOwner.dan, 'company sent to within 60 days is left out, already in the pipeline left out, negatives left out');
ok(weeklyMatches({ candidates, targets, scores, specSends: [{ company: 'Beta', at: '2026-09-01' }], today, norm: s => s.toLowerCase() }).byOwner.dan.length === 1, 'after 60 days the company can be pitched again');
const sr = specResults([{ at: '2026-11-28', via: 'weekly', outcome: 'Replied' }, { at: '2026-11-29', outcome: 'Meeting booked' }, { at: '2026-10-01', outcome: 'Meeting' }], '2026-11-24');
ok(sr.sends === 2 && sr.fromReport === 1 && sr.replies === 2 && sr.meetings === 1, 'spec send results counted in the window');

// 76.6 credit
const prof = x => ({ company_number: '01234567', company_name: 'Acme Ltd', company_status: 'active', date_of_creation: '2010-01-01', accounts: { overdue: false }, confirmation_statement: { overdue: false }, has_insolvency_history: false, ...x });
ok(scoreCredit({ profile: prof(), charges: { items: [] }, officers: { items: [] }, today }).rating === 'green', 'clean company is green');
ok(scoreCredit({ profile: prof({ company_status: 'liquidation' }), today }).rating === 'red', 'liquidation is red');
ok(scoreCredit({ profile: prof({ has_insolvency_history: true }), today }).rating === 'red', 'insolvency history is red');
ok(scoreCredit({ profile: prof({ accounts: { overdue: true, next_due: '2026-09-30' } }), today }).rating === 'amber', 'overdue accounts amber');
ok(scoreCredit({ profile: prof({ date_of_creation: '2025-06-01' }), today }).rating === 'amber', 'young company amber');
ok(scoreCredit({ profile: prof(), charges: { items: [{ status: 'outstanding' }, { status: 'fully-satisfied' }] }, today }).facts.outstandingCharges === 1, 'only outstanding charges count');
const off = { items: [{ officer_role: 'director', appointed_on: '2026-03-01' }, { officer_role: 'director', resigned_on: '2026-04-01' }, { officer_role: 'secretary', appointed_on: '2026-05-01' }, { officer_role: 'director', appointed_on: '2019-01-01' }] };
ok(scoreCredit({ profile: prof(), officers: off, today }).facts.directorChanges === 2, 'director changes in the last 12 months');
ok(scoreCredit({ profile: null, today }).rating === 'amber', 'not found is amber');
ok(!termsGate(null, {}).ok, 'no check blocks terms');
ok(!termsGate({ rating: 'red' }, { proforma: false }).ok && termsGate({ rating: 'red' }, { proforma: true }).ok, 'red blocks unless proforma');
ok(!termsGate({ rating: 'amber' }, {}).ok && termsGate({ rating: 'amber', reviewed_at: '2026-12-01' }, {}).ok, 'amber needs review');
ok(termsGate({ rating: 'green' }, {}).ok, 'green proceeds');
ok(worsened({ rating: 'green' }, { rating: 'amber' }) && !worsened({ rating: 'amber' }, { rating: 'green' }), 'worsening detected');

console.log(process.exitCode ? 'Some checks failed' : `All ${n} growth and credit checks passed`);
