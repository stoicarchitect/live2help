// Build 82.1: the Gravesend role and site are added once and never put back on a restart. Takes about 2 minutes.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-seed-once-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('seed once test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3994', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
const H = { 'X-User-Role': 'dan', 'Content-Type': 'application/json' };
let srv, log;
async function start() {
  log = '';
  srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch (e) { /* not up yet */ } await settle(500); }
  throw new Error('server did not start');
}
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
const role = async () => (await pool.query("select * from st_roles where role = 'Business Coordinator (Sales and Projects)'")).rows;
const sites = async () => (await pool.query("select * from st_client_sites where postcode = 'DA11 0TA'")).rows;
try {
  await start();
  const r = await fetch(base + '/api/clients', { method: 'POST', headers: H, body: JSON.stringify({ company: 'Venesta Ltd', email: 'a@v.test', contactName: 'Gary Edkins' }) });
  assert.strictEqual(r.status, 200);
  await settle(38000);
  assert.ok((await role()).length === 1 && (await sites()).length === 1, 'both added the first time: ' + log.slice(-600));
  await stop();
  await pool.query("update st_roles set salary_band = '£40,000', fee_percent = '15', positions = '2', status = 'filled', date_closed = '2026-12-11', show_on_careers = 'No' where role = 'Business Coordinator (Sales and Projects)'");
  await pool.query("delete from st_client_sites where postcode = 'DA11 0TA'");
  await start(); await settle(38000);
  const x = (await role())[0];
  assert.deepStrictEqual([x.salary_band, x.fee_percent, x.positions, x.status, x.date_closed, x.show_on_careers], ['£40,000', '15', '2', 'filled', '2026-12-11', 'No'], 'changes to the role are kept after a restart');
  assert.strictEqual((await sites()).length, 0, 'a deleted site stays deleted');
  assert.ok(!/Business Coordinator added|Gravesend site (added|updated)/.test(log), 'nothing was added again');
  console.log('seed once: all 6 checks passed');
} catch (e) { console.error(e.message); process.exitCode = 1; }
finally { srv.kill('SIGKILL'); await pool.end(); }
