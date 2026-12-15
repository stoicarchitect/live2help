// Build 84 server test: income added by hand for the VAT watch (add, check, remove, owner only).
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5544/l2h node scripts/test-vat-84-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('vat 84 server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: '3996', ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
const call = async (path, role = 'dan', body) => {
  const r = await fetch('http://127.0.0.1:3996' + path, { method: 'POST', headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const stored = async () => JSON.parse(((await pool.query("select value from st_settings where id = 'vat_manual_income'").catch(() => ({ rows: [] }))).rows[0] || {}).value || '[]');
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:3996/api/health')).ok) break; } catch (e) { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }
  const a = await call('/api/kpi/vat-income', 'dan', { date: '2026-02-10', client: 'Venesta Ltd', amount: '£4,500', note: 'before the bank history' });
  ok(a.body.ok && a.body.item.amount === '4500', 'added with the amount cleaned: ' + JSON.stringify(a.body));
  const list = await stored();
  ok(list.length === 1 && list[0].client === 'Venesta Ltd' && list[0].date === '2026-02-10', 'stored in settings: ' + JSON.stringify(list));
  ok((await call('/api/kpi/vat-income', 'dan', { date: '2099-01-01', client: 'X', amount: 10 })).status === 400, 'future date refused');
  ok((await call('/api/kpi/vat-income', 'dan', { date: '2026-02-10', client: '', amount: 10 })).status === 400, 'missing payer refused');
  ok((await call('/api/kpi/vat-income', 'dan', { date: '2026-02-10', client: 'X', amount: 'abc' })).status === 400, 'bad amount refused');
  ok((await call('/api/kpi/vat-income', 'dan', { date: '10/02/2026', client: 'X', amount: 10 })).status === 400, 'date must be a picked date');
  for (const role of ['ella', '']) {
    const r1 = await call('/api/kpi/vat-income', role, { date: '2026-02-10', client: 'X', amount: 10 });
    const r2 = await call('/api/kpi/vat-income/remove', role, { id: list[0].id });
    ok([401, 403].includes(r1.status) && [401, 403].includes(r2.status), 'refused for ' + (role || 'signed out'));
  }
  ok((await stored()).length === 1, 'nothing changed by refused calls');
  ok((await call('/api/kpi/vat-income/remove', 'dan', { id: list[0].id })).body.ok, 'removed');
  ok((await stored()).length === 0, 'list empty');
  ok((await call('/api/kpi/vat-income/remove', 'dan', { id: 'nope' })).status === 404, 'unknown id refused');
  console.log(`vat 84 server: all ${n} checks passed`);
} catch (e) { console.error(e); console.error(log.slice(-2000)); process.exitCode = 1; }
finally { srv.kill(); await pool.end(); }
