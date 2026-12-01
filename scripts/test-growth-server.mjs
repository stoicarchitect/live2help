// Build 76 server test: who may approve, send, review credit and change sector owners, and the simple records.
//   TEST_DATABASE_URL=postgres://postgres:x@127.0.0.1:5432/l2h node scripts/test-growth-server.mjs
// Skips when no scratch database is given. Google Sheets, Companies House and Microsoft Graph are not reachable here.
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('growth server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT: '3996', ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other',
  BREVO_SMTP_HOST: '127.0.0.1', BREVO_SMTP_PORT: '1', BREVO_SMTP_USER: 'x', BREVO_SMTP_PASS: 'x', BREVO_SENDER_EMAIL: 'sender@l2h.test', REMINDER_EMAIL_TO: 'dan@l2h.test', CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
const call = async (method, path, role = 'dan', body) => {
  const r = await fetch('http://127.0.0.1:3996' + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text() };
};
const J = r => JSON.parse(r.text);
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:3996/api/health')).ok) break; } catch (e) { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }

  // the switch: off on the live workspace until Daniel Brown turns it on
  let sw = await call('GET', '/api/growth/switch', 'dan');
  ok(J(sw).on === false, 'growth engine starts switched off');
  ok((await call('POST', '/api/cold/send', 'ella', { owner: 'ella', items: [{ email: 'a@b.com', step: 1 }] })).status !== 403, 'switched off: ella can still send her own batch as before');
  ok((await call('POST', '/api/growth/switch', 'ella', { on: true })).status === 403, 'ella cannot switch it on');
  const pv = await fetch('http://127.0.0.1:3996/api/cold/send', { method: 'POST', headers: { 'X-User-Role': 'ella', 'x-l2h-preview': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ owner: 'ella', items: [{ email: 'a@b.com', step: 1 }] }) });
  ok(pv.status === 403, 'the preview always has the new rules: ' + pv.status);
  ok((await call('POST', '/api/growth/switch', 'dan', { on: true })).status === 200, 'dan switches it on');
  sw = await call('GET', '/api/growth/switch', 'dan');
  ok(J(sw).on === true, 'now on');

  // 76.2 Daniel Brown only
  for (const [m, p, b] of [['POST', '/api/gap/briefs/x/approve', {}], ['POST', '/api/gap/briefs/x/hold', { reason: 'x' }], ['POST', '/api/gap/briefs/x/reopen', {}], ['POST', '/api/gap/send-now', {}],
    ['POST', '/api/cold/send', { owner: 'ella', items: [{ email: 'a@b.com', step: 1 }] }], ['PUT', '/api/growth/sector-owners', { sector: 'IT and Technology', owner: 'ella' }],
    ['POST', '/api/credit/review', { company: 'Acme', note: 'ok' }], ['POST', '/api/credit/payment-mode', { company: 'Acme', mode: 'proforma' }]]) {
    const r = await call(m, p, 'ella', b);
    ok(r.status === 403, `ella refused on ${m} ${p}: ${r.status} ${r.text.slice(0, 120)}`);
  }
  const ap = await call('GET', '/api/growth/approvals', 'ella');
  ok(ap.status === 200 && J(ap).canApprove === false, 'ella gets no approvals pop-up');
  const gp = await call('GET', '/api/gap/pending', 'ella');
  ok(gp.status === 200 && J(gp).canApprove === false, 'ella gets no Gap Brief pop-up');

  // sector owners: defaults, then Daniel Brown changes one
  let so = await call('GET', '/api/growth/sector-owners', 'ella');
  ok(so.status === 200 && J(so).data.length === 13 && J(so).canEdit === false, 'ella can see sector owners but not change them');
  ok(J(so).data.find(x => x.sector === 'Driving and Logistics').owner === 'ella' && J(so).data.find(x => x.sector === 'IT and Technology').owner === 'dan', 'default split');
  let r = await call('PUT', '/api/growth/sector-owners', 'dan', { sector: 'IT and Technology', owner: 'ella' });
  ok(r.status === 200, 'dan changes a sector owner: ' + r.text);
  so = await call('GET', '/api/growth/sector-owners', 'dan');
  ok(J(so).data.find(x => x.sector === 'IT and Technology').owner === 'ella', 'change kept');
  ok((await call('PUT', '/api/growth/sector-owners', 'dan', { sector: 'Nope', owner: 'ella' })).status === 400, 'unknown sector refused');

  // Dormant
  r = await call('POST', '/api/growth/client-status', 'ella', { company: 'Ceasefire Industries Ltd', status: 'dormant' });
  ok(r.status === 200 && J(r).status === 'dormant', 'dormant set: ' + r.text);
  const cs = await pool.query(`select * from st_company_settings`).catch(e => ({ rows: [], e }));
  ok(cs.rows.some(x => x.client_status === 'dormant'), 'dormant saved');
  r = await call('POST', '/api/growth/client-status', 'ella', { company: 'Ceasefire Industries Ltd', status: 'active' });
  ok(J(r).status === 'active', 'back to active');

  // credit: no Companies House key gives amber that Daniel Brown can review; proforma lets red through
  r = await call('POST', '/api/credit/check', 'ella', { company: 'Acme Widgets Ltd' });
  ok(r.status === 200 && J(r).data.rating === 'amber', 'no key = amber, not a crash: ' + r.text.slice(0, 200));
  r = await call('POST', '/api/credit/review', 'dan', { company: 'Acme Widgets Ltd' });
  ok(r.status === 400, 'review needs a note');
  r = await call('POST', '/api/credit/review', 'dan', { company: 'Acme Widgets Ltd', note: 'Known to us, trading well' });
  ok(r.status === 200, 'amber reviewed: ' + r.text);
  r = await call('GET', '/api/credit?company=Acme%20Widgets%20Ltd', 'dan');
  ok(J(r).data.reviewedBy === 'Daniel Brown', 'review recorded as Daniel Brown');
  r = await call('POST', '/api/credit/check', 'dan', { company: 'Acme Widgets Ltd' });
  ok(J(r).data.reviewedBy === 'Daniel Brown', 'a re-check with the same rating keeps the review');
  await pool.query(`update st_credit_checks set rating = 'red'`);
  ok((await call('POST', '/api/credit/review', 'dan', { company: 'Acme Widgets Ltd', note: 'x' })).status === 409, 'red cannot be reviewed through');
  r = await call('POST', '/api/credit/payment-mode', 'dan', { company: 'Acme Widgets Ltd', mode: 'proforma' });
  ok(r.status === 200, 'proforma set: ' + r.text);
  r = await call('GET', '/api/credit?company=Acme%20Widgets%20Ltd', 'ella');
  ok(J(r).proforma === true && J(r).canReview === false, 'proforma shown, ella cannot review');

  // 76.1 release needs a reason
  r = await call('POST', '/api/growth/release', 'ella', { name: 'Jo Smith' });
  ok(r.status === 400, 'release without a reason refused');

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); }
  console.log(`test-growth-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); await pool.end(); }
