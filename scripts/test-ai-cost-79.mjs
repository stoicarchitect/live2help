// Build 79 test: cheaper deep dives and outreach drafts, with a fake Anthropic service (no key, no network).
//   node scripts/test-ai-cost-79.mjs
// Pulls the Build 79 functions out of server.js and runs them with fake AI calls, so it checks the real code.
import fs from 'fs';
import vm from 'vm';
import assert from 'assert';

const src = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../dashboard/index.html', import.meta.url), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// take one top-level declaration from server.js (it ends where the next top-level statement starts)
function take(name) {
  const re = new RegExp(`\\n((?:async )?function ${name}\\b|const ${name}\\b)`);
  const m = re.exec(src);
  if (!m) throw new Error('not found: ' + name);
  const start = m.index + 1;
  const rest = src.slice(start + 5);
  const next = /\n(?=const |let |function |async function |app\.|\/\*|\/\/)/.exec(rest);
  return src.slice(start, start + 5 + (next ? next.index : rest.length));
}
const names = ['AI_PRICES', 'AI_SEARCH_USD', 'aiPriceFor', 'aiUsd', 'RFX_RESEARCH_TOOL', 'RFX_RESEARCH_SYSTEM', 'RFX_NOTES_MODEL', 'RFX_WRITE_MODEL',
  'RFX_FALLBACK_MODEL', 'RFX_MAX_SEARCHES', 'RFX_MAX_FETCHES', 'RFX_CACHE_DAYS', 'RFX_NOTES_SYSTEM', 'RFX_WRITE_SYSTEM', 'rfxPromptFor', 'rfxCanForceTool',
  'rfxRetryable', 'rfxGatherNotes', 'rfxWriteUp', 'rfxResearchSingle', 'rfxResearch', 'rfxSavedDiveFor', 'callClaudeTool', 'OUTREACH_MODEL'];
const code = names.map(take).join('\n') + '\n;globalThis.out = { ' + names.join(', ') + ' };';

// fake Anthropic
const calls = [];
let mode = {};
function fakeReply(body) {
  calls.push(body);
  const model = body.model;
  if (mode.refuse && mode.refuse.includes(model)) { const e = new Error(`model ${model} refused`); throw e; }
  const usage = { input_tokens: 0, output_tokens: 0 };
  const hasSearch = (body.tools || []).some(t => t.type && t.type.startsWith('web_search'));
  if (hasSearch && !(body.tools || []).some(t => t.name === 'record_company_research')) {
    // notes step
    Object.assign(usage, { input_tokens: 60000, output_tokens: 900, server_tool_use: { web_search_requests: 3 } });
    return { model, usage, stop_reason: 'end_turn', content: [
      { type: 'web_search_tool_result', content: [{ url: 'https://www.linkedin.com/in/jane-hr', title: 'Jane Smith - HR Manager - Acme' }, { url: 'https://acme.co.uk/contact', title: 'Contact Acme' }] },
      { type: 'text', text: 'WEBSITE: https://acme.co.uk (https://acme.co.uk)\nSWITCHBOARD: 01952 000000 (https://acme.co.uk/contact)\nPEOPLE: Jane Smith - HR Manager - not found - not found - https://www.linkedin.com/in/jane-hr - owns hiring' } ] };
  }
  const rec = (body.tools || []).find(t => t.name === 'record_company_research');
  if (rec) {
    Object.assign(usage, { input_tokens: 4000, output_tokens: 1500 });
    if (mode.noToolFirst && !mode._skipped) { mode._skipped = true; return { model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: 'thinking' }] }; }
    return { model, usage, stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'record_company_research', input: {
      website: 'https://acme.co.uk', summary: 'Makes things', people: [{ name: 'Jane Smith', title: 'HR Manager' }], gatekeeper: { ask_for: 'Jane Smith', opener: 'Hi', route: 'switchboard' } } }] };
  }
  const em = (body.tools || []).find(t => t.name === 'write_email');
  if (em) return { model, usage: { input_tokens: 1500, output_tokens: 300 }, stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'write_email', input: { subject: 'Your Engineer role \u2014 quick idea', body: 'Hello' } }] };
  throw new Error('unexpected call');
}
const ctx = vm.createContext({
  process: { env: {} }, console: { error() {}, log() {} }, JSON, Math, Date, String, Number, Array, Set, Object, Error, Promise, RegExp, parseInt, parseFloat,
  API_KEY: 'x', SUBMISSION_MODEL: 'claude-sonnet-4-6',
  rfxAnthropic: async body => { const d = fakeReply(body); return d; },
  rfxClean: x => x,
  rfxNormCompany: s => String(s || '').toLowerCase().replace(/\b(ltd|limited|plc)\b/g, '').replace(/[^a-z0-9]/g, ''),
  fetch: async (url, opts) => {
    const body = JSON.parse(opts.body);
    try { const d = fakeReply(body); return { ok: true, status: 200, json: async () => d }; }
    catch (e) { return { ok: false, status: 400, json: async () => ({ error: { message: e.message } }) }; }
  },
});
vm.runInContext(code, ctx);
const X = ctx.out;

