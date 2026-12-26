// Build 102: the rest of the Venesta Ltd pipeline moves to Cintergroup. Takes about 3 minutes.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-rename-102-server.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('rename 102 test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3993', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
const H = { 'X-User-Role': 'dan', 'Content-Type': 'application/json' };
let srv, log;
async function start() {
  log = '';
  srv = spawn('node', ['--import', '/tmp/l2h-fake-google.mjs', 'server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch (e) { /* not up yet */ } await settle(500); }
  throw new Error('server did not start');
}
// Google itself is not reachable in a test: its Sheet is an empty one, and every tab comes from the scratch database
fs.writeFileSync('/tmp/l2h-fake-google.mjs', `import { createRequire } from 'module'; const { google } = createRequire('${process.cwd()}/server.js')('googleapis'); const real = google.sheets.bind(google);
google.sheets = o => { const s = real(o); s.spreadsheets.get = async () => ({ data: { sheets: [] } }); return s; };`);
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
const get = async p => { const r = await fetch(base + p, { headers: H }); const j = await r.json(); assert.strictEqual(r.status, 200, p + ' ' + JSON.stringify(j)); return j.data; };
const waitLog = async (re, ms) => { for (let t = 0; t < ms; t += 1000) { if (re.test(log)) return; await settle(1000); } throw new Error('timed out waiting for ' + re + '\n' + log.slice(-3000)); };
const TAB = 'Applications - 3.5T Luton Curtain Sider Driver R013', ROLE = '3.5T Luton Curtain Sider Driver';
const app = (id, name, co, stage) => { const r = Array(26).fill(''); r[0] = id; r[1] = '2026-12-18'; r[2] = name; r[3] = id + '@t.test'; r[17] = co; r[18] = 'Natalie Furlong'; r[19] = stage; r[20] = 'note ' + id; r[21] = 'Yes'; return r; };
async function tab(title, rows, cols) {
  await pool.query("insert into grid_tabs (spreadsheet,title,sheet_id,col_count) values ('test-tracker-sheet',$1,nextval('grid_sheet_ids'),$2) on conflict do nothing", [title, cols]);
  for (let i = 0; i < rows.length; i++) await pool.query("insert into grid_rows values ('test-tracker-sheet',$1,$2,$3) on conflict (spreadsheet,title,r) do update set cells = excluded.cells", [title, i + 1, rows[i]]);
}
const rows = async t => (await pool.query("select r, cells from grid_rows where title = $1 and r > 1 order by r", [t])).rows.map(x => x.cells);
try {
  await start();
  await get('/api/candidates'); await get('/api/offer-details'); await get('/api/interviews'); await get('/api/client-terms'); await get('/api/compliance');
  const hdr = Array(26).fill('x');
  const before = [app('a1', 'Bryan Test', 'Venesta Ltd', 'interview_scheduled'), app('a2', 'Paul Test', 'Venesta Ltd', 'ready_to_submit'), Array(26).fill(''), app('a3', 'Chris Test', 'Cintergroup', 'applied'), app('a4', 'Mid Test', 'Venesta Middle East', 'applied'), app('a5', 'Joe Test', 'Multi-surface Fabrications Ltd', 'applied')];
  await tab(TAB, [hdr, ...before], 26);
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(b) }); assert.ok(r.ok, p + ' ' + await r.text()); };
  await pool.query('insert into st_offer_details (id,candidate_name,role,company,details_json) values ($1,$2,$3,$4,$5)', ['venesta-ltd-bryan-test-3-5t-luton-curtain-sider-driver', 'Bryan Test', ROLE, 'Cintergroup', '{"k":1}']);
  await pool.query("insert into st_client_terms (id,company,payment_terms_days) values ('terms-venesta-ltd','Cintergroup','14')");
  await pool.query("insert into st_interviews (id,candidate_name,role,company,date,status) values ('i1','Bryan Test',$1,'Venesta Ltd','2027-01-07','confirmed'),('i2','Joe Test','Bench Joiner','Multi-surface Fabrications Ltd','2027-01-07','x')", [ROLE]);
  await pool.query("delete from grid_rows where title='Candidate Pool' and r>1");
  const pr = (id, co) => { const r = Array(32).fill(''); r[0] = id; r[1] = id; r[4] = co; r[5] = ROLE; r[10] = 'keep'; return r; };
  await tab('Candidate Pool', [(await pool.query("select cells from grid_rows where title='Candidate Pool' and r=1")).rows[0]?.cells || Array(32).fill('id'), pr('p1', 'Venesta Ltd'), pr('p2', 'Mibed Ltd')], 32);
  for (let i = 0; i < 60 && !(await pool.query("select to_regclass('st_settings') t")).rows[0].t; i++) await settle(1000);
  await pool.query("insert into st_settings (id,value) values ('__cinter-head-office-v1','x'),('__seed-group-cintergroup-v1','x')");
  await stop(); await start();
  await waitLog(/Cintergroup pipeline \(build 102\): .*/, 120000); await settle(1500);
  console.log(log.slice(log.indexOf('Cintergroup pipeline (build 102)')).slice(0, 900));
  const after = await rows(TAB);
  before.forEach((b, i) => { const want = [...b]; if (want[17] === 'Venesta Ltd') want[17] = 'Cintergroup'; const got = after[i] || []; want.forEach((w, k) => assert.strictEqual(got[k] || '', w, `row ${i} col ${k}: only the client changes`)); });
  const p = await rows('Candidate Pool');
  assert.deepStrictEqual(p.slice(0, 2).map(r => [r[0], r[4], r[10]]), [['p1', 'Cintergroup', 'keep'], ['p2', 'Mibed Ltd', 'keep']]);
  const o = (await pool.query('select * from st_offer_details')).rows;
  assert.deepStrictEqual([o.length, o[0].id, o[0].details_json], [1, 'cintergroup-bryan-test-3-5t-luton-curtain-sider-driver', '{"k":1}']);
  assert.deepStrictEqual((await pool.query('select id, payment_terms_days d from st_client_terms')).rows, [{ id: 'terms-cintergroup', d: '14' }]);
  assert.deepStrictEqual((await pool.query('select id, company from st_interviews order by id')).rows.map(x => x.company), ['Cintergroup', 'Multi-surface Fabrications Ltd']);
  const b = await get('/api/candidates');
  assert.ok(!b['Venesta Ltd'] && b.Cintergroup[ROLE + ' R013'].length === 3, 'one Cintergroup role on the board');
  assert.strictEqual((await pool.query('select count(*)::int n from client_rename_log')).rows[0].n, 6);
  // an old tab saving with the old name
  await post('/api/interviews', { id: 'i3', candidate_name: 'Paul Test', role: ROLE, company: 'Venesta Ltd', date: '2027-01-07', status: 'x' });
  assert.strictEqual((await pool.query("select company from st_interviews where id='i3'")).rows[0].company, 'Cintergroup');
  // a second start changes nothing
  await stop(); await start(); await settle(97000);
  assert.ok(!/build 102\)/.test(log), 'second run is silent: ' + log.slice(-500));
  assert.strictEqual((await pool.query('select count(*)::int n from client_rename_log')).rows[0].n, 6);
  console.log('rename 102: all checks passed');
} catch (e) { console.error(e.stack); console.error((log || '').slice(-1500)); process.exitCode = 1; }
finally { srv.kill('SIGKILL'); await pool.end(); }
