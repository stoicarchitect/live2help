// Build 77 server test: Perm Bridge routes. Run against a scratch Postgres:
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5499/l2h node scripts/test-bridge-server.mjs
// Google Sheets, Companies House and Microsoft Graph are not reachable here, so those routes are not exercised.
import { spawn } from 'child_process';
import assert from 'assert';
import pg from 'pg';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) { console.log('bridge server test skipped: set TEST_DATABASE_URL to a scratch database'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const pool = new pg.Pool({ connectionString: dbUrl });
await pool.query('drop schema public cascade; create schema public');
const srv = spawn('node', ['server.js'], { env: { ...process.env, NODE_ENV: 'test', PORT: '3995', ANTHROPIC_API_KEY: 'x', DATABASE_URL: dbUrl, PG_LIVE_GROUPS: 'system,clients,candidates,records,rolefinder,planning,other,finance', SHEET_ID: 'test-tracker-sheet', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'test@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' }),
  BREVO_SMTP_HOST: '127.0.0.1', BREVO_SMTP_PORT: '1', BREVO_SMTP_USER: 'x', BREVO_SMTP_PASS: 'x', BREVO_SENDER_EMAIL: 'sender@l2h.test', REMINDER_EMAIL_TO: 'dan@l2h.test', CRON_SECRET: 'secret', COMPANIES_HOUSE_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', x => { log += x; }); srv.stderr.on('data', x => { log += x; });
const call = async (method, path, role = 'dan', body) => {
  const r = await fetch('http://127.0.0.1:3995' + path, { method, headers: { 'X-User-Role': role, 'Content-Type': 'application/json' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text(), type: r.headers.get('content-type') || '' };
};
const J = r => JSON.parse(r.text);
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:3995/api/health')).ok) break; } catch (e) { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }

  // Daniel Brown only
  for (const [m, p] of [['GET', '/api/bridge/summary'], ['GET', '/api/bridge/placements'], ['GET', '/api/bridge/invoices'], ['POST', '/api/bridge/placements'], ['GET', '/api/bridge/payfile'], ['PUT', '/api/bridge/settings']]) {
    ok((await call(m, p, 'ella', {})).status === 403, `ella refused on ${m} ${p}`);
  }
  ok(J(await call('GET', '/api/bridge/summary')).active === 0, 'empty summary');

  // Thomas at MSF: £16 an hour, charge £3 an hour on top of the full cost
  let r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Thomas', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2026-11-30' });
  ok(r.status === 200, 'create placement ' + r.text.slice(0, 200));
  const pl = J(r).data;
  ok(Math.abs(parseFloat(pl.charge_rate) - 23.24) < 0.011, 'charge rate on cost is 23.24: ' + pl.charge_rate);
  ok(pl.guarantee_start === '' && pl.terms_set === 'v21', 'build 81: the guarantee does not start until they join the client payroll');
  // the rest of this test follows Thomas as he is live: on the ADF made before build 81, with the guarantee from the first day on site
  await pool.query("update st_bridge_placements set terms_set = 'adf', guarantee_start = '2026-11-30' where id = $1", [pl.id]);
  await new Promise(r => setTimeout(r, 5500));
  ok((await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'X', company: 'MSF', pay_rate: 2, charge_mode: 'fixed_rate', charge_value: 20, start_date: '2026-11-30' })).status === 400, 'a pay rate of 2 is refused');
  ok((await call('POST', '/api/bridge/preview', 'dan', { pay_rate: 16, charge_mode: 'fixed_rate', charge_value: 18 })).text.includes('below'), 'loss making rate is warned about');

  // edit the rate: it recalculates
  r = await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { charge_mode: 'fixed_rate', charge_value: 24 });
  ok(r.status === 200 && parseFloat(J(r).data.charge_rate) === 24, 'fixed rate 24 saved');

  // timesheets
  r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-11-30', std_hours: 37.5, ot_hours: 0 });
  ok(r.status === 200, 'timesheet added ' + r.text.slice(0, 200));
  const ts = J(r).data;
  ok(ts.status === 'draft' && parseFloat(ts.cost) > 700, 'draft week with cost ' + ts.cost);
  ok((await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-11-30', std_hours: 37.5 })).status === 400, 'same week twice refused');
  ok((await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-02', std_hours: 37.5 })).status === 400, 'not a Monday refused');
  ok((await call('POST', '/api/bridge/timesheets/' + ts.id + '/invoice', 'dan', {})).status === 409, 'cannot invoice an unapproved week');
  ok((await call('POST', '/api/bridge/timesheets/' + ts.id + '/approve', 'dan', {})).status === 400, 'approval needs who confirmed');
  r = await call('POST', '/api/bridge/timesheets/' + ts.id + '/approve', 'dan', { approved_by: 'Shaun' });
  ok(r.status === 200 && J(r).data.status === 'approved', 'approved');
  ok((await call('DELETE', '/api/bridge/timesheets/' + ts.id, 'dan')).status === 409, 'an approved week cannot be deleted');

  // invoices: numbering and double invoicing
  // build 78: approving a week raises its invoice straight away
  ok(/^L2H-/.test(J(r).after.invoice || ''), 'approving raised the invoice ' + r.text.slice(0, 300));
  const inv = J(await call('GET', '/api/bridge/invoices', 'dan')).data.find(i => i.number === J(r).after.invoice);
  ok(/^L2H-\d{4}-\d{3}$/.test(inv.number), 'number format ' + inv.number);
  ok(inv.status === 'draft' && parseFloat(inv.total) === parseFloat(ts.net), 'invoice total matches week ' + inv.total);
  ok((await call('POST', '/api/bridge/timesheets/' + ts.id + '/invoice', 'dan', {})).status === 409, 'second invoice for the same week refused');
  ok(inv.due_date === '2026-' + inv.due_date.slice(5) && inv.terms_days === '7', 'seven day terms');
  r = await call('GET', '/api/bridge/invoices/' + inv.number + '/pdf', 'dan');
  ok(r.status === 200 && r.type.includes('pdf') && r.text.startsWith('%PDF'), 'invoice pdf ' + r.status);

  // a second week gets the next number
  await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-07', std_hours: 40, ot_hours: 2 });
  const ts2 = J(await call('GET', '/api/bridge/timesheets', 'dan')).data.find(t => t.week_start === '2026-12-07');
  r = await call('POST', '/api/bridge/timesheets/' + ts2.id + '/approve', 'dan', { approved_by: 'Shaun' });
  ok(J(r).after.invoice && J(r).after.invoice !== inv.number, 'the second week gets its own invoice number');
  ok(J(await call('POST', '/api/bridge/invoices/generate', 'dan', {})).data.length === 0, 'nothing left to generate');

  // pay file
  r = await call('GET', '/api/bridge/payfile', 'dan');
  ok(r.status === 200 && r.type.includes('csv') && r.text.includes('Thomas') && r.text.split('\r\n').length >= 3, 'pay file has both weeks');

  // paid, then credit rules
  r = await call('POST', '/api/bridge/invoices/' + inv.number + '/paid', 'dan', { date: '2026-12-08' });
  ok(J(r).data.status === 'paid', 'marked paid');
  ok((await call('POST', '/api/bridge/invoices/' + inv.number + '/credit', 'dan', { reason: 'x' })).status === 409, 'a paid invoice cannot be credited');
  const inv2 = J(await call('GET', '/api/bridge/invoices', 'dan')).data.find(i => i.number !== inv.number && i.kind !== 'credit_note');
  ok((await call('POST', '/api/bridge/invoices/' + inv2.number + '/credit', 'dan', {})).status === 400, 'credit needs a reason');
  r = await call('POST', '/api/bridge/invoices/' + inv2.number + '/credit', 'dan', { reason: 'Hours were wrong', reissue: true });
  ok(r.status === 200 && /^CN-L2H-\d{4}-001$/.test(J(r).data.number) && parseFloat(J(r).data.total) < 0, 'credit note ' + r.text.slice(0, 200));
  ok((await call('POST', '/api/bridge/invoices/' + inv2.number + '/credit', 'dan', { reason: 'again' })).status === 409, 'cannot credit twice');
  const after = J(await call('GET', '/api/bridge/invoices', 'dan')).data;
  ok(after.find(i => i.number === inv2.number).status === 'void', 'credited invoice is void');
  ok(J(await call('GET', '/api/bridge/summary', 'dan')).owed === 0, 'void and paid invoices are not owed');
  const cnPdf = await call('GET', '/api/bridge/invoices/' + J(r).data.number + '/pdf', 'dan');
  ok(cnPdf.status === 200 && cnPdf.text.startsWith('%PDF'), 'credit note pdf');
  ok(J(await call('GET', '/api/bridge/timesheets', 'dan')).data.find(t => t.id === ts2.id).status === 'approved', 'reissue puts the week back to approved');
  r = await call('POST', '/api/bridge/invoices/generate', 'dan', {});
  ok(J(r).data.length === 1, 'the credited week can be invoiced again');

  // contract and ADF: create, link, sign online, countersign
  const pub = async (method, path, body) => { const x = await fetch('http://127.0.0.1:3995' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: x.status, text: await x.text() }; };
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'ella', { kind: 'contract' })).status === 403, 'ella cannot make documents');
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'contract' })).status === 400, 'contract needs the worker email');
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'contract', signer_email: 'thomas@example.com' });
  ok(r.status === 200 && J(r).data.status === 'draft' && /\?t=[a-f0-9]{48}$/.test(J(r).data.link), 'contract created ' + r.text.slice(0, 200));
  const cdoc = J(r).data, ctok = cdoc.link.split('t=')[1];
  ok((await pub('GET', '/api/bridge-sign/' + ctok)).status === 404, 'a draft link does not open');
  ok((await call('POST', '/api/bridge/documents/' + cdoc.id + '/link', 'dan', {})).status === 200, 'link handed over by hand marks it sent');
  r = await pub('GET', '/api/bridge-sign/' + ctok);
  ok(r.status === 200 && J(r).ask.address && !J(r).ask.title && J(r).html.includes('Thomas'), 'sign page loads without a login');
  ok((await pub('GET', '/api/bridge-sign/' + 'a'.repeat(48))).status === 404, 'unknown token refused');
  const hash = J(r).hash;
  ok((await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Thomas', agree: false, hash, address: '1 High St' })).status === 400, 'consent required');
  ok((await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Someone Else', agree: true, hash, address: '1 High St' })).status === 400, 'typed name must match');
  ok((await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Thomas', agree: true, hash: 'bad', address: '1 High St' })).status === 409, 'changed document refused');
  ok((await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Thomas', agree: true, hash })).status === 400, 'address required on the contract');
  r = await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Thomas', agree: true, hash, address: '1 High St, Stoke' });
  ok(r.status === 200, 'contract signed ' + r.text.slice(0, 200));
  ok(J(await pub('POST', '/api/bridge-sign/' + ctok + '/sign', { method: 'typed', typed: 'Thomas', agree: true, hash, address: 'x' })).code === 'ALREADY_SIGNED', 'cannot sign twice');
  const spdf = await pub('GET', '/api/bridge-sign/' + ctok + '/pdf');
  ok(spdf.status === 200 && spdf.text.startsWith('%PDF'), 'signed copy downloads');
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'contract', signer_email: 'thomas@example.com' })).status === 409, 'signed contract cannot be remade');
  r = await call('POST', '/api/bridge/documents/' + cdoc.id + '/countersign', 'dan', {});
  ok(r.status === 200 && J(r).data.status === 'countersigned', 'countersigned');
  const dpdf = await call('GET', '/api/bridge/documents/' + cdoc.id + '/pdf', 'dan');
  ok(dpdf.status === 200 && dpdf.text.startsWith('%PDF'), 'Dan PDF');
  // ADF needs a client contact and a site manager who confirms the hours
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'adf' })).status === 400, 'ADF needs a client contact');
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'adf', signer_name: 'Shaun Smith', signer_email: 'shaun@msf.test' })).status === 400, 'ADF needs the site manager who confirms hours');
  ok((await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { hours_confirm_name: 'Pat Site', hours_confirm_email: 'bad' })).status === 400, 'site manager email checked');
  ok((await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { hours_confirm_name: 'Pat Site', hours_confirm_email: 'pat@msf.test' })).status === 200, 'site manager saved');
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/documents', 'dan', { kind: 'adf' });
  ok(r.status === 200 && J(r).data.signer_name === 'Pat Site' && J(r).data.signer_email === 'pat@msf.test', 'ADF goes to the site manager by default ' + r.text.slice(0, 160));
  const atok = J(r).data.link.split('t=')[1];
  await call('POST', '/api/bridge/documents/' + J(r).data.id + '/link', 'dan', {});
  r = await pub('GET', '/api/bridge-sign/' + atok);
  ok(J(r).ask.title && !J(r).ask.address && J(r).html.includes('Pat Site') && J(r).html.includes('taken as confirmed by the client'), 'ADF asks for job title and names the site manager as hours confirmer');
  r = await pub('POST', '/api/bridge-sign/' + atok + '/sign', { method: 'typed', typed: 'Pat Site', agree: true, hash: J(r).hash, title: 'Site Manager' });
  ok(r.status === 200, 'ADF signed ' + r.text.slice(0, 160));
  ok(J(await call('GET', '/api/bridge/documents?placement=' + pl.id, 'dan')).data.length === 2, 'both documents listed');

  // starter details: P45 or checklist, then the accountant email
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/starter', 'dan', { worker_email: 'thomas@example.com' });
  ok(r.status === 200 && /starter\/\?t=[a-f0-9]{48}$/.test(J(r).data.link), 'starter link made ' + r.text.slice(0, 160));
  const stok = J(r).data.link.split('t=')[1], stid = J(r).data.id;
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/starter', 'ella', {})).status === 403, 'ella cannot make starter links');
  r = await pub('GET', '/api/bridge-starter/' + stok);
  ok(r.status === 200 && J(r).first_names === 'Thomas' && !J(r).submitted, 'worker page loads');
  ok((await call('POST', '/api/bridge/starters/' + stid + '/email-accountant', 'dan', { to: 'acc@example.com' })).status === 409, 'cannot email before they submit');
  let form = { route: 'checklist', first_names: 'Thomas', last_name: 'Smith', sex: 'male', dob: '1990-05-14', addr1: '1 High St', postcode: 'ST1 1AA', ni: 'AB123456C', other_job: 'no', pension: 'no', since_april: 'no', student_loan: 'no', declaration_name: 'Thomas Smith', agree: true };
  const bank = { bank_name: 'Thomas Smith', bank_sort: '12-34-56', bank_account: '12345678' };
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/submit', { ...form, agree: false })).status === 400, 'starter consent required');
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/submit', { ...form, declaration_name: 'Someone Else' })).status === 400, 'declaration name must match');
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/submit', { ...form, route: 'p45' })).status === 400, 'p45 route needs a file');
  ok((await pub('POST', '/api/bridge-starter/' + 'b'.repeat(48) + '/submit', form)).status === 404, 'unknown starter token');
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/submit', form)).status === 400, 'bank details are required on the starter form');
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/bank', { ...bank, agree: true })).status === 409, 'bank details cannot be sent before the starter details');
  form = { ...form, ...bank };
  r = await pub('POST', '/api/bridge-starter/' + stok + '/submit', form);
  ok(r.status === 200, 'starter checklist submitted ' + r.text.slice(0, 160));
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/submit', form)).status === 409, 'cannot submit twice');
  ok((await pub('POST', '/api/bridge-starter/' + stok + '/bank', { ...bank, agree: true })).status === 409, 'bank details already sent');
  ok(J(await pub('GET', '/api/bridge-starter/' + stok)).needs_bank === false, 'the worker page no longer asks for bank details');
  ok(J(await call('GET', '/api/bridge/starters?placement=' + pl.id, 'dan')).data[0].has_bank === true && !/12345678/.test((await call('GET', '/api/bridge/starters?placement=' + pl.id, 'dan')).text), 'Dan sees that bank details arrived, not the full number');
  const spdf2 = await call('GET', '/api/bridge/starters/' + stid + '/pdf', 'dan');
  ok(spdf2.status === 200 && spdf2.text.startsWith('%PDF'), 'starter checklist pdf for Dan');
  ok((await call('GET', '/api/bridge/starters/' + stid + '/p45', 'dan')).status === 404, 'no p45 on the checklist route');
  ok((await call('POST', '/api/bridge/starters/' + stid + '/email-accountant', 'dan', { to: 'bad' })).status === 400, 'accountant address checked');
  r = await call('POST', '/api/bridge/starters/' + stid + '/email-accountant', 'dan', {});
  ok(r.status === 400 && /Payroll/.test(r.text), 'with no accountant saved it says where to add one');
  await call('POST', '/api/settings', 'dan', { id: 'fin:l2h-payroll-email', value: 'acc@example.com', updated_by: 'Dan' });
  await call('POST', '/api/settings', 'dan', { id: 'fin:l2h-accountant-name', value: 'Sarah Jones', updated_by: 'Dan' });
  r = await call('POST', '/api/bridge/starters/' + stid + '/email-accountant', 'dan', {});
  ok(r.status === 200 && J(r).queued, 'the accountant email uses the saved Payroll details with no address asked for ' + r.text.slice(0, 120));
  const qd = J(await call('GET', '/api/outbox', 'dan')); const aq = (qd.pending || []).find(x => x.kind === 'bridge_mail' && /acc@example.com/.test(JSON.stringify(x)));
  ok(!!aq, 'it is waiting in Emails to review, addressed to the saved accountant');
  ok(J(await call('GET', '/api/bridge/starters?placement=' + pl.id, 'dan')).data[0].statement === 'A', 'statement A listed');
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/fee-invoice', 'dan', {})).status === 409, 'the fee is not invoiced before they join');
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/join', 'ella', {})).status === 403, 'ella cannot raise it');

  // nothing goes out on its own: every email waits in Emails to review
  r = await call('POST', '/api/bridge/documents/' + J(await call('GET', '/api/bridge/documents?placement=' + pl.id, 'dan')).data.find(d => d.kind === 'adf').id + '/send', 'dan', {});
  ok(r.status === 409, 'a signed document cannot be emailed again');
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/starter', 'dan', { worker_email: 'thomas@example.com', send: true });
  ok(r.status === 200 && J(r).queued === true && !J(r).sent, 'starter email is queued, not sent ' + r.text.slice(0, 160));
  r = await call('GET', '/api/outbox', 'dan');
  const ob = J(r).pending.find(o => o.kind === 'bridge_mail' && o.to === 'thomas@example.com');
  ok(ob && ob.to === 'thomas@example.com', 'it waits in Emails to review');
  r = await call('GET', '/api/outbox/' + ob.id, 'dan');
  ok(r.status === 200 && J(r).item.text.includes('/starter/?t=') && /starter details/i.test(J(r).item.subject), 'the review screen shows exactly what will go');
  ok((await call('POST', '/api/outbox/' + ob.id + '/send', 'dan', {})).status === 409, 'it cannot be sent without reviewing it');
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/starter', 'dan', { worker_email: 'thomas@example.com', send: true });
  ok(J(await call('GET', '/api/outbox', 'dan')).pending.filter(o => o.kind === 'bridge_mail' && o.to === 'thomas@example.com').length === 1, 'asking again replaces the waiting copy');
  r = await call('POST', '/api/bridge/invoices/' + J(await call('GET', '/api/bridge/invoices', 'dan')).data.find(i => i.kind !== 'credit_note' && i.status === 'draft').id + '/send', 'dan', { to: 'shaun@msf.test' });
  ok(r.status === 200 && J(r).queued === true, 'invoice email is queued ' + r.text.slice(0, 120));
  // joining the client payroll (build 81, more in test-build-81-server.mjs)
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/join', 'dan', { salary: 31200 })).status === 400, 'joining needs a date');
  await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: pl.id, week_start: '2026-12-14', std_hours: 37.5 });
  ok((await call('POST', '/api/bridge/placements/' + pl.id + '/join', 'dan', { join_date: '2026-12-09', salary: 31200, confirm: true, expected_fee: 6240 })).status === 409, 'blocked while there are hours after the join date');
  const t3 = J(await call('GET', '/api/bridge/timesheets', 'dan')).data.find(t => t.week_start === '2026-12-14');
  await call('DELETE', '/api/bridge/timesheets/' + t3.id, 'dan');
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/join', 'dan', { join_date: '2026-12-09', salary: 31200 });
  ok(r.status === 200 && J(r).preview && J(r).fee === 6240 && J(r).terms_days === 30 && J(r).guarantee_start === '2026-11-30', 'ADF: 20% of 31,200, usual 30 day terms, guarantee from the first day on site ' + r.text.slice(0, 300));
  r = await call('POST', '/api/bridge/placements/' + pl.id + '/join', 'dan', { join_date: '2026-12-09', salary: 31200, confirm: true, expected_fee: 6240 });
  ok(r.status === 200 && J(r).joined && J(r).closed.closed, 'joined, and closed because every week is invoiced ' + r.text.slice(0, 400));
  ok((await call('PUT', '/api/bridge/placements/' + pl.id, 'dan', { charge_value: 30 })).status === 409, 'a transferred placement cannot be edited');

  // accrued holiday
  {
    const done = J(await call('GET', '/api/bridge/placements', 'dan')).data.find(x => x.id === pl.id);
    ok(done.holiday && done.holiday.mode === 'accrued' && done.holiday.balance > 0, 'accrued is the default and a balance has built up ' + JSON.stringify(done.holiday));
    ok(parseFloat(done.holiday_payout_hours) === done.holiday.balance && parseFloat(done.holiday_payout_pay) > 0, 'moving to permanent records a payout of the untaken balance');
    r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Hol Test', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 37.5, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2027-01-04' });
    const hp = J(r).data;
    ok((await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: hp.id, week_start: '2027-01-04', std_hours: 30, hol_hours: 8 })).status === 400, 'holiday cannot be taken before it is accrued');
    await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: hp.id, week_start: '2027-01-04', std_hours: 37.5 });
    const w1 = J(await call('GET', '/api/bridge/timesheets', 'dan')).data.find(t => t.placement_id === hp.id);
    ok(parseFloat(w1.hol_accrued_hours) > 4 && parseFloat(w1.holiday_paid) === 0 && w1.hol_mode === 'accrued', 'a normal week accrues hours and pays no holiday');
    await call('POST', '/api/bridge/timesheets/' + w1.id + '/approve', 'dan', { approved_by: 'Shaun' });
    r = await call('POST', '/api/bridge/timesheets', 'dan', { placement_id: hp.id, week_start: '2027-01-11', std_hours: 33.5, hol_hours: 4 });
    ok(r.status === 200 && parseFloat(J(r).data.hol_taken_pay) === 64 && parseFloat(J(r).data.cash_pay) === 33.5 * 16 + 64, 'holiday taken is paid at the normal rate ' + r.text.slice(0, 200));
    ok(J(await call('GET', '/api/bridge/placements', 'dan')).data.find(x => x.id === hp.id).holiday.mode === 'accrued', 'balance shows on the placement');
    r = await call('POST', '/api/bridge/placements', 'dan', { candidate_name: 'Rolled Test', company: 'MSF', role: 'Polisher', pay_rate: 16, hours_per_week: 20, assignment_type: 'cover', charge_mode: 'on_cost_per_hour', charge_value: 3, start_date: '2027-01-04', holiday_mode: 'rolled' });
    ok(J(r).data.holiday_mode === 'rolled', 'rolled up can be chosen on purpose');
  }

  // settings
  ok((await call('PUT', '/api/bridge/settings', 'dan', { terms_days: 14 })).status === 200 && J(await call('GET', '/api/bridge/settings')).settings.terms_days === 14, 'settings saved');
  ok((await call('PUT', '/api/bridge/settings', 'dan', { terms_days: 'abc' })).status === 400, 'bad setting refused');

  if (/SyntaxError|ReferenceError|TypeError/.test(log)) { console.log(log.split('\n').filter(l => /Error/.test(l)).slice(0, 10).join('\n')); }
  console.log(`test-bridge-server: ${n} checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  console.error(log.split('\n').slice(-30).join('\n'));
  process.exitCode = 1;
} finally { srv.kill(); await pool.end(); }
