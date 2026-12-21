// Build 96: tests for domain-move.js   node scripts/test-domain-move.mjs
import assert from 'assert';
import { planDomainMove, domainMoveText } from '../domain-move.js';

const opts = { target: /venesta/i, exclude: /\bmsf\b|multi[\s-]*surface/i, newDomain: 'cintergroup.co.uk' };
const src = {
  clientRows: [
    { company: 'Venesta Ltd', contactName: 'Gary Edkins', email: 'Gary.Edkins@rsbp.co.uk' },
    { company: 'Venesta Ltd', contactName: 'Amy', email: 'amy@rsbp.co.uk' },
    { company: 'Venesta Ltd', contactName: 'Done', email: 'done@cintergroup.co.uk' },
    { company: 'Multi-surface Fabrications Ltd', contactName: 'Shaun', email: 'shaun@msf.co.uk' },
    { company: 'Multi-surface Fabrications Ltd', contactName: 'Amy', email: 'amy@rsbp.co.uk' },
    { company: 'Mibed Ltd', contactName: 'Gee', email: 'gee@mibed.co.uk' },
  ],
  leadRows: [],
  contactLinks: [{ id: 'cl1', email: 'amy@rsbp.co.uk', name: 'Amy', companies: 'Venesta Ltd;Multi-surface Fabrications Ltd' }],
  audience: [{ id: 'ca-1', email: 'gary.edkins@rsbp.co.uk', company: 'Venesta Ltd' }, { id: 'ca-2', email: 'shaun@msf.co.uk' }],
  prospects: [],
  suppression: [{ id: 's1', email: 'amy@rsbp.co.uk', company: 'Venesta Ltd' }],
  billing: [{ client_id: 'venesta-ltd', company: 'Venesta Ltd', billing_email: 'amy@rsbp.co.uk', ap_email: '' }],
  onboarding: [{ client_id: 'venesta-ltd', company: 'Venesta Ltd', recipients: { signatory: { name: 'Gary Edkins', email: 'gary.edkins@rsbp.co.uk' } } }],
};
const p = planDomainMove(src, opts);
assert.deepStrictEqual(p.addresses.map(a => a.new).sort(), ['amy@cintergroup.co.uk', 'gary.edkins@cintergroup.co.uk']);
assert.ok(!p.changes.some(c => /multi/i.test(c.company) && c.where === 'Clients'), 'MSF rows are never changed');
assert.ok(!p.changes.some(c => /shaun/.test(c.old)), 'MSF addresses are never changed');
assert.strictEqual(p.notes.length, 1, 'the shared MSF row is noted');
assert.strictEqual(p.changes.filter(c => c.where === 'Clients').length, 2);
assert.ok(p.changes.some(c => c.where === 'Contact Links'));
assert.ok(p.changes.some(c => c.where === 'Audience' && c.new === 'gary.edkins@cintergroup.co.uk'));
assert.ok(p.changes.some(c => c.where === 'Do not email' && c.copy));
assert.ok(p.changes.some(c => c.where === 'Billing' && c.field === 'billing_email'));
assert.ok(p.changes.some(c => c.where === 'Onboarding' && c.field === 'signatory'));
// running again on the moved data finds nothing
const after = { ...src, clientRows: src.clientRows.map(r => (/venesta/i.test(r.company) ? { ...r, email: r.email.replace(/@.*/, '@cintergroup.co.uk') } : r)) };
assert.strictEqual(planDomainMove(after, opts).addresses.length, 0);
assert.ok(domainMoveText(p, opts.newDomain).includes('gary.edkins@rsbp.co.uk -> gary.edkins@cintergroup.co.uk'));
console.log('domain-move tests passed');
