// Build 82: client gifts (Marketing > Client Gifts). Pure functions, no network, tested in scripts/test-gifts.mjs.
// One row is one parcel to one person. The tasks are worked out again from the rows every time, so a task opens
// when something is due and closes by itself when it is done, moved or no longer needed.

export const GIFT_HEADER = ['id', 'year', 'company', 'contact', 'job_title', 'covers', 'people', 'mousepads', 'notepads', 'pens', 'other_items',
  'card_message', 'delivery', 'address', 'send_on', 'status', 'sent_on', 'follow_up_on', 'follow_up_owner', 'attempts', 'followed_up_on', 'outcome',
  'notes', 'created_by', 'created_at', 'updated_by', 'updated_at'];
export const GIFT_STATUSES = ['Planned', 'Ready to send', 'Sent', 'Followed up', 'Skipped'];
export const OPEN_STATUSES = ['Planned', 'Ready to send']; // still to go out
export const GIFT_OUTCOMES = ['Arrived, all good', 'Wants a chat or visit', 'Has a hiring need', 'No answer'];
export const FOLLOW_UP_WORKING_DAYS = 4; // after the parcel is sent: time to arrive, then two or three days on the desk
export const RETRY_WORKING_DAYS = 2;     // after no answer
export const MAX_ATTEMPTS = 3;
export const SEND_WARNING_DAYS = 7;
export const WELCOME_WORKING_DAYS = 5;

