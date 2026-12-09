import crypto from 'node:crypto';
// Build 79.2 server test: Pay by Bank on weekly Perm Bridge invoices (pay page, email, PDF, webhook paid and refunded), against a scratch Postgres and a fake mail server.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-bridge-paybybank-server.mjs
// Hours confirmation emails, the public hours page, confirm and query, auto-confirm after the Tuesday cut-off,
// invoice raised on approval, the weekly payroll email with its pay file, mark paid, payslips, owner only routes.
// Nothing real is sent: every email goes through Emails to review to the fake mail server.
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('bridge pay by bank server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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
const PORT = '3991', base = 'http://127.0.0.1:' + PORT;
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance,talentsuite', SHEET_ID: 'test-tracker-sheet', PAY_BY_BANK_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }),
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
const hook = async ev => {
  const raw = JSON.stringify(ev), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', 'whsec_test').update(`${t}.${raw}`).digest('hex');
  const r = await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: raw });
  return { status: r.status, text: await r.text() };
};
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* not up yet */ } await settle(500); }
  let r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'thomas@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_name: 'Accounts', billing_email: 'accounts@msf.test' });
  ok(r.status === 200, 'placement made ' + r.text.slice(0, 200));
  const pl = J(r).data;
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-11-30', std_hours: 37.5, ot_hours: 0, ask: false });
  const ts = J(r).data;
  ok((await call('POST', '/api/bridge/timesheets/' + ts.id + '/approve', 'dan', { approved_by: 'Shaun Site' })).status === 200, 'week approved and invoiced');
  await settle();
  let inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.timesheet_id === ts.id);
  ok(inv && /\/pay\/invoice\//.test(inv.pay_url || ''), 'the weekly invoice has a Pay by Bank link ' + (inv && inv.pay_url));
  const all = J(await call('GET', '/api/invoices?all=1')).data;
  ok(all.some(i => i.number === inv.number && i.payUrl === inv.pay_url), 'the Admin Invoices list carries the link');

  // the client's pay page
  const path = inv.pay_url.replace(/^https?:\/\/[^/]+/, '');
  let pg = await fetch(base + path); let html = await pg.text();
  ok(pg.status === 200 && /Temporary worker supply/.test(html) && /week commencing/.test(html) && /Pay £[\d,]+\.\d\d by bank/.test(html), 'pay page shows the weekly invoice with a Pay by Bank button');
  ok(html.includes(Number(inv.total).toLocaleString('en-GB', { minimumFractionDigits: 2 })), 'pay page shows the amount due');
  ok((await fetch(base + path.replace(/t=[^&]+/, 't=wrong'))).status === 404, 'a wrong link is refused');

  // the email has the link
  r = await call('POST', '/api/bridge/invoices/' + inv.number + '/send', 'dan', {});
  ok(r.status === 200 && J(r).queued, 'invoice email prepared');
  const ob = J(await call('GET', '/api/outbox/' + J(r).outbox_id));
  const txt = JSON.stringify(ob);
  ok(txt.includes('/pay/invoice/' + inv.number) && /Pay by Bank/.test(txt), 'the invoice email includes the Pay by Bank link');
  // the PDF has it
  r = await call('GET', '/api/bridge/invoices/' + inv.number + '/pdf', 'dan');
  ok(r.status === 200 && r.text.includes('/pay/invoice/'), 'the invoice PDF has the Pay by Bank link');

  // Stripe tells us it was paid
  const session = { id: 'cs_test_1', object: 'checkout.session', payment_status: 'paid', amount_total: Math.round(Number(inv.total) * 100), payment_intent: 'pi_test_1', client_reference_id: inv.number, metadata: { type: 'client_invoice', invoice_number: inv.number, company: 'MSF', source: 'perm_bridge' } };
  const before = mails.length;
  r = await hook({ id: 'evt_1', type: 'checkout.session.completed', data: { object: session } });
  ok(r.status === 200, 'webhook accepted ' + r.text);
  await settle();
  inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.number === inv.number);
  ok(inv.status === 'paid' && inv.payment_method === 'pay_by_bank' && inv.stripe_payment === 'pi_test_1' && inv.paid_at, 'invoice marked paid by Pay by Bank ' + JSON.stringify([inv.status, inv.payment_method, inv.stripe_payment]));
  ok(!inv.pay_url, 'no pay link once paid');
  ok(mails.slice(before).some(m => new RegExp('Invoice_' + inv.number + '_paid').test(m.data || '')), 'Dan is emailed that it was paid');
  pg = await fetch(base + path); html = await pg.text();
  ok(/Paid on/.test(html), 'pay page shows it paid');
  const bh = J(await call('GET', '/api/metrics/business-health'));
  ok(bh.invoicePending === 0, 'no longer counted as unpaid ' + bh.invoicePending);
  // a repeat of the same event changes nothing; a second payment is flagged
  r = await hook({ id: 'evt_1b', type: 'checkout.session.completed', data: { object: session } });
  ok(r.status === 200, 'repeat webhook accepted');
  r = await hook({ id: 'evt_2', type: 'checkout.session.completed', data: { object: { ...session, id: 'cs_test_2', payment_intent: 'pi_test_2' } } });
  await settle();
  ok(mails.some(m => /paid_twice|paid twice/.test(m.data || '')), 'a second payment is flagged to Dan');

  // refunded in Stripe: back to unpaid
  r = await hook({ id: 'evt_3', type: 'charge.refunded', data: { object: { id: 'ch_1', object: 'charge', payment_intent: 'pi_test_1' } } });
  ok(r.status === 200, 'refund webhook accepted ' + r.text);
  await settle();
  inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.number === inv.number);
  ok(['sent', 'draft'].includes(inv.status) && !inv.paid_at && inv.refunded_at && inv.pay_url, 'refund puts it back to unpaid with its pay link ' + JSON.stringify([inv.status, inv.paid_at, inv.refunded_at]));

  // credited: the pay page says it is cancelled and Stripe payments are not applied
  ok((await call('POST', '/api/bridge/invoices/' + inv.number + '/credit', 'dan', { reason: 'Wrong week' })).status === 200, 'credited');
  pg = await fetch(base + path); html = await pg.text();
  ok(pg.status === 410 && /cancelled/.test(html), 'pay page for a credited invoice says it is cancelled');
  r = await hook({ id: 'evt_4', type: 'checkout.session.completed', data: { object: { ...session, id: 'cs_test_4', payment_intent: 'pi_test_4' } } });
  await settle();
  inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.number === inv.number);
  ok(inv.status === 'void' && mails.some(m => /paid_after_it_was_credited|paid after it was credited/.test((m.data || '').replace(/\?=\r\n =\?UTF-8\?Q\?/g, '').replace(/=\r\n/g, ''))), 'a payment on a credited invoice leaves it credited and Dan is told');
  // credit notes never get a pay link
  ok(J(await call('GET', '/api/bridge/invoices')).data.filter(i => i.kind === 'credit_note').every(i => !i.pay_url), 'no pay link on credit notes');

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); }
  console.log(`test-bridge-paybybank-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').filter(l => !/^\[(req|guard)\]/.test(l)).slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); smtp.close(); await pool.end(); }
