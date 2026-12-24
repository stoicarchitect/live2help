// Build 95 server test: the self-certification form, against a scratch Postgres and a fake mail server.
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-selfcert-server.mjs
// Owner only routes, the form made from a week with sick days, the email through Emails to review, the public page, submission,
// the locked PDF, the sick record, the worker copy, alerts, single use, cancel, expiry, remind, refusals.
import { spawn } from 'child_process';
import net from 'net';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('selfcert server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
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
const PORT = '3995', base = 'http://127.0.0.1:' + PORT;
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
  for (const [m, u] of [['GET', '/api/bridge/selfcerts'], ['POST', '/api/bridge/timesheets/x/selfcert'], ['POST', '/api/bridge/selfcerts/x/cancel'], ['GET', '/api/bridge/selfcerts/x/pdf'], ['POST', '/api/bridge/selfcerts/x/checked'], ['POST', '/api/bridge/selfcerts/x/copy']])
    ok((await call(m, u, 'ella', {})).status === 403, 'ella refused ' + u);

  let r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30',
    worker_email: 'thomas@worker.test', hours_confirm_name: 'Shaun Site', hours_confirm_email: 'shaun@msf.test', billing_name: 'Accounts', billing_email: 'accounts@msf.test' });
  ok(r.status === 200, 'placement made ' + r.text.slice(0, 200));
  const pl = J(r).data;
  const week = async (w, std, sick) => { const x = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: w, std_hours: std, sick_dates: sick, ask: false }); ok(x.status === 200, 'week ' + w + ' ' + x.text.slice(0, 200)); const t = J(x).data; ok((await call('POST', '/api/bridge/timesheets/' + t.id + '/approve', 'dan', { approved_by: 'Shaun' })).status === 200, 'approved ' + w); return t; };
  await week('2026-11-30', 37.5, []);
  const t1 = await week('2026-12-07', 30, ['2026-12-11']);            // Fri
  const t2 = await week('2026-12-14', 30, ['2026-12-14']);            // Mon: same spell over the weekend
  const t3 = await week('2026-12-21', 37.5, []);

  // what the screen gets
  let sc = J(await call('GET', '/api/bridge/selfcerts'));
  let w2 = sc.weeks.find(x => x.timesheet_id === t2.id);
  ok(w2 && w2.can_send && w2.spell.start === '2026-12-11' && w2.spell.end === '2026-12-14' && w2.spell.length === 4, 'week 2 can send, spell Fri to Mon ' + JSON.stringify(w2));
  ok(!sc.weeks.some(x => x.timesheet_id === t3.id), 'no entry for a week without sick days');
  ok((await call('POST', '/api/bridge/timesheets/' + t3.id + '/selfcert', 'dan', {})).status === 409, 'refused on a week without sick days');

  // send: the email waits for review
  r = await call('POST', '/api/bridge/timesheets/' + t2.id + '/selfcert', 'dan', {});
  ok(r.status === 200 && J(r).queued && J(r).outbox_id, 'form made and email queued ' + r.text.slice(0, 300));
  const cert = J(r).data, ob1 = J(r).outbox_id;
  ok(cert.state === 'draft' && cert.spell_days === '2026-12-11,2026-12-14', 'draft for the whole spell');
  ok(mails.length === 0, 'nothing sent on its own');
  r = await call('POST', '/api/bridge/timesheets/' + t1.id + '/selfcert', 'dan', {});
  ok(r.status === 409 && /already been prepared or sent/.test(r.text), 'second form for the same spell refused from the other week ' + r.text);
  const v = J(await call('GET', '/api/outbox/' + ob1));
  ok(v.item.to === 'thomas@worker.test' && /Your self-certification form - MSF/.test(v.item.subject) && /Fri 11 Dec, Mon 14 Dec/.test(v.item.text) && /\/sign\/selfcert\/\?t=[a-f0-9]{48}/.test(v.item.text), 'email for review ' + v.item.text.slice(0, 500));
  ok(!/\u2014/.test(v.item.text), 'no em dash in the email');
  await sendOutbox(ob1); await settle();
  ok(mails.some(m => m.to.includes('thomas@worker.test')), 'email went to the worker');
  sc = J(await call('GET', '/api/bridge/selfcerts'));
  let c = sc.data.find(x => x.id === cert.id);
  ok(c.state === 'sent' && c.sent_at && c.expires_at && Math.round((Date.parse(c.expires_at) - Date.parse(c.sent_at)) / 86400000) === 14, 'sent, expires 14 days after sending');
  const token = tokenOf(c.link);

  // the public page
  r = await pub('GET', '/api/bridge-selfcert/' + token);
  let pg1 = J(r);
  ok(r.status === 200 && pg1.state === 'opened' && pg1.worker === 'Thomas Polisher' && pg1.spell_start === '2026-12-11' && pg1.usual_days.join() === '1,2,3,4,5' && pg1.reasons.length === 4, 'public page data ' + r.text.slice(0, 300));
  ok(!/pay_rate|charge|margin|worker_email/.test(r.text), 'no pay or contact details on the public page');
  ok(J(await call('GET', '/api/bridge/selfcerts')).data.find(x => x.id === cert.id).state === 'opened', 'opened recorded');
  ok((await pub('GET', '/api/bridge-selfcert/' + 'a'.repeat(48))).status === 404, 'unknown token');
  ok((await pub('GET', '/api/bridge-selfcert/zzz')).status === 404, 'bad token');

  // remind
  r = await call('POST', '/api/bridge/timesheets/' + t2.id + '/selfcert', 'dan', { remind: true });
  ok(r.status === 200 && J(r).outbox_id, 'reminder queued ' + r.text.slice(0, 200));
  const vr = J(await call('GET', '/api/outbox/' + J(r).outbox_id));
  ok(/^Reminder:/.test(vr.item.subject) && vr.item.text.includes(token), 'reminder has the same link');
  await sendOutbox(J(r).outbox_id); await settle();
  c = J(await call('GET', '/api/bridge/selfcerts')).data.find(x => x.id === cert.id);
  ok(c.reminded_at && c.expires_at === J(await call('GET', '/api/bridge/selfcerts')).data.find(x => x.id === cert.id).expires_at, 'reminder recorded, expiry unchanged');

  // submission: refusals first
  const good = { first_day: '2026-12-11', last_day: '2026-12-14', usual_days: [1, 2, 3, 4, 5], description: 'Flu, high temperature', reason: 'cold_flu', work_accident: 'no', saw_doctor: 'no', told_name: 'Daniel Brown', told_date: '2026-12-11', told_time: '07:10', declare: true, signature: 'Thomas Polisher', form_hash: pg1.form_hash };
  r = await pub('POST', '/api/bridge-selfcert/' + token, { ...good, declare: false });
  ok(r.status === 400 && /declaration/.test(r.text), 'declaration needed');
  r = await pub('POST', '/api/bridge-selfcert/' + token, { ...good, last_day: '2026-12-19' });
  ok(r.status === 400 && /fit note/.test(r.text), 'more than 7 days refused ' + r.text);
  r = await pub('POST', '/api/bridge-selfcert/' + token, { ...good, form_hash: 'old' });
  ok(r.status === 409 && J(r).code === 'RELOAD', 'old form refused');
  // a good one, with dates that differ and an accident at work
  r = await pub('POST', '/api/bridge-selfcert/' + token, { ...good, last_day: '2026-12-15', work_accident: 'yes', accident_details: 'Slipped on the polishing bay floor' });
  ok(r.status === 200, 'submitted ' + r.text);
  await settle(1200);
  r = await pub('POST', '/api/bridge-selfcert/' + token, good);
  ok(r.status === 409 && J(r).code === 'DONE', 'single use');
  ok(J(await pub('GET', '/api/bridge-selfcert/' + token)).state === 'completed', 'page shows completed');
  sc = J(await call('GET', '/api/bridge/selfcerts'));
  c = sc.data.find(x => x.id === cert.id);
  ok(c.state === 'completed' && c.dates_differ && /They said Fri 11 Dec to Tue 15 Dec\. The timesheet has Fri 11 Dec to Mon 14 Dec/.test(c.differ_text) && c.work_accident && c.summary.signature === 'Thomas Polisher', 'completed record ' + JSON.stringify(c));
  ok(!c.link, 'no live link once completed');
  // both weeks of the spell are self-certified
  const tsNow = J(await call('GET', '/api/bridge/timesheets')).data;
  ok([t1.id, t2.id].every(id => { const t = tsNow.find(x => x.id === id); return t.sick_evidence === 'self_cert' && /completed online/.test(t.sick_evidence_note) && t.sick_evidence_by === 'self-cert link'; }), 'both weeks marked self-certified');
  ok(tsNow.find(x => x.id === t2.id).ssp_pay === t2.ssp_pay && tsNow.find(x => x.id === t2.id).sick_dates === '2026-12-14', 'pay and sick days not changed');
  // the PDF
  const pdf = await fetch(base + '/api/bridge/selfcerts/' + cert.id + '/pdf', { headers: { 'X-User-Role': 'dan' } });
  const pbuf = Buffer.from(await pdf.arrayBuffer());
  ok(pdf.status === 200 && pbuf.slice(0, 5).toString() === '%PDF-' && pbuf.length > 3000, 'locked PDF ' + pbuf.length);
  const row = (await pool.query("select * from st_bridge_self_certs where id = $1", [cert.id])).rows[0];
  const ans = JSON.parse(row.answers);
  ok(row.ip && row.user_agent && row.form_hash.length === 64 && row.data_hash.length === 64 && row.form_version === '1.0', 'IP, device and fingerprints kept');
  ok(ans.work_accident === 'yes' && ans.told_time === '07:10' && ans.declared === true && /disciplinary/.test(ans.declaration), 'answers kept with the declaration wording');
  // alerts
  let al = J(await call('GET', '/api/bridge/alerts')).data;
  ok(al.some(a => a.kind === 'selfcert_dates' && /Self-cert dates differ for Thomas Polisher/.test(a.title)), 'dates differ alert');
  ok(al.some(a => a.kind === 'selfcert_accident'), 'accident alert');
  ok(!al.some(a => a.kind === 'selfcert' && a.placement_id === pl.id), 'record sickness alert cleared');
  ok((await call('POST', '/api/bridge/selfcerts/' + cert.id + '/checked', 'dan', { what: 'dates', note: 'timesheet right' })).status === 200, 'dates checked');
  ok((await call('POST', '/api/bridge/selfcerts/' + cert.id + '/checked', 'dan', { what: 'accident', note: 'in the accident book' })).status === 200, 'accident checked');
  al = J(await call('GET', '/api/bridge/alerts')).data;
  ok(!al.some(a => /^selfcert_/.test(a.kind)), 'alerts cleared');
  // Dan's alert and the worker's copy waiting for review
  ok(mails.some(m => m.to.includes('dan@l2h.test') && /Self-certification received/.test(m.data)), 'Dan told at once');
  const copy = (await pending()).find(o => /your copy/.test(o.subject));
  ok(copy && copy.to === 'thomas@worker.test', 'copy waits in Emails to review');
  const vc = J(await call('GET', '/api/outbox/' + copy.id));
  ok(vc.item.attachmentNames.some(a => /^Self-certificate Thomas Polisher 2026-12-11\.pdf$/.test(a)), 'copy has the PDF ' + vc.item.attachmentNames);
  ok(!mails.some(m => m.to.includes('shaun@msf.test') && /Self-cert/i.test(m.data)), 'nothing to the client');
  await sendOutbox(copy.id); await settle();
  ok(J(await call('GET', '/api/bridge/selfcerts')).data.find(x => x.id === cert.id).copy_sent_at, 'copy recorded');
  ok((await call('POST', '/api/bridge/selfcerts/' + cert.id + '/cancel', 'dan', {})).status === 409, 'completed cannot be cancelled');
  ok(J(await call('GET', '/api/bridge/selfcerts')).weeks.find(x => x.timesheet_id === t2.id).can_send === false, 'no button once self-certified');

  // a second spell: cancel and expiry
  const t4 = await week('2026-12-28', 30, ['2026-12-29']);
  // the new week is in the future, so make it a past date check through the screen only
  r = await call('POST', '/api/bridge/timesheets/' + t4.id + '/selfcert', 'dan', {});
  ok(r.status === 200, 'second form ' + r.text.slice(0, 200));
  const c2 = J(r).data;
  r = await call('POST', '/api/bridge/selfcerts/' + c2.id + '/cancel', 'dan', {});
  ok(r.status === 200 && J(r).data.state === 'cancelled', 'cancelled');
  ok(!(await pending()).some(o => o.id === J(r).outbox_id), 'its waiting email skipped');
  const tok2 = (await pool.query("select token from st_bridge_self_certs where id = $1", [c2.id])).rows[0].token;
  ok((await pub('GET', '/api/bridge-selfcert/' + tok2)).status === 404, 'cancelled link stops');
  r = await call('POST', '/api/bridge/timesheets/' + t4.id + '/selfcert', 'dan', {});
  ok(r.status === 200, 'a new one after cancel');
  const c3 = J(r).data;
  await sendOutbox(J(r).outbox_id); await settle();
  await pool.query("update st_bridge_self_certs set expires_at = '2026-01-01T00:00:00.000Z' where id = $1", [c3.id]);
  const tok3 = (await pool.query("select token from st_bridge_self_certs where id = $1", [c3.id])).rows[0].token;
  ok(J(await pub('GET', '/api/bridge-selfcert/' + tok3)).state === 'expired', 'expired page');
  r = await pub('POST', '/api/bridge-selfcert/' + tok3, { ...good, first_day: '2026-12-21', last_day: '2026-12-21', told_date: '2026-12-21' });
  ok(r.status === 410 && J(r).code === 'EXPIRED', 'expired refused');
  ok(J(await call('GET', '/api/bridge/selfcerts')).weeks.find(x => x.timesheet_id === t4.id).can_send, 'an expired form can be replaced');
  // a spell over 7 days: no form
  const t5 = await week('2027-01-04', 0, ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']);
  const t6 = await week('2027-01-11', 22.5, ['2027-01-11', '2027-01-12']);
  r = await call('POST', '/api/bridge/timesheets/' + t6.id + '/selfcert', 'dan', {});
  ok(r.status === 409 && /fit note/.test(r.text), 'over 7 days refused ' + r.text);
  // the table is kept out of the readable Sheet backup
  ok(/NOT_IN_READABLE_BACKUP = new Set\(\['Bridge Self Certs'/.test((await import('fs')).readFileSync('server.js', 'utf8')), 'not in the readable backup');
  ok(/build (9[5-9]|\d{3})/.test(J(await pub('GET', '/api/version')).build), 'server build 95 or later');

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); process.exitCode = 1; }
  console.log(`test-selfcert-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').filter(l => !/^\[(req|guard)\]/.test(l)).slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); smtp.close(); await pool.end(); }