const bad = m => Object.assign(new Error(m), { code: 400 }); // something the person can put right
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const t = (v, n = 300) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, n);
const lc = v => t(v, 2000).toLowerCase();
export const isDate = v => ISO.test(String(v || '')) && !isNaN(new Date(v + 'T12:00:00Z')) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
export const ukDate = iso => (isDate(iso) ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const daysFrom = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const slug = s => lc(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

// From October the list being worked on is next year's
export function giftYear(today) { const y = Number(today.slice(0, 4)); return Number(today.slice(5, 7)) >= 10 ? y + 1 : y; }

export function addWorkingDays(iso, n, holidays = new Set()) {
  const d = new Date(iso + 'T12:00:00Z');
  for (let left = n; left > 0;) {
    d.setUTCDate(d.getUTCDate() + 1);
    const w = d.getUTCDay(), k = d.toISOString().slice(0, 10);
    if (w !== 0 && w !== 6 && !holidays.has(k)) left--;
  }
  return d.toISOString().slice(0, 10);
}

const qty = (v, label) => {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(/,/g, '').trim());
  if (!Number.isInteger(n) || n < 0 || n > 1000) throw bad(`${label} must be a whole number from 0 to 1000`);
  return n;
};

// Checks what was typed. Sent and follow up details only change through markSent, followUp and reopen.
export function cleanGift(b, prev) {
  const p = prev || {};
  const pick = k => (b[k] === undefined ? p[k] : b[k]);
  const year = Number(pick('year'));
  if (!Number.isInteger(year) || year < 2025 || year > 2100) throw bad('Choose the year this gift is for');
  const g = { ...p, year: String(year), company: t(pick('company'), 160), contact: t(pick('contact'), 160), job_title: t(pick('job_title'), 160), covers: t(pick('covers'), 300),
    other_items: t(pick('other_items'), 300), card_message: t(pick('card_message'), 1500), delivery: t(pick('delivery'), 120), address: t(pick('address'), 400), notes: t(pick('notes'), 2000) };
  if (!g.company) throw bad('Choose the client');
  if (!g.contact) throw bad('Add the name of the person it goes to');
  g.people = String(qty(pick('people'), 'People'));
  g.mousepads = String(qty(pick('mousepads'), 'Mousepads'));
  g.notepads = String(qty(pick('notepads'), 'Notepads'));
  g.pens = String(qty(pick('pens'), 'Pens'));
  const send = t(pick('send_on'), 20);
  if (send && !isDate(send)) throw bad('The send date is not a real date');
  g.send_on = send;
  const st = t(pick('status'), 30) || 'Planned';
  if (p.status === 'Sent' || p.status === 'Followed up') g.status = p.status;
  else if ([...OPEN_STATUSES, 'Skipped'].includes(st)) g.status = st;
  else throw bad('Use Mark sent to record a parcel as sent');
  return g;
}

export function markSent(g, sentOn, owner, holidays) {
  if (g.status === 'Sent' || g.status === 'Followed up') throw bad('This one is already marked as sent');
  if (g.status === 'Skipped') throw bad('This one is marked as not this year. Change that first');
  if (!isDate(sentOn)) throw bad('Choose the date it was sent');
  return { ...g, status: 'Sent', sent_on: sentOn, follow_up_owner: owner, follow_up_on: addWorkingDays(sentOn, FOLLOW_UP_WORKING_DAYS, holidays), attempts: '0', followed_up_on: '', outcome: '' };
}

export function followUp(g, outcome, today, holidays) {
  if (g.status !== 'Sent') throw bad(g.status === 'Followed up' ? 'The follow up is already logged' : 'Mark it as sent first');
  if (!GIFT_OUTCOMES.includes(outcome)) throw bad('Choose how the follow up went');
  const attempts = (Number(g.attempts) || 0) + 1;
  if (outcome === 'No answer' && attempts < MAX_ATTEMPTS) return { ...g, attempts: String(attempts), outcome, follow_up_on: addWorkingDays(today, RETRY_WORKING_DAYS, holidays) };
  return { ...g, attempts: String(attempts), outcome, status: 'Followed up', followed_up_on: today };
}

export function reopen(g) {
  if (g.status !== 'Sent' && g.status !== 'Followed up') throw bad('Only a sent gift can be put back');
  return { ...g, status: 'Ready to send', sent_on: '', follow_up_on: '', follow_up_owner: '', attempts: '', followed_up_on: '', outcome: '' };
}

// Next year's list: the same people and quantities, with dates, outcome and card message cleared
export function copyForYear(rows, from, to, newId) {
  const have = new Set(rows.filter(r => r.year === String(to)).map(r => lc(r.company) + '|' + lc(r.contact)));
  return rows.filter(r => r.year === String(from) && r.status !== 'Skipped' && !have.has(lc(r.company) + '|' + lc(r.contact)))
    .map(r => ({ ...r, id: newId(), year: String(to), status: 'Planned', card_message: '', send_on: '', sent_on: '', follow_up_on: '', follow_up_owner: '', attempts: '', followed_up_on: '', outcome: '', notes: '' }));
}

export function itemsText(g) {
  const one = (n, s) => (Number(n) ? `${Number(n)} ${s}${Number(n) === 1 ? '' : 's'}` : '');
  return [one(g.mousepads, 'mousepad'), one(g.notepads, 'notepad'), one(g.pens, 'pen'), g.other_items].filter(Boolean).join(', ') || 'Nothing added yet';
}

/* Every gift task that should be open today.
   rows: all gifts. clients: [{ company, added (date first saved), dormant }]. since: the day this went live, so only clients added after it get a welcome gift task.
   Keys all start "gift-", and anything open that is not in this list is closed by the server. */
export function giftTasks({ rows, clients, today, since, ownerOf, norm, holidays }) {
  const out = [];
  const y = giftYear(today), m = today.slice(5, 7);
  const forYear = rows.filter(r => r.year === String(y));
  // a new year: from 1 November until the list is started
  if (!forYear.length && ['11', '12', '01'].includes(m)) {
    out.push({ key: `gift-plan-${y}`, user: 'dan', priority: 'Medium', dueDate: m === '11' ? `${y - 1}-11-15` : today, title: `Plan the ${y} client gifts`,
      context: `Open Marketing > Client Gifts and start the ${y} list. Last year's people and quantities can be copied across. Order in November so everything lands in the first full week of January.` });
  }
  // parcels going out in the next week, or late: one task for each send date
  const bySend = new Map();
  rows.filter(r => OPEN_STATUSES.includes(r.status) && isDate(r.send_on) && daysFrom(today, r.send_on) <= SEND_WARNING_DAYS)
    .forEach(r => bySend.set(r.send_on, (bySend.get(r.send_on) || []).concat([r])));
  bySend.forEach((list, d) => out.push({ key: `gift-send-${d}`, user: 'dan', priority: 'High', dueDate: d, title: `Send the client gifts due out on ${ukDate(d)}`,
    context: `${list.map(r => `${r.contact}, ${r.company}`).join('\n').slice(0, 900)}\nMark each one as sent in Marketing > Client Gifts. That sets the follow up call.` }));
  // follow up calls
  rows.filter(r => r.status === 'Sent' && isDate(r.follow_up_on)).forEach(r => out.push({ key: `gift-follow-${r.id}-${r.follow_up_on}`, user: r.follow_up_owner || ownerOf(r.company), priority: 'High', dueDate: r.follow_up_on,
    title: `Call ${r.contact} at ${r.company} about their gift`,
    context: `Sent on ${ukDate(r.sent_on)}: ${itemsText(r)}.${Number(r.attempts) ? ` No answer so far (${r.attempts} tried).` : ''}\nAsk if the parcel arrived, then whether anything is coming up they need help with. Log how it went in Marketing > Client Gifts.` }));
  // new clients with no gift planned
  const listed = new Set(rows.map(r => norm(r.company)));
  const seen = new Set();
  clients.forEach(c => {
    const k = norm(c.company);
    if (!k || seen.has(k) || listed.has(k) || c.dormant || !isDate(c.added) || !isDate(since) || c.added < since) return;
    seen.add(k);
    out.push({ key: `gift-new-${slug(c.company)}`, user: ownerOf(c.company), priority: 'Medium', dueDate: addWorkingDays(c.added, WELCOME_WORKING_DAYS, holidays), title: `Plan a welcome gift for ${c.company}`,
      context: `${c.company} is a new client. Add who it goes to and what to send in Marketing > Client Gifts, or mark them as not this year.` });
  });
  return out;
}

/* ---------- pasted list (copied from a spreadsheet) ---------- */
export function parsePasted(text) {
  const s = String(text || '').replace(/\r\n?/g, '\n');
  const sep = s.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(Boolean));
}
const HEADS = { contact: 'contact', name: 'contact', company: 'company', client: 'company', people: 'people', mousepads: 'mousepads', notepads: 'notepads', pens: 'pens', other: 'other_items', 'other items': 'other_items',
  'job title': 'job_title', 'who it covers': 'covers', 'how to deliver': 'delivery', 'deliver to': 'address', address: 'address', 'card message': 'card_message', 'card message idea': 'card_message',
  'check before sending': 'notes', notes: 'notes', 'send on': 'send_on' };
export function pastedToGifts(text) {
  const rows = parsePasted(text);
  const at = rows.findIndex(r => r.some(x => HEADS[lc(x)] === 'contact') && r.some(x => HEADS[lc(x)] === 'company'));
  if (at < 0) throw bad('Include the heading row in what you paste. It needs a Contact and a Company column');
  const keys = rows[at].map(x => HEADS[lc(x)] || '');
  return rows.slice(at + 1).map(r => { const o = {}; keys.forEach((k, i) => { if (k && r[i] !== undefined) o[k] = r[i]; }); return o; }).filter(o => o.contact && o.company);
}
