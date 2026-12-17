// Build 85: Library > Sales and client documents.
// One place for the documents that get sent to clients and candidates, so nobody has to hunt the shared drive.
// Two kinds of document:
//   - system: built by the server from /onboarding-docs, the same text clients sign online, so it is always the current version
//   - drive: a file kept in the Live2Help > Library folder in Drive; a new upload becomes the next version and the old one is kept
// Who sees what: audience 'everyone' is the whole team; 'owner' is Daniel Brown only.
// Anything that shows what we charge (fees, rates, plan prices) is owner only.

export const LIBRARY_GROUPS = ['Client documents', 'Candidate documents', 'Templates', 'Brand'];
export const LIBRARY_HEADER = ['id', 'name', 'group_name', 'description', 'audience', 'file_id', 'file_name', 'mime', 'version', 'updated_at', 'updated_by', 'history', 'archived', 'sort', 'public_url'];

// Built from the repo markdown. key = ONB_DOCS key in server.js
export const SYSTEM_DOCS = [
  { id: 'sys-terms', key: 'terms', name: 'Terms of Engagement', group_name: 'Client documents', audience: 'owner', sort: '20',
    description: 'Permanent, retained, temporary and Perm Bridge terms, with fees. Blank copy: to have a client sign, use onboarding on their CRM card.' },
  { id: 'sys-pricing', key: 'pricing', name: 'Recruitment Pricing 2026', group_name: 'Client documents', audience: 'owner', sort: '21',
    description: 'Fee bands, retained search, temporary and Perm Bridge charge rates with worked examples.', public_url: 'https://careers.live2helprecruitment.co.uk/docs/live2help-pricing-2026.pdf' },
  { id: 'sys-partnership', key: 'partnership', name: 'Talent Partnership Schedule', group_name: 'Client documents', audience: 'owner', sort: '22',
    description: 'Subscription recruitment plans and prices. Blank copy of the schedule to the Terms.' },
  { id: 'sys-dsa', key: 'dsa', name: 'Data Sharing Agreement', group_name: 'Client documents', audience: 'everyone', sort: '30',
    description: 'How candidate and contact data is shared with a client under UK GDPR. Blank copy: clients sign it online through onboarding.' },
  { id: 'sys-welcome', key: 'welcome', name: 'Client Welcome Letter', group_name: 'Client documents', audience: 'everyone', sort: '31',
    description: 'How we work, what happens next and who to contact. Template with blanks for the client and consultant.' },
];

// First Drive documents, copied into Live2Help > Library on 17 Dec 2026
export const DRIVE_SEED = [
  { id: 'lib-prospectus', name: 'Live 2 Help Recruitment Prospectus', group_name: 'Client documents', audience: 'everyone', sort: '10',
    description: 'Who we are, how we work, sectors, case studies and the client journey. No prices in it, safe to send to anyone.',
    file_id: '1AhurWRxHiTmoeqJ0bwGMcffq-4FKT9eI', file_name: 'Live 2 Help Recruitment Prospectus.pdf', mime: 'application/pdf', version: '1',
    updated_at: '2026-10-23', updated_by: 'dan', history: '[]', archived: 'FALSE', public_url: 'https://careers.live2helprecruitment.co.uk/prospectus/' },
  { id: 'lib-site-form', name: 'Site Onboarding Information Form', group_name: 'Client documents', audience: 'everyone', sort: '40',
    description: 'Parking, reception, dress code and contacts for candidate interviews. The online form in client onboarding does the same job.',
    file_id: '1WkFhJNiMJ4X14X7FFIyZsgPx1JBDnGuh', file_name: 'Site Onboarding Information Form.pdf', mime: 'application/pdf', version: '1',
    updated_at: '2026-09-24', updated_by: 'dan', history: '[]', archived: 'FALSE', public_url: '' },
  { id: 'lib-logo-transparent', name: 'Live 2 Help Logo (transparent)', group_name: 'Brand', audience: 'everyone', sort: '10',
    description: 'For light backgrounds, documents and slides.',
    file_id: '1QIKYO-van38ziN8N4tmI3eVC9A2o1IVl', file_name: 'Live 2 Help Logo Transparent.png', mime: 'image/png', version: '1',
    updated_at: '2026-12-10', updated_by: 'dan', history: '[]', archived: 'FALSE', public_url: '' },
  { id: 'lib-logo-black', name: 'Live 2 Help Logo (black background)', group_name: 'Brand', audience: 'everyone', sort: '11',
    description: 'For dark backgrounds, social posts and email headers.',
    file_id: '1l12CpUvKrZUex_Um5_ulJtW1p_m5csVv', file_name: 'Live 2 Help Logo Black Background.png', mime: 'image/png', version: '1',
    updated_at: '2026-12-10', updated_by: 'dan', history: '[]', archived: 'FALSE', public_url: '' },
];