// 1. prices
const usd = (m, u) => X.aiUsd(m, u).usd;
ok(Math.abs(usd('claude-sonnet-4-6', { input_tokens: 1e6, output_tokens: 1e6 }) - 18) < 1e-9, 'Sonnet 4.6 $3 in, $15 out');
ok(Math.abs(usd('claude-sonnet-5-5', { input_tokens: 1e6, output_tokens: 1e6 }) - 12) < 1e-9, 'Sonnet 5.5 $2 in, $10 out');
ok(Math.abs(usd('claude-sonnet-5-5', { cache_read_input_tokens: 1e6 }) - 0.1) < 1e-9, 'Sonnet 5.5 cache read 0.05x');
ok(Math.abs(usd('claude-haiku-5-5', { input_tokens: 60000, output_tokens: 1000 }) - (0.006 + 0.0005)) < 1e-9, 'Haiku 5.5 short prompt $0.10 / $0.50');
ok(Math.abs(usd('claude-haiku-5-5', { input_tokens: 200000, output_tokens: 1000 }) - (0.1 + 0.0025)) < 1e-9, 'Haiku 5.5 over 100K uses the higher price');
ok(Math.abs(usd('claude-haiku-4-5-20251001', { input_tokens: 1e6 }) - 1) < 1e-9, 'Haiku 4.5 still $1');
ok(Math.abs(usd('claude-sonnet-5', { cache_read_input_tokens: 1e6 }) - 0.2) < 1e-9, 'Sonnet 5 cache read $0.20');
ok(Math.abs(usd('claude-opus-4-6', { input_tokens: 1e6 }) - 5) < 1e-9, 'Opus 4.6 unchanged');
ok(Math.abs(usd('something-new', { input_tokens: 1e6 }) - 3) < 1e-9, 'unknown model costed as Sonnet 4 (safe high)');
ok(Math.abs(usd('claude-haiku-5-5', { server_tool_use: { web_search_requests: 3 } }) - 0.03) < 1e-9, 'searches 1p each');

