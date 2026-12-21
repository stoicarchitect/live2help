// Build 99: tests for bridge-address.js   node scripts/test-bridge-address.mjs
import assert from 'assert';
import { cleanAddresses, mailIdentity, readdress, followContact, canReaddress } from '../bridge-address.js';

// typed addresses
assert.deepStrictEqual(cleanAddresses(' shaun@cintergroup.co.uk ', ''), { to: 'shaun@cintergroup.co.uk', cc: '' });
assert.deepStrictEqual(cleanAddresses('a@x.com', 'b@x.com; A@x.com, c@x.com'), { to: 'a@x.com', cc: 'b@x.com, c@x.com' });
assert.ok(cleanAddresses('', '').error);
assert.ok(cleanAddresses('a@x.com, b@x.com', '').error, 'one address in To');
assert.ok(cleanAddresses('not-an-email', '').error);
assert.ok(cleanAddresses('a@x.com', 'bad').error);

// the same email whatever address it goes to
const a = { mail: 'invoice', number: 'L2H-2026-050', to: 'old@msfl.uk.com', cc: '' };
const b = { number: 'L2H-2026-050', mail: 'invoice', to: 'new@cintergroup.co.uk', cc: 'x@y.com' };
assert.strictEqual(mailIdentity(a), mailIdentity(b));
assert.notStrictEqual(mailIdentity(a), mailIdentity({ ...a, number: 'L2H-2026-051' }));
assert.deepStrictEqual(readdress(a, 'n@x.com', ''), { mail: 'invoice', number: 'L2H-2026-050', to: 'n@x.com', cc: '' });

// which emails can be re-addressed in review
assert.ok(canReaddress(a));
assert.ok(canReaddress({ mail: 'starter', to: 'w@x.com', placement_id: 'bp1' }));
assert.ok(!canReaddress({ mail: 'payroll_week', week: '2026-12-14' }));
assert.ok(!canReaddress({ mail: 'doc', doc_id: 'd1' }));

// placement contact changed: waiting invoice emails follow
const invoices = [
  { id: 'L2H-1', kind: 'invoice', placement_id: 'bp1' },
  { id: 'L2H-2', kind: 'invoice', placement_id: 'bp1' },
  { id: 'CN-1', kind: 'credit_note', placement_id: 'bp1' },
  { id: 'L2H-3', kind: 'invoice', placement_id: 'bp2' },
];
const ob = (id, pl, status = 'pending') => ({ id, kind: 'bridge_mail', status, payload: JSON.stringify(pl) });
const outbox = [
  ob('o1', { mail: 'invoice', number: 'L2H-1', to: 'Old@msfl.uk.com', cc: '' }),
  ob('o2', { mail: 'invoice', number: 'L2H-2', to: 'chosen@elsewhere.com', cc: '' }), // re-addressed by hand: stays
  ob('o3', { mail: 'invoice', number: 'CN-1', to: 'old@msfl.uk.com', cc: '' }), // credit note: stays with the original recipient
  ob('o4', { mail: 'invoice', number: 'L2H-3', to: 'old@msfl.uk.com', cc: '' }), // another placement
  ob('o5', { mail: 'invoice', number: 'L2H-1', to: 'old@msfl.uk.com', cc: '' }, 'sent'),
];
const f = followContact({ outbox, invoices, placementId: 'bp1', oldEmail: 'old@msfl.uk.com', newEmail: 'new@cintergroup.co.uk' });
assert.deepStrictEqual(f.map(x => x.id), ['o1']);
assert.strictEqual(f[0].payload.to, 'new@cintergroup.co.uk');
assert.strictEqual(f[0].number, 'L2H-1');
assert.deepStrictEqual(followContact({ outbox, invoices, placementId: 'bp1', oldEmail: 'old@msfl.uk.com', newEmail: 'OLD@msfl.uk.com' }), [], 'same address, nothing moves');
assert.deepStrictEqual(followContact({ outbox, invoices, placementId: 'bp1', oldEmail: 'old@msfl.uk.com', newEmail: '' }), [], 'cleared contact, nothing moves');
console.log('bridge-address tests passed (build 99)');
