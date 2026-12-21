// Build 95: online self-certification of sickness for Perm Bridge workers. Pure functions only (no database, no email),
// tested in scripts/test-selfcert.mjs.
// - A worker who is off sick for 7 calendar days or less can sign their own sickness certificate. After 7 days a fit note
//   from their doctor is needed instead (ssp.js raises "Fit note needed").
// - Daniel Brown sends the form from a Perm Bridge week that has sick days ticked. The email waits in Emails to review.
// - The worker fills it in on their phone (sign/selfcert/ on the careers site). The questions follow HMRC's SC2.
// - The link lasts 14 days and can be used once. The answers are kept with a locked PDF, for any pay dispute later.
// - The record stays internal: it never goes to the client (Daniel Brown, 21 Dec 2026).
import crypto from 'crypto';
import * as ssp from './ssp.js';

export const FORM_VERSION = '1.0';
export const EXPIRY_DAYS = 14;
export const MAX_DAYS = ssp.SELF_CERT_DAYS; // 7

export const REASONS = [
  ['cold_flu', 'Cold, flu or a virus'],
  ['stomach', 'Stomach upset, sickness or diarrhoea'],
  ['injury', 'Injury, sprain or strain'],
  ['other', 'Something else'],
];
export const DECLARATION = 'I declare that I was unfit for work because of the sickness described on this form, on the dates shown, and that the information I have given is true and complete. I understand that giving false information to obtain sick pay may lead to disciplinary action and to the sick pay being recovered from me.';
// every question as the worker sees it. The form fingerprint is taken from this, so a change to the wording is a new version.
export const QUESTIONS = [
  'First day of sickness',
  'Last day of sickness, or still off sick',
  'The days you would normally have worked',
  'What was wrong with you, in your own words',
  'Which of these best describes it',
  'Was it caused by an accident or injury at work? If yes, what happened',
  'Did you see a doctor or other healthcare professional?',
  'Who did you tell you were sick, and when (date and time)',
  DECLARATION,
  'Your full name (typed as your signature)',
];
export const formHash = () => crypto.createHash('sha256').update(JSON.stringify({ v: FORM_VERSION, q: QUESTIONS, r: REASONS })).digest('hex');
export const dataHash = answers => crypto.createHash('sha256').update(JSON.stringify(answers || {})).digest('hex');

