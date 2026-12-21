// Build 95: the self-certification rules (selfcert.js). node scripts/test-selfcert.mjs
import assert from 'assert';
import PDFDocument from 'pdfkit';
import * as sc from '../selfcert.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const p = { id: 'p1', candidate_name: 'Thomas Polisher', company: 'MSF', role: 'Polisher', status: 'active', qual_days: '1,2,3,4,5', worker_email: 't@w.test' };
const ts = [
  { id: 'a', placement_id: 'p1', week_start: '2026-12-14', sick_dates: '2026-12-18' },              // Fri
  { id: 'b', placement_id: 'p1', week_start: '2026-12-21', sick_dates: '2026-12-21,2026-12-22' },   // Mon, Tue: one spell with Friday over the weekend
  { id: 'c', placement_id: 'p1', week_start: '2027-01-04', sick_dates: '2027-01-06' },              // a separate spell
  { id: 'd', placement_id: 'p1', week_start: '2027-01-11', sick_dates: '' },
];
// spells across weeks
const sp = sc.spellsOf(p, ts);
ok(sp.length === 2, 'two spells ' + JSON.stringify(sp));
ok(sp[0].start === '2026-12-18' && sp[0].end === '2026-12-22' && sp[0].length === 5 && sp[0].timesheet_ids.join() === 'a,b', 'Friday to Tuesday is one spell of 5 calendar days across two weeks');
ok(sc.spellsForWeek(p, ts, 'b')[0].start === '2026-12-18', 'week b belongs to the spell from Friday');
ok(sc.spellsForWeek(p, ts, 'd').length === 0, 'no spell on a week without sick days');
// week info
let w = sc.weekInfo(p, ts, 'b', [], '2026-12-23T09:00:00Z');
ok(w.can_send && w.state === 'none' && w.spell.days.length === 3, 'can send for a short spell');
ok(!sc.weekInfo(p, ts, 'd', []).can_send, 'not on a week without sick days');
const long = [{ id: 'x', placement_id: 'p1', week_start: '2026-12-21', sick_dates: '2026-12-21,2026-12-22,2026-12-23,2026-12-24,2026-12-25' }, { id: 'y', placement_id: 'p1', week_start: '2026-12-28', sick_dates: '2026-12-28,2026-12-29' }];
w = sc.weekInfo(p, long, 'y', []);
ok(!w.can_send && /9 days in a row, so a fit note/.test(w.reason), 'over 7 days needs a fit note ' + w.reason);
ok(sc.weekInfo(p, [{ ...ts[1], sick_evidence: 'fit_note' }], 'b', []).reason.includes('fit note is already'), 'fit note recorded');
ok(sc.weekInfo(p, [{ ...ts[1], sick_evidence: 'self_cert' }], 'b', []).reason.includes('already recorded as self-certified'), 'already self-certified');
ok(!sc.weekInfo({ ...p, status: 'ended' }, ts, 'b', []).can_send, 'ended bridge');
// states
const base = { id: 'sc1', placement_id: 'p1', spell_start: '2026-12-18', created_at: '2026-12-23T09:00:00Z', expires_at: '2027-01-06T09:00:00Z', status: 'draft' };
ok(sc.stateOf(base, '2026-12-23T10:00:00Z') === 'draft', 'draft');
ok(sc.stateOf({ ...base, status: 'sent', sent_at: 'x' }, '2026-12-24T10:00:00Z') === 'sent', 'sent');
ok(sc.stateOf({ ...base, status: 'sent', sent_at: 'x', opened_at: 'y' }, '2026-12-24T10:00:00Z') === 'opened', 'opened');
ok(sc.stateOf({ ...base, status: 'sent', sent_at: 'x' }, '2027-01-06T09:00:01Z') === 'expired', 'expired after 14 days');
ok(sc.stateOf({ ...base, status: 'completed', submitted_at: 'z' }, '2027-02-01T00:00:00Z') === 'completed', 'completed never expires');
ok(sc.stateOf({ ...base, status: 'cancelled' }) === 'cancelled', 'cancelled');
ok(sc.expiresFrom('2026-12-21T09:00:00.000Z') === '2027-01-04T09:00:00.000Z', '14 days');
w = sc.weekInfo(p, ts, 'b', [{ ...base, status: 'sent', sent_at: 'x' }], '2026-12-24T00:00:00Z');
ok(!w.can_send && w.state === 'sent' && w.cert.id === 'sc1', 'live form blocks a second');
w = sc.weekInfo(p, ts, 'b', [{ ...base, status: 'sent', sent_at: 'x' }], '2027-01-07T00:00:00Z');
ok(w.can_send && w.state === 'expired', 'expired form can be replaced');
w = sc.weekInfo(p, ts, 'b', [{ ...base, status: 'cancelled' }, { ...base, id: 'sc0', created_at: '2026-12-22T00:00:00Z', status: 'sent', sent_at: 'x' }], '2026-12-24T00:00:00Z');
ok(w.cert.id === 'sc1' && w.can_send, 'newest record wins (cancelled), so a new one can be sent');
// answers
const good = { first_day: '2026-12-18', last_day: '2026-12-22', usual_days: [1, 2, 3, 4, 5], description: 'Flu and a temperature', reason: 'cold_flu', work_accident: 'no', saw_doctor: 'no', told_name: 'Daniel Brown', told_date: '2026-12-18', told_time: '07:15', declare: true, signature: 'Thomas Polisher' };
let r = sc.cleanAnswers(good, { today: '2026-12-23' });
ok(!r.errors.length && r.data.calendar_days === 5 && r.data.declaration === sc.DECLARATION, 'good answers ' + r.errors);
ok(!sc.datesDiffer(r.data, sp[0]), 'dates match');
r = sc.cleanAnswers({ ...good, last_day: '2026-12-23' }, { today: '2026-12-23' });
ok(sc.datesDiffer(r.data, sp[0]) && /They said Fri 18 Dec to Wed 23 Dec\. The timesheet has Fri 18 Dec to Tue 22 Dec/.test(sc.differText(r.data, sp[0])), 'dates differ text ' + sc.differText(r.data, sp[0]));
r = sc.cleanAnswers({ ...good, last_day: '', still_off: true }, { today: '2026-12-23' });
ok(!r.errors.length && r.data.still_off && r.data.calendar_days === 6 && !sc.datesDiffer(r.data, sp[0]), 'still off, counted to today');
r = sc.cleanAnswers({ ...good, last_day: '', still_off: true }, { today: '2026-12-26' });
ok(r.errors.some(e => /9 days off sick.*fit note/.test(e)), 'still off past 7 days is refused ' + r.errors);
ok(sc.cleanAnswers({ ...good, last_day: '2026-12-25' }, { today: '2026-12-26' }).errors.some(e => /8 days/.test(e)), '8 calendar days refused');
ok(sc.cleanAnswers({ ...good, last_day: '2026-12-24' }, { today: '2026-12-26' }).errors.length === 0, '7 calendar days allowed');
ok(sc.cleanAnswers({ ...good, first_day: '2026-12-30' }, { today: '2026-12-23' }).errors.some(e => /future/.test(e)), 'future first day');
ok(sc.cleanAnswers({ ...good, last_day: '2026-12-17' }, { today: '2026-12-23' }).errors.some(e => /before the first/.test(e)), 'last before first');
ok(sc.cleanAnswers({ ...good, work_accident: 'yes' }, { today: '2026-12-23' }).errors.some(e => /what happened at work/.test(e)), 'accident needs details');
ok(sc.cleanAnswers({ ...good, declare: false }, { today: '2026-12-23' }).errors.some(e => /declaration/.test(e)), 'declaration needed');
ok(sc.cleanAnswers({ ...good, told_time: '7am' }, { today: '2026-12-23' }).errors.some(e => /time you told/.test(e)), 'time format');
ok(sc.cleanAnswers({ ...good, reason: 'hangover' }, { today: '2026-12-23' }).errors.some(e => /best describes/.test(e)), 'reason from the list');
ok(sc.cleanAnswers({ ...good, usual_days: [] }, { today: '2026-12-23' }).errors.some(e => /normally have worked/.test(e)), 'usual days needed');
ok(sc.cleanAnswers({}, { today: '2026-12-23' }).errors.length >= 9, 'empty refused');
ok(sc.cleanAnswers({ ...good, description: 'x'.repeat(5000) }, { today: '2026-12-23' }).data.description.length === 1000, 'long text cut');
// fingerprints
ok(sc.formHash() === sc.formHash() && sc.formHash().length === 64, 'form fingerprint stable');
ok(sc.dataHash({ a: 1 }) !== sc.dataHash({ a: 2 }), 'answers fingerprint');
// emails
const em = sc.requestEmail({ name: 'Thomas Polisher', company: 'MSF', spell: { days: ['2026-12-18', '2026-12-21'] }, link: 'https://x/selfcert/?t=abc', expires: '2027-01-06T09:00:00Z', sender: 'Daniel Brown' });
ok(/^Hi Thomas,/.test(em.text) && /Fri 18 Dec, Mon 21 Dec/.test(em.text) && /works until Wednesday 6 January 2027/.test(em.text) && /https:\/\/x\/selfcert\/\?t=abc/.test(em.text) && /fit note from your GP/.test(em.text), 'request email ' + em.text);
ok(/^Reminder:/.test(sc.requestEmail({ name: 'T', spell: { days: [] }, link: 'l', expires: '', sender: 'D', reminder: true }).subject), 'reminder subject');
const cp = sc.copyEmail({ name: 'Thomas', answers: { first_day: '2026-12-18', last_day: '2026-12-22' }, submittedAt: '2026-12-23T10:05:00Z', sender: 'Daniel Brown' });
ok(/23 December 2026 at 10:05/.test(cp.text) && /attached/.test(cp.text), 'copy email ' + cp.text);
const dal = sc.danAlert({ placement: p, answers: { ...good, work_accident: 'yes', accident_details: 'Cut hand on a sander', calendar_days: 5, still_off: false, last_day: '2026-12-22' }, differ: true, differTxt: 'They said X.' });
ok(/accident at work/.test(dal.subject) && /YES/.test(dal.text) && /RIDDOR/.test(dal.text) && /They said X\./.test(dal.text), 'alert to Dan');
const all = [em.text, em.subject, cp.text, dal.text, sc.DECLARATION, ...sc.QUESTIONS].join(' ');
ok(!/\u2014/.test(all), 'no em dashes');
// alerts
const certs = [{ id: 'k1', placement_id: 'p1', submitted_at: 'z', dates_differ: 'yes', differ_text: 'They said X.', work_accident: 'yes' }, { id: 'k2', placement_id: 'p1', submitted_at: 'z', dates_differ: 'yes', differ_checked_at: 'c', work_accident: 'no' }];
const al = sc.selfCertAlerts({ placements: [p], certs });
ok(al.length === 2 && al[0].title === 'Self-cert dates differ for Thomas Polisher' && al[0].level === 'high' && al[1].kind === 'selfcert_accident', 'alerts ' + JSON.stringify(al));
ok(sc.selfCertAlerts({ placements: [p], certs: [{ ...certs[0], differ_checked_at: 'c', accident_checked_at: 'c' }] }).length === 0, 'checked clears');
// PDF
const ans = sc.cleanAnswers({ ...good, work_accident: 'yes', accident_details: 'Cut hand' }, { today: '2026-12-23' }).data;
const buf = await sc.buildPdf({ PDFDocument, logo: null, placement: p, cert: { id: 'sc1', spell_days: '2026-12-18,2026-12-21,2026-12-22', submitted_at: '2026-12-23T10:05:00Z', ip: '1.2.3.4', user_agent: 'iPhone', form_version: '1.0', form_hash: sc.formHash(), data_hash: sc.dataHash(ans), dates_differ: 'no' }, answers: ans });
ok(buf.slice(0, 5).toString() === '%PDF-' && buf.length > 2000, 'PDF made ' + buf.length);
console.log('selfcert checks passed: ' + n);
