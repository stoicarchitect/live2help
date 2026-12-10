// Build 82 server test: client gifts, against a scratch Postgres. Nothing real is sent.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-gifts-server.mjs
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';
const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('client gifts server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3992', base = 'http://127.0.0.1:' + PORT, settle = ms => new Promise(r => setTimeout(r, ms));
let log = '';
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', CLIENT_SHEET_ID: 'test-client-sheet',
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
const call = async (method, path, body, role = 'dan') => { const r = await fetch(base + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { j = { raw: t.slice(0, 200) }; } return { status: r.status, j }; };
const tasks = async () => { const all = []; for (const u of ['dan', 'ella']) all.push(...[].concat((await call('GET', '/api/tasks', null, u)).j.data || (await call('GET', '/api/tasks', null, u)).j)); return [...new Map(all.filter(t => /^auto-gift/.test(t.id)).map(t => [t.id, t])).values()]; };
const openTasks = async () => { await settle(1500); return (await tasks()).filter(t => t.status !== 'Complete' && !t.archived); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* not up yet */ } await settle(500); }
  let r = await call('GET', '/api/client-gifts');
  ok(r.status === 200 && r.j.data.length === 0 && r.j.giftYear > 2025, 'empty list loads ' + JSON.stringify(r.j).slice(0, 200));
  const y = r.j.giftYear, today = r.j.today;
  r = await call('POST', '/api/clients', { company: 'Newco Doors Ltd', email: 'a@newco.test', contactName: 'Ann New', jobTitle: 'MD', address: '1 Road', postcode: 'AB1 2CD', override: true, overrideReason: 'test', skipGate: true });
  ok(r.status === 200, 'client added ' + JSON.stringify(r.j).slice(0, 300));
  let open = await openTasks();
  ok(open.some(t => t.id === 'auto-gift-new-newco-doors-ltd' && /welcome gift for Newco Doors Ltd/.test(t.title)), 'a new client gets a welcome gift task ' + JSON.stringify(open.map(t => t.id)));
  r = await call('GET', '/api/client-gifts', null, 'ella');
  ok(r.j.clients.length === 1 && r.j.clients[0].contacts[0].name === 'Ann New' && r.j.clients[0].address === '1 Road, AB1 2CD', 'client details for the form, Ella too');
  r = await call('POST', '/api/client-gifts', { year: y, company: 'newco doors', contact: 'Ann New', mousepads: 2, pens: 2, send_on: today });
  ok(r.status === 200 && r.j.data.company === 'Newco Doors Ltd' && r.j.data.created_by === 'dan', 'saved under the client name');
  const id = r.j.data.id;
  open = await openTasks();
  ok(!open.some(t => /gift-new/.test(t.id)) && open.some(t => t.id === 'auto-gift-send-' + today), 'welcome task closed, send task open ' + JSON.stringify(open.map(t => t.id)));
  ok((await call('POST', '/api/client-gifts', { year: y, company: 'Newco Doors Ltd', contact: 'ann new' })).status === 409, 'no second row for the same person');
  ok((await call('POST', '/api/client-gifts', { year: y, company: 'X', contact: 'Y', pens: -2 })).status === 400, 'bad quantity');
  ok((await call('POST', '/api/client-gifts', { id: 'nope', contact: 'Y' })).status === 404, 'unknown gift');
  ok((await call('POST', `/api/client-gifts/${id}/follow-up`, { outcome: 'No answer' })).status === 400, 'cannot follow up before it is sent');
  ok((await call('POST', `/api/client-gifts/${id}/sent`, { sent_on: '2099-01-01' })).status === 400, 'not a future date');
  const two = await Promise.all([1, 2].map(() => call('POST', `/api/client-gifts/${id}/sent`, { owner: 'ella' })));
  ok(two.map(x => x.status).sort().join() === '200,400', 'two presses only send once');
  const sent = two.find(x => x.status === 200).j.data;
  ok(sent.follow_up_on > today && sent.follow_up_owner === 'ella', 'follow up set');
  open = await openTasks();
  ok(open.length === 1 && open[0].id === `auto-gift-follow-${id}-${sent.follow_up_on}` && open[0].user === 'ella' && String(open[0].dueDate).slice(0, 10) === sent.follow_up_on, 'only the call is open ' + JSON.stringify(open));
  r = await call('POST', `/api/client-gifts/${id}/follow-up`, { outcome: 'No answer' }, 'ella');
  ok(r.j.data.status === 'Sent' && r.j.data.attempts === '1', 'no answer keeps it open');
  r = await call('POST', `/api/client-gifts/${id}/follow-up`, { outcome: 'Has a hiring need', note: 'Two joiners' }, 'ella');
  ok(r.j.data.status === 'Followed up' && /Two joiners/.test(r.j.data.notes), 'followed up');
  open = await openTasks();
  ok(open.length === 1 && open[0].id === 'auto-giftlead-' + id && /Two joiners/.test(open[0].context), 'hiring need becomes a task and the calls close ' + JSON.stringify(open.map(t => t.id)));
  const comms = [].concat((await call('GET', '/api/comms')).j.data || []).filter(c => /gift/i.test(c.summary));
  ok(comms.length === 3 && comms.filter(c => c.channel === 'call').length === 1, 'three comms entries, only the answered call counts as contact');
  // paste
  const text = `Contact\tCompany\tPeople\tMousepads\tNotepads\tPens\tCard message\nAnn New\tNewco Doors Ltd\t1\t1\t1\t1\tHi\nBob\tNewco Doors\t1\t1\t1\t1\t"Line one\nLine two"\nCat\tElsewhere\t4\t4\t4\t4\tHello`;
  ok((await call('POST', '/api/client-gifts/import', { text: text + '\nDud\tBad\tx', year: y })).status === 400 && (await call('GET', '/api/client-gifts')).j.data.length === 1, 'one bad row and nothing is saved');
  r = await call('POST', '/api/client-gifts/import', { text, year: y });
  ok(r.j.added === 2 && r.j.skipped[0] === 'Ann New' && r.j.unknown[0] === 'Elsewhere', 'import ' + JSON.stringify(r.j));
  r = await call('POST', '/api/client-gifts/start-year', { from: y, to: y + 1 });
  ok(r.j.added === 3, 'next year copied'); ok((await call('POST', '/api/client-gifts/start-year', { from: y, to: y + 1 })).status === 400, 'not twice');
  r = await call('POST', `/api/client-gifts/${id}/reopen`, {}); ok(r.j.data.status === 'Ready to send' && !r.j.data.sent_on, 'undo sent');
  ok((await call('DELETE', `/api/client-gifts/${id}`)).status === 200 && (await call('DELETE', `/api/client-gifts/${id}`)).status === 404, 'deleted once');
  r = await call('GET', '/api/cron/daily?key=secret&wait=1&skipBackup=1');
  ok(r.j.clientGifts && typeof r.j.clientGifts.open === 'number', 'daily job runs the step ' + JSON.stringify(r.j.clientGifts));
  ok(!/client gifts error|Client gift tasks failed/.test(log), 'no errors logged: ' + (log.match(/.*(client gifts error|Client gift tasks failed).*/i) || [''])[0]);
  console.log(`client gifts server: ${n} checks passed`);
} catch (e) { console.error(e.message, '\n', log.split('\n').filter(l => /error|fail/i.test(l)).slice(-12).join('\n').slice(0, 2500)); process.exitCode = 1; }
finally { srv.kill('SIGKILL'); await pool.end(); }
