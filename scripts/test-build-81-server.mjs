// Build 81 server test: Perm Bridge Trial and Cover, against a scratch Postgres and a fake mail server. Nothing real is sent.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-build-81-server.mjs
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';
import * as bridge from '../bridge.js';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('build 81 server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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
let srv, log = '';
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));
async function start() {
  srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT, ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }), PAY_BY_BANK_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x',
    BREVO_SMTP_HOST: '127.0.0.1', BREVO_SMTP_PORT: String(smtpPort), BREVO_SMTP_USER: 'x', BREVO_SMTP_PASS: 'x', BREVO_SENDER_EMAIL: 'sender@l2h.test', REMINDER_EMAIL_TO: 'dan@l2h.test', CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
try {
  await start();

  /* ---- type, margin, charge ---- */
  let r = await add('No Type', { start_date: mon });
  ok(r.status === 400 && /Trial or Cover/.test(r.text), 'the type is required');
  ok((await add('Ella Try', { assignment_type: 'trial', start_date: mon }).then(() => call('GET', '/api/bridge/alerts', null, 'ella'))).status === 403, 'alerts are for Daniel Brown only');
  r = await add('Tess Trial', { assignment_type: 'trial', client_found: true, start_date: bridge.addDaysISO(mon, -63) });
  ok(r.status === 200, 'trial worker added ' + r.text.slice(0, 200));
  let tess = J(r).data;
  ok(tess.charge_value === '3' && tess.margin_override === 'No' && tess.charge_rate === '20.68', 'margin from the band, 14.00 pay is charged at 20.68 ' + JSON.stringify([tess.charge_value, tess.charge_rate]));
  ok(tess.client_found === 'No' && tess.guarantee_start === '', 'client found is for Cover only, guarantee not started');
  r = await add('Olly Override', { assignment_type: 'cover', pay_rate: 16, charge_value: 3, start_date: mon });
  let olly = J(r).data;
  ok(olly.margin_override === 'Yes' && olly.charge_value === '3', 'a margin below the 3.50 band is an override');
  ok((await call('PUT', '/api/bridge/settings', { ni_covered: true })).status === 200, 'Employment Allowance ticked');
  r = await call('PUT', '/api/bridge/placements/' + tess.id, { notes: 'x', pay_rate: 14 });
  ok(J(r).data.charge_rate === '20.68', 'saving with the Employment Allowance ticked no longer moves the charge rate');
  const b0 = (await get(tess.id)).preview;
  ok(b0.breakdown.pay + b0.breakdown.holiday + b0.breakdown.ni + b0.breakdown.pension + b0.breakdown.margin - 20.68 < 0.001 && b0.breakdown.ni === 1.99 && b0.margin_per_hour === 4.99, 'lines add up, and the NI saving shows as margin ' + JSON.stringify(b0));
  ok((await call('PUT', '/api/bridge/settings', { band1_margin: 3.1 })).status === 200, 'bands are settings');
  ok(J(await add('Band Change', { assignment_type: 'trial', start_date: mon })).data.charge_value === '3.1', 'a changed band is used for the next worker');
  ok((await get(tess.id)).charge_value === '3', 'and not for workers already on assignment');
  await call('PUT', '/api/bridge/settings', { band1_margin: 3 });
  r = await call('PUT', '/api/bridge/placements/' + olly.id, { charge_value: 3.5 });
  ok(J(r).data.margin_override === 'No', 'back on the band');
  await settle(1000);
  const audit = (await pool.query("select * from st_audit_log where entity like 'Olly%'")).rows.map(x => x.detail).join(' | ');
  ok(/override, the band for £16.00 pay is £3.50/.test(audit) && /Margin changed from £3.00 to £3.50/.test(audit), 'margin overrides are in the Audit Trail: ' + audit);

  /* ---- documents ---- */
  ok((await call('POST', '/api/bridge/placements/' + tess.id + '/documents', { kind: 'adf' })).status === 409, 'no ADF for workers on Terms v2.1');
  r = await call('POST', '/api/bridge/placements/' + tess.id + '/documents', { kind: 'confirm', send: true });
  ok(r.status === 200 && J(r).queued && J(r).data.signer_email === 'sam@acme.test', 'Assignment Confirmation prepared for the hours contact ' + r.text.slice(0, 200));
  ok(toClient().length === 0, 'nothing has been sent');
  const docId = J(r).data.id, tok = new URL(J(r).data.link).searchParams.get('t');
  ok((await pub('GET', '/api/bridge-sign/' + tok)).status === 404, 'the link does not open until the email is sent');
  const mailItem = await sendOutbox(J(r).outbox_id);
  ok(/Assignment Confirmation/.test(mailItem.subject) && /hourly charge/.test(mailItem.text), 'email wording');
  const pg1 = J(await pub('GET', '/api/bridge-sign/' + tok));
  ok(/Perm Bridge Trial/.test(pg1.html) && /£20.68 an hour/.test(pg1.html) && /£1.99/.test(pg1.html) && pg1.ask.title, 'the page shows the type and the charge line by line');
  ok((await pub('POST', '/api/bridge-sign/' + tok + '/sign', { method: 'typed', typed: 'Sam Site', title: 'Site Manager', agree: true, hash: pg1.hash })).status === 200, 'signed');
  ok(J(await call('POST', '/api/bridge/documents/' + docId + '/countersign', {})).data.status === 'countersigned', 'countersigned');
  ok((await call('GET', '/api/bridge/documents/' + docId + '/pdf')).text.startsWith('%PDF'), 'PDF');
  ok((await get(tess.id)).terms_signed && (await get(tess.id)).terms_signed.ok === false, 'card warns that Terms v2.1 is not signed');

  /* ---- overtime on Schedule 1 ---- */
  const t1 = await week(olly, mon > today ? bridge.addDaysISO(mon, -7) : mon, 40, 2);
  const oNow = await get(olly.id);
  ok(Math.abs(parseFloat(t1.net) - (40 * parseFloat(oNow.charge_rate) + 2 * parseFloat(oNow.ot_charge_rate))) < 0.011 && parseFloat(oNow.ot_charge_rate) < 1.5 * parseFloat(oNow.charge_rate), 'overtime is the enhanced pay rate plus the same margin');
  const wInv = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.timesheet_id === t1.id);
  ok(wInv.ot_charge_rate === oNow.ot_charge_rate && (await call('GET', '/api/bridge/invoices/' + wInv.number + '/pdf')).text.startsWith('%PDF'), 'the invoice carries that rate');

  /* ---- week 10 ---- */
  let al = J(await call('GET', '/api/bridge/alerts')).data;
  ok((await get(tess.id)).weeks.week === 10 && al.some(a => a.kind === 'week10' && a.placement_id === tess.id), 'week 10 alert');
  const before10 = toClient().length;
  ok((await daily()).status === 200, 'daily job');
  await daily(); await settle();
  let w10 = []; for (const o of await pending()) if (/12 weeks on/.test(o.subject)) w10.push(o);
  ok(w10.length === 1 && w10[0].to === 'sam@acme.test' && toClient().length === before10, 'one week 10 email, waiting for review, not sent');
  const w10t = (await review(w10[0].id)).item.text;
  ok(/£1,000.00|£2,000.00/.test(w10t) && !/\u2014/.test(w10t), 'it gives the fee today ' + w10t.slice(0, 400));
  ok(!(J(await call('GET', '/api/outbox', null, 'ella')).pending || []).some(o => o.kind === 'bridge_mail'), 'Ella does not see Perm Bridge emails');
  ok((await call('GET', '/api/outbox/' + w10[0].id, null, 'ella')).status === 404 && (await call('POST', '/api/outbox/' + w10[0].id + '/send', { reviewToken: 'x' }, 'ella')).status === 404, 'and cannot open or send them');

  /* ---- joining: a trial worker, today ---- */
  await pool.query('select 1');
  r = await call('POST', '/api/candidates', { id: 'c-tess', company: 'Acme Doors', role: 'Operative', name: 'Tess Trial', stage: 'week1', startDate: tess.start_date, salary: '29120' });
  ok(r.status === 200 || r.status === 201, 'card on the pipeline ' + r.text.slice(0, 200));
  ok(!J(await call('GET', '/api/kpi-targets/placed')).placements.some(x => x.name === 'Tess Trial') && J(await call('GET', '/api/placements')).data.find(x => x.name === 'Tess Trial').guaranteeEnd === '', 'not a placement, and no guarantee, until she joins');
  r = await join(tess, { join_date: today, salary: 29120 });
  let c = J(r);
  const wks = Math.floor(bridge.daysBetween(tess.start_date, today) / 7);
  ok(c.preview && c.kind === 'conversion' && c.weeks === wks && c.fee === 1000 && c.terms_days === 14 && c.guarantee_start === today && c.guarantee_end === bridge.addMonthsISO(today, 3), 'conversion fee preview ' + r.text.slice(0, 300));
  ok((await invoices()).length === 0, 'the preview raises nothing');
  ok((await join(tess, { join_date: today, salary: 29120, confirm: true, expected_fee: 5 })).status === 409, 'a fee that does not match what was shown is refused');
  r = await join(tess, { join_date: today, salary: 29120, confirm: true, expected_fee: 1000, consultant: 'Ella', commissionPct: 15 });
  c = J(r);
  ok(r.status === 200 && c.joined && c.invoice && c.outbox_id && !c.closed.closed, 'joined: invoice raised, email waiting, assignment still open for the last week ' + r.text.slice(0, 500));
  let inv = (await invoices()).find(i => i.number === c.invoice);
  ok(inv.amount === 1000 && inv.feePercentage === 'Conversion fee' && inv.dueDate === bridge.addDaysISO(inv.date, 14) && inv.commissionAmount === 150 && inv.status === 'pending', 'fixed fee, 14 days, commission ' + JSON.stringify(inv));
  ok((await call('GET', '/api/invoices/' + inv.number + '/pdf')).text.startsWith('%PDF'), 'fee invoice PDF');
  ok((await join(tess, { join_date: today, salary: 29120, confirm: true, expected_fee: 1000 })).status === 409 && (await invoices()).length === 1, 'cannot join twice');
  const before = toClient().length;
  const feeMail = await sendOutbox(c.outbox_id);
  ok(/conversion fee/.test(feeMail.text) && /Pay by Bank/.test(feeMail.text) && feeMail.to === 'accounts@acme.test' && toClient().length === before + 1, 'fee email sent only when Send is pressed');
  ok((await invoices()).find(i => i.number === inv.number).status === 'sent', 'invoice marked sent');
  ok((await call('POST', '/api/bridge/timesheets', { placement_id: tess.id, week_start: bridge.addDaysISO(mon, 7), std_hours: 40 })).status === 400, 'no hours after the join date');
  tess = await get(tess.id);
  ok(tess.status === 'active' && tess.closing && !tess.closing.ready && tess.guarantee.state === 'pending', 'open until the last week is in ' + JSON.stringify([tess.closing, tess.guarantee]));
  const lastW = bridge.mondayOf(bridge.addDaysISO(today, -1));
  const tl = await week(tess, lastW, 24);
  // build 100: weeks never entered have to be marked as no hours before it closes
  for (let i = 0, t; i < 20 && (t = await get(tess.id)).status === 'active'; i++) ok((await call('POST', '/api/bridge/placements/' + tess.id + '/no-final-week', { week: t.closing.missing[0] })).status === 200, 'week marked as no hours');
  tess = await get(tess.id);
  ok(tess.status === 'transferred' && parseFloat(tess.holiday_payout_pay) > 0, 'closed after the last week, holiday paid out ' + JSON.stringify([tess.status, tess.holiday_payout_pay]));
  const pls = J(await call('GET', '/api/placements')).data.find(x => x.name === 'Tess Trial');
  ok(pls && pls.startDate === today && pls.stage === 'start_date' && pls.guaranteeEnd === bridge.addMonthsISO(today, 3) && pls.invoiceNumber === inv.number && pls.bridge.guarantee.state === 'pending', 'placement record starts again on the join date ' + JSON.stringify(pls));
  const placed = J(await call('GET', '/api/kpi-targets/placed?since=' + today)).placements.filter(x => x.name === 'Tess Trial');
  ok(placed.length === 1 && placed[0].date === today, 'counts as placed on the join date');

  /* ---- guarantee: paid late ---- */
  const twk = J(await call('GET', '/api/bridge/invoices')).data.find(i => i.timesheet_id === tl.id);
  await call('POST', '/api/bridge/invoices/' + twk.number + '/paid', { date: twk.due_date });
  await call('PUT', '/api/invoices/' + inv.number, { status: 'paid', paymentDate: inv.dueDate });
  ok((await get(tess.id)).guarantee.state === 'valid', 'paid on the due date: valid');
  await sql("update st_bridge_invoices set paid_at = $1 where id = $2", [bridge.addDaysISO(twk.due_date, 1), twk.number]);
  const gv = (await get(tess.id)).guarantee;
  ok(gv.state === 'void' && gv.text.includes(twk.number), 'one day late: void, with the invoice number ' + gv.text);
  ok(!JSON.stringify(J(await call('GET', '/api/placements', null, 'ella')).data).includes(twk.number), 'Ella does not see weekly invoice numbers');

  /* ---- joining: cover ---- */
  r = await add('Cora Cover', { assignment_type: 'cover', pay_rate: 15, start_date: bridge.addDaysISO(mon, -21) });
  const cora = J(r).data;
  ok(J(await join(cora, { join_date: today, salary: 30000 })).fee === 4500 && J(await join(cora, { join_date: today, salary: 30001 })).fee === 6000.2, 'transfer fee: 30,000 is 15%, 30,001 is 20%');
  await call('PUT', '/api/bridge/placements/' + cora.id, { client_found: true });
  ok(J(await join(cora, { join_date: today, salary: 30000 })).fee === 0, 'client found this worker: no fee');
  await call('PUT', '/api/bridge/placements/' + cora.id, { client_found: false });
  // a fee invoice already out for the same person
  const dupe = J(await call('POST', '/api/invoices', { company: 'Acme Doors', role: 'Operative', candidateName: 'Cora Cover', salary: 30000 })).invoice;
  r = await join(cora, { join_date: today, salary: 30000 });
  ok(J(r).existing_invoice === dupe.number && (await join(cora, { join_date: today, salary: 30000, confirm: true, expected_fee: 4500 })).status === 409, 'a live fee invoice for the same worker blocks a second one');
  await call('POST', '/api/bridge/credit-fee-invoice', { number: dupe.number, reason: 'Replaced' });

  /* ---- a future date ---- */
  r = await join(cora, { join_date: D(10), salary: 30000, confirm: true, expected_fee: 4500 });
  ok(J(r).planned && !(await get(cora.id)).perm_invoice && (await get(cora.id)).status === 'active', 'planned, nothing raised yet');
  ok((await call('POST', '/api/bridge/placements/' + cora.id + '/end', { reason: 'x' })).status === 409, 'cannot end a bridge with a move planned');
  ok((await call('DELETE', '/api/bridge/placements/' + cora.id + '/join')).status === 200 && !(await get(cora.id)).join_status, 'the move can be cancelled');
  await join(cora, { join_date: D(10), salary: 30000, confirm: true, expected_fee: 4500 });
  await sql('update st_bridge_placements set join_date = $1 where id = $2', [today, cora.id]);
  const nBefore = (await invoices()).length;
  await daily(); await daily(); await settle();
  let coraNow = await get(cora.id);
  ok(coraNow.join_status === 'joined' && coraNow.perm_invoice && (await invoices()).length === nBefore + 1, 'the day comes: one invoice, even when the job runs twice');
  const cInv = (await invoices()).find(i => i.number === coraNow.perm_invoice);
  ok(cInv.amount === 4500 && cInv.feePercentage === '15%' && cInv.dueDate === bridge.addDaysISO(cInv.date, 14), 'transfer fee on 14 days');
  const coraPl = J(await call('GET', '/api/placements')).data.filter(x => x.name === 'Cora Cover');
  ok(coraPl.length === 1 && coraPl[0].startDate === today && coraPl[0].invoiceNumber === cInv.number, 'someone who was not on the pipeline gets a placement record');
  // the server stops after raising the invoice but before saving it: the same invoice is picked up
  await sql("update st_bridge_placements set join_status = 'raising', perm_invoice = '', perm_start_date = '' where id = $1", [cora.id]);
  await daily(); await settle();
  ok((await get(cora.id)).perm_invoice === cInv.number && (await invoices()).length === nBefore + 1, 'a restart part way never raises a second invoice');
  for (let i = 0, t; i < 30 && (t = await get(cora.id)).closing && t.closing.missing.length > 1; i++) await call('POST', '/api/bridge/placements/' + cora.id + '/no-final-week', { week: t.closing.missing[0] }); // build 100: every week is settled first
  ok(J(await call('POST', '/api/bridge/placements/' + cora.id + '/no-final-week', {})).closed === true, 'no hours in the last week: closes');
  // credited, then raised again on a corrected salary
  ok((await call('POST', '/api/bridge/placements/' + cora.id + '/fee-invoice', {})).status === 409, 'cannot raise again while the first is live');
  await call('POST', '/api/bridge/credit-fee-invoice', { number: cInv.number, reason: 'Wrong salary' });
  ok(!(await pending()).some(o => o.subject.includes(cInv.number)), 'the waiting email of a credited fee invoice is skipped');
  r = await call('POST', '/api/bridge/placements/' + cora.id + '/fee-invoice', { salary: 28000 });
  ok(J(r).invoice.amount === 4200 && J(r).outbox_id, 'raised again on the right salary ' + r.text.slice(0, 200));

  /* ---- check-ins run again from the join date ---- */
  { // the client's contact, written straight into the clients tab (adding a client through the page needs signed agreements)
    const sheet = (await pool.query("select spreadsheet from grid_tabs where title = 'Invoices'")).rows[0].spreadsheet;
    await pool.query("insert into grid_tabs (spreadsheet, title, sheet_id, row_count, col_count, frozen) values ($1, 'Dashboard', 4242, 100, 20, 0) on conflict do nothing", [sheet]);
    await sql("insert into grid_rows (spreadsheet, title, r, cells) values ($1, 'Dashboard', 2, $2) on conflict do nothing", [sheet, ['2026-01-01', 'Acme Doors', '1 High Street', 'WV1 1AA', 'Sam Site', 'Manager', 'sam@acme.test', '', 'No', '']]);
  }
  const cleo = J(await add('Cleo Check', { assignment_type: 'trial', start_date: bridge.addDaysISO(mon, -70) })).data;
  await call('POST', '/api/candidates', { id: 'c-cleo', company: 'Acme Doors', role: 'Operative', name: 'Cleo Check', stage: 'month1', startDate: cleo.start_date, salary: '29120', email: 'cleo@worker.test' });
  const q0 = J(await join(cleo, { join_date: D(-8), salary: 29120 }));
  ok(J(await join(cleo, { join_date: D(-8), salary: 29120, confirm: true, expected_fee: q0.fee })).joined, 'joined 8 days ago');
  const sentSoFar = toClient().length;
  await daily(); await daily(); await settle();
  const chk = (J(await call('GET', '/api/outbox')).pending || []).filter(o => o.kind === 'checkin' && o.name === 'Cleo Check');
  ok(chk.length === 1 && /week/i.test(chk[0].subject) && toClient().length === sentSoFar, 'one Week 1 check-in prepared from the join date, not sent, no second welcome ' + JSON.stringify(chk.map(x => x.subject)));

  /* ---- week 13, comparator ---- */
  const wes = J(await add('Wes Week', { assignment_type: 'cover', start_date: bridge.addDaysISO(mon, -84) })).data;
  al = J(await call('GET', '/api/bridge/alerts')).data.filter(a => a.placement_id === wes.id);
  ok(al.some(a => a.kind === 'week13') && al.some(a => a.kind === 'window'), 'week 13 and transfer window alerts');
  ok((await call('POST', '/api/bridge/placements/' + wes.id + '/comparator', { rate: 15.5 })).status === 200 && !(await get(wes.id)).needs_comparator && (await get(wes.id)).pay_rate === '14', 'comparator recorded, pay not changed');
  ok(J(await join(wes, { join_date: today, salary: 30000 })).fee === 4500, 'still inside the window while on assignment');

  /* ---- reporting ---- */
  const kpi = J(await call('GET', '/api/kpi/owner?fresh=1'));
  ok(kpi.cost.bridgeRevenueYtd.trial > 0 && kpi.cost.bridgeRevenueYtd.cover > 0, 'revenue split into Trial and Cover ' + JSON.stringify(kpi.cost.bridgeRevenueYtd));
  const dg = await call('GET', '/api/cron/weekly-digest?key=secret'); await settle();
  const dm = mails.filter(m => /week at a glance|glance/i.test(m.data)).pop();
  ok(dg.status === 200 && dm && /PERM BRIDGE/.test(dm.data) && /Band Change at Acme Doors: week 1 of 12/.test(dm.data.replace(/=\r\n/g, '')), 'Monday digest lists trial workers');

  /* ---- Thomas and Jason ---- */
  const tom = J(await add('Thomas P', { assignment_type: 'cover', company: 'Multi-surface Fabrications Ltd', pay_rate: 16, hours_per_week: 37.5, charge_value: 3, start_date: '2026-11-30' })).data;
  await sql("update st_bridge_placements set terms_set = '', assignment_type = '', margin_override = '', client_found = '', ot_charge_rate = '', guarantee_start = '2026-11-30', charge_rate = '20.93' where id = $1", [tom.id]);
  const other = J(await add('Other Old', { assignment_type: 'cover', start_date: mon })).data;
  await sql("update st_bridge_placements set terms_set = '', assignment_type = '' where id = $1", [other.id]);
  const rowOf = async () => (await pool.query('select * from st_bridge_placements where id = $1', [tom.id])).rows[0];
  const b4 = await rowOf();
  await stop(); await start(); await settle(5000);
  const af = await rowOf();
  const changed = Object.keys(af).filter(k => String(af[k]) !== String(b4[k]));
  ok(af.assignment_type === 'cover' && af.terms_set === 'adf' && af.client_found === 'No' && af.margin_override === 'Yes' && af.charge_rate === '20.93', 'MSF worker set to Cover, charge rate untouched');
  ok(changed.filter(k => !['assignment_type', 'terms_set', 'client_found', 'margin_override', 'updated_at'].includes(k) && !/^_|^row|^seq|^ord/.test(k)).length === 0, 'nothing else changed: ' + changed.join(', '));
  await stop(); await start(); await settle(5000);
  ok(JSON.stringify(await rowOf()) === JSON.stringify(af), 'a second start changes nothing');
  ok(J(await call('GET', '/api/bridge/alerts')).data.some(a => a.kind === 'type' && a.placement_id === other.id), 'another old worker is asked for Trial or Cover');
  const tj = J(await join(tom, { join_date: '2027-01-04', salary: 31200 }));
  ok(tj.fee === 6240 && tj.terms_days === 30 && tj.guarantee_start === '2026-11-30' && tj.guarantee_end === '2027-02-22', 'January move: 20% of 31,200, 30 days, 12 week guarantee from the first day ' + JSON.stringify(tj));
  r = await call('PUT', '/api/bridge/placements/' + tom.id, { assignment_type: 'cover', billing_email: 'ap@msf.test' });
  ok(J(r).data.charge_rate === '20.93' && J(r).data.guarantee_start === '2026-11-30', 'editing a contact does not move his charge rate');
  ok((await call('POST', '/api/bridge/placements/' + tom.id + '/documents', { kind: 'confirm' })).status === 409, 'he stays on the ADF');

  const bad = log.split('\n').filter(l => /SyntaxError|ReferenceError|TypeError/.test(l));
  ok(bad.length === 0, 'no code errors in the log: ' + bad.slice(0, 3).join(' | '));
  console.log(`test-build-81-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL after', n, e.message); console.error(log.split('\n').filter(l => !/^\[req\]/.test(l)).slice(-25).join('\n')); process.exitCode = 1;
} finally { srv.kill('SIGKILL'); smtp.close(); await pool.end(); setTimeout(() => process.exit(), 200); }
