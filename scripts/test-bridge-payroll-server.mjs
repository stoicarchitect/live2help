// Build 78 server test: Perm Bridge weekly cycle against a scratch Postgres and a fake mail server.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-bridge-payroll-server.mjs
// Hours confirmation emails, the public hours page, confirm and query, auto-confirm after the Tuesday cut-off,
// invoice raised on approval, the weekly payroll email with its pay file, mark paid, payslips, owner only routes.
// Nothing real is sent: every email goes through Emails to review to the fake mail server.
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('bridge payroll server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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

  // owner only
  for (const [m, p] of [['GET', '/api/bridge/payroll'], ['GET', '/api/bridge/payroll/runs'], ['POST', '/api/bridge/payroll/2026-11-30/email'], ['POST', '/api/bridge/payroll/2026-11-30/paid'], ['POST', '/api/bridge/payroll/2026-11-30/payslip'], ['GET', '/api/bridge/confirmations'], ['POST', '/api/bridge/timesheets/x/ask'], ['POST', '/api/bridge/confirmations/x/resolve'], ['GET', '/api/bridge/payroll/2026-11-30/payfile']]) {
    ok((await call(m, p, 'ella', {})).status === 403, `ella refused on ${m} ${p}`);
  }
  ok((await pub('GET', '/api/bridge-hours/' + 'a'.repeat(48))).status === 404, 'unknown hours link is refused');
  ok((await pub('GET', '/api/bridge-hours/nothex')).status !== 200, 'malformed hours link is refused');

  // Thomas at MSF with a site manager who confirms the hours
  let r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'thomas@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_name: 'Accounts', billing_email: 'accounts@msf.test' });
  ok(r.status === 200, 'placement made ' + r.text.slice(0, 200));
  const pl = J(r).data;

  // adding the week prepares both confirmation emails for review
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-11-30', std_hours: 37.5, ot_hours: 2 });
  ok(r.status === 200 && J(r).ask && J(r).ask.queued.length === 2, 'two confirmation emails written to Emails to review ' + r.text.slice(0, 300));
  const ts = J(r).data;
  let confs = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === ts.id);
  ok(confs.length === 2 && confs.every(c => c.status === 'pending' && !c.sent_at && /\/sign\/hours\/\?t=[a-f0-9]{48}$/.test(c.link)), 'two pending confirmations with links');
  let pend = await pending();
  ok(pend.length === 2 && mails.length === 0, 'nothing sent yet');
  // asking again replaces the waiting copies rather than doubling them
  ok((await call('POST', '/api/bridge/timesheets/' + ts.id + '/ask', 'dan', {})).status === 200, 'ask again');
  pend = await pending();
  ok(pend.length === 2, 'still two waiting (replaced, not doubled)');
  for (const o of pend) {
    const it = await sendOutbox(o.id);
    ok(/37.5/.test(it.text) && /Overtime hours: 2/.test(it.text) && !/—/.test(it.text), 'the email shows the hours');
  }
  await settle();
  ok(mails.length === 2 && mails.some(m => m.to.includes('shaun@msf.test')) && mails.some(m => m.to.includes('thomas@worker.test')), 'sent to the site manager and the worker separately');
  confs = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === ts.id);
  ok(confs.every(c => c.sent_at), 'both marked sent');
  const client = confs.find(c => c.who === 'client'), worker = confs.find(c => c.who === 'worker');

  // the public page
  r = await pub('GET', '/api/bridge-hours/' + tokenOf(worker.link));
  ok(r.status === 200 && J(r).std_hours === '37.5' && J(r).who === 'worker' && J(r).pay_date === '2026-12-11' && J(r).cutoff.date === '2026-12-08', 'worker sees the hours, the cut-off and pay day ' + r.text.slice(0, 200));
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(worker.link) + '/confirm', {})).status === 400, 'confirm needs the tick');
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(worker.link) + '/query', {})).status === 400, 'a query needs a reason');
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(worker.link) + '/confirm', { agree: true })).status === 200, 'worker confirms');
  ok(J(await pub('POST', '/api/bridge-hours/' + tokenOf(worker.link) + '/confirm', { agree: true })).code === 'DONE', 'cannot confirm twice');
  await settle();
  ok(J(await call('GET', '/api/bridge/timesheets')).data.find(t => t.id === ts.id).status === 'draft', 'the worker alone does not approve the week');
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(client.link) + '/confirm', { agree: true })).status === 200, 'site manager confirms');
  await settle(1500);
  let t1 = J(await call('GET', '/api/bridge/timesheets')).data.find(t => t.id === ts.id);
  ok(t1.status === 'invoiced' && /Shaun Site \(confirmed online\)/.test(t1.approved_by), 'approved by the site manager and invoiced ' + JSON.stringify([t1.status, t1.approved_by]));
  const inv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.timesheet_id === ts.id);
  ok(inv && inv.status === 'draft', 'invoice raised');
  pend = await pending();
  const invMail = pend.find(o => o.to === 'accounts@msf.test');
  ok(!!invMail, 'invoice email waiting for review to the invoice contact');

  // payroll for the week: the accountant email is missing, so nothing is prepared
  r = await call('GET', '/api/bridge/payroll?week=2026-12-02');
  let pr = J(r);
  ok(pr.run.weekStart === '2026-11-30' && pr.run.payDate === '2026-12-11' && pr.dates.cutoff === '2026-12-08', 'any day picks its week, paid on Friday 11 Dec');
  ok(pr.run.workers.length === 1 && pr.run.totals.accountantFee === 20 && pr.run.totals.gross > 600, 'one worker and the GBP 20 fee ' + JSON.stringify(pr.run.totals));
  ok(pr.run.warnings.some(w => /not sent to the client yet/.test(w.text)) && pr.run.warnings.some(w => /starter details/.test(w.text)), 'warnings for the unsent invoice and starter details');
  ok(J(await call('POST', '/api/bridge/payroll/2026-11-30/email', 'dan', {})).code === 'NO_ACCOUNTANT', 'needs the accountant email first');
  ok((await call('POST', '/api/settings', 'dan', { id: 'fin:l2h-payroll-email', value: 'acc@accountant.test' })).status === 200, 'accountant email saved');
  ok((await call('POST', '/api/bridge/payroll/2026-11-30/paid', 'dan', {})).status === 409, 'cannot mark paid before the payroll email has gone');
  r = await call('POST', '/api/bridge/payroll/2026-11-30/email', 'dan', {});
  ok(r.status === 200 && J(r).queued, 'payroll email written to Emails to review ' + r.text.slice(0, 200));
  pend = await pending();
  const payMail = pend.find(o => o.to === 'acc@accountant.test');
  ok(!!payMail, 'payroll email waiting');
  const payItem = await sendOutbox(payMail.id);
  ok(payItem.attachmentNames.some(a => /pay file week 2026-11-30\.csv$/.test(a)) && /paid on Fri 11 Dec 2026/.test(payItem.text), 'pay file attached and pay date stated');
  await settle();
  const accMail = mails.find(m => m.to.includes('acc@accountant.test'));
  ok(accMail && /Thomas Polisher/.test(accMail.data), 'accountant got the email');
  pr = J(await call('GET', '/api/bridge/payroll?week=2026-11-30'));
  ok(pr.run.status === 'emailed' && pr.run.emailed_to === 'acc@accountant.test', 'run recorded as emailed');
  ok(J(await call('GET', '/api/bridge/timesheets')).data.find(t => t.id === ts.id).pay_run === 'bw-2026-11-30', 'the week is stamped with its run');
  const next = J(await call('GET', '/api/bridge/payroll?week=2026-12-07'));
  ok(next.run.workers.length === 0, 'the paid week is not paid again the week after');
  r = await call('GET', '/api/bridge/payroll/2026-11-30/payfile');
  ok(r.status === 200 && r.type.includes('csv') && r.text.includes('Thomas Polisher'), 'pay file download');

  // pay day and payslip
  ok((await call('POST', '/api/bridge/payroll/2026-11-30/paid', 'dan', { date: '2026-12-11' })).status === 200, 'marked paid');
  ok(J(await call('GET', '/api/bridge/payroll/runs')).data.find(x => x.id === 'bw-2026-11-30').status === 'paid', 'run shows paid');
  ok((await call('POST', '/api/bridge/payroll/2026-11-30/email', 'dan', {})).status === 409, 'a paid run cannot be emailed again');
  ok((await call('POST', '/api/bridge/payroll/2026-11-30/payslip', 'dan', { placement_id: pl.id, file: 'data:text/plain;base64,aGVsbG8=' })).status === 400, 'payslip must be a PDF or image');
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  r = await call('POST', '/api/bridge/payroll/2026-11-30/payslip', 'dan', { placement_id: pl.id, file: pdf });
  ok(r.status === 200 && J(r).queued, 'payslip added and its email waits for review ' + r.text.slice(0, 200));
  const slipMail = (await pending()).find(o => o.to === 'thomas@worker.test');
  const slipItem = await sendOutbox(slipMail.id);
  ok(slipItem.attachmentNames.length === 1 && /payslip/i.test(slipItem.subject), 'payslip attached');
  await settle();
  ok(J(await call('GET', '/api/bridge/payroll?week=2026-11-30')).payslips[0].emailed_to === 'thomas@worker.test', 'payslip recorded as emailed');

  // auto-confirm: a week nobody answers, once the cut-off and a day's grace have passed
  r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Jason Joiner', company: 'MSF', role: 'Bench Joiner', pay_rate: 15, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-23',
    worker_email: 'jason@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_email: 'accounts@msf.test' });
  const pj = J(r).data;
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pj.id, week_start: '2026-11-23', std_hours: 30 });
  const tj = J(r).data;
  for (const o of (await pending()).filter(o => /Jason/.test(o.subject))) await sendOutbox(o.id);
  await settle();
  // the emails went just now, so they are not taken as confirmed yet even though the cut-off has passed
  const cj = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === tj.id);
  ok((await call('POST', '/api/bridge/confirmations/' + cj[0].id + '/resolve', 'dan', { note: 'x' })).status === 409, 'nothing to resolve without a query');
  await pool.query(`update st_bridge_confirmations set sent_at = $1 where timesheet_id = $2`, [new Date(Date.now() - 2 * 86400000).toISOString(), tj.id]);
  // a later hours confirmation (anyone's) runs the sweep; use a third worker's link to trigger it the way it happens live
  r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Kim Query', company: 'MSF', role: 'Polisher', pay_rate: 15, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'kim@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_email: 'accounts@msf.test' });
  const pk = J(r).data;
  const tk = J(await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pk.id, week_start: '2026-11-30', std_hours: 37.5 })).data;
  for (const o of (await pending()).filter(o => /Kim Query/.test(o.subject))) await sendOutbox(o.id);
  const ck = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === tk.id);
  const kc = tokenOf(ck.find(c => c.who === 'client').link);
  ok((await pub('POST', '/api/bridge-hours/' + kc + '/query', { note: 'x' })).status === 400, 'a query needs the hours actually worked');
  ok((await pub('POST', '/api/bridge-hours/' + kc + '/query', { actual_std: 37.5, actual_ot: 0 })).status === 400, 'the same hours are not a query');
  ok((await pub('POST', '/api/bridge-hours/' + kc + '/query', { actual_std: 35, actual_ot: 0, note: 'He left at 2pm on Friday' })).status === 200, 'site manager gives the hours actually worked for Kim');
  ok(J(await pub('GET', '/api/bridge-hours/' + kc)).actual_std === '35', 'the page shows the hours they gave');
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(ck.find(c => c.who === 'worker').link) + '/confirm', { agree: true })).status === 200, 'Kim confirms (runs the sweep)');
  await settle(2000);
  const tj2 = J(await call('GET', '/api/bridge/timesheets')).data.find(t => t.id === tj.id);
  ok(tj2.status === 'invoiced' && /Auto-confirmed/.test(tj2.approved_by) && tj2.auto_confirmed_at, 'Jason\'s week auto-confirmed, noted and invoiced ' + JSON.stringify([tj2.status, tj2.approved_by]));
  ok(J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === tj.id).every(c => c.status === 'auto' && /taken as confirmed/.test(c.note)), 'both confirmations noted as auto');
  // Kim's query holds the week
  ok(J(await call('GET', '/api/bridge/timesheets')).data.find(t => t.id === tk.id).status === 'draft', 'a query holds the week');
  ok(mails.some(m => m.to.includes('dan@l2h.test') && /Hours queried/.test(m.data)), 'Dan is told about the query');
  const kq = J(await call('GET', '/api/bridge/payroll?week=2026-12-07')).run.warnings;
  const kq0 = J(await call('GET', '/api/bridge/payroll?week=2026-11-30')).run;
  ok(kq0.warnings.some(w => w.level === 'red' && /Kim Query: hours queried by the site manager/.test(w.text)), 'payroll shows the query in red');
  const qc = ck.find(c => c.who === 'client');
  ok((await call('POST', '/api/bridge/confirmations/' + qc.id + '/resolve', 'dan', {})).status === 400, 'sorting a query needs a note');
  ok(J(await call('GET', '/api/bridge/confirmations')).data.find(c => c.id === qc.id).actual_std === '35', 'Dan sees the corrected hours');
  ok((await call('POST', '/api/bridge/confirmations/' + qc.id + '/accept', 'ella', {})).status === 403, 'ella cannot accept hours');
  r = await call('POST', '/api/bridge/confirmations/' + qc.id + '/accept', 'dan', {});
  ok(r.status === 200 && J(r).after.invoice && J(r).data.std_hours === '35' && /hours corrected online to 35/.test(J(r).data.approved_by), 'Accept their hours approves with 35 hours and raises the invoice ' + r.text.slice(0, 300));
  ok((await call('POST', '/api/bridge/confirmations/' + qc.id + '/accept', 'dan', {})).status === 409, 'cannot accept twice');
  ok(J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === tk.id).every(c => c.status !== 'pending'), 'nothing left pending after approval by hand');

  // build 78.2: a monthly-paid worker is not in the weekly run
  r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Mo Monthly', company: 'MSF', role: 'Polisher', pay_rate: 15, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30', pay_frequency: 'monthly',
    worker_email: 'mo@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_email: 'accounts@msf.test' });
  const pm = J(r).data;
  ok(pm.pay_frequency === 'monthly', 'pay frequency saved as monthly');
  ok(J(await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Wes Weekly', company: 'MSF', role: 'Polisher', pay_rate: 15, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30' })).data.pay_frequency === 'weekly', 'weekly by default');
  const tm = J(await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pm.id, week_start: '2026-12-07', std_hours: 37.5, ask: false })).data;
  ok(J(await call('POST', '/api/bridge/timesheets/' + tm.id + '/approve', 'dan', { approved_by: 'Shaun' })).after.invoice, 'monthly worker still invoiced weekly');
  const wr = J(await call('GET', '/api/bridge/payroll?week=2026-12-07')).run;
  ok(!wr.workers.some(x => x.name === 'Mo Monthly') && !wr.warnings.some(x => /Mo Monthly/.test(x.text)), 'monthly worker left out of the weekly run');
  // build 78.3: edit a week before and after the confirmation emails go
  const pe = J(await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Eddie Edit', company: 'MSF', role: 'Polisher', pay_rate: 15, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'eddie@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_email: 'accounts@msf.test' })).data;
  const te = J(await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pe.id, week_start: '2026-12-14', std_hours: 37.5 })).data;
  let ce = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === te.id);
  ok(ce.length === 2 && ce.every(c => c.outbox_id), 'confirmations list which emails are waiting');
  r = await call('PUT', '/api/bridge/timesheets/' + te.id, 'dan', { std_hours: 30, ot_hours: 1 });
  ok(r.status === 200 && J(r).data.std_hours === '30' && !J(r).restarted, 'edited before sending: hours changed, nothing restarted ' + r.text.slice(0, 200));
  const waitingE = (await pending()).filter(o => /Eddie Edit/.test(o.subject));
  ok(waitingE.length === 2, 'still two emails waiting');
  const v1 = J(await call('GET', '/api/outbox/' + waitingE[0].id));
  ok(/Hours worked: 30/.test(v1.item.text) && /Overtime hours: 1/.test(v1.item.text), 'the waiting email shows the edited hours');
  ok((await call('PUT', '/api/bridge/timesheets/' + te.id, 'dan', { std_hours: 500 })).status === 400, 'silly hours refused');
  ok((await call('PUT', '/api/bridge/timesheets/' + te.id, 'ella', { std_hours: 20 })).status === 403, 'ella cannot edit');
  for (const o of waitingE) await sendOutbox(o.id);
  ce = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === te.id);
  const oldLink = ce.find(c => c.who === 'worker').link;
  ok((await pub('POST', '/api/bridge-hours/' + tokenOf(oldLink) + '/confirm', { agree: true })).status === 200, 'worker confirms the old hours');
  r = await call('PUT', '/api/bridge/timesheets/' + te.id, 'dan', { std_hours: 32, ot_hours: 0 });
  ok(r.status === 200 && J(r).restarted && J(r).ask.queued.length === 2, 'edited after sending: confirmations start again with two fresh emails');
  ce = J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === te.id);
  ok(ce.every(c => c.status === 'pending' && !c.sent_at), 'everyone back to waiting');
  ok((await pub('GET', '/api/bridge-hours/' + tokenOf(oldLink))).status === 404, 'the old link no longer works');
  ok((await pending()).filter(o => /Eddie Edit/.test(o.subject)).length === 2, 'two fresh emails waiting (no leftovers)');
  ok((await call('DELETE', '/api/bridge/timesheets/' + te.id, 'dan')).status === 200, 'week deleted');
  ok((await pending()).filter(o => /Eddie Edit/.test(o.subject)).length === 0, 'its waiting emails are skipped');
  ok(J(await call('GET', '/api/bridge/confirmations')).data.filter(c => c.timesheet_id === te.id).length === 0, 'its confirmations are gone');
  ok((await call('PUT', '/api/bridge/timesheets/' + ts.id, 'dan', { std_hours: 20 })).status === 409, 'an invoiced week cannot be edited');
  // the Today banner data comes with the payroll status
  r = await call('GET', '/api/payroll/status');
  ok(r.status === 200 && Array.isArray(J(r).bridge), 'payroll status carries the Perm Bridge banner list ' + r.text.slice(0, 200));
  // the settings carry the fee and cut-off
  ok((await call('PUT', '/api/bridge/settings', 'dan', { accountant_fee_run: 25, auto_confirm_hour: 12 })).status === 200, 'fee and cut-off saved');
  const s2 = J(await call('GET', '/api/bridge/payroll?week=2026-12-07')).settings;
  ok(s2.accountant_fee_run === 25 && s2.auto_confirm_hour === 12, 'settings used by the weekly payroll ' + JSON.stringify(s2));

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); }
  console.log(`test-bridge-payroll-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').filter(l => !/^\[(req|guard)\]/.test(l)).slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); smtp.close(); await pool.end(); }
