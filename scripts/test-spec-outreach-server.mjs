// Build 89: spec outreach routes, approvals, outcomes and the morning step. Takes about 2 minutes.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-spec-outreach-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('spec outreach server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3989', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
const H = { 'X-User-Role': 'dan', 'Content-Type': 'application/json' };
const HE = { 'X-User-Role': 'ella', 'Content-Type': 'application/json' };
let srv, log = '', n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
async function start() {
  srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch (e) { /* not up yet */ } await settle(500); }
  throw new Error('server did not start');
}
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
const post = (u, b, h = H) => fetch(base + u, { method: 'POST', headers: h, body: JSON.stringify(b || {}) });
const get = async (u, h = H) => { const r = await fetch(base + u, { headers: h }); return { status: r.status, j: await r.json() }; };
const lead = async company => (await pool.query('select * from st_lead_pipeline where company = $1', [company])).rows[0];
try {
  await start();
  await settle(4000);
  // leads: a ready candidate employer, a held one, a referee company with a guessed email, a hand added lead
  for (const b of [
    { company: 'Acme Ltd', source: 'Candidate employer', email: 'jo@acme.test', email_status: 'found', contact_name: 'Jo Bloggs' },
    { company: 'Held Co', source: 'Candidate employer' },
    { company: 'Guess Co', source: 'Referee company', email: 'g@guess.test', email_status: 'guess' },
    { company: 'Other Co', source: 'Manual' },
  ]) { const r = await post('/api/lead-pipeline', b); ok(r.status === 200, 'lead saved ' + b.company); }
  await pool.query("update st_lead_pipeline set target_role = 'Buyer', target_role_from = 'applied', candidate_ref = 'Sam Lee (Buyer at Client Ltd)' where company = 'Acme Ltd'");
  await pool.query("update st_lead_pipeline set hold = 'yes', hold_reason = 'Held - candidate in process', target_role = 'Planner', target_role_from = 'cv' where company = 'Held Co'");
  await settle(6000); // the table keeps a 5 second read cache
  let { status, j } = await get('/api/spec-outreach');
  ok(status === 200 && j.canSend === true && j.cap === 5 && j.divesCap === 5, 'overview for Daniel Brown: ' + JSON.stringify(j).slice(0, 300));
  ok(j.ready === 1, 'one lead ready to match: ' + JSON.stringify(j.waiting));
  ok(JSON.stringify(j.needsContact.map(l => l.company)) === JSON.stringify(['Held Co', 'Guess Co', 'Other Co']), 'needs a contact: candidate employer first, guessed email still needs one: ' + j.needsContact.map(l => l.company));
  const w = Object.fromEntries(j.waiting.map(x => [x.company, x.why]));
  ok(/Held/.test(w['Held Co']) && /No target role/.test(w['Guess Co']) && !('Other Co' in w), 'waiting reasons: ' + JSON.stringify(w));
  ok(j.stats.queued === 0 && j.queue.length === 0, 'nothing queued yet');
  // a target role typed on the lead is kept
  let r = await post('/api/lead-pipeline', { company: 'Acme Ltd', target_role: 'Senior Buyer' });
  ok(r.status === 200, 'target role saved');
  let l = await lead('Acme Ltd');
  ok(l.target_role === 'Senior Buyer' && l.target_role_from === 'manual', 'typed target role is manual: ' + JSON.stringify([l.target_role, l.target_role_from]));
  // a queued email (the morning step builds these; the AI is not reachable from the test machine)
  const cands = JSON.stringify([{ poolId: 'p1', alias: 'Candidate A', name: 'Ann Fox', email: 'ann@x.test', score: 81, reason: 'SAP buyer' }]);
  const cols = ['id', 'lead_id', 'company', 'contact_name', 'contact_email', 'owner', 'role', 'role_from', 'sector', 'candidates', 'subject', 'text', 'stage', 'step', 'queued_at'];
  await pool.query(`insert into st_spec_outreach (${cols.join(',')}) values (${cols.map((_, i) => '$' + (i + 1)).join(',')})`,
    ['so-t1', l.id, 'Acme Ltd', 'Jo Bloggs', 'jo@acme.test', 'ella', 'Senior Buyer', 'manual', '', cands, 'Screened Senior Buyers available now', 'Hi Jo,\n\nWe have screened Senior Buyers available now', 'Queued', '0', '2026-12-17']);
  await settle(6000);
  ({ j } = await get('/api/spec-outreach'));
  ok(j.queue.length === 1 && j.queue[0].due === 1 && j.queue[0].candidates[0].alias === 'Candidate A', 'queued email waiting for approval');
  ({ j } = await get('/api/growth/approvals'));
  ok(j.spec && j.spec.count === 1 && j.spec.firstTouch === 1 && j.count >= 1, 'in the approvals list: ' + JSON.stringify(j).slice(0, 300));
  ({ j } = await get('/api/growth/approvals', HE));
  ok(j.canApprove === false && j.spec === null, 'only Daniel Brown sees approvals');
  ({ j } = await get('/api/spec-outreach', HE));
  ok(j.canSend === false && j.queue.length === 1, 'Ella sees her own queue but cannot send');
  r = await post('/api/spec-outreach/send', { items: [{ id: 'so-t1' }] }, HE);
  ok(r.status === 403, 'Ella cannot approve and send');
  r = await post('/api/spec-outreach/send', { items: [] });
  ok(r.status === 400, 'nothing ticked');
  r = await post('/api/spec-outreach/so-t1/save', { subject: 'Screened buyers', text: 'Edited text' }, HE);
  ok(r.status === 200, 'the account owner can edit before approval');
  r = await post('/api/spec-outreach/so-t1/outcome', { outcome: 'interested' });
  ok(r.status === 409, 'no outcome before anything is sent');
  // as if it had been sent
  await pool.query("update st_spec_outreach set stage = 'Active', step = '1', sent_at = '2026-12-17T10:00:00Z', last_sent_at = '2026-12-17', next_due = '2026-12-21' where id = 'so-t1'");
  await settle(6000);
  r = await post('/api/spec-outreach/so-t1/save', { subject: 'x' });
  ok(r.status === 409, 'a sent email cannot be edited');
  r = await post('/api/spec-outreach/so-t1/outcome', { outcome: 'interested' });
  ok(r.status === 200, 'interested recorded');
  await settle(6000);
  const so = (await pool.query("select * from st_spec_outreach where id = 'so-t1'")).rows[0];
  ok(so.stage === 'Interested' && so.outcome === 'interested', 'outreach is Interested');
  const ca = (await pool.query("select * from st_contact_audience where email = 'jo@acme.test'")).rows[0];
  ok(ca && ca.status === 'Warm' && /spec email/.test(ca.consent_source), 'contact is Warm: ' + JSON.stringify(ca));
  l = await lead('Acme Ltd');
  ok(l.stage === 'interested', 'lead moved to Interested: ' + l.stage);
  ({ j } = await get('/api/growth/kpis'));
  ok(j.spec && j.spec.sentTotal === 1 && j.spec.replies === 1, 'KPI tiles: ' + JSON.stringify(j.spec));
  ({ j } = await get('/api/spec-outreach'));
  ok(j.sent.length === 1 && j.queue.length === 0 && j.ready === 0, 'sent list; the lead is no longer ready (in conversation)');
  r = await post('/api/spec-outreach/so-t1/outcome', { outcome: 'won' });
  ok(r.status === 200, 'role won');
  await settle(6000);
  ({ j } = await get('/api/growth/kpis'));
  ok(j.spec.won === 1 && j.spec.meetings === 1, 'won counts as a meeting too');
  // dismiss a queued one
  await pool.query(`insert into st_spec_outreach (id, company, owner, stage, step, queued_at, contact_email) values ('so-t2', 'Zed Ltd', 'ella', 'Queued', '0', '2026-12-17', 'z@zed.test')`);
  await settle(6000);
  r = await post('/api/spec-outreach/so-t2/dismiss', { reason: 'Not a fit' }, HE);
  ok(r.status === 200, 'dismissed by the account owner');
  r = await post('/api/spec-outreach/run', {}, HE);
  ok(r.status === 403, 'only Daniel Brown runs it by hand');
  // the morning step runs end to end (the AI is not reachable here, so the dive records its web research note and nothing is queued)
  const hdr = ['id', 'search_ids', 'source', 'source_id', 'company', 'role', 'location', 'salary', 'posted_date', 'first_seen', 'last_seen', 'url', 'description', 'status', 'dismiss_reason', 'agency_flag', 'agency_reason', 'company_number', 'sic', 'dive_status', 'dive_json', 'dive_at', 'lead_id', 'handled_by', 'notes', 'key', 'role_type', 'region', 'sal_min', 'sal_max'];
  await pool.query("insert into grid_tabs (spreadsheet, title, sheet_id, row_count, col_count, frozen) values ('test-tracker-sheet', 'Role Finder Results', 4343, 1000, 30, 0) on conflict do nothing");
  await pool.query("insert into grid_rows (spreadsheet, title, r, cells) values ('test-tracker-sheet', 'Role Finder Results', 1, $1) on conflict do nothing", [hdr]);
  r = await post('/api/spec-outreach/run', {});
  ok(r.status === 200 && (await r.json()).started, 'run started');
  let last = null;
  for (let i = 0; i < 60 && !last; i++) { await settle(2000); ({ j } = await get('/api/spec-outreach')); if (!j.running && j.last && j.last.finished) last = j.last; }
  ok(last && last.targets && last.dives && last.queue, 'run finished: ' + JSON.stringify(last).slice(0, 600) + log.slice(-800));
  ok(!last.dives.error && last.dives.done + last.dives.errors.length + (last.dives.stopped ? 1 : 0) >= 1, 'the referee lead got its automatic dive: ' + JSON.stringify(last.dives));
  ok(!last.queue.error && last.queue.added === 0, 'nothing queued without a match: ' + JSON.stringify(last.queue));
  ok(/Spec outreach: /.test(log), 'logged');
  console.log(`spec outreach server: ${n} checks passed`);
} catch (e) { console.error(e.message); process.exitCode = 1; }
finally { await stop().catch(() => {}); await pool.end(); }
