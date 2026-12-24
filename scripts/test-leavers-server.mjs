// Build 100 server test: Perm Bridge leavers, P45 and archive, against a scratch Postgres and a fake mail server. Nothing real is sent.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-leavers-server.mjs
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';
import * as bridge from '../bridge.js';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('build 100 server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ---------- a fake mail server that records every message ---------- */
const mails = [];
const smtp = net.createServer(sock => {
  let cur = null, data = null, auth = 0, buf = '';
  const say = s => sock.write(s + '\r\n');
  say('220 fake ESMTP');
  sock.on('data', chunk => {
    buf += chunk.toString('latin1');
    for (;;) {
      if (data !== null) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) { data += buf; buf = ''; return; }
        data += buf.slice(0, end); buf = buf.slice(end + 5);
        cur.data = data; mails.push(cur); data = null; cur = null; say('250 queued'); continue;
      }
      const i = buf.indexOf('\r\n'); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (auth === 1) { auth = 2; say('334 UGFzc3dvcmQ6'); continue; }
      if (auth === 2) { auth = 0; say('235 ok'); continue; }
      if (/^EHLO|^HELO/i.test(line)) say('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME');
      else if (/^AUTH PLAIN/i.test(line)) say('235 ok');
      else if (/^AUTH LOGIN/i.test(line)) { auth = 1; say('334 VXNlcm5hbWU6'); }
      else if (/^MAIL FROM/i.test(line)) { cur = { from: line, to: [], data: '' }; say('250 ok'); }
      else if (/^RCPT TO/i.test(line)) { cur.to.push(line.replace(/^RCPT TO:\s*<?|>?\s*$/gi, '').toLowerCase()); say('250 ok'); }
      else if (/^DATA/i.test(line)) { data = ''; say('354 go'); }
      else if (/^QUIT/i.test(line)) { say('221 bye'); sock.end(); }
      else say('250 ok');
    }
  });
  sock.on('error', () => {});
});
await new Promise(r => smtp.listen(0, '127.0.0.1', r));
const smtpPort = smtp.address().port;