export const isTrue = v => v === true || /^(true|yes|1)$/i.test(String(v == null ? '' : v).trim());
export const canSee = (doc, admin) => !!doc && (admin || doc.audience === 'everyone');
export const parseHistory = h => { try { const a = JSON.parse(h || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

// Words a blank template shows where a client detail goes
export const BLANK = '____________________';
export function blankVars(raw) {
  const out = {};
  String(raw || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, k) => { out[k] = BLANK; return all; });
  return out;
}

export function cleanName(s, n = 120) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}
// A file name that is safe in a header and on every computer (letters, digits, spaces and . _ - only)
export function safeFileName(name, ext) {
  const base = String(name || 'document').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'document';
  const e = String(ext || '').replace(/^\./, '');
  return e ? `${base}.${e}` : base;
}
export function extOf(fileName, mime) {
  const m = String(fileName || '').match(/\.([a-z0-9]{2,5})$/i);
  if (m) return m[1].toLowerCase();
  const map = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx' };
  return map[mime] || '';
}

// A new file replaces the current one; the current one moves into history
export function nextVersion(row, file, by, at) {
  const hist = parseHistory(row.history);
  if (row.file_id) hist.unshift({ version: row.version || '1', file_id: row.file_id, file_name: row.file_name, mime: row.mime, updated_at: row.updated_at, updated_by: row.updated_by });
  return { ...row, file_id: file.id, file_name: file.name, mime: file.mime, version: String((Number(row.version) || 0) + 1), updated_at: at, updated_by: by, history: JSON.stringify(hist.slice(0, 20)) };
}

export function validMeta(b) {
  const name = cleanName(b.name);
  if (!name) return { error: 'Give the document a name' };
  const group_name = LIBRARY_GROUPS.includes(b.group_name) ? b.group_name : '';
  if (!group_name) return { error: 'Choose a group' };
  const audience = b.audience === 'everyone' ? 'everyone' : b.audience === 'owner' ? 'owner' : '';
  if (!audience) return { error: 'Choose who can see it' };
  const public_url = String(b.public_url || '').trim();
  if (public_url && !/^https:\/\/[^\s<>"]+$/i.test(public_url)) return { error: 'The web link must start with https://' };
  return { name, group_name, audience, description: cleanName(b.description, 400), public_url };
}

// What the browser gets for one document
export function docOut(d, admin) {
  const hist = parseHistory(d.history);
  return { id: d.id, name: d.name, group_name: d.group_name, description: d.description || '', audience: d.audience, source: d.source || 'drive',
    file_name: d.file_name || '', mime: d.mime || '', ext: extOf(d.file_name, d.mime), version: d.version || '', updated_at: d.updated_at || '', updated_by: d.updated_by || '',
    public_url: d.public_url || '', sort: Number(d.sort) || 50, versions: admin ? hist.map(h => ({ version: h.version, updated_at: h.updated_at, updated_by: h.updated_by, file_name: h.file_name })) : [] };
}
export function sortDocs(a, b) {
  return LIBRARY_GROUPS.indexOf(a.group_name) - LIBRARY_GROUPS.indexOf(b.group_name) || (a.sort - b.sort) || a.name.localeCompare(b.name);
}

// Default email wording when a document is sent from the Library
export function defaultEmail(doc, senderName) {
  const first = String(senderName || '').split(' ')[0] || 'Live 2 Help';
  return { subject: `${doc.name} - Live 2 Help Recruitment`, text: `Hello,\n\nPlease find attached our ${doc.name}.\n\nIf you have any questions, just reply to this email.\n\nKind regards,\n\n${first}` };
}
