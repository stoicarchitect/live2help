// Build 86: 2027 Growth searches added once, Company Finder list and Add to leads. Takes about 2 minutes.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-growth-2027-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
import * as g27 from '../growth-2027.js';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('growth 2027 test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3995', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
const H = { 'X-User-Role': 'dan', 'Content-Type': 'application/json' };
let srv, log, n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
async function start() {
  log = '';
  srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch (e) { /* not up yet */ } await settle(500); }
  throw new Error('server did not start');
}
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
const searches = async () => (await pool.query("select * from st_role_finder_searches where id like 'g27-%'")).rows;
try {
  await start();
  await settle(40000);
  let s = await searches();
  ok(s.length === g27.GROWTH_ROLES.length, `all ${g27.GROWTH_ROLES.length} growth searches added: got ${s.length} ${log.slice(-800)}`);
  const nurse = s.find(x => x.id === 'g27-nurses');
  ok(nurse && nurse.location === 'UK' && nurse.auto_deep_dive === 'no' && nurse.direct_only === 'yes' && nurse.max_days === '21', 'UK wide, no deep dives, direct only, 21 days');
  ok(s.find(x => x.id === 'g27-ai-ml').owner === 'dan' && s.find(x => x.id === 'g27-hgv-bus').owner === 'ella', 'owners from the sector owners');
  await settle(8000);
  const probs = (await pool.query("select * from st_gap_problems where id like 'gp-g27-%'")).rows;
  ok(probs.length === g27.GROWTH_PROBLEMS.length && probs.every(p => p.active === 'TRUE'), `2027 Growth problems added: ${probs.length} ${log.slice(-600)}`);
  let r = await fetch(base + '/api/growth-2027', { headers: H });
  let j = await r.json();
  ok(r.status === 200 && j.industries.length === g27.INDUSTRIES.length && j.searches.length === g27.GROWTH_ROLES.length && j.chReady === false, 'overview: ' + JSON.stringify(j).slice(0, 300));
  r = await fetch(base + '/api/growth-2027/find', { method: 'POST', headers: H, body: JSON.stringify({ industry: 'cyber-it' }) });
  ok(r.status === 400 && /Companies House key/.test((await r.json()).error), 'find needs the Companies House key');
  const cols = g27CompanyCols();
  await pool.query(`insert into st_growth_companies (${cols.join(',')}) values (${cols.map((_, i) => '$' + (i + 1)).join(',')})`,
    ['g27c-123', '123', 'Acme Cyber Ltd', 'cyber-it', 'IT and Technology', 'specialist', '1 Road, Leeds, LS1 1AA', 'Leeds', 'LS1 1AA', '2015-01-01', '62020', 'full', 'Medium or larger', 'new', '', '', '2026-12-17', 'dan', '', '', '']);
  await settle(6000); // the table keeps a 5 second read cache
  j = await (await fetch(base + '/api/growth-2027', { headers: H })).json();
  ok(j.companies.length === 1 && j.companies[0].name === 'Acme Cyber Ltd' && j.companies[0].hiring === 0, 'company listed');
  r = await fetch(base + '/api/growth-2027/companies/g27c-123/add', { method: 'POST', headers: H, body: '{}' });
  j = await r.json();
  ok(r.status === 200 && j.company.status === 'added' && j.lead && j.lead.id, 'added to leads: ' + JSON.stringify(j).slice(0, 300));
  const lead = (await pool.query("select * from st_lead_pipeline where company = 'Acme Cyber Ltd'")).rows[0];
  ok(lead && lead.stage === 'identified' && lead.sector === 'IT and Technology' && lead.owner === 'dan' && /Company Finder/.test(lead.source) && /2027 Growth/.test(lead.notes), 'lead at Identified with sector, owner and note');
  // build 88: deep dive on a lead with no advert, then use a contact
  // the Role Finder Results tab exists on the live sheet; make it here so the test does not reach Google
  const hdr = ['id', 'search_ids', 'source', 'source_id', 'company', 'role', 'location', 'salary', 'posted_date', 'first_seen', 'last_seen', 'url', 'description', 'status', 'dismiss_reason', 'agency_flag', 'agency_reason', 'company_number', 'sic', 'dive_status', 'dive_json', 'dive_at', 'lead_id', 'handled_by', 'notes', 'key', 'role_type', 'region', 'sal_min', 'sal_max'];
  await pool.query("insert into grid_tabs (spreadsheet, title, sheet_id, row_count, col_count, frozen) values ('test-tracker-sheet', 'Role Finder Results', 4343, 1000, 30, 0) on conflict do nothing");
  await pool.query("insert into grid_rows (spreadsheet, title, r, cells) values ('test-tracker-sheet', 'Role Finder Results', 1, $1) on conflict do nothing", [hdr]);
  r = await fetch(base + `/api/lead-pipeline/${lead.id}/deep-dive`, { method: 'POST', headers: H, body: '{}' });
  j = await r.json();
  ok(r.status === 200 && j.dive && j.dive.company && j.dive.company.name === 'Acme Cyber Ltd', 'lead deep dive runs without an advert: ' + JSON.stringify(j).slice(0, 300));
  await settle(6000);
  j = await (await fetch(base + `/api/lead-pipeline/${lead.id}/dive`, { headers: H })).json();
  ok(j.dive && j.dive.company.name === 'Acme Cyber Ltd', 'saved dive read back');
  j = await (await fetch(base + '/api/role-finder/results', { headers: H })).json();
  ok(!(j.data || []).some(x => x.source === 'Lead dive'), 'lead dive record not listed in Role Finder');
  r = await fetch(base + `/api/lead-pipeline/${lead.id}/use-contact`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'Sam Lee', title: 'HR Manager', email: 'sam.lee@acme.test', email_status: 'found on website' }) });
  j = await r.json();
  ok(r.status === 200 && j.data.contact_name === 'Sam Lee' && j.data.email === 'sam.lee@acme.test' && j.data.email_status === 'found', 'contact set on the lead');
  r = await fetch(base + `/api/lead-pipeline/${lead.id}/use-contact`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'X', email: 'not an email' }) });
  ok(r.status === 400, 'bad email refused');
  r = await fetch(base + '/api/growth-2027/companies/g27c-123/dismiss', { method: 'POST', headers: H, body: JSON.stringify({ reason: 'test' }) });
  ok((await r.json()).company.status === 'dismissed', 'dismiss');
  // a search Daniel Brown deletes stays deleted after a restart
  await pool.query("delete from st_role_finder_searches where id = 'g27-agriculture'");
  await pool.query("update st_gap_problems set active = 'FALSE' where id = 'gp-g27-it'");
  await stop(); await start(); await settle(48000);
  ok((await pool.query("select active from st_gap_problems where id = 'gp-g27-it'")).rows[0].active === 'FALSE' && !/problems added to the Problem chart/.test(log), 'problems added once only');
  s = await searches();
  ok(s.length === g27.GROWTH_ROLES.length - 1 && !/Role Finder searches added/.test(log), 'searches added once only');
  console.log(`growth 2027 server: ${n} checks passed`);
} catch (e) { console.error(e.message); process.exitCode = 1; }
finally { srv.kill('SIGKILL'); await pool.end(); }
function g27CompanyCols() { return ['id', 'company_number', 'name', 'industry', 'sector', 'track', 'address', 'locality', 'postcode', 'created', 'sic', 'accounts', 'size', 'status', 'lead_id', 'owner', 'found_at', 'found_by', 'handled_by', 'handled_at', 'note']; }