// 2. the two step deep dive
const dctx = { company: 'Acme Ltd', role: 'Engineer', location: 'Telford', days: 12, url: '', description: 'x', ch: null, officers: [] };
calls.length = 0; mode = {};
let r = await X.rfxResearch(dctx);
ok(r.method === 'claude-haiku-5-5 search, claude-sonnet-5-5 write up', 'two step route used: ' + r.method);
ok(r.ai.people[0].name === 'Jane Smith', 'brief comes back');
ok(calls.length === 2, 'two AI calls');
ok(calls[0].model === 'claude-haiku-5-5', 'search step on Haiku 5.5');
const ws = calls[0].tools.find(t => t.name === 'web_search'), wf = calls[0].tools.find(t => t.name === 'web_fetch');
ok(ws.max_uses === 3, '3 web searches max');
ok(wf.max_uses === 3 && wf.max_content_tokens === 5000, '3 page reads, 5000 tokens each');
ok(!calls[0].tools.some(t => t.name === 'record_company_research'), 'search step does not write the record');
ok(calls[1].model === 'claude-sonnet-5-5', 'write up on Sonnet 5.5');
ok(calls[1].tools.length === 1 && calls[1].tools[0].name === 'record_company_research', 'write up cannot search');
ok(calls[1].tool_choice.type === 'auto', 'Sonnet 5.5 is not forced (it thinks first)');
ok(calls[1].messages[0].content.includes('SWITCHBOARD: 01952 000000'), 'write up gets the notes');
ok(calls[1].messages[0].content.includes('https://www.linkedin.com/in/jane-hr'), 'write up gets the search results seen');
ok(/You cannot search/.test(calls[1].system) && !/Use web search and fetch/.test(calls[1].system), 'write up system prompt says notes only');
ok(/at most 3 web searches and 3 page fetches/.test(calls[0].system), 'search prompt states the limits');
const cost = X.aiUsd('claude-haiku-5-5', { input_tokens: 60000, output_tokens: 900, server_tool_use: { web_search_requests: 3 } }).usd + X.aiUsd('claude-sonnet-5-5', { input_tokens: 4000, output_tokens: 1500 }).usd;
ok(cost < 0.07 && cost > 0.03, 'about 5 cents a dive with these sizes: $' + cost.toFixed(4));
const old = X.aiUsd('claude-sonnet-4-6', { input_tokens: 80000, output_tokens: 2500, server_tool_use: { web_search_requests: 4 } }).usd;
ok(old > cost * 4, `old route about $${old.toFixed(2)}, new $${cost.toFixed(3)}`);

// write up that talks before calling the tool gets asked again
calls.length = 0; mode = { noToolFirst: true };
r = await X.rfxResearch(dctx);
ok(r.ai && calls.length === 3 && calls[2].messages.length === 3, 'write up is asked again if it does not call the tool');

// Sonnet 5.5 refused: falls back to Sonnet 4.6 forced
calls.length = 0; mode = { refuse: ['claude-sonnet-5-5'] };
r = await X.rfxResearch(dctx);
ok(r.method === 'claude-haiku-5-5 search, claude-sonnet-4-6 write up', 'write up falls back: ' + r.method);
ok(calls[calls.length - 1].tool_choice.type === 'tool', 'Sonnet 4.6 write up is forced');

// Haiku 5.5 refused: one step fallback on Sonnet 4.6 with the search cap
calls.length = 0; mode = { refuse: ['claude-haiku-5-5'] };
r = await X.rfxResearch(dctx);
ok(/one step \(fallback\)/.test(r.method) && r.problems.length === 1, 'search refused falls back to one step: ' + r.method);
const single = calls.find(c => c.model === 'claude-sonnet-4-6');
ok(single.tools.find(t => t.name === 'web_search').max_uses === 3, 'fallback also capped at 3 searches');

// budget stop is never retried on another model
calls.length = 0;
const saveReply = ctx.rfxAnthropic;
ctx.rfxAnthropic = async () => { const e = new Error('budget'); e.aiBudget = true; throw e; };
await assert.rejects(() => X.rfxResearch(dctx), /budget/); n++;
ctx.rfxAnthropic = saveReply;

// 3. saved deep dives
const now = Date.parse('2026-12-07T12:00:00Z');
const rows = [
  { id: 'a', company: 'Acme Ltd', role: 'Engineer', dive_status: 'done', dive_json: '{"at":"x"}', dive_at: '2026-11-20T10:00:00Z' },
  { id: 'b', company: 'ACME Limited', role: 'Fitter', dive_status: 'done', dive_json: '{"at":"y"}', dive_at: '2026-12-01T10:00:00Z' },
  { id: 'c', company: 'Acme', role: 'Welder', dive_status: '', dive_json: '' },
  { id: 'd', company: 'Other Co', role: 'Driver', dive_status: 'done', dive_json: '{}', dive_at: '2026-10-01T10:00:00Z' },
  { id: 'e', company: 'Acme', role: 'Old', dive_status: 'failed', dive_json: '{}', dive_at: '2026-12-06T10:00:00Z' },
];
ok(X.rfxSavedDiveFor(rows, rows[2], now, 30).id === 'b', 'newest saved dive for the same company is reused');
ok(X.rfxSavedDiveFor(rows, rows[3], now, 30) === null, 'older than 30 days is not reused');
ok(X.rfxSavedDiveFor(rows, rows[3], now, 90).id === 'd', 'window follows the setting');
ok(X.rfxSavedDiveFor(rows, rows[2], now, 0) === null, '0 days turns saving off');
ok(X.rfxSavedDiveFor(rows, { company: 'Nobody' }, now, 30) === null, 'no match, no reuse');
ok(X.rfxSavedDiveFor(rows, { company: '' }, now, 30) === null, 'blank company never matches');

