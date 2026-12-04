// Build 77.2: starter details for a Perm Bridge worker.
// Either a P45 upload, or the HMRC starter checklist (questions 1 to 13 and the declaration) filled in online.
// Pure: validation, the tax statement (A, B or C), the checklist PDF and the accountant email wording. Routes and storage are in server.js.
// No em dashes anywhere.
export const PLANS = ['Plan 1', 'Plan 2', 'Plan 4', 'Plan 5', 'Postgraduate loan'];
export const CONSENT = 'I confirm that the information I have given on this form is correct. I understand it will be passed to Live 2 Help Recruitment Ltd and its accountant so that I can be set up for pay.';
const MAX_FILE = 6 * 1024 * 1024;

const clean = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, n);
const yn = v => (v === true || v === 'yes' || v === 'Yes' ? 'yes' : v === false || v === 'no' || v === 'No' ? 'no' : '');
const isoOk = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; };
export const niClean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// National Insurance number: two letters, six digits, a letter A to D. Letters D F I Q U V are not used in the first two places, O is not used in the second.
export const niValid = s => /^(?![DFIQUV])[A-CEGHJ-PR-TW-Z](?![DFIQUVO])[A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/.test(niClean(s)) && !/^(BG|GB|KN|NK|NT|TN|ZZ)/.test(niClean(s));
export const niPretty = s => { const n = niClean(s); return n.length === 9 ? `${n.slice(0, 2)} ${n.slice(2, 4)} ${n.slice(4, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : n; };

// the file: a data URL for a photo or a PDF of the P45
export function fileFromDataUrl(u) {
  const m = String(u || '').match(/^data:([a-z0-9.+\/-]+);base64,([A-Za-z0-9+\/=\r\n]+)$/i);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_FILE) return null;
  const head = buf.subarray(0, 4);
  let type = '';
  if (head.toString('latin1') === '%PDF') type = 'application/pdf';
  else if (head[0] === 0xff && head[1] === 0xd8) type = 'image/jpeg';
  else if (head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG') type = 'image/png';
  if (!type) return null;
  return { buf, type, ext: type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpg' };
}

// A: first job this tax year. B: another job ended or benefits since 6 April. C: another job or a pension now.
export function statementOf(d) {
  if (d.other_job === 'yes' || d.pension === 'yes') return 'C';
  if (d.since_april === 'yes') return 'B';
  return 'A';
}
export const STATEMENT_TEXT = {
  A: 'Statement A: current personal allowance (this is the first job since 6 April)',
  B: 'Statement B: current personal allowance on a week 1 / month 1 basis',
  C: 'Statement C: tax code BR (has another job or receives a pension)',
};

// returns { errors, data } from what the worker typed. file is optional and checked separately.
export function cleanStarter(input, { hasFile } = {}) {
  const b = input || {}, errors = [];
  const d = {
    route: b.route === 'p45' ? 'p45' : 'checklist',
    last_name: clean(b.last_name, 60), first_names: clean(b.first_names, 80), sex: ['male', 'female'].includes(String(b.sex).toLowerCase()) ? String(b.sex).toLowerCase() : '',
    dob: clean(b.dob, 10), address: [b.addr1, b.addr2, b.addr3].map(x => clean(x, 80)).filter(Boolean), postcode: clean(b.postcode, 12).toUpperCase(), country: clean(b.country, 60) || 'United Kingdom',
    ni: niClean(b.ni), start_date: clean(b.start_date, 10),
    other_job: yn(b.other_job), pension: yn(b.pension), since_april: yn(b.since_april),
    student_loan: yn(b.student_loan), loan_q12: yn(b.loan_q12), plans: (Array.isArray(b.plans) ? b.plans : []).map(x => clean(x, 30)).filter(x => PLANS.includes(x)),
    declaration_name: clean(b.declaration_name, 120),
  };
  if (!d.last_name) errors.push('Enter your last name');
  if (!d.first_names) errors.push('Enter your first names in full, not initials');
  if (/^[A-Za-z]\.?(\s+[A-Za-z]\.?)*$/.test(d.first_names)) errors.push('Please give your first names in full, not initials');
  if (!d.sex) errors.push('Choose your sex as shown on your birth certificate or gender recognition certificate');
  if (!isoOk(d.dob)) errors.push('Enter your date of birth');
  else { const age = (Date.now() - new Date(d.dob + 'T00:00:00Z')) / 31557600000; if (age < 16 || age > 100) errors.push('Check your date of birth'); }
  if (d.address.length < 1 || !d.postcode) errors.push('Enter your home address and postcode');
  { const bk = cleanBank(b); Object.assign(d, bk.data); errors.push(...bk.errors); }
  if (d.ni && !niValid(d.ni)) errors.push('That National Insurance number does not look right. Leave it blank if you do not know it');
  if (d.route === 'p45') { if (!hasFile) errors.push('Choose a photo or PDF of your P45'); }
  else {
    if (!d.other_job) errors.push('Answer whether you have another job');
    if (!d.pension) errors.push('Answer whether you receive a State, workplace or private pension');
    if (d.other_job === 'no' && d.pension === 'no' && !d.since_april) errors.push('Answer whether you have received payments since 6 April from another job that ended, JSA, ESA or Incapacity Benefit');
  }
  if (!d.student_loan) errors.push('Answer whether you have a student or postgraduate loan');
  if (d.student_loan === 'yes') {
    if (!d.loan_q12) errors.push('Answer the question about your course or repayments');
    if (d.loan_q12 === 'no') {
      const main = d.plans.filter(x => x !== 'Postgraduate loan');
      if (!d.plans.length) errors.push('Choose your loan plan');
      if (main.length > 1) errors.push('Choose only one of Plan 1, 2, 4 or 5 (you can add Postgraduate loan as well)');
    } else d.plans = [];
  } else { d.loan_q12 = ''; d.plans = []; }
  if (!d.declaration_name) errors.push('Type your full name to sign the declaration');
  if (d.route === 'p45') { d.other_job = d.pension = d.since_april = ''; }
  d.statement = d.route === 'p45' ? '' : statementOf(d);
  return { errors, data: d };
}

export function fullName(d) { return `${d.first_names} ${d.last_name}`.trim(); }
export const sameName = (a, b) => String(a || '').toLowerCase().replace(/[^a-z]/g, '') === String(b || '').toLowerCase().replace(/[^a-z]/g, '');
const dmy = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };

// bank details: where the pay goes. Sort code is 6 digits, account number 8 (older accounts can be 6 or 7).
export const sortPretty = s => { const n = String(s || '').replace(/\D/g, ''); return n.length === 6 ? `${n.slice(0, 2)}-${n.slice(2, 4)}-${n.slice(4)}` : n; };
export function cleanBank(input) {
  const b = input || {}, errors = [];
  const d = { bank_name: clean(b.bank_name, 80), bank_sort: String(b.bank_sort || '').replace(/\D/g, ''), bank_account: String(b.bank_account || '').replace(/\D/g, '') };
  if (!d.bank_name) errors.push('Enter the name on your bank account');
  if (d.bank_sort.length !== 6) errors.push('Your sort code should be 6 digits, for example 12-34-56');
  if (d.bank_account.length < 6 || d.bank_account.length > 8) errors.push('Your account number should be 8 digits');
  return { errors, data: d };
}
export const hasBank = d => !!(d && d.bank_sort && d.bank_account);
export const bankLast4 = d => (hasBank(d) ? d.bank_account.slice(-4) : '');

// the facts the accountant needs, as plain rows
export function accountantRows({ placement: p, rec: d, plans }) {
  return [
    ['Name', fullName(d)], ['Date of birth', dmy(d.dob)], ['Sex', d.sex === 'male' ? 'Male' : 'Female'], ['Address', [...d.address, d.postcode, d.country].filter(Boolean).join(', ')],
    ['National Insurance number', d.ni ? niPretty(d.ni) : 'Not known'], ['Start date', dmy(d.start_date || p.start_date)], ['Role', `${p.role || ''} at ${p.company || ''}`],
    ['Hourly pay rate', p.pay_rate ? '£' + Number(p.pay_rate).toFixed(2) : ''], ['Basic hours a week', p.hours_per_week || ''],
    ['Pension', p.pension_on === 'Yes' ? 'Yes, in the pension scheme' : 'No'],
    d.route === 'p45' ? ['Tax details', 'P45 attached'] : ['Tax statement', STATEMENT_TEXT[d.statement]],
    ['Bank account', hasBank(d) ? `${d.bank_name}, sort code ${sortPretty(d.bank_sort)}, account number ${d.bank_account}` : 'Not received yet. We will send it as soon as we have it.'],
    ['Student loan', d.student_loan !== 'yes' ? 'No' : d.loan_q12 === 'yes' ? 'Yes, but no deduction needed (still studying, left this tax year, repaid, or paying by Direct Debit)' : d.plans.join(' and ')],
  ];
}

export function accountantEmail({ placement: p, rec: d, note, sender, accountantName }) {
  const name = fullName(d), rows = accountantRows({ placement: p, rec: d });
  const text = [
    `Hello${accountantName ? ' ' + String(accountantName).trim().split(/\s+/)[0] : ''},`, '',
    `Please set up ${name} on our payroll as a new starter. They are working as ${p.role || 'a temporary worker'} at ${p.company || 'our client'} from ${dmy(d.start_date || p.start_date)}.`, '',
    `${name} will be paid for the hours they complete, as confirmed on the weekly timesheets from the client, at £${Number(p.pay_rate || 0).toFixed(2)} an hour. Basic hours are ${p.hours_per_week || 37.5} a week and any overtime is paid on top. ${p.pay_frequency === 'monthly' ? 'They are paid monthly, on the last working day of the month, for the confirmed weeks ending in that month. Their figures will come with our monthly payroll.' : 'They are on a WEEKLY payroll, separate from our monthly payroll: each week (Monday to Sunday) is paid on the Friday after, and we will send you the figures and a pay file each week once the hours are confirmed.'} ${p.holiday_mode === 'rolled' ? 'Holiday is rolled up: ' + (p.holiday_pct || 12.07) + '% is added to each week and shown on the payslip.' : 'Holiday is accrued, not paid on top: it builds up as hours (' + (p.holiday_pct || 12.07) + '% of hours worked), is paid at the normal hourly rate for the hours they take, and any untaken balance is paid in their final pay when they leave or move to the client payroll. We will send the holiday hours taken, and any final payout, with the ' + (p.pay_frequency === 'monthly' ? 'monthly' : 'weekly') + ' figures.'}`, '',
    d.route === 'p45' ? 'Their P45 is attached. Their starter details are below.' : 'Their completed HMRC starter checklist is attached. The details are below.', '',
    ...rows.map(r => `${r[0]}: ${r[1]}`), '',
    ...(note ? [String(note).trim(), ''] : []),
    'Please let me know once they are live on payroll, or if you need anything else.', '', 'Kind regards,', sender || 'Daniel Brown', 'Managing Director, Live 2 Help Recruitment',
  ].join('\n');
  return { subject: `New starter for ${p.pay_frequency === 'monthly' ? 'monthly' : 'weekly'} payroll: ${name} (${p.company || ''})`, text };
}

// the starter checklist as a PDF, laid out in the same order as the HMRC form (questions 1 to 13 and the declaration)
export function buildPdf({ PDFDocument, logo, placement: p, rec: d, record }) {
  const NAVY = '#0B0B18', GOLD = '#C9A84C', GREY = '#4A4D5C';
  const pdf = new PDFDocument({ size: 'A4', margin: 54, bufferPages: true });
  const chunks = []; pdf.on('data', c => chunks.push(c));
  const done = new Promise(r => pdf.on('end', () => r(Buffer.concat(chunks))));
  pdf.rect(0, 0, 595.28, 92).fill('#000000');
  if (logo) { try { pdf.image(logo, 54, 8, { height: 76 }); } catch (e) { /* optional */ } }
  pdf.rect(0, 92, 595.28, 3).fill(GOLD);
  pdf.font('Helvetica-Bold').fontSize(9).fillColor(GOLD).text('LIVE 2 HELP RECRUITMENT LTD', 300, 42, { align: 'right', width: 241 });
  pdf.font('Helvetica-Bold').fontSize(20).fillColor(NAVY).text('Starter Checklist', 54, 118, { width: 487 });
  pdf.font('Helvetica').fontSize(11).fillColor('#9A7B22').text(`Completed online by ${fullName(d)} for ${p.company || ''}. Information as asked for on the HMRC starter checklist.`, 54, pdf.y + 2, { width: 487 });
  pdf.moveTo(54, pdf.y + 6).lineTo(541, pdf.y + 6).strokeColor(GOLD).lineWidth(1.5).stroke(); pdf.moveDown(1);
  const room = n => { if (pdf.y + n > 770) pdf.addPage(); };
  const sec = t => { pdf.x = 54; room(60); pdf.moveDown(0.6); pdf.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text(t, 54, pdf.y, { width: 487 }); pdf.moveTo(54, pdf.y + 1).lineTo(541, pdf.y + 1).strokeColor(GOLD).lineWidth(0.8).stroke(); pdf.moveDown(0.5); };
  const line = (k, v) => { pdf.x = 54; pdf.font('Helvetica-Bold').fontSize(9.5); const h = Math.max(pdf.heightOfString(String(v), { width: 300 }), pdf.heightOfString(String(k), { width: 170 }), 13) + 8; room(h + 4); const y = pdf.y; pdf.rect(54, y, 487, h).strokeColor('#E3E1DA').lineWidth(0.5).stroke(); pdf.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(k, 60, y + 4, { width: 170 }); pdf.font('Helvetica').fontSize(9.5).fillColor(GREY).text(String(v), 235, y + 4, { width: 300 }); pdf.y = y + h; };
  sec('Employee personal details');
  line('1  Last name', d.last_name); line('2  First names', d.first_names); line('3  Sex', d.sex === 'male' ? 'Male' : 'Female'); line('4  Date of birth', dmy(d.dob));
  line('5  Home address', [...d.address, d.postcode, d.country].filter(Boolean).join('\n')); line('6  National Insurance number', d.ni ? niPretty(d.ni) : 'Not known'); line('7  Employment start date', dmy(d.start_date || p.start_date));
  if (hasBank(d)) { sec('Payment details'); line('Name on account', d.bank_name); line('Sort code', sortPretty(d.bank_sort)); line('Account number', d.bank_account); }
  if (d.route === 'p45') { sec('Tax details'); line('P45', 'The employee has uploaded their P45. It is sent with this form.'); }
  else {
    sec('Employee statement');
    line('8  Another job?', d.other_job === 'yes' ? 'Yes' : 'No'); line('9  State, workplace or private pension?', d.pension === 'yes' ? 'Yes' : 'No');
    if (d.other_job !== 'yes' && d.pension !== 'yes') line('10  Payments since 6 April from a job that ended, JSA, ESA or Incapacity Benefit?', d.since_april === 'yes' ? 'Yes' : 'No');
    line('Statement', STATEMENT_TEXT[d.statement]);
  }
  sec('Student loans');
  line('11  Student or postgraduate loan?', d.student_loan === 'yes' ? 'Yes' : 'No');
  if (d.student_loan === 'yes') { line('12  Still studying, left this tax year, repaid, or paying by Direct Debit?', d.loan_q12 === 'yes' ? 'Yes (no deduction to start)' : 'No'); if (d.loan_q12 === 'no') line('13  Loan plan', d.plans.join(' and ')); }
  sec('Declaration');
  pdf.font('Helvetica').fontSize(10).fillColor(GREY).text('I confirm that the information I have given on this form is correct.', 54, pdf.y, { width: 487 }); pdf.moveDown(0.6);
  line('Full name', String(d.declaration_name || '').toUpperCase()); line('Date', dmy(record && record.submitted_at));
  if (record && record.submitted_at) { room(30); pdf.x = 54; pdf.moveDown(0.3); pdf.font('Helvetica').fontSize(8).fillColor('#6B6F80').text(`Completed online ${String(record.submitted_at).replace('T', ' ').slice(0, 16)} UTC from IP ${record.ip || 'not recorded'}. Consent: ${CONSENT}`, { width: 487 }); }
  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) { pdf.switchToPage(i); pdf.page.margins.bottom = 0; pdf.font('Helvetica').fontSize(8).fillColor('#9AA0AE').text(`Live 2 Help Recruitment Ltd  |  Starter checklist, ${fullName(d)}  |  Page ${i + 1} of ${range.count}`, 54, 800, { width: 487, align: 'center' }); }
  pdf.end();
  return done;
}