const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const PORT = '3997', base = 'http://127.0.0.1:' + PORT;
let srv, log = '';
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));
async function start(extra = {}) {
  srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), PAY_BY_BANK_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x',
    BREVO_SMTP_HOST: '127.0.0.1', BREVO_SMTP_PORT: String(smtpPort), BREVO_SMTP_USER: 'x', BREVO_SMTP_PASS: 'x', BREVO_SENDER_EMAIL: 'sender@l2h.test', REMINDER_EMAIL_TO: 'dan@l2h.test', CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch (e) { /* not up yet */ } await settle(500); }
  throw new Error('server did not start');
}
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
const call = async (method, path, body, role = 'dan') => {
  const r = await fetch(base + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text() };
};
const pub = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, text: await r.text() }; };
const J = r => { try { return JSON.parse(r.text); } catch (e) { throw new Error('Not JSON: ' + r.text.slice(0, 200)); } };
const pending = async () => (J(await call('GET', '/api/outbox')).pending || []).filter(o => o.kind === 'bridge_mail');
const review = async id => J(await call('GET', '/api/outbox/' + id));
const sendOutbox = async id => { const v = await review(id); const r = await call('POST', '/api/outbox/' + id + '/send', { reviewToken: v.token }); ok(r.status === 200, 'sent from Emails to review ' + r.text.slice(0, 200)); return v.item; };
const add = async (name, x) => { const r = await call('POST', '/api/bridge/placements', { candidate_name: name, company: 'Acme Doors', role: 'Operative', pay_rate: 14, hours_per_week: 40, worker_email: 'w@worker.test', hours_confirm_name: 'Sam Site', hours_confirm_email: 'sam@acme.test', billing_name: 'Accounts', billing_email: 'accounts@acme.test', ...x }); return r; };
const get = async id => J(await call('GET', '/api/bridge/placements')).data.find(p => p.id === id);
const week = async (p, w, std = 40, ot = 0) => { let r = await call('POST', '/api/bridge/timesheets', { placement_id: p.id, week_start: w, std_hours: std, ot_hours: ot, ask: false }); ok(r.status === 200, 'week added ' + r.text.slice(0, 200)); const t = J(r).data; r = await call('POST', '/api/bridge/timesheets/' + t.id + '/approve', { approved_by: 'Sam Site' }); ok(r.status === 200, 'week approved ' + r.text.slice(0, 200)); return J(await call('GET', '/api/bridge/timesheets')).data.find(x => x.id === t.id); };
const join = (p, x) => call('POST', '/api/bridge/placements/' + p.id + '/join', x);
const invoices = async () => J(await call('GET', '/api/invoices')).data;
const sql = async (q, a) => { await pool.query(q, a); await settle(5300); }; // past the 5 second read cache
const daily = () => call('GET', '/api/cron/daily?key=secret&force=1');
const toClient = () => mails.filter(m => m.to.some(t => /acme\.test|worker\.test|msf\.test/.test(t)));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const D = k => bridge.addDaysISO(today, k), mon = bridge.mondayOf(today);
const last = bridge.addDaysISO(mon, -7), prev = bridge.addDaysISO(mon, -14);
const PDF = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 test p45').toString('base64');
const waiting = async (id, mail) => { const o = await pool.query("select id, status, payload from st_email_outbox where status = 'pending'"); return o.rows.filter(x => { const p = JSON.parse(x.payload || '{}'); return p.placement_id === id && (!mail || p.mail === mail); }); };
const post = (p, path, b) => call('POST', '/api/bridge/placements/' + p.id + path, b || {});
const accMails = () => mails.filter(m => m.to.includes('acc@books.test')).length;
try {
  await start(); await settle(1500);
  const setAcc = await call('POST', '/api/settings', { id: 'fin:l2h-payroll-email', value: 'acc@books.test' });
  if (setAcc.status >= 400) await call('PUT', '/api/settings/' + encodeURIComponent('fin:l2h-payroll-email'), { value: 'acc@books.test' });
  if (!(await pool.query("select 1 from st_settings where id = 'fin:l2h-payroll-email'").catch(() => ({ rows: [] }))).rows.length) await sql("insert into st_settings (id, value) values ('fin:l2h-payroll-email', 'acc@books.test')");

  /* ---- ending early: the notice, and holiday that includes the last week ---- */
  let amy = J(await add('Amy Ends', { assignment_type: 'cover', start_date: prev })).data;
  await week(amy, prev, 40);
  ok((await post(amy, '/p45', { file: PDF, dob: '1990-03-27' })).status === 409, 'no P45 while still working');
  ok((await post(amy, '/end', { leave_date: bridge.addDaysISO(prev, -1), reason: 'x' })).status === 400 && (await post(amy, '/end', { leave_date: today })).status === 400, 'date and reason checked');
  let r = J(await post(amy, '/end', { leave_date: bridge.addDaysISO(last, 4), reason: 'poor attendance' }));
  amy = await get(amy.id);
  ok(r.leaver_outbox && amy.status === 'active' && amy.leaver.stage === 'finishing' && amy.closing.missing[0] === last && !parseFloat(amy.holiday_payout_pay), 'waits for the last week ' + JSON.stringify([r, amy.closing]));
  ok(accMails() === 0, 'nothing sent on its own');
  let v = await sendOutbox(r.leaver_outbox);
  ok(v.to === 'acc@books.test' && /do not issue the P45 yet/.test(v.text) && !/attendance/.test(v.text) && accMails() === 1, 'notice sent after review');
  ok((await get(amy.id)).leave_notice_at && !(await waiting(amy.id)).length, 'notice recorded');
  r = J(await post(amy, '/leave-date', { leave_date: bridge.addDaysISO(last, 3) }));
  ok(/^Correction/.test((await review(r.leaver_outbox)).item.subject), 'a new date writes a correction');
  r = J(await post(amy, '/leave-date', { leave_date: bridge.addDaysISO(last, 4) }));
  ok(!r.leaver_outbox && !(await waiting(amy.id)).length, 'changing it back removes the correction');
  r = J(await call('DELETE', '/api/bridge/placements/' + amy.id + '/end'));
  ok(/^Cancelled/.test((await review(r.leaver_outbox)).item.subject) && (await get(amy.id)).leaver.stage === 'active', 'keep them on: cancellation to send');
  r = J(await post(amy, '/end', { leave_date: bridge.addDaysISO(last, 4), reason: 'left' }));
  ok(!r.leaver_outbox && !(await waiting(amy.id)).length, 'ending again on the same date: the cancellation is dropped, the notice still stands');
  ok((await call('POST', '/api/bridge/timesheets', { placement_id: amy.id, week_start: mon, std_hours: 8, ask: false })).status >= 400, 'no hours after the leaving date');
  await week(amy, last, 32);
  amy = await get(amy.id);
  const hrs = bridge.round2(bridge.round2(40 * 0.1207) + bridge.round2(32 * 0.1207));
  ok(amy.status === 'ended' && Math.abs(parseFloat(amy.holiday_payout_hours) - hrs) < 0.011, 'closed, holiday includes the last week ' + JSON.stringify([amy.status, amy.holiday_payout_hours, hrs]));

  /* ---- final pay ---- */
  r = J(await call('POST', '/api/bridge/payroll/' + last + '/email'));
  v = await sendOutbox(r.outbox_id);
  ok(/FINAL PAY - LEAVER/.test(v.text) && /Holiday owed on leaving: /.test(v.text) && /issue the P45/.test(v.text) && /Earlier weeks not paid before: 1 week/.test(v.text), 'final pay email ' + v.text);
  const pf = (await call('GET', '/api/bridge/payroll/' + last + '/payfile')).text;
  ok(new RegExp('Holiday owed on leaving,.*,' + amy.holiday_payout_hours + ',' + amy.holiday_payout_pay + ',Yes').test(pf), 'pay file ' + pf);
  amy = await get(amy.id);
  ok(amy.final_pay_at && amy.final_pay_date && amy.leaver.outstanding.length === 1 && /not marked as paid/.test(amy.leaver.outstanding[0]), 'recorded');

  /* ---- the P45 ---- */
  ok(J(await post(amy, '/p45', { file: PDF })).code === 'NO_DOB' && (await post(amy, '/p45', { file: 'data:text/plain;base64,aGk=', dob: '1990-03-27' })).status === 400, 'date of birth needed, file checked');
  ok((await call('POST', '/api/bridge/placements/' + amy.id + '/p45', { file: PDF }, 'ella')).status === 403 && (await call('GET', '/api/bridge/placements/' + amy.id + '/p45', null, 'ella')).status === 403, 'owner only');
  r = J(await post(amy, '/p45', { file: PDF, dob: '1990-03-27' }));
  const tok = (await pool.query('select token from st_bridge_p45s where placement_id = $1', [amy.id])).rows[0].token;
  ok((await pub('GET', '/api/bridge-p45/' + tok)).status === 404, 'the link does not work before the email goes');
  v = await sendOutbox(r.outbox_id);
  ok(v.to === 'w@worker.test' && v.text.includes(tok) && !(v.attachmentNames || []).length, 'link, not an attachment');
  amy = await get(amy.id);
  ok(!amy.archived_at && amy.leaver.p45.emailed_at && !JSON.stringify(amy).includes(tok) && !JSON.stringify(amy).includes('1990-03-27'), 'P45 sent but payroll not marked paid: stays in Finishing, no link or date of birth in the list');
  let o = await pub('GET', '/api/bridge-p45/' + tok);
  ok(o.status === 200 && !/Amy|Acme/.test(o.text), 'nothing personal before the date of birth');
  o = await Promise.all([1, 2, 3, 4, 5].map(() => pub('POST', '/api/bridge-p45/' + tok + '/open', { dob: '1990-01-01' })));
  ok(o.filter(x => x.status === 403).length === 4 && o.filter(x => x.status === 429).length === 1 && (await pub('POST', '/api/bridge-p45/' + tok + '/open', { dob: '1990-03-27' })).status === 429, 'five wrong tries at once lock it');
  await sql("update st_bridge_p45s set locked_until = '' where placement_id = $1", [amy.id]);
  o = J(await pub('POST', '/api/bridge-p45/' + tok + '/open', { dob: '1990-03-27' }));
  ok(Buffer.from(o.file, 'base64').toString().startsWith('%PDF'), 'opens with the right date of birth');
  r = J(await call('POST', '/api/bridge/payroll/' + last + '/paid', { date: today }));
  amy = await get(amy.id);
  ok(r.archived.includes('Amy Ends') && amy.archived_at && amy.leaver.stage === 'archived' && amy.leaver.p45.opened_at, 'marked paid: archived');
  ok((await post(amy, '/restore')).status === 200); await daily(); await settle();
  ok(!(await get(amy.id)).archived_at, 'restored and stays restored');
  r = J(await post(amy, '/p45')); await sendOutbox(r.outbox_id);
  ok((await get(amy.id)).archived_at, 'sending the P45 again archives it again');
  r = J(await post(amy, '/p45', { file: PDF }));
  ok((await pub('GET', '/api/bridge-p45/' + tok)).status === 404, 'a replaced P45 stops the old link');

  /* ---- joining the client, planned then cancelled ---- */
  let ben = J(await add('Ben Joins', { assignment_type: 'cover', start_date: last })).data;
  const jd = bridge.addDaysISO(mon, 14);
  let c = J(await join(ben, { join_date: jd, salary: 29120 }));
  r = J(await join(ben, { join_date: jd, salary: 29120, confirm: true, expected_fee: c.fee }));
  ok(r.planned && r.leaver_outbox && (await get(ben.id)).leave_date === bridge.addDaysISO(jd, -1) && (await get(ben.id)).leaver.stage === 'active', 'planned move writes the notice, still Active');
  r = J(await call('DELETE', '/api/bridge/placements/' + ben.id + '/join'));
  ok(!r.leaver_outbox && !(await waiting(ben.id)).length, 'cancelled before it was sent: nothing to send');
  /* ---- never worked: closes with nothing to pay, so the P45 is asked for on its own, then archived without one ---- */
  r = J(await post(ben, '/end', { leave_date: bridge.addDaysISO(last, 4), reason: 'did not start' }));
  r = J(await post(ben, '/no-final-week', { week: last }));
  let w = await waiting(ben.id);
  ok(r.closed && w.length === 1 && JSON.parse(w[0].payload).mail === 'p45_request', 'P45 request replaces the notice ' + JSON.stringify([r, w]));
  ok(J(await post(ben, '/archive')).code === 'NEEDS_REASON' && (await post(ben, '/archive', { reason: 'never worked' })).status === 200 && !(await waiting(ben.id)).length, 'archive without a P45 needs a reason');
  /* ---- going straight on to another assignment ---- */
  let cat = J(await add('Cat Moves', { assignment_type: 'trial', start_date: last })).data;
  await week(cat, last, 40);
  r = J(await post(cat, '/end', { leave_date: today, reason: 'moving' })); ok(r.leaver_outbox, 'notice first');
  await add('Cat Moves', { assignment_type: 'cover', company: 'Beta Doors', start_date: D(1) });
  ok(!(await waiting(cat.id)).length && (await get(cat.id)).leaver.moving_to === 'Beta Doors', 'a new assignment removes the notice');
  /* ---- a worker on the ADF (told by hand) ---- */
  let tom = J(await add('Tom Adf', { assignment_type: 'cover', start_date: last })).data;
  await sql("update st_bridge_placements set terms_set = 'adf' where id = $1", [tom.id]);
  await week(tom, last, 40);
  r = J(await post(tom, '/end', { leave_date: bridge.addDaysISO(last, 4), reason: 'test' }));
  ok(!r.leaver_outbox && r.closed.closed && !(await waiting(tom.id)).length, 'no notice for ADF workers');
  ok(J(await post(tom, '/p45', { file: PDF, dob: '1985-01-02' })).queued, 'but the P45 can be sent the same way');

  /* ---- the worker links work with sign in switched on ---- */
  await stop(); await start({ L2H_USERS: JSON.stringify([{ key: 'dan', name: 'Dan', admin: true, password: 'x' }]) });
  const z = '0'.repeat(48);
  ok((await pub('GET', '/api/bridge-p45/' + z)).status === 404 && (await pub('POST', '/api/bridge-p45/' + z + '/open', { dob: '1990-01-01' })).status === 404, 'P45 link needs no sign in');
  ok((await pub('GET', '/api/bridge-selfcert/' + z)).status === 404, 'self-certification link needs no sign in');
  ok((await pub('GET', '/api/bridge/placements')).status === 401 && (await pub('GET', '/api/bridge/placements/' + amy.id + '/p45')).status === 401, 'the rest still does');
  const bad = log.split('\n').filter(l => /SyntaxError|ReferenceError|TypeError/.test(l));
  ok(bad.length === 0, 'no code errors in the log: ' + bad.slice(0, 3).join(' | '));
  console.log(`test-leavers-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL after', n, e.message); console.error(log.split('\n').filter(l => !/^\[req\]|\[guard/.test(l)).slice(-12).join('\n')); process.exitCode = 1;
} finally { srv.kill('SIGKILL'); smtp.close(); await pool.end(); setTimeout(() => process.exit(), 200); }
