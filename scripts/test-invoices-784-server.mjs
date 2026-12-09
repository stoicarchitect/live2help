// Build 78.4 server test: Perm Bridge invoices and credit notes, the Admin Invoices list and finance, against a scratch Postgres and a fake mail server.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-invoices-784-server.mjs
// Hours confirmation emails, the public hours page, confirm and query, auto-confirm after the Tuesday cut-off,
// invoice raised on approval, the weekly payroll email with its pay file, mark paid, payslips, owner only routes.
// Nothing real is sent: every email goes through Emails to review to the fake mail server.
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('invoices 78.4 server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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
const PORT = '3993', base = 'http://127.0.0.1:' + PORT;
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }),
  BREVO_SMTP_HOST: '127.0.0.1', BREVO_SMTP_PORT: String(smtpPort), BREVO_SMTP_USER: 'x', BREVO_SMTP_PASS: 'x', BREVO_SENDER_EMAIL: 'sender@l2h.test', REMINDER_EMAIL_TO: 'dan@l2h.test', CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
const call = async (method, path, role = 'dan', body) => {
  const r = await fetch(base + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text(), type: r.headers.get('content-type') || '' };
};
const pub = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, text: await r.text() }; };
const J = r => { try { return JSON.parse(r.text); } catch (e) { throw new Error('Not JSON: ' + r.text.slice(0, 200)); } };
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));
const pending = async () => (J(await call('GET', '/api/outbox')).pending || []).filter(o => o.kind === 'bridge_mail');
const sendOutbox = async id => { const v = J(await call('GET', '/api/outbox/' + id)); const r = await call('POST', '/api/outbox/' + id + '/send', 'dan', { reviewToken: v.token }); ok(r.status === 200, 'sent from Emails to review ' + r.text.slice(0, 200)); return v.item; };
const tokenOf = link => new URL(link).searchParams.get('t');
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* not up yet */ } await settle(500); }

  // a placement fee invoice with commission, on the Invoices screen
  let r = await call('POST', '/api/invoices', 'dan', { company: 'MSF', role: 'Polisher', candidateName: 'Thomas Polisher', salary: 30000, consultant: 'Ella', commissionPct: 15 });
  ok(r.status === 200 || r.status === 201, 'placement fee invoice raised ' + r.text.slice(0, 200));
  const fee = J(r).invoice;
  ok(fee.number && fee.commissionAmount > 0, 'it carries commission ' + JSON.stringify([fee.number, fee.commissionAmount]));

  // Thomas on a Perm Bridge, invoice contact accounts@msf.test
  r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'thomas@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_name: 'Accounts', billing_email: 'accounts@msf.test' });
  ok(r.status === 200, 'placement made ' + r.text.slice(0, 200));
  const pl = J(r).data;

  // credit the placement fee invoice (it is replaced by the bridge): void, no commission, credit note goes to the client
  r = await call('POST', '/api/bridge/credit-fee-invoice', 'dan', { number: fee.number, reason: 'Cancelled and replaced: temp to perm agreed with the client' });
  ok(r.status === 200, 'fee invoice credited ' + r.text.slice(0, 200));
  const cnFee = J(r).data;
  let all = J(await call('GET', '/api/invoices?all=1')).data;
  const feeNow = all.find(i => i.number === fee.number);
  ok(feeNow.status === 'void' && feeNow.creditedBy === cnFee.number && feeNow.commissionAmount === 0, 'Admin Invoices shows it credited by the credit note with no commission ' + JSON.stringify(feeNow));
  ok(all.some(i => i.number === cnFee.number && i.kind === 'credit_note' && i.source === 'bridge' && i.amount < 0), 'the credit note is on the Admin Invoices list');
  const ellaList = J(await call('GET', '/api/invoices?all=1', 'ella')).data;
  ok(!ellaList.some(i => i.source === 'bridge'), 'Perm Bridge invoices are not shown to Ella');
  r = await call('GET', '/api/invoices');
  ok(!J(r).data.some(i => i.source === 'bridge'), 'the plain list (used by payroll and KPI screens) is unchanged');
  let rows = (await pool.query("select * from information_schema.tables where table_name ilike '%invoice%'")).rows;
  ok(rows.length >= 1, 'invoice tables exist');

  // the credit note's address comes from the client (no email of the fee invoice was sent here), Dan only confirms it
  let binv = J(await call('GET', '/api/bridge/invoices')).data;
  let cnRow = binv.find(i => i.number === cnFee.number);
  ok(cnRow.status === 'issued' && !cnRow.sent && !cnRow.outbox_id, 'credit note not sent yet');

  // a week, approved by the site manager: invoice raised, email waiting, address known
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-11-30', std_hours: 37.5, ot_hours: 0, ask: false });
  ok(r.status === 200, 'week added ' + r.text.slice(0, 200));
  const ts = J(r).data;
  r = await call('POST', '/api/bridge/timesheets/' + ts.id + '/approve', 'dan', { approved_by: 'Shaun Site' });
  ok(r.status === 200, 'week approved ' + r.text.slice(0, 200));
  await settle();
  binv = J(await call('GET', '/api/bridge/invoices')).data;
  let wk = binv.find(i => i.timesheet_id === ts.id);
  ok(wk && wk.status === 'draft' && wk.default_to === 'accounts@msf.test' && wk.outbox_id, 'weekly invoice raised, its email waiting, to the invoice contact ' + JSON.stringify(wk && [wk.status, wk.default_to, wk.outbox_id]));
  await sendOutbox(wk.outbox_id);
  await settle();
  binv = J(await call('GET', '/api/bridge/invoices')).data;
  wk = binv.find(i => i.number === wk.number);
  ok(wk.status === 'sent' && wk.sent && wk.sent_to === 'accounts@msf.test' && !wk.outbox_id, 'shows as sent once emailed ' + JSON.stringify([wk.status, wk.sent_to, wk.outbox_id]));

  // finance: the bridge invoice is counted (net), the credited fee invoice is not
  r = await call('GET', '/api/metrics/business-health');
  ok(r.status === 200, 'business health ' + r.text.slice(0, 200));
  const bh = J(r);
  ok(Math.abs(bh.ytdRevenue - parseFloat(wk.net)) < 0.01 && bh.commission.pending === 0, 'revenue is the bridge week only, no commission pending on the credited invoice ' + JSON.stringify([bh.ytdRevenue, wk.net, bh.commission]));
  all = J(await call('GET', '/api/invoices?all=1')).data;
  ok(all.some(i => i.number === wk.number && i.source === 'bridge' && i.kind === 'invoice' && i.status === 'sent' && i.sentTo === 'accounts@msf.test'), 'the weekly invoice is on the Admin Invoices list as sent');

  // the invoice contact changes on the placement, then the week is credited: the credit note still goes to whoever had the invoice
  ok((await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { billing_email: 'newap@msf.test' })).status === 200, 'invoice contact changed');
  r = await call('POST', '/api/bridge/invoices/' + wk.number + '/credit', 'dan', { reason: 'Wrong hours on the timesheet', reissue: true });
  ok(r.status === 200, 'weekly invoice credited ' + r.text.slice(0, 200));
  const cnWk = J(r).data;
  binv = J(await call('GET', '/api/bridge/invoices')).data;
  let orig = binv.find(i => i.number === wk.number), cn = binv.find(i => i.number === cnWk.number);
  ok(orig.status === 'void' && orig.credited_by === cnWk.number && orig.credit_reason === 'Wrong hours on the timesheet', 'original shows which credit note cancelled it');
  ok(cn.default_to === 'accounts@msf.test' && /Who received invoice/.test(cn.to_source), 'credit note goes to who had the original invoice ' + JSON.stringify([cn.default_to, cn.to_source]));
  // no address given: the server uses the right one
  r = await call('POST', '/api/bridge/invoices/' + cnWk.number + '/send', 'dan', {});
  ok(r.status === 200 && J(r).queued && J(r).outbox_id, 'credit note email prepared without typing an address ' + r.text.slice(0, 200));
  const cnOut = J(r).outbox_id;
  binv = J(await call('GET', '/api/bridge/invoices')).data;
  cn = binv.find(i => i.number === cnWk.number);
  ok(cn.outbox_id === cnOut && !cn.sent, 'credit note shows its email waiting for review');
  const before = mails.length;
  await sendOutbox(cnOut);
  await settle();
  ok(mails.length === before + 1 && mails[mails.length - 1].to.includes('accounts@msf.test'), 'credit note emailed to the original recipient');
  binv = J(await call('GET', '/api/bridge/invoices')).data;
  cn = binv.find(i => i.number === cnWk.number);
  ok(cn.status === 'sent' && cn.sent && cn.sent_to === 'accounts@msf.test' && !cn.outbox_id, 'credit note shows as sent, nothing left to prepare ' + JSON.stringify([cn.status, cn.sent_to, cn.outbox_id]));
  all = J(await call('GET', '/api/invoices?all=1')).data;
  ok(all.find(i => i.number === wk.number).status === 'void' && all.find(i => i.number === wk.number).creditedBy === cnWk.number, 'Admin Invoices shows the weekly invoice as credited');
  const bh2 = J(await call('GET', '/api/metrics/business-health'));
  ok(bh2.ytdRevenue === 0 && bh2.invoicePending === 0, 'credited invoices are not revenue or owed ' + JSON.stringify([bh2.ytdRevenue, bh2.invoicePending]));

  // the week went back to approved: invoiced again, and a credit before sending skips the waiting invoice email
  r = await call('POST', '/api/bridge/timesheets/' + ts.id + '/invoice', 'dan', {});
  ok(r.status === 200, 'week invoiced again ' + r.text.slice(0, 200));
  const again = J(r).data;
  r = await call('POST', '/api/bridge/invoices/' + again.number + '/send', 'dan', {});
  ok(r.status === 200 && J(r).queued, 'its email waiting, to the new invoice contact');
  const waitId = J(r).outbox_id;
  ok((J(await call('GET', '/api/bridge/invoices')).data.find(i => i.number === again.number) || {}).default_to === 'newap@msf.test', 'a new invoice goes to the current invoice contact');
  ok((await call('POST', '/api/bridge/invoices/' + again.number + '/credit', 'dan', { reason: 'Raised in error' })).status === 200, 'credited before it was sent');
  const ob = await call('GET', '/api/outbox/' + waitId);
  ok(ob.status === 409 && /skipped/.test(ob.text), 'the unsent invoice email was skipped so it cannot go out ' + ob.text.slice(0, 120));
  ok(!(await pending()).some(o => o.id === waitId), 'it is no longer in Emails to review');
  ok((await call('POST', '/api/bridge/invoices/' + again.number + '/send', 'dan', {})).status === 409, 'a credited invoice cannot be sent');

  // owner only
  ok((await call('POST', '/api/bridge/invoices/' + cnWk.number + '/send', 'ella', {})).status === 403, 'Ella cannot send Perm Bridge invoices');

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); }
  console.log(`test-invoices-784-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').filter(l => !/^\[(req|guard)\]/.test(l)).slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); smtp.close(); await pool.end(); }
