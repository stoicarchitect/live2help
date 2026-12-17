// Build 85 server test: Library sales and client documents, against a scratch Postgres. Nothing real is sent.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-library-85-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('library server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3993', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
let log = '';
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
const call = async (method, path, body, role = 'dan') => { const r = await fetch(base + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { j = { raw: t.slice(0, 200) }; } return { status: r.status, j }; };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* not up yet */ } await settle(500); }
  let r = await call('GET', '/api/library/files');
  const ids = r.j.data.map(d => d.id);
  ok(r.status === 200 && r.j.canManage === true, 'Dan can manage ' + JSON.stringify(r.j).slice(0, 200));
  for (const id of ['sys-terms', 'sys-pricing', 'sys-partnership', 'sys-dsa', 'sys-welcome', 'lib-prospectus', 'lib-site-form', 'lib-logo-transparent', 'lib-logo-black']) ok(ids.includes(id), 'Dan sees ' + id);
  ok(r.j.data.find(d => d.id === 'sys-terms').version.startsWith('2.1'), 'Terms shows the current version');
  ok(r.j.data[0].group_name === 'Client documents' && r.j.data[0].id === 'lib-prospectus', 'prospectus first');
  r = await call('GET', '/api/library/files', null, 'ella');
  const eIds = r.j.data.map(d => d.id);
  ok(r.j.canManage === false && eIds.includes('lib-prospectus') && eIds.includes('sys-dsa') && eIds.includes('sys-welcome') && eIds.includes('lib-logo-black'), 'Ella sees the prospectus and other documents');
  ok(!eIds.includes('sys-terms') && !eIds.includes('sys-pricing') && !eIds.includes('sys-partnership'), 'Ella sees nothing with prices ' + eIds.join());
  ok(!JSON.stringify(r.j).includes('fee bands') && r.j.data.every(d => d.audience === 'everyone' && d.versions.length === 0), 'no owner details reach Ella');
  // files
  let f = await fetch(base + '/api/library/files/sys-terms/file?download=1', { headers: { 'X-User-Role': 'dan' } });
  const buf = Buffer.from(await f.arrayBuffer());
  ok(f.status === 200 && f.headers.get('content-type') === 'application/pdf' && buf.slice(0, 5).toString() === '%PDF-' && /attachment; filename="Terms of Engagement.pdf"/.test(f.headers.get('content-disposition')), 'Terms PDF built for Dan');
  f = await fetch(base + '/api/library/files/sys-welcome/file', { headers: { 'X-User-Role': 'ella' } });
  ok(f.status === 200 && Buffer.from(await f.arrayBuffer()).slice(0, 5).toString() === '%PDF-', 'Ella gets the welcome letter');
  for (const id of ['sys-terms', 'sys-pricing', 'sys-partnership']) ok((await fetch(base + `/api/library/files/${id}/file`, { headers: { 'X-User-Role': 'ella' } })).status === 404, 'Ella cannot open ' + id);
  ok((await fetch(base + '/api/library/files/lib-prospectus/file?v=0', { headers: { 'X-User-Role': 'ella' } })).status === 404, 'Ella cannot ask for old versions');
  // changes
  ok((await call('POST', '/api/library/files', { name: 'X', group_name: 'Brand', audience: 'everyone' }, 'ella')).status === 403, 'Ella cannot add');
  ok((await call('POST', '/api/library/files', { name: 'X', group_name: 'Nope', audience: 'everyone', file: { base64: 'eA==', name: 'x.pdf' } })).status === 400, 'bad group');
  ok((await call('POST', '/api/library/files', { name: 'X', group_name: 'Brand', audience: 'all', file: { base64: 'eA==', name: 'x.pdf' } })).status === 400, 'bad audience');
  ok((await call('POST', '/api/library/files', { name: 'X', group_name: 'Brand', audience: 'everyone' })).status === 400, 'needs a file');
  r = await call('POST', '/api/library/files/sys-terms', { name: 'Terms' });
  ok(r.status === 400 && /onboarding documents/.test(r.j.error), 'system documents are not edited here');
  r = await call('POST', '/api/library/files/lib-site-form', { name: 'Site Onboarding Information Form', group_name: 'Client documents', audience: 'owner', description: 'changed' });
  ok(r.status === 200 && r.j.data.audience === 'owner' && r.j.data.version === '1', 'details changed without a new version');
  ok(!(await call('GET', '/api/library/files', null, 'ella')).j.data.some(d => d.id === 'lib-site-form'), 'owner only hides it from Ella');
  await call('POST', '/api/library/files/lib-site-form', { audience: 'everyone' });
  ok((await call('POST', '/api/library/files/lib-logo-black/archive', {}, 'ella')).status === 403, 'Ella cannot archive');
  ok((await call('POST', '/api/library/files/lib-logo-black/archive', {})).status === 200 && !(await call('GET', '/api/library/files')).j.data.some(d => d.id === 'lib-logo-black'), 'archived');
  // email
  ok((await call('POST', '/api/library/files/sys-pricing/email', { to: 'a@client.test' }, 'ella')).status === 404, 'Ella cannot email pricing');
  ok((await call('POST', '/api/library/files/sys-dsa/email', { to: 'not an email' }, 'ella')).status === 400, 'bad address');
  r = await call('POST', '/api/library/files/sys-dsa/email', { to: 'a@client.test', company: 'Client Ltd' }, 'ella');
  ok(r.status === 200 && r.j.outbox_id, 'Ella prepares an email');
  const ellaOb = r.j.outbox_id;
  r = await call('POST', '/api/library/files/sys-pricing/email', { to: 'b@client.test', subject: 'Our prices', text: 'Hi,\n\nAttached.' });
  const danOb = r.j.outbox_id; ok(r.status === 200 && danOb, 'Dan prepares a pricing email');
  let ob = await call('GET', '/api/outbox', null, 'ella');
  ok(ob.j.pending.some(o => o.id === ellaOb) && !ob.j.pending.some(o => o.id === danOb), 'Ella sees her email, not the priced one');
  ok((await call('GET', '/api/outbox/' + danOb, null, 'ella')).status === 404, 'Ella cannot open the priced one');
  r = await call('GET', '/api/outbox/' + danOb);
  ok(r.status === 200 && r.j.item.attachmentNames[0] === 'Recruitment Pricing 2026.pdf' && r.j.item.subject === 'Our prices' && r.j.token, 'Dan reviews it with the attachment ' + JSON.stringify(r.j).slice(0, 300));
  r = await call('GET', '/api/outbox/' + ellaOb, null, 'ella');
  ok(r.status === 200 && /Data Sharing Agreement/.test(r.j.item.subject) && /Please find attached/.test(r.j.item.text), 'default wording');
  ok((await call('POST', '/api/outbox/' + ellaOb + '/send', { reviewToken: 'x' }, 'ella')).status === 409, 'not sent without review');
  console.log('library server test passed:', n, 'checks');
} catch (e) {
  console.error('FAILED:', e.message); console.error(log.slice(-3000)); process.exitCode = 1;
} finally { srv.kill(); await pool.end(); }