// the deep dive itself: reuse branch before the allowance, refresh skips it, budget stop not swallowed
const dd = src.slice(src.indexOf('async function rfxDeepDive('), src.indexOf('/* ---------- the search run ---------- */'));
ok(dd.indexOf('if (!o.refresh && RFX_CACHE_DAYS > 0)') < dd.indexOf('await rfxDiveAllowance()'), 'saved dive checked before the monthly allowance (reuse is free)');
ok(/rfx_dive_reuse_/.test(dd) && /reused: true/.test(dd), 'reuse is counted and flagged');
ok(/if \(e\.aiBudget\) throw e;/.test(dd), 'budget stop shows as an error, not an empty dive');
ok(/method,\n/.test(dd), 'route kept on the dive');
ok(/refresh: !!\(req\.body && req\.body\.refresh\)/.test(src), 'route passes refresh');

// 4. outreach drafts
calls.length = 0; mode = {};
let d = await X.callClaudeTool({ system: 'S', content: [{ type: 'text', text: 'x' }], tool: { name: 'write_email', input_schema: {} }, maxTokens: 700, model: X.OUTREACH_MODEL, fallbackModel: 'claude-sonnet-4-6' });
ok(X.OUTREACH_MODEL === 'claude-haiku-5-5', 'outreach on Haiku 5.5');
ok(d.subject && calls.length === 1 && calls[0].model === 'claude-haiku-5-5', 'one Haiku call');
ok(calls[0].tool_choice.type === 'auto' && calls[0].temperature === undefined && calls[0].max_tokens >= 2800, 'Haiku 5.5: auto tool choice, no temperature, room to think');
calls.length = 0; mode = { refuse: ['claude-haiku-5-5'] };
d = await X.callClaudeTool({ system: 'S', content: [], tool: { name: 'write_email', input_schema: {} }, maxTokens: 700, model: X.OUTREACH_MODEL, fallbackModel: 'claude-sonnet-4-6' });
ok(d.subject && calls[1].model === 'claude-sonnet-4-6' && calls[1].tool_choice.type === 'tool' && calls[1].temperature === 0.2, 'refused: falls back to Sonnet 4.6 as before');
calls.length = 0; mode = {};
await X.callClaudeTool({ system: 'S', content: [], tool: { name: 'write_email', input_schema: {} }, maxTokens: 900 });
ok(calls[0].model === 'claude-sonnet-4-6' && calls[0].tool_choice.type === 'tool', 'other features (submissions etc) unchanged');
ok(/maxTokens: 700, model: OUTREACH_MODEL, fallbackModel: SUBMISSION_MODEL/.test(src), 'outreach route uses it');

// 5. page
ok(/rfxRunDive\(refresh\)/.test(page) && /refresh \? \{refresh: true\} : \{\}/.test(page), 'page sends refresh only when refreshing');
ok(/Refresh \(runs a new deep dive\)/.test(page), 'refresh button');
ok(/reused for free/.test(page), 'reused dive is labelled');
ok(/Cost per deep dive this month/.test(page), 'cost per dive tile');
ok(!/15p to 30p/.test(page), 'old cost wording gone');
ok(!/[\u2013\u2014]/.test(take('RFX_NOTES_SYSTEM') + take('rfxResearch') + take('rfxSavedDiveFor')), 'no em dashes in the new server text');

console.log(`test-ai-cost-79: ${n} checks passed`);
