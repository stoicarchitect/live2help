// Build 91 test: three submission versions (Detailed, Full in plain wording, Short) and a default version per client contact.
//   node scripts/test-build-91.mjs [path to page]   (default: dashboard-next/index.html)
// Checks the server prompts and routes by reading server.js, and runs the page's version picker in a sandbox with stubbed calls.
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const root = new URL('..', import.meta.url).pathname;
const srv = fs.readFileSync(root + 'server.js', 'utf8');
const page = fs.readFileSync(process.argv[2] || root + 'dashboard-next/index.html', 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// ---- server ----
const start = srv.indexOf('const SUBMISSION_SYSTEM = `');
const end = srv.indexOf('function subStyleKey(');
ok(start > 0 && end > start, 'server style block found');
const sctx = {};
vm.runInNewContext(srv.slice(srv.indexOf('const MARKUP_HELP ='), start) + srv.slice(start, end) +
  '\nthis.f = submissionSystemFor; this.norm = normSubStyle; this.base = SUBMISSION_SYSTEM;', sctx);
ok(sctx.f('detailed') === sctx.base, 'Detailed uses the original prompt unchanged');
ok(sctx.f('') === sctx.base && sctx.f('nonsense') === sctx.base, 'unknown or missing version falls back to Detailed');
ok(sctx.f('full').includes('PLAIN WORDING') && !sctx.f('full').includes('SHORT VERSION'), 'Full adds plain wording only');
ok(sctx.f('short').includes('PLAIN WORDING') && sctx.f('short').includes('SHORT VERSION'), 'Short adds plain wording and the short structure');
ok(/seasoned/.test(sctx.f('full')) && /proven track record/.test(sctx.f('full')), 'banned phrases listed');
ok(/"Key Points"/.test(sctx.f('short')) && /three most recent roles/.test(sctx.f('short')), 'short structure: key points and last 3 roles');
ok(!/\u2014|\u2013/.test(srv.slice(start, end)), 'no long dashes in the new prompts');
ok(srv.includes("system: submissionSystemFor(style)"), 'generate uses the chosen version');
ok(srv.includes("sub.style = style;"), 'draft records its version');
ok(/if \(style === 'short'\) \{ sub\.fit = \[\]; sub\.motivation = ''; sub\.employment = \(sub\.employment \|\| \[\]\)\.slice\(0, 3\); \}/.test(srv), 'short is trimmed on the server too');
ok(srv.includes("app.get('/api/submission-style'") && srv.includes("app.post('/api/submission-style'"), 'default version routes exist');
ok(/settingsTable\.listAll\(\);\s*\n\s*if \(all\.some\(o => o\.id === SUBSTYLE_SEED\)\)/.test(srv), 'Natalie seed reads its marker with listAll');
ok(srv.includes("subStyleKey('Natalie Furlong'), value: 'short'"), 'Natalie Furlong defaults to Short');

// ---- page ----
const pstart = page.indexOf('const SUB_STYLES = [');
const pend = page.indexOf('function subStylePick(');
ok(pstart > 0 && pend > pstart, 'page style block found');
const els = {};
const el = id => els[id] || null;
const calls = [];
const pctx = {
  SUB: { ctx: { company: 'Venesta Ltd', role: 'Delivery Driver', id: 'x', name: 'Sam Driver' }, style: 'detailed', styleSaved: 'detailed', styleContact: '', styleMakeDefault: false },
  esc: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
  resolveClientContact: () => ({ name: 'Natalie Furlong' }), subCandidate: () => ({ name: 'Sam Driver' }),
  b2Api: async u => { calls.push(u); return { style: 'short', saved: true }; },
  document: { getElementById: el },
};
vm.runInNewContext(page.slice(pstart, pend) + '\nthis.load = subLoadStyle; this.picker = subStylePickerHtml; this.label = subStyleLabel;', pctx);
await pctx.load();
ok(calls[0] === '/api/submission-style?contact=Natalie%20Furlong', 'prepare screen asks for the contact default');
ok(pctx.SUB.style === 'short' && pctx.SUB.styleSaved === 'short', 'Natalie opens on Short');
let h = pctx.picker();
ok((h.match(/type="radio"/g) || []).length === 3, 'three versions offered');
ok(/value="short" checked/.test(h), 'Short is ticked');
ok(h.includes('(default for Natalie Furlong)'), 'default is labelled');
ok(!h.includes('subStyleDefault'), 'no make-default box when the default is picked');
pctx.SUB.style = 'full';
h = pctx.picker();
ok(h.includes('id="subStyleDefault"') && h.includes('Make Full - plain wording the default for Natalie Furlong'), 'make-default box shows when another version is picked');
ok(pctx.label('nope') === 'Detailed', 'unknown version shows as Detailed');
ok(page.includes("cardNotes: c.notes || '', style: SUB.style}"), 'generate sends the version');
ok(page.includes("b2Post('/api/submission-style', {contact: SUB.styleContact, style: SUB.style})"), 'make-default saves the version');
ok(page.includes("esc(subStyleLabel(s.style || 'detailed')) + ' version</div>'"), 'review screen shows the version');
ok(page.includes('if(keepStyle) SUB.style = keepStyle;'), 'regenerate keeps the draft version');
ok(!/\u2014|\u2013/.test(page.slice(pstart, pend)), 'no long dashes in the page text');

console.log(`Build 91: ${n} checks passed`);