const isISO = ssp.isISO;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const between = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
export const calendarDays = (a, b) => between(a, b) + 1;
const clean = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, n);
export const ukLong = iso => (isISO(iso) ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', '') : '');
export const ukShort = ssp.ukShort;
export const londonStamp = iso => {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/London' }).replace(',', ' at');
};

/* ---------- the spell a week's sick days belong to ---------- */
// two sick days are one spell when every day between them is a day they do not normally work (a weekend, say). The spell can
// run across weeks, so every week of the worker is looked at.
export function spellsOf(p, timesheets) {
  const q = ssp.qualDays(p);
  const mine = (timesheets || []).filter(t => t.placement_id === p.id);
  const all = ssp.parseDates(mine.flatMap(t => ssp.parseDates(t.sick_dates)));
  const spells = [];
  all.forEach(d => {
    const last = spells[spells.length - 1];
    if (last) {
      let joined = true;
      for (let x = addDays(last.end, 1); x < d; x = addDays(x, 1)) if (q.includes(ssp.isoDow(x))) { joined = false; break; }
      if (joined) { last.end = d; last.days.push(d); return; }
    }
    spells.push({ start: d, end: d, days: [d] });
  });
  return spells.map(s => ({ ...s, length: calendarDays(s.start, s.end), timesheet_ids: mine.filter(t => ssp.parseDates(t.sick_dates).some(d => s.days.includes(d))).map(t => t.id) }));
}
// the spell (or spells, when a week holds two) of one week. The first is the one the form is for.
export function spellsForWeek(p, timesheets, timesheetId) {
  const t = (timesheets || []).find(x => x.id === timesheetId);
  if (!t) return [];
  const ds = ssp.parseDates(t.sick_dates);
  return spellsOf(p, timesheets).filter(s => s.days.some(d => ds.includes(d)));
}

/* ---------- the record and its state ---------- */
export function expiresFrom(iso) { const d = new Date(iso || Date.now()); d.setUTCDate(d.getUTCDate() + EXPIRY_DAYS); return d.toISOString(); }
// draft: made, its email waiting in Emails to review. sent: emailed. opened: the worker opened the link. completed. expired. cancelled.
export function stateOf(row, nowIso) {
  if (!row) return 'none';
  if (row.status === 'cancelled') return 'cancelled';
  if (row.submitted_at || row.status === 'completed') return 'completed';
  const now = nowIso || new Date().toISOString();
  if (row.expires_at && now > row.expires_at) return 'expired';
  if (row.status === 'draft' && !row.sent_at) return 'draft';
  return row.opened_at ? 'opened' : 'sent';
}
export const STATE_LABELS = { none: 'Not sent', draft: 'Waiting for you to review', sent: 'Sent', opened: 'Opened', completed: 'Completed', expired: 'Expired', cancelled: 'Cancelled' };
export const isLive = (row, nowIso) => ['draft', 'sent', 'opened'].includes(stateOf(row, nowIso));

// the newest record for a spell (cancelled and expired ones are kept for the history)
export function certForSpell(certs, placementId, spellStart) {
  return (certs || []).filter(c => c.placement_id === placementId && c.spell_start === spellStart).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
}

// what the Timesheets screen shows for one week
//   can_send: the button shows. reason: why it does not.
export function weekInfo(p, timesheets, timesheetId, certs, nowIso) {
  const t = (timesheets || []).find(x => x.id === timesheetId);
  const out = { timesheet_id: timesheetId, has_sick: false, can_send: false, reason: '', spell: null, cert: null, state: 'none' };
  if (!t || !ssp.parseDates(t.sick_dates).length) { out.reason = 'There are no sick days on this week.'; return out; }
  out.has_sick = true;
  const sp = spellsForWeek(p, timesheets, timesheetId)[0];
  out.spell = { start: sp.start, end: sp.end, days: sp.days, length: sp.length, timesheet_ids: sp.timesheet_ids };
  const c = certForSpell(certs, p.id, sp.start);
  out.cert = c; out.state = stateOf(c, nowIso);
  const weeks = (timesheets || []).filter(x => sp.timesheet_ids.includes(x.id));
  if (sp.length > MAX_DAYS) out.reason = `Off sick for ${sp.length} days in a row, so a fit note from their doctor is needed instead.`;
  else if (out.state === 'completed') out.reason = 'The form has been completed.';
  else if (isLive(c, nowIso)) out.reason = 'A form has already been prepared or sent for this spell.';
  else if (weeks.some(x => x.sick_evidence === 'fit_note')) out.reason = 'A fit note is already recorded for this spell.';
  else if (weeks.some(x => x.sick_evidence === 'self_cert')) out.reason = 'This sickness is already recorded as self-certified.';
  else if (p.status !== 'active' && p.status !== 'transferred') out.reason = 'This bridge has ended.';
  out.can_send = !out.reason;
  return out;
}

/* ---------- the worker's answers ---------- */
// ctx: { spell, today, qual } with spell { start, end }. Returns { errors, data }.
export function cleanAnswers(body, ctx) {
  const b = body || {}, errors = [], today = ctx.today;
  const first = clean(b.first_day, 10), stillOff = b.still_off === true || b.still_off === 'yes';
  const last = stillOff ? '' : clean(b.last_day, 10);
  if (!isISO(first)) errors.push('Enter the first day you were sick.');
  else if (first > today) errors.push('The first day of sickness cannot be in the future.');
  if (!stillOff && !isISO(last)) errors.push('Enter the last day you were sick, or tick that you are still off sick.');
  if (isISO(first) && isISO(last) && last < first) errors.push('The last day of sickness is before the first day.');
  if (isISO(last) && last > today) errors.push('The last day of sickness cannot be in the future. If you are still off, tick that you are still off sick.');
  const toDay = stillOff ? today : last;
  const len = isISO(first) && isISO(toDay) && toDay >= first ? calendarDays(first, toDay) : 0;
  if (len > MAX_DAYS) errors.push(`That is ${len} days off sick. You can only self-certify up to ${MAX_DAYS} days in a row. After that we need a fit note from your doctor, please ask your GP for one and call us on 01902 945444.`);
  const days = [...new Set((Array.isArray(b.usual_days) ? b.usual_days : String(b.usual_days || '').split(/[^0-9]+/)).map(Number).filter(n => n >= 1 && n <= 7))].sort((a, c) => a - c);
  if (!days.length) errors.push('Tick the days you would normally have worked.');
  const description = clean(b.description, 1000);
  if (description.length < 3) errors.push('Tell us briefly what was wrong.');
  const reason = REASONS.some(r => r[0] === b.reason) ? b.reason : '';
  if (!reason) errors.push('Choose what best describes your sickness.');
  const accident = b.work_accident === 'yes' ? 'yes' : b.work_accident === 'no' ? 'no' : '';
  if (!accident) errors.push('Tell us if it was caused by an accident or injury at work.');
  const accidentDetails = accident === 'yes' ? clean(b.accident_details, 1000) : '';
  if (accident === 'yes' && accidentDetails.length < 3) errors.push('Tell us what happened at work.');
  const doctor = b.saw_doctor === 'yes' ? 'yes' : b.saw_doctor === 'no' ? 'no' : '';
  if (!doctor) errors.push('Tell us if you saw a doctor or other healthcare professional.');
  const toldName = clean(b.told_name, 120);
  if (toldName.length < 2) errors.push('Tell us who you told that you were sick.');
  const toldDate = clean(b.told_date, 10), toldTime = clean(b.told_time, 5);
  if (!isISO(toldDate)) errors.push('Enter the date you told them.');
  else if (toldDate > today) errors.push('The date you told them cannot be in the future.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(toldTime)) errors.push('Enter the time you told them, for example 07:30.');
  if (b.declare !== true) errors.push('Please tick the declaration.');
  const signature = clean(b.signature, 120);
  if (signature.replace(/[^A-Za-z]/g, '').length < 2) errors.push('Type your full name as your signature.');
  const data = { first_day: first, last_day: last, still_off: stillOff, calendar_days: len, usual_days: days, description, reason, work_accident: accident, accident_details: accidentDetails,
    saw_doctor: doctor, told_name: toldName, told_date: toldDate, told_time: toldTime, declared: b.declare === true, declaration: DECLARATION, signature };
  return { errors, data };
}
// do the worker's dates match the sick days on the timesheets? Pay never changes on its own; Daniel Brown checks.
export function datesDiffer(answers, spell) {
  if (!answers || !spell) return false;
  if (answers.first_day !== spell.start) return true;
  if (!answers.still_off && answers.last_day !== spell.end) return true;
  return false;
}
export function differText(answers, spell) {
  const theirs = `${ukShort(answers.first_day)} to ${answers.still_off ? 'still off' : ukShort(answers.last_day)}`;
  const ours = `${ukShort(spell.start)} to ${ukShort(spell.end)}`;
  return `They said ${theirs}. The timesheet has ${ours}.`;
}

/* ---------- emails ---------- */
const sickList = days => days.map(ukShort).join(', ');
export function requestEmail({ name, company, spell, link, expires, sender, reminder }) {
  const first = String(name || '').split(/\s+/)[0] || 'there';
  const subject = reminder ? `Reminder: your self-certification form - ${company || 'Live 2 Help'}` : `Your self-certification form - ${company || 'Live 2 Help'}`;
  const text = `Hi ${first},\n\n${reminder ? 'A quick reminder: we have not had your self-certification form yet.' : 'We are sorry you have been unwell.'} We have you down as off sick on ${sickList(spell.days)}.\n\n` +
    `For up to ${MAX_DAYS} days off sick you can sign your own sickness certificate (a self-certificate) instead of getting a fit note from a doctor. Please fill it in here. It takes about two minutes and works on your phone:\n\n${link}\n\n` +
    `The link works until ${ukLong(String(expires || '').slice(0, 10))} and can only be used once. We keep the form with your pay records as the record of your sickness and your Statutory Sick Pay.\n\n` +
    `If you are off for more than ${MAX_DAYS} days in a row, you will need a fit note from your GP instead. If anything on the form is not right, call us on 01902 945444.\n\n` +
    `Kind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment`;
  return { subject, text };
}
export function copyEmail({ name, answers, submittedAt, sender }) {
  const first = String(name || '').split(/\s+/)[0] || 'there';
  return {
    subject: 'Your self-certification form - your copy',
    text: `Hi ${first},\n\nThank you for completing your self-certification form on ${londonStamp(submittedAt)}. Your copy is attached.\n\n` +
      `Off sick from ${ukLong(answers.first_day)}${answers.still_off ? ' (still off when you filled it in)' : ' to ' + ukLong(answers.last_day)}.\n\n` +
      `${answers.still_off ? `If you are still off after ${MAX_DAYS} days in a row, please get a fit note from your GP and send it to us. ` : ''}Please keep this email. If anything on it is wrong, reply or call us on 01902 945444.\n\n` +
      `Kind regards,\n${sender}\nManaging Director, Live 2 Help Recruitment`,
  };
}
// the internal alert to Daniel Brown when a form comes in
export function danAlert({ placement: p, answers, differ, differTxt }) {
  const lines = [`${p.candidate_name || 'A worker'} has completed their self-certification form for ${p.company || ''}.`, '',
    `Off sick: ${ukLong(answers.first_day)}${answers.still_off ? ', still off' : ' to ' + ukLong(answers.last_day)} (${answers.calendar_days} day${answers.calendar_days === 1 ? '' : 's'})`,
    `Reason: ${(REASONS.find(r => r[0] === answers.reason) || [, ''])[1]}`];
  if (answers.work_accident === 'yes') lines.push('', `Accident or injury at work: YES. What happened: ${answers.accident_details}`, 'Check whether it needs reporting to the client and recording in the accident book (and RIDDOR if it is serious).');
  if (differ) lines.push('', `The dates do not match the timesheet. ${differTxt} Pay has not been changed. Check it in Perm Bridge, Timesheets.`);
  if (answers.still_off) lines.push('', `They are still off. If it runs past ${MAX_DAYS} days in a row, a fit note is needed.`);
  lines.push('', 'The form and its PDF are on the week in Perm Bridge, Timesheets. A copy for the worker is waiting in Emails to review.');
  return { subject: `Self-certification received: ${p.candidate_name || ''}${answers.work_accident === 'yes' ? ' (accident at work)' : ''}`, text: lines.join('\n') };
}

/* ---------- Needs attention ---------- */
export function selfCertAlerts({ placements, certs }) {
  const out = [];
  (certs || []).filter(c => c.submitted_at && c.dates_differ === 'yes' && !c.differ_checked_at).forEach(c => {
    const p = (placements || []).find(x => x.id === c.placement_id) || {};
    out.push({ id: `pb-selfcert-dates:${c.id}`, sig: c.submitted_at, level: 'high', kind: 'selfcert_dates', placement_id: c.placement_id,
      title: `Self-cert dates differ for ${p.candidate_name || 'a worker'}`, detail: `${c.differ_text || ''} Pay has not been changed. Check the sick days on the week (Perm Bridge, Timesheets), then press Dates checked on the form.` });
  });
  (certs || []).filter(c => c.submitted_at && c.work_accident === 'yes' && !c.accident_checked_at).forEach(c => {
    const p = (placements || []).find(x => x.id === c.placement_id) || {};
    out.push({ id: `pb-selfcert-accident:${c.id}`, sig: c.submitted_at, level: 'high', kind: 'selfcert_accident', placement_id: c.placement_id,
      title: `Accident at work reported by ${p.candidate_name || 'a worker'}`, detail: 'Their self-certification says the sickness was caused by an accident or injury at work. Check it with the client and the accident book, then press Accident checked on the form.' });
  });
  return out;
}

/* ---------- the locked PDF ---------- */
export function buildPdf({ PDFDocument, logo, placement: p, cert, answers: a }) {
  const NAVY = '#0B0B18', GOLD = '#C9A84C', GREY = '#4A4D5C';
  const pdf = new PDFDocument({ size: 'A4', margin: 54, bufferPages: true, info: { Title: `Self-certificate ${p.candidate_name || ''}`, Author: 'Live 2 Help Recruitment Ltd' } });
  const chunks = []; pdf.on('data', c => chunks.push(c));
  const done = new Promise(r => pdf.on('end', () => r(Buffer.concat(chunks))));
  pdf.rect(0, 0, 595.28, 92).fill('#000000');
  if (logo) { try { pdf.image(logo, 54, 8, { height: 76 }); } catch (e) { /* optional */ } }
  pdf.rect(0, 92, 595.28, 3).fill(GOLD);
  pdf.font('Helvetica-Bold').fontSize(9).fillColor(GOLD).text('LIVE 2 HELP RECRUITMENT LTD', 300, 42, { align: 'right', width: 241 });
  pdf.font('Helvetica-Bold').fontSize(20).fillColor(NAVY).text('Employee\'s Statement of Sickness', 54, 118, { width: 487 });
  pdf.font('Helvetica').fontSize(11).fillColor('#9A7B22').text(`Self-certificate completed online by ${p.candidate_name || ''}, ${p.role || ''} at ${p.company || ''}. Questions as on HMRC form SC2.`, 54, pdf.y + 2, { width: 487 });
  pdf.moveTo(54, pdf.y + 6).lineTo(541, pdf.y + 6).strokeColor(GOLD).lineWidth(1.5).stroke(); pdf.moveDown(1);
  const room = n => { if (pdf.y + n > 770) pdf.addPage(); };
  const sec = t => { pdf.x = 54; room(60); pdf.moveDown(0.6); pdf.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text(t, 54, pdf.y, { width: 487 }); pdf.moveTo(54, pdf.y + 1).lineTo(541, pdf.y + 1).strokeColor(GOLD).lineWidth(0.8).stroke(); pdf.moveDown(0.5); };
  const line = (k, v) => { v = String(v == null || v === '' ? '-' : v); pdf.x = 54; pdf.font('Helvetica-Bold').fontSize(9.5); const h = Math.max(pdf.heightOfString(v, { width: 300 }), pdf.heightOfString(String(k), { width: 170 }), 13) + 8; room(h + 4); const y = pdf.y; pdf.rect(54, y, 487, h).strokeColor('#E3E1DA').lineWidth(0.5).stroke(); pdf.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(k, 60, y + 4, { width: 170 }); pdf.font('Helvetica').fontSize(9.5).fillColor(GREY).text(v, 235, y + 4, { width: 300 }); pdf.y = y + h; };
  sec('Employee');
  line('Name', p.candidate_name); line('Job', p.role); line('Working at', p.company); line('Employer', 'Live 2 Help Recruitment Ltd');
  sec('Sickness');
  line('First day of sickness', ukLong(a.first_day));
  line('Last day of sickness', a.still_off ? 'Still off sick when the form was completed' : ukLong(a.last_day));
  line('Calendar days', String(a.calendar_days));
  line('Days normally worked', a.usual_days.map(n => ssp.DAY_NAMES[n]).join(', '));
  line('What was wrong', a.description);
  line('Best described as', (REASONS.find(r => r[0] === a.reason) || [, ''])[1]);
  line('Caused by an accident or injury at work?', a.work_accident === 'yes' ? 'Yes' : 'No');
  if (a.work_accident === 'yes') line('What happened', a.accident_details);
  line('Saw a doctor or healthcare professional?', a.saw_doctor === 'yes' ? 'Yes' : 'No');
  line('Told', `${a.told_name} on ${ukLong(a.told_date)} at ${a.told_time}`);
  sec('On our records');
  line('Sick days on the timesheet', (cert.spell_days ? String(cert.spell_days).split(',') : []).map(ukShort).join(', '));
  if (cert.dates_differ === 'yes') line('Note', 'The dates given on this form differ from the timesheet. ' + (cert.differ_text || ''));
  sec('Declaration');
  pdf.font('Helvetica').fontSize(10).fillColor(GREY).text(DECLARATION, 54, pdf.y, { width: 487 }); pdf.moveDown(0.6);
  line('Declaration ticked', a.declared ? 'Yes' : 'No');
  line('Signed (typed name)', a.signature);
  line('Signed on', londonStamp(cert.submitted_at));
  pdf.x = 54; if (pdf.y + 46 > 785) pdf.addPage(); else pdf.y += 6;
  pdf.font('Helvetica').fontSize(8).fillColor('#6B6F80').text(`Completed online ${String(cert.submitted_at).replace('T', ' ').slice(0, 19)} UTC from IP ${cert.ip || 'not recorded'}, device: ${String(cert.user_agent || 'not recorded').slice(0, 160)}. Form version ${cert.form_version}, form fingerprint ${String(cert.form_hash || '').slice(0, 16)}, answers fingerprint ${String(cert.data_hash || '').slice(0, 16)}. Record ${cert.id}.`, { width: 487 });
  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) { pdf.switchToPage(i); pdf.page.margins.bottom = 0; pdf.font('Helvetica').fontSize(8).fillColor('#9AA0AE').text(`Live 2 Help Recruitment Ltd  |  Self-certificate, ${p.candidate_name || ''}  |  Internal record, not shared with the client  |  Page ${i + 1} of ${range.count}`, 54, 800, { width: 487, align: 'center' }); }
  pdf.end();
  return done;
}
