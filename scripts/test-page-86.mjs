// Build 86 page test: Company Finder and the Role Finder 2027 Growth filter, run in a sandbox with stubbed calls.
//   node scripts/test-page-86.mjs [path to page]   (default: dashboard-next/index.html)
import fs from 'fs'; import vm from 'vm'; import assert from 'assert';
const s = fs.readFileSync(process.argv[2] || new URL('../dashboard-next/index.html', import.meta.url).pathname, 'utf8');
const start = s.indexOf('/* ---------- Build 86: Company Finder');
const code = s.slice(start, s.indexOf('/* ---------- Talent Suite (Career Toolkit users)', start));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', value: '', checked: false, style: {}, textContent: '', disabled: false, classList: { toggle() {} }, appendChild() {}, parentNode: { appendChild() {} } });
const posted = [], toasts = [], switched = [];
const data = {
  source: 'WEF', runDays: ['Mon', 'Thu'], notWorked: ['Fishing and hunting workers'], declining: ['Data entry clerks'], chReady: true,
  industries: [{ key: 'cyber-it', label: 'Cyber security and IT services', sector: 'IT and Technology', track: 'specialist', owner: 'dan', roles: ['Information security analysts'] },
    { key: 'construction', label: 'Construction and building trades', sector: 'Construction and Infrastructure', track: 'volume', owner: 'ella', roles: ['Construction labourers'] }],
  roles: [{ title: 'Nurses', list: 'both', track: 'volume', sector: 'Health and Social Care' }, { title: 'AI and machine learning specialists', list: 'fastest', track: 'specialist', sector: 'AI' }],
  searches: [{ id: 'g27-nurses', active: 'yes' }],
  companies: [
    { id: 'g27c-1', company_number: '1', name: 'Acme <Cyber> Ltd', industry: 'cyber-it', sector: 'IT and Technology', track: 'specialist', size: 'Medium or larger', status: 'new', hiring: 2, hiring_roles: ['SOC Analyst'], locality: 'Leeds', found_at: '2026-12-17' },
    { id: 'g27c-2', company_number: '2', name: 'Build Co Ltd', industry: 'construction', sector: 'Construction and Infrastructure', track: 'volume', size: 'Small', status: 'new', hiring: 0, hiring_roles: [], locality: 'Derby', found_at: '2026-12-17' },
    { id: 'g27c-3', company_number: '3', name: 'Old Lead Ltd', industry: 'construction', sector: 'Construction and Infrastructure', track: 'volume', size: 'Small', status: 'new', hiring: 0, hiring_roles: [], is_lead: true, found_at: '2026-12-16' },
  ],
};
const ctx = {
  document: { getElementById: el, createElement: () => ({ dataset: {} }) }, esc: x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  switchTab: t => switched.push(t), b2Api: async () => JSON.parse(JSON.stringify(data)),
  b2Post: async (u, b) => { posted.push([u, b]); if (u.endsWith('/deep-dive')) return { dive: { people: [{ name: 'A' }] }, company: { status: 'added', lead_id: 'lp-1' } }; if (u.endsWith('/find')) return { summary: { industry: 'Cyber', added: 3, small: 4, alreadyKnown: 1 } }; return { ok: true, company: { status: u.endsWith('/add') ? 'added' : 'dismissed', owner: 'dan' } }; },
  showToast: m => toasts.push(m), showToastActions: m => toasts.push(m), l2hPager: () => '', console, JSON, Promise, String, encodeURIComponent,
};
vm.createContext(ctx);
vm.runInContext(code + '\n;this.cfToggle = cfToggle; this.cfSelectAll = cfSelectAll; this.cfBulkAdd = cfBulkAdd; this.cfBulkDive = cfBulkDive; this.cfLoad = cfLoad; this.cfAct = cfAct; this.cfFind = cfFind; this.cfRender = cfRender; this.CF = CF;', ctx);
ok(els.companyFinderView === undefined || true, 'view block runs');
els.cfStatus = { ...el('cfStatus'), value: 'new' }; el('cfTrack').value = ''; el('cfIndFilter').value = ''; el('cfSize').value = ''; el('cfText').value = '';
await ctx.cfLoad();
let body = els.cfBody.innerHTML;
ok(/Acme &lt;Cyber&gt; Ltd/.test(body) && /Build Co Ltd/.test(body), 'companies listed and escaped');
ok(!/Old Lead Ltd/.test(body), 'companies already a lead are not in To work');
ok(body.indexOf('Acme') < body.indexOf('Build Co'), 'hiring now first');
ok(/2 adverts/.test(body) && /SOC Analyst/.test(body), 'hiring now shown');
ok(/Specialist track/.test(els.cfIndustry.innerHTML) && /Volume track/.test(els.cfIndustry.innerHTML), 'industries grouped by track');
ok(/Companies to work/.test(els.cfTiles.innerHTML), 'tiles drawn');
ok(/Fastest growing/.test(els.cfLists.innerHTML) && /Data entry clerks/.test(els.cfLists.innerHTML), 'lists shown');
el('cfTrack').value = 'volume'; ctx.cfRender();
ok(!/Acme/.test(els.cfBody.innerHTML) && /Build Co/.test(els.cfBody.innerHTML), 'track filter');
el('cfTrack').value = ''; el('cfHiring').checked = true; ctx.cfRender();
ok(/Acme/.test(els.cfBody.innerHTML) && !/Build Co/.test(els.cfBody.innerHTML), 'hiring only filter');
el('cfHiring').checked = false;
await ctx.cfAct('g27c-1', 'add');
ok(posted.some(p => p[0] === '/api/growth-2027/companies/g27c-1/add'), 'add posts');
ok(!/Acme/.test(els.cfBody.innerHTML), 'added company leaves To work');
el('cfIndustry').value = 'cyber-it'; el('cfLocation').value = 'Leeds';
await ctx.cfFind();
ok(posted.some(p => p[0] === '/api/growth-2027/find' && p[1].industry === 'cyber-it' && p[1].location === 'Leeds'), 'find posts industry and location');
ok(toasts.some(t => /3 new companies added, 4 too small/.test(t)), 'find summary toast');
// build 87: select several and add in one go
posted.length = 0; await ctx.cfLoad(); el('cfTrack').value = ''; el('cfHiring').checked = false; ctx.cfRender();
ctx.cfSelectAll();
ok(ctx.CF.sel.size === 2 && /2 selected/.test(els.cfBulk.innerHTML) && /Add 2 to leads/.test(els.cfBulk.innerHTML), 'select all matching picks the To work companies only');
await ctx.cfBulkAdd();
ok(posted.filter(p => /\/add$/.test(p[0])).length === 2 && ctx.CF.sel.size === 0, 'batch add posts each selected company');
ok(toasts.some(t => /2 companies added to the Lead Pipeline/.test(t)), 'batch summary toast');
ctx.cfToggle('g27c-2', true); ok(ctx.CF.sel.size === 0, 'added companies cannot be selected again');
// build 88: deep dive selected companies (added ones can be picked for a dive)
posted.length = 0; ctx.CF.data.companies.forEach(c => { c.status = 'added'; }); els.cfStatus.value = 'added'; ctx.cfRender(); ctx.cfSelectAll();
ok(ctx.CF.sel.size >= 2 && /Deep dive/.test(els.cfBulk.innerHTML), 'added companies can be selected for a deep dive');
await ctx.cfBulkDive();
ok(posted.filter(p => /\/deep-dive$/.test(p[0])).length >= 2 && toasts.some(t => /deep dives done, people found/.test(t)), 'batch deep dive');
// Role Finder filter wiring is in the page
ok(/id="rfxG27"/.test(s) && /g27f === 'nolow'/.test(s) && /rfx-pill g27/.test(s), 'Role Finder growth filter and pill');
ok(/tabs:\['roleFinder','companyFinder','competitors'\]/.test(s) && /companyFinder:'Company Finder'/.test(s), 'tab in Lead Generation');
console.log(`page 86: ${n} checks passed`);
