// Build 92 server test: sick days and Statutory Sick Pay on Perm Bridge weeks, against a scratch Postgres and a fake mail server.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-ssp-server.mjs
// Hours confirmation emails, the public hours page, confirm and query, auto-confirm after the Tuesday cut-off,
// invoice raised on approval, the weekly payroll email with its pay file, mark paid, payslips, owner only routes.
// Nothing real is sent: every email goes through Emails to review to the fake mail server.
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('ssp server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other',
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
  ok((await call('PUT', '/api/bridge/timesheets/x/sick', 'ella', {})).status === 403, 'ella refused on sick days');
  ok((await call('POST', '/api/bridge/timesheets/x/sick-evidence', 'ella', {})).status === 403, 'ella refused on sick evidence');

  let r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'thomas@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_name: 'Accounts', billing_email: 'accounts@msf.test' });
  ok(r.status === 200, 'placement made ' + r.text.slice(0, 200));
  const pl = J(r).data;
  ok(pl.qual_days === '1,2,3,4,5', 'Mon to Fri by default');
  r = await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { qual_days: [1, 2, 3, 4, 5] });
  ok(r.status === 200 && J(r).data.qual_days === '1,2,3,4,5', 'working days saved ' + r.text.slice(0, 200));

  // three full weeks, approved by hand
  const full = [];
  for (const w of ['2026-11-30', '2026-12-07', '2026-12-14']) {
    r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: w, std_hours: 37.5, ask: false });
    ok(r.status === 200, 'week ' + w);
    ok((await call('POST', '/api/bridge/timesheets/' + J(r).data.id + '/approve', 'dan', { approved_by: 'Shaun' })).status === 200, 'approved ' + w);
    full.push(J(r).data);
  }
  const normalNet = parseFloat(full[0].net);

  // refused sick days
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-21', std_hours: 22.5, sick_dates: ['2026-12-26'], ask: false });
  ok(r.status === 400 && /not one of their working days/.test(r.text), 'Saturday refused ' + r.text.slice(0, 200));
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-21', std_hours: 37.5, sick_dates: ['2026-12-21', '2026-12-22'], ask: false });
  ok(r.status === 400 && /looks too many/.test(r.text), 'full hours plus sick days refused ' + r.text.slice(0, 200));

  // two sick days: SSP from day one, not invoiced
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-21', std_hours: 22.5, sick_dates: ['2026-12-21', '2026-12-22'] });
  ok(r.status === 200, 'sick week added ' + r.text.slice(0, 200));
  let t = J(r).data;
  ok(t.sick_dates === '2026-12-21,2026-12-22' && t.ssp_days === '2' && t.ssp_pay === '49.3', 'two days SSP at 24.65 ' + JSON.stringify([t.sick_dates, t.ssp_days, t.ssp_pay]));
  ok(parseFloat(t.ssp_awe) === 600 && /since they started/.test(t.ssp_basis), 'AWE from pay since they started ' + t.ssp_awe + ' ' + t.ssp_basis);
  ok(Math.abs(parseFloat(t.net) - normalNet * 22.5 / 37.5) < 0.02, 'only the hours worked are charged ' + t.net);
  ok(parseFloat(t.cash_pay) === 360 + 49.3, 'the worker gets the hours and the SSP ' + t.cash_pay);
  ok(parseFloat(t.sick_hol_hours) > 1.8, 'holiday accrues on the sick days ' + t.sick_hol_hours);
  // the confirmation emails show the sick days
  await settle();
  const pend = (await pending()).filter(o => /hours/i.test(o.subject));
  ok(pend.length === 2, 'two confirmation emails waiting ' + JSON.stringify(pend.map(o => [o.kind, o.to, o.subject])) + ' ' + JSON.stringify(J(r).ask));
  const v = J(await call('GET', '/api/outbox/' + pend[0].id));
  ok(/Off sick: Mon 21 Dec, Tue 22 Dec/.test(v.item.text), 'the email shows the sick days ' + v.item.text.slice(0, 400));
  const conf = J(await call('GET', '/api/bridge/confirmations')).data.find(c => c.timesheet_id === t.id && c.who === 'worker');
  r = await pub('GET', '/api/bridge-hours/' + tokenOf(conf.link));
  ok(J(r).sick_dates === '2026-12-21,2026-12-22', 'the hours page has the sick days');
  // editing keeps or changes the sick days
  r = await call('PUT', '/api/bridge/timesheets/' + t.id, 'dan', { std_hours: 22.5, sick_dates: ['2026-12-22'] });
  ok(r.status === 200 && J(r).data.ssp_pay === '24.65', 'edited to one sick day ' + r.text.slice(0, 200));
  r = await call('PUT', '/api/bridge/timesheets/' + t.id, 'dan', { note: 'checked' });
  ok(J(r).data.sick_dates === '2026-12-22', 'an edit without sick days keeps them');
  r = await call('PUT', '/api/bridge/timesheets/' + t.id + '/sick', 'dan', { sick_dates: [] });
  ok(r.status === 409, 'late sick change is for confirmed weeks only');
  r = await call('POST', '/api/bridge/timesheets/' + t.id + '/approve', 'dan', { approved_by: 'Shaun' });
  ok(r.status === 200 && J(r).data.ssp_pay === '24.65', 'approval keeps the SSP ' + r.text.slice(0, 200));
  t = J(r).data;

  // reported after approval: pay and margin change, the invoice does not
  const before = J(await call('GET', '/api/bridge/timesheets')).data.find(x => x.id === t.id);
  r = await call('PUT', '/api/bridge/timesheets/' + t.id + '/sick', 'dan', { sick_dates: ['2026-12-21', '2026-12-22'] });
  ok(r.status === 200, 'sick day added after approval ' + r.text.slice(0, 200));
  const after = J(r).data;
  ok(after.ssp_pay === '49.3' && after.net === before.net && after.total === before.total && after.invoice_number === before.invoice_number, 'SSP changed, invoice untouched');
  ok(parseFloat(after.margin) < parseFloat(before.margin), 'margin goes down');

  // alerts and evidence
  let al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => /^(selfcert|fitnote)$/.test(a.kind));
  ok(al.length === 1 && al[0].kind === 'selfcert', 'asks for the sickness to be recorded ' + JSON.stringify(al));
  ok((await call('POST', '/api/bridge/timesheets/' + full[0].id + '/sick-evidence', 'dan', { evidence: 'self_cert' })).status === 409, 'no evidence on a week with no sick days');
  ok((await call('POST', '/api/bridge/timesheets/' + t.id + '/sick-evidence', 'dan', { evidence: 'nope' })).status === 400, 'evidence must be self-cert or fit note');
  r = await call('POST', '/api/bridge/timesheets/' + t.id + '/sick-evidence', 'dan', { evidence: 'self_cert', note: 'Texted Monday 7am' });
  ok(r.status === 200 && J(r).data.sick_evidence === 'self_cert', 'self-certified');
  al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => /^(selfcert|fitnote)$/.test(a.kind));
  ok(al.length === 0, 'nothing to do now');
  // the spell carries on into next week: over 7 days, fit note needed
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-28', std_hours: 0, sick_dates: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'], ask: false });
  ok(r.status === 200 && J(r).data.ssp_pay === '123.25' && parseFloat(J(r).data.ssp_awe) === 600, 'a whole week off: the flat rate, AWE from the first sick day ' + r.text.slice(0, 300));
  al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => /^(selfcert|fitnote)$/.test(a.kind));
  ok(al.length === 1 && al[0].kind === 'selfcert', 'a new spell of 5 days: self-certify ' + JSON.stringify(al));
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2027-01-04', std_hours: 22.5, sick_dates: ['2027-01-04', '2027-01-05'], ask: false });
  ok(r.status === 200 && J(r).data.ssp_pay === '49.3', 'still off on Mon and Tue the week after ' + r.text.slice(0, 200));
  al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => /^(selfcert|fitnote)$/.test(a.kind));
  ok(al.length === 1 && al[0].kind === 'fitnote' && al[0].level === 'high', 'over 7 days over the weekend: fit note needed ' + JSON.stringify(al));
  ok((await call('POST', '/api/bridge/timesheets/' + J(r).data.id + '/sick-evidence', 'dan', { evidence: 'fit_note', note: 'GP note to 8 Jan' })).status === 200, 'fit note recorded');
  al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => /^(selfcert|fitnote)$/.test(a.kind));
  ok(al.length === 0, 'fit note clears the alert ' + JSON.stringify(al));

  // build 92.1: went home sick part way through a day
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2027-01-11', std_hours: 31.5, sick_home_hours: 6, ask: false });
  ok(r.status === 200 && J(r).data.sick_home_hours === '6' && J(r).data.ssp_pay === '0', 'went home sick recorded, no SSP ' + r.text.slice(0, 200));
  const hs = J(r).data;
  ok((await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2027-01-18', std_hours: 30, sick_home_hours: 99, ask: false })).status === 400, 'silly hours refused');
  r = await call('PUT', '/api/bridge/timesheets/' + hs.id, 'dan', { note: 'x' });
  ok(J(r).data.sick_home_hours === '6', 'kept on edit');
  r = await call('PUT', '/api/bridge/timesheets/' + hs.id, 'dan', { sick_home_hours: 0 });
  ok(J(r).data.sick_home_hours === '', 'cleared with 0');

  // payroll: SSP in gross, in the pay file and in the accountant email
  ok((await call('POST', '/api/settings', 'dan', { id: 'fin:l2h-payroll-email', value: 'acc@accountant.test' })).status === 200, 'accountant email saved');
  let pr = J(await call('GET', '/api/bridge/payroll?week=2026-12-21')).run;
  const w = pr.workers[0];
  ok(w.ssp === 49.3 && pr.totals.ssp === 49.3, 'the run has the SSP ' + JSON.stringify(pr.totals));
  r = await call('GET', '/api/bridge/payroll/2026-12-21/payfile');
  ok(/Sick days,SSP days paid,Statutory Sick Pay/.test(r.text) && /2026-12-21 2026-12-22,2,49.3/.test(r.text), 'pay file has SSP ' + r.text.slice(0, 400));
  r = await call('POST', '/api/bridge/payroll/2026-12-21/email', 'dan', {});
  ok(r.status === 200, 'payroll email prepared ' + r.text.slice(0, 200));
  const pm = (await pending()).find(o => o.to === 'acc@accountant.test');
  const pv = J(await call('GET', '/api/outbox/' + pm.id));
  ok(/Statutory Sick Pay/.test(pv.item.text) && /Off sick: Mon 21 Dec, Tue 22 Dec/.test(pv.item.text) && !/—/.test(pv.item.text), 'accountant email shows SSP ' + pv.item.text.slice(0, 900));
  // the invoice for the sick week has no SSP on it
  const inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.timesheet_id === t.id);
  ok(inv && Math.abs(parseFloat(inv.net) - parseFloat(after.net)) < 0.001, 'invoice is for the hours worked only');
  // settings
  ok((await call('PUT', '/api/bridge/settings', 'dan', { ssp_weekly_rate: 125.5, ssp_hol_accrue: false })).status === 200, 'SSP settings saved');
  const sv = J(await call('GET', '/api/bridge/settings')).settings;
  ok(sv.ssp_weekly_rate === 125.5 && sv.ssp_hol_accrue === false && sv.ssp_pct === 80, 'settings read back ' + JSON.stringify([sv.ssp_weekly_rate, sv.ssp_hol_accrue]));

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); process.exitCode = 1; }
  console.log(`test-ssp-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').filter(l => !/^\[(req|guard)\]/.test(l)).slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); smtp.close(); await pool.end(); }
