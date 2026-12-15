// Build 83 server test: a payer marked as Transfer (my own money) is remembered as your own account.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5544/l2h node scripts/test-bank-83-server.mjs
// Uses a fake Starling bank and a scratch Postgres. Never touches the live database or the real bank.
import http from 'http';
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('bank 83 server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const item = (uid, name, pence, day, ref = '') => ({ feedItemUid: uid, categoryUid: 'cat-1', amount: { currency: 'GBP', minorUnits: pence }, direction: 'IN', transactionTime: `2026-12-${day}T09:00:00Z`, settlementTime: `2026-12-${day}T12:00:00Z`, updatedAt: `2026-12-${day}T12:00:00Z`, counterPartyName: name, reference: ref, spendingCategory: 'INCOME', source: 'FASTER_PAYMENTS_IN', status: 'SETTLED' });
const feedItems = [
  item('t-1', 'MR D BROWN', 200000, '01', 'TSB TOP UP'),
  item('t-2', 'Mr  D Brown', 50000, '03', 'TOP UP'),
  item('c-1', 'ACME FABRICATION LTD', 420050, '04', 'RS051126'),
];
const bank = http.createServer((req, res) => {
  const json = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  if (req.url === '/api/v2/accounts') return json({ accounts: [{ accountUid: 'acc-1', accountType: 'PRIMARY', defaultCategory: 'cat-1', currency: 'GBP', name: 'Fake business account' }] });
  if (/\/balance$/.test(req.url)) return json({ effectiveBalance: { currency: 'GBP', minorUnits: 1234567 }, clearedBalance: { currency: 'GBP', minorUnits: 1234567 } });
  if (/\/feed\/account\/acc-1\/category\/cat-1/.test(req.url)) return json({ feedItems });
  res.statusCode = 404; res.end('{}');
});
await new Promise(r => bank.listen(5598, '127.0.0.1', r));

const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: '3997', ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system', STARLING_TOKEN: 'fake-token', STARLING_BASE_URL: 'http://127.0.0.1:5598' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
const call = async (method, path, role = 'dan', body) => {
  const r = await fetch('http://127.0.0.1:3997' + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const kinds = async () => Object.fromEntries((await pool.query('select id, kind from st_bank_transactions')).rows.map(r => [r.id, r.kind]));
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:3997/api/health')).ok) break; } catch (e) { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }

  const p1 = await call('POST', '/api/bank/poll');
  ok(p1.body.ok === true && p1.body.added === 3, 'first poll stores three items: ' + JSON.stringify(p1.body));
  let k = await kinds();
  ok(k['t-1'] === 'client_payment' && k['t-2'] === 'client_payment', 'the TSB top ups start as client payments');
  ok((await call('GET', '/api/bank/own-payers')).body.data.length === 0, 'no own accounts yet');

  const m = await call('POST', '/api/bank/tx/t-1/in-type', 'dan', { type: 'transfer' });
  ok(m.body.ok && m.body.remembered === true && m.body.followed === 1, 'transfer remembers the payer and files the other one: ' + JSON.stringify(m.body));
  k = await kinds();
  ok(k['t-1'] === 'transfer' && k['t-2'] === 'transfer', 'both TSB top ups are transfers');
  ok(k['c-1'] === 'client_payment', 'the real client payment is left alone');
  const own = (await call('GET', '/api/bank/own-payers')).body.data;
  ok(own.length === 1 && own[0] === 'MR D BROWN', 'payer listed once, spacing and case ignored: ' + JSON.stringify(own));

  // a new top up from the same payer comes in as a transfer
  feedItems.push(item('t-3', 'MR D BROWN', 30000, '10', 'TOP UP'));
  const p2 = await call('POST', '/api/bank/poll');
  ok(p2.body.added === 1, 'new item read');
  ok((await kinds())['t-3'] === 'transfer', 'new money in from your own account is a transfer straight away');
  const txs = (await call('GET', '/api/bank/transactions?limit=40')).body.data || [];
  ok(txs.find(x => x.id === 't-3').kind === 'transfer', 'the page gets kind transfer, so the drop down shows it');
  const toCheck = (await call('GET', '/api/bank/transactions?limit=100&view=in')).body.data || [];
  ok(!toCheck.some(x => x.id.startsWith('t-')), 'transfers are not in Money in to check');

  // remember can be switched off
  await call('POST', '/api/bank/tx/c-1/in-type', 'dan', { type: 'transfer', remember: false });
  ok(!(await call('GET', '/api/bank/own-payers')).body.data.includes('ACME FABRICATION LTD'), 'remember: false does not add the payer');
  await call('POST', '/api/bank/tx/c-1/in-type', 'dan', { type: 'client_payment' });

  // Client payment on one of them takes the payer off the list, and only that item changes
  const back = await call('POST', '/api/bank/tx/t-2/in-type', 'dan', { type: 'client_payment' });
  ok(back.body.ok && !back.body.remembered, 'set back to client payment');
  ok((await call('GET', '/api/bank/own-payers')).body.data.length === 0, 'payer taken off the list');
  k = await kinds();
  ok(k['t-2'] === 'client_payment' && k['t-1'] === 'transfer' && k['t-3'] === 'transfer', 'only that one item changed back');

  // Remove from the settings list
  await call('POST', '/api/bank/tx/t-1/in-type', 'dan', { type: 'transfer' });
  ok((await call('GET', '/api/bank/own-payers')).body.data.length === 1, 'added again');
  ok((await call('POST', '/api/bank/own-payers/remove', 'dan', { name: 'mr d brown' })).body.ok, 'removed by name');
  ok((await call('GET', '/api/bank/own-payers')).body.data.length === 0, 'list empty after remove');
  ok((await call('POST', '/api/bank/own-payers/remove', 'dan', { name: 'nobody' })).status === 404, 'unknown name refused');

  // owner only
  for (const role of ['ella', '']) {
    ok((await call('GET', '/api/bank/own-payers', role)).status === 403 || (await call('GET', '/api/bank/own-payers', role)).status === 401, 'own payers refused for ' + (role || 'signed out'));
    const r = await call('POST', '/api/bank/own-payers/remove', role, { name: 'x' });
    ok(r.status === 403 || r.status === 401, 'remove refused for ' + (role || 'signed out'));
  }
  console.log(`bank 83 server: all ${n} checks passed`);
} catch (e) {
  console.error(e); console.error(log.slice(-3000)); process.exitCode = 1;
} finally { srv.kill(); bank.close(); await pool.end(); }
