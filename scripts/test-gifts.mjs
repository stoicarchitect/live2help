// Build 82: client gifts rules. node scripts/test-gifts.mjs
import assert from 'assert';
import * as g from '../gifts.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const hol = new Set(['2027-01-01', '2026-12-25', '2026-12-28']);
eq([g.giftYear('2026-12-10'), g.giftYear('2027-01-05'), g.giftYear('2027-09-30'), g.giftYear('2027-10-01')], [2027, 2027, 2027, 2028], 'list year');
eq(g.addWorkingDays('2027-01-04', 4, hol), '2027-01-08', 'Monday to Friday');
eq(g.addWorkingDays('2026-12-24', 2, hol), '2026-12-30', 'skips weekend and bank holidays');
const base = { year: 2027, company: 'Acme Ltd', contact: 'Sam', people: 3, mousepads: '3', notepads: 3, pens: '' };
const c = g.cleanGift(base); eq([c.status, c.pens, c.year], ['Planned', '0', '2027'], 'clean');
for (const [b, re] of [[{ company: '' }, /client/], [{ contact: ' ' }, /name/], [{ pens: -1 }, /Pens/], [{ pens: 1.5 }, /Pens/], [{ pens: 'x' }, /Pens/], [{ send_on: '2027-02-30' }, /real date/], [{ status: 'Sent' }, /Mark sent/], [{ year: 'x' }, /year/]]) { assert.throws(() => g.cleanGift({ ...base, ...b }), e => re.test(e.message) && e.code === 400); n++; }
const s = g.markSent({ ...c, id: 'gift-1' }, '2027-01-04', 'ella', hol);
eq([s.status, s.follow_up_on, s.follow_up_owner], ['Sent', '2027-01-08', 'ella'], 'sent');
assert.throws(() => g.markSent(s, '2027-01-04', 'ella', hol)); n++;
eq(g.cleanGift({ pens: 2, status: 'Planned' }, s).status, 'Sent', 'editing a sent gift keeps it sent');
let f = g.followUp(s, 'No answer', '2027-01-08', hol); eq([f.status, f.follow_up_on, f.attempts], ['Sent', '2027-01-12', '1'], 'no answer moves on');
f = g.followUp(g.followUp(f, 'No answer', '2027-01-12', hol), 'No answer', '2027-01-14', hol); eq([f.status, f.outcome, f.attempts], ['Followed up', 'No answer', '3'], 'stops after three');
eq(g.followUp(s, 'Has a hiring need', '2027-01-08', hol).status, 'Followed up', 'done');
assert.throws(() => g.followUp(f, 'No answer', '2027-01-15', hol)); n++; assert.throws(() => g.followUp(s, 'x', '2027-01-15', hol)); n++;
eq([g.reopen(s).status, g.reopen(s).sent_on], ['Ready to send', ''], 'undo');
let i = 0; const copy = g.copyForYear([{ ...s, card_message: 'Hi' }, { ...c, id: '2', contact: 'Jo', status: 'Skipped' }, { ...c, id: '3', contact: 'Al' }, { ...c, id: '4', contact: 'al', year: '2028' }], 2027, 2028, () => 'n' + (++i));
eq(copy.map(x => [x.id, x.contact, x.year, x.status, x.card_message, x.mousepads, x.sent_on]), [['n1', 'Sam', '2028', 'Planned', '', '3', '']], 'copy leaves out skipped and already there');
/* tasks */
const T = (rows, clients, today, since = '2026-12-10') => g.giftTasks({ rows, clients, today, since, holidays: hol, norm: x => x.toLowerCase().replace(/ ltd$/, ''), ownerOf: () => 'ella' });
eq(T([], [], '2026-12-10').map(x => x.key), ['gift-plan-2027'], 'plan this list');
eq(T([], [], '2027-11-01').map(x => [x.key, x.dueDate, x.user]), [['gift-plan-2028', '2027-11-15', 'dan']], 'new year reminder');
eq(T([], [], '2027-10-31'), [], 'not before November'); eq(T([], [], '2027-02-01'), [], 'not after January');
const p = { ...c, id: 'gift-2', send_on: '2027-01-04' };
eq(T([p], [], '2026-12-27'), [], 'more than a week away'); eq(T([p, { ...p, id: 'x', contact: 'Jo' }], [], '2026-12-28').map(x => x.key), ['gift-send-2027-01-04'], 'one task for one date');
ok(/Sam, Acme Ltd\nJo, Acme Ltd/.test(T([p, { ...p, contact: 'Jo' }], [], '2027-01-09')[0].context), 'late ones stay and are listed');
eq(T([s], [], '2027-01-04').map(x => [x.key, x.user, x.dueDate]), [['gift-follow-gift-1-2027-01-08', 'ella', '2027-01-08']], 'follow up');
const nc = { company: 'New Co Ltd', added: '2026-12-14' };
eq(T([c], [nc, nc, { company: 'Old Ltd', added: '2025-01-01' }, { company: 'Quiet', added: '2026-12-14', dormant: true }, { company: 'Acme', added: '2026-12-14' }], '2026-12-14').map(x => [x.key, x.dueDate]), [['gift-new-new-co-ltd', '2026-12-21']], 'only new, active clients with nothing on the list');
eq(T([{ ...c, company: 'New Co', status: 'Skipped' }], [nc], '2026-12-14'), [], 'not this year settles it');
/* paste */
const tsv = 'Mousepads to order\t75\n\nContact\tCompany\tPeople\tMousepads\tNotepads\tPens\tStatus\tCount is\tJob title\tCard message\tCheck before sending\nSam\tAcme Ltd\t3\t3\t3\t3\tTo confirm\tEstimate\tManager\t"Thank you.\nSee ""you"" soon"\tSize\n\t\t\t\n';
eq(g.pastedToGifts(tsv), [{ contact: 'Sam', company: 'Acme Ltd', people: '3', mousepads: '3', notepads: '3', pens: '3', job_title: 'Manager', card_message: 'Thank you.\nSee "you" soon', notes: 'Size' }], 'pasted rows');
eq(g.pastedToGifts('Contact,Company\n"Dan, Liam",Acme').length, 1, 'comma separated too'); assert.throws(() => g.pastedToGifts('Sam\tAcme'), /heading row/); n++;
eq(g.itemsText({ mousepads: '1', pens: '2', other_items: 'a mug' }), '1 mousepad, 2 pens, a mug', 'items');
console.log(`client gifts rules: ${n} checks passed`);
