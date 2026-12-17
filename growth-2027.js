// Build 86: 2027 Growth Map.
// Source: World Economic Forum, Future of Jobs Report 2027 (published 2026), jobs to 2032.
// Two lists Daniel Brown asked us to work from (17 Dec 2026):
//   fastest growing (by growth rate) and largest growing (by number of jobs), and the matching declining lists.
// Track: "specialist" = higher fee, fewer roles (Daniel Brown's sectors by default)
//        "volume"     = most placements, fits Perm Bridge and temp to perm (Ella's core sectors by default)
// Pure data and helpers, no I/O, so it can be tested on its own.

export const SOURCE_LINE = 'World Economic Forum, Future of Jobs Report 2027: fastest and largest growing jobs to 2032';

// Every growing role: one Role Finder saved search each.
// keywords: phrases for Adzuna and Reed (max 8, comma separated). exclude: words that make an advert not this role.
// match: role titles that count as this growth role when tagging adverts.
export const GROWTH_ROLES = [
  // fastest growing (rate)
  { key: 'security-management', title: 'Security management specialists', list: 'fastest', rank: 1, track: 'specialist', sector: 'IT and Technology',
    keywords: 'security manager, head of security, security operations manager, physical security manager', exclude: 'guard, door supervisor, retail security officer',
    match: [/security (operations )?manager/, /head of (information |cyber )?security/, /security management/] },
  { key: 'process-automation', title: 'Process automation specialists', list: 'fastest', rank: 2, track: 'specialist', sector: 'AI and Emerging Technologies',
    keywords: 'automation engineer, process automation, RPA developer, controls engineer, PLC engineer', exclude: 'test automation',
    match: [/automation (engineer|specialist|developer|lead|manager)/, /\brpa\b/, /process automation/, /controls engineer/, /\bplc\b/] },
  { key: 'ai-ml', title: 'AI and machine learning specialists', list: 'fastest', rank: 3, track: 'specialist', sector: 'AI and Emerging Technologies',
    keywords: 'machine learning engineer, AI engineer, artificial intelligence, MLOps, LLM engineer', exclude: 'trainer, data annotation',
    match: [/machine learning/, /\bai (engineer|specialist|developer|lead|scientist|architect)/, /artificial intelligence/, /\bmlops\b/, /\bllm\b/] },
  { key: 'iot', title: 'Internet of Things specialists', list: 'fastest', rank: 4, track: 'specialist', sector: 'IT and Technology',
    keywords: 'IoT engineer, IoT developer, embedded engineer, connected devices', exclude: '',
    match: [/\biot\b/, /internet of things/, /embedded (software )?engineer/, /connected devices/] },
  { key: 'data-warehousing', title: 'Data warehousing specialists', list: 'fastest', rank: 5, track: 'specialist', sector: 'IT and Technology',
    keywords: 'data engineer, data warehouse, Snowflake, data platform engineer, ETL developer', exclude: '',
    match: [/data (engineer|warehouse|platform)/, /\betl\b/, /snowflake/, /databricks/] },
  { key: 'information-security', title: 'Information security analysts', list: 'fastest', rank: 6, track: 'specialist', sector: 'IT and Technology',
    keywords: 'cyber security analyst, information security analyst, SOC analyst, penetration tester, security engineer', exclude: '',
    match: [/cyber/, /information security/, /\bsoc analyst/, /penetration test/, /security (engineer|analyst|architect)/, /infosec/] },
  { key: 'actuarial-statistics', title: 'Mathematicians, actuaries and statisticians', list: 'fastest', rank: 7, track: 'specialist', sector: 'Accountancy and Finance',
    keywords: 'actuary, actuarial analyst, statistician, quantitative analyst', exclude: '',
    match: [/actuar/, /statistician/, /quantitative analyst/, /\bquant\b/, /mathematician/] },
  { key: 'full-stack', title: 'Full stack engineers', list: 'fastest', rank: 9, track: 'specialist', sector: 'IT and Technology',
    keywords: 'full stack developer, full stack engineer, fullstack developer', exclude: '',
    match: [/full ?stack/] },
  { key: 'big-data', title: 'Big data specialists', list: 'fastest', rank: 10, track: 'specialist', sector: 'IT and Technology',
    keywords: 'big data engineer, Hadoop, Spark engineer, data architect', exclude: '',
    match: [/big data/, /hadoop/, /\bspark\b/, /data architect/] },
  { key: 'broadcasting', title: 'Broadcasting technicians', list: 'fastest', rank: 11, track: 'specialist', sector: 'Engineering and Technical',
    keywords: 'broadcast engineer, broadcast technician, AV technician, media systems engineer', exclude: '',
    match: [/broadcast (engineer|technician)/, /\bav technician/, /audio visual (engineer|technician)/] },
  { key: 'ev-autonomous', title: 'Autonomous and electric vehicle specialists', list: 'fastest', rank: 12, track: 'specialist', sector: 'Engineering and Technical',
    keywords: 'EV technician, electric vehicle engineer, battery engineer, EV charging engineer, high voltage technician', exclude: '',
    match: [/\bev\b/, /electric vehicle/, /battery (engineer|technician)/, /high voltage (technician|engineer)/, /autonomous/, /charge ?point/] },
  { key: 'solar', title: 'Solar energy installation and system engineers', list: 'fastest', rank: 13, track: 'specialist', sector: 'Engineering and Technical',
    keywords: 'solar PV installer, solar engineer, renewable energy engineer, heat pump engineer, battery storage engineer', exclude: '',
    match: [/solar/, /\bpv\b/, /renewable/, /heat pump/, /battery storage/] },
  { key: 'data-analysts', title: 'Data analysts and scientists', list: 'fastest', rank: 14, track: 'specialist', sector: 'AI and Emerging Technologies',
    keywords: 'data analyst, data scientist, BI analyst, Power BI developer, insight analyst', exclude: 'data entry',
    match: [/data (analyst|scientist)/, /\bbi (analyst|developer)/, /power bi/, /insight analyst/] },
  { key: 'environmental', title: 'Environmental engineers', list: 'fastest', rank: 15, track: 'specialist', sector: 'Engineering and Technical',
    keywords: 'environmental engineer, environmental consultant, sustainability engineer, net zero engineer', exclude: '',
    match: [/environmental (engineer|consultant|advisor|manager)/, /sustainability (engineer|manager|consultant)/, /net zero/] },
  // nurses are 8th fastest and 3rd largest: one search, counted once
  { key: 'nurses', title: 'Nurses', list: 'both', rank: 3, track: 'volume', sector: 'Health and Social Care',
    keywords: 'registered nurse, RGN, RMN, nurse practitioner, clinical nurse', exclude: 'nursery, veterinary',
    match: [/(?<!nursery )\bnurse\b/, /\brgn\b/, /\brmn\b/, /nursing (manager|lead|home)/] },
  // largest growing (number of jobs)
  { key: 'agriculture', title: 'Agricultural workers', list: 'largest', rank: 1, track: 'volume', sector: 'Manufacturing and Industrial',
    keywords: 'farm worker, agricultural worker, farm manager, tractor driver, livestock', exclude: '',
    match: [/farm (worker|hand|manager|assistant)/, /agricultur/, /tractor driver/, /livestock/, /stockperson/] },
  { key: 'construction-trades', title: 'Construction trades workers', list: 'largest', rank: 2, track: 'volume', sector: 'Construction and Infrastructure',
    keywords: 'joiner, bricklayer, electrician, plumber, carpenter, plasterer, groundworker, site supervisor', exclude: 'apprentice recruiter',
    match: [/joiner/, /bricklayer/, /electrician/, /plumber/, /carpenter/, /plasterer/, /groundwork/, /scaffold/, /roofer/, /site (supervisor|manager)/] },
  { key: 'horticulture', title: 'Gardeners, horticultural and nursery workers', list: 'largest', rank: 4, track: 'volume', sector: 'Manufacturing and Industrial',
    keywords: 'gardener, horticulture, landscaper, grounds maintenance, plant nursery', exclude: 'nursery nurse, nursery practitioner',
    match: [/gardener/, /horticultur/, /landscap/, /grounds (maintenance|person|keeper)/, /greenkeeper/] },
  { key: 'food-service', title: 'Food and beverage serving workers', list: 'largest', rank: 5, track: 'volume', sector: 'Catering and Hospitality',
    keywords: 'catering assistant, chef, kitchen porter, waiter, bar staff, front of house, hospitality supervisor', exclude: '',
    match: [/catering/, /\bchef\b/, /kitchen (porter|assistant)/, /waiter|waitress|waiting staff/, /bar (staff|person|tender)/, /front of house/, /barista/, /hospitality/] },
  { key: 'hgv-bus', title: 'Heavy truck and bus drivers', list: 'largest', rank: 6, track: 'volume', sector: 'Driving and Logistics',
    keywords: 'HGV driver, Class 1 driver, Class 2 driver, LGV driver, bus driver, PCV driver', exclude: 'trainee',
    match: [/\bhgv\b/, /\blgv\b/, /class (1|2|one|two|c\+?e?) driver/, /\bc\+?e\b driver/, /bus driver/, /\bpcv\b/, /coach driver/] },
  { key: 'social-work', title: 'Social work and counselling professionals', list: 'largest', rank: 7, track: 'volume', sector: 'Health and Social Care',
    keywords: 'social worker, counsellor, family support worker, mental health practitioner', exclude: '',
    match: [/social worker/, /counsell?or/, /family support/, /mental health (practitioner|worker|nurse)/, /psychotherapist/] },
  { key: 'health-tech', title: 'Health technologists and technicians', list: 'largest', rank: 8, track: 'volume', sector: 'Health and Social Care',
    keywords: 'healthcare technician, radiographer, biomedical scientist, pharmacy technician, laboratory technician, medical device engineer', exclude: '',
    match: [/radiograph/, /biomedical/, /pharmacy technician/, /(medical|clinical|laboratory|lab) (technician|technologist|scientist)/, /medical device/, /sonograph/] },
  { key: 'food-processing', title: 'Food processing workers', list: 'largest', rank: 9, track: 'volume', sector: 'Manufacturing and Industrial',
    keywords: 'food production operative, food process operator, butcher, baker, food factory, production operative food', exclude: '',
    match: [/food (production|process|factory|manufactur)/, /butcher/, /\bbaker\b/, /bakery/, /meat process/] },
  { key: 'personal-care', title: 'Personal care workers', list: 'largest', rank: 10, track: 'volume', sector: 'Health and Social Care',
    keywords: 'care assistant, support worker, healthcare assistant, domiciliary carer, senior carer', exclude: 'customer care',
    match: [/(?<!customer )care (assistant|worker)/, /support worker/, /healthcare assistant/, /\bcarer\b/, /domiciliary/, /senior carer/] },
  { key: 'cleaning', title: 'Janitors and other building cleaners', list: 'largest', rank: 12, track: 'volume', sector: 'Construction and Infrastructure',
    keywords: 'cleaner, cleaning operative, caretaker, janitor, facilities assistant', exclude: 'window cleaner self employed',
    match: [/cleaner/, /cleaning operative/, /caretaker/, /janitor/, /facilities assistant/, /housekeep/] },
  { key: 'construction-labour', title: 'Construction labourers', list: 'largest', rank: 13, track: 'volume', sector: 'Construction and Infrastructure',
    keywords: 'construction labourer, general labourer, site labourer, CSCS labourer, groundworker', exclude: '',
    match: [/labourer/, /cscs/] },
  { key: 'delivery-drivers', title: 'Light truck or delivery services drivers', list: 'largest', rank: 14, track: 'volume', sector: 'Driving and Logistics',
    keywords: 'delivery driver, van driver, 7.5 tonne driver, multi drop driver, courier driver', exclude: 'self employed',
    match: [/delivery driver/, /van driver/, /7\.5 ?(t|tonne)/, /multi ?drop/, /courier/] },
  { key: 'early-years', title: 'Primary school and early childhood teachers', list: 'largest', rank: 15, track: 'volume', sector: 'Health and Social Care',
    keywords: 'nursery practitioner, early years practitioner, early years teacher, nursery manager, primary teacher', exclude: '',
    match: [/early years/, /nursery (practitioner|nurse|manager|teacher|room leader)/, /primary (school )?teacher/] },
];
// Fishing and hunting workers (11th largest) are on the WEF list but not worked by Live 2 Help: no search.
export const NOT_WORKED = ['Fishing and hunting workers'];

// Roles shrinking on either list: shown as Low priority in Role Finder.
export const DECLINING_ROLES = [
  { title: 'Postal workers', match: [/postal (worker|officer)/, /postman|postwoman/] },
  { title: 'Data entry clerks', match: [/data entry/, /data input/] },
  { title: 'Material-recording and stock-keeping clerks', match: [/stock (clerk|controller|keeper)/, /inventory clerk/, /stores clerk/] },
  { title: 'Web developers', match: [/web (developer|designer)/, /wordpress developer/] },
  { title: 'Administrative assistants', match: [/admin(istrative|istration)? (assistant|clerk|officer)/, /office (assistant|junior)/] },
  { title: 'Accounting, bookkeeping and payroll clerks', match: [/bookkeep/, /payroll (clerk|administrator|assistant)/, /accounts (clerk|assistant|administrator)/, /purchase ledger/, /sales ledger/] },
  { title: 'Bank tellers and related clerks', match: [/bank (teller|cashier|clerk)/] },
  { title: 'Legal secretaries', match: [/legal secretary/] },
  { title: 'Software testers', match: [/software tester/, /(manual )?(qa|test) (analyst|engineer|tester)/] },
  { title: 'Customer service workers', match: [/customer service/, /customer support (advisor|agent|assistant)/, /call centre/, /contact centre/] },
  { title: 'Cashiers', match: [/cashier/, /checkout operator/] },
  { title: 'Handicraft workers', match: [/handicraft/] },
  { title: 'Telemarketers', match: [/telemarket/, /telesales/, /outbound caller/] },
  { title: 'Street and door-to-door sales workers', match: [/door to door/, /door-to-door/, /field sales canvass/, /canvasser/] },
  { title: 'Executive assistants', match: [/executive assistant/, /\bpa to\b/, /personal assistant/] },
  { title: 'Shop salespeople', match: [/sales assistant/, /retail assistant/, /shop assistant/] },
  { title: 'Accountants and auditors', match: [/\baccountant\b/, /auditor/, /audit (senior|associate)/] },
  { title: 'Recruiters', match: [/recruit(er|ment consultant|ment resourcer)/, /talent acquisition/] },
  { title: 'Graphic designers', match: [/graphic designer/] },
  { title: 'Paralegals and legal assistants', match: [/paralegal/, /legal assistant/] },
];

// Company Finder industries: Companies House SIC codes (UK SIC 2007) for the employers behind the growing roles.
export const INDUSTRIES = [
  { key: 'cyber-it', label: 'Cyber security and IT services', sector: 'IT and Technology', track: 'specialist', roles: ['security-management', 'information-security', 'iot', 'full-stack'],
    sic: ['62020', '62090', '80200'] },
  { key: 'software-data-ai', label: 'Software, data and AI', sector: 'AI and Emerging Technologies', track: 'specialist', roles: ['ai-ml', 'data-warehousing', 'big-data', 'data-analysts', 'full-stack'],
    sic: ['62011', '62012', '63110', '63120'] },
  { key: 'automation-iot', label: 'Automation, robotics and IoT manufacturing', sector: 'Engineering and Technical', track: 'specialist', roles: ['process-automation', 'iot'],
    sic: ['28990', '26511', '26300', '33200', '27900'] },
  { key: 'renewables-solar', label: 'Solar, renewables and energy', sector: 'Engineering and Technical', track: 'specialist', roles: ['solar'],
    sic: ['35110', '27110', '43210'] },
  { key: 'ev-automotive', label: 'Electric vehicles and automotive technology', sector: 'Engineering and Technical', track: 'specialist', roles: ['ev-autonomous'],
    sic: ['29100', '29310', '27200', '29320'] },
  { key: 'environmental', label: 'Environmental engineering and waste', sector: 'Engineering and Technical', track: 'specialist', roles: ['environmental'],
    sic: ['71121', '71129', '39000', '38110', '38320'] },
  { key: 'actuarial-research', label: 'Actuarial, risk and research', sector: 'Accountancy and Finance', track: 'specialist', roles: ['actuarial-statistics'],
    sic: ['66210', '73200', '72190'] },
  { key: 'broadcast-media', label: 'Broadcasting and media production', sector: 'Engineering and Technical', track: 'specialist', roles: ['broadcasting'],
    sic: ['60100', '60200', '59113'] },
  { key: 'healthcare', label: 'Private healthcare, nursing and care homes', sector: 'Health and Social Care', track: 'volume', roles: ['nurses', 'health-tech', 'personal-care'],
    sic: ['86101', '86900', '87100', '87300'] },
  { key: 'home-care-social', label: 'Home care, social care and counselling', sector: 'Health and Social Care', track: 'volume', roles: ['personal-care', 'social-work'],
    sic: ['88100', '87200', '88990'] },
  { key: 'construction', label: 'Construction and building trades', sector: 'Construction and Infrastructure', track: 'volume', roles: ['construction-trades', 'construction-labour'],
    sic: ['41201', '41202', '43390', '43290', '42990'] },
  { key: 'haulage-logistics', label: 'Haulage, delivery and passenger transport', sector: 'Driving and Logistics', track: 'volume', roles: ['hgv-bus', 'delivery-drivers'],
    sic: ['49410', '53202', '52103', '49319'] },
  { key: 'food-manufacturing', label: 'Food manufacturing and processing', sector: 'Manufacturing and Industrial', track: 'volume', roles: ['food-processing'],
    sic: ['10110', '10130', '10710', '10890', '10850'] },
  { key: 'hospitality-catering', label: 'Contract catering and hospitality', sector: 'Catering and Hospitality', track: 'volume', roles: ['food-service'],
    sic: ['56290', '56210', '56101'] },
  { key: 'agri-horticulture', label: 'Farming, horticulture and landscaping', sector: 'Manufacturing and Industrial', track: 'volume', roles: ['agriculture', 'horticulture'],
    sic: ['01110', '01130', '01300', '01410', '81300'] },
  { key: 'facilities-cleaning', label: 'Facilities and commercial cleaning', sector: 'Construction and Infrastructure', track: 'volume', roles: ['cleaning'],
    sic: ['81210', '81100', '81229'] },
  { key: 'early-years', label: 'Nurseries and early years', sector: 'Health and Social Care', track: 'volume', roles: ['early-years'],
    sic: ['85100', '88910'] },
];

export const SEARCH_PREFIX = 'g27-';
export const SEED_MARKER = '__seed-growth-2027-searches-v1';

// The Role Finder saved search for each growth role, UK wide.
// Deep dives stay off (they cost AI money); direct employers only; adverts up to 21 days old.
export function seedSearches(ownerFor, now) {
  return GROWTH_ROLES.map(r => ({
    id: SEARCH_PREFIX + r.key,
    name: `2027 Growth: ${r.title}`,
    keywords: r.keywords,
    exclude: r.exclude || '',
    location: 'UK',
    distance_miles: '',
    salary_min: '', salary_max: '',
    min_days: '0', max_days: '21',
    sources: 'adzuna,reed',
    direct_only: 'yes',
    auto_deep_dive: 'no',
    active: 'yes',
    owner: (ownerFor && ownerFor(r.sector)) || (r.track === 'volume' ? 'ella' : 'dan'),
    last_run: '', last_found: '',
    created_at: now || '',
  }));
}

// UK wide growth searches run on Mondays and Thursdays only, so the job board limits are not used up.
// Run now on a single search always works.
export const GROWTH_RUN_DAYS = ['Mon', 'Thu'];
export function isGrowthSearch(s) { return String((s && s.id) || '').startsWith(SEARCH_PREFIX); }
export function growthSearchRunsToday(s, dow) { return !isGrowthSearch(s) || GROWTH_RUN_DAYS.includes(dow); }
// Pages fetched per phrase: growth searches take one page from each board (50 Adzuna, 100 Reed)
export function pagesFor(s, normal) { return isGrowthSearch(s) ? 1 : normal; }

const norm = t => ' ' + String(t || '').toLowerCase().replace(/[^a-z0-9+.\- ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';

// Tag an advert title. Growth wins over declining (e.g. "cyber security analyst" is growth, not a software tester).
export function tagRole(role) {
  const t = norm(role);
  if (!t.trim()) return null;
  for (const r of GROWTH_ROLES) if (r.match.some(re => re.test(t))) return { k: 'g', key: r.key, t: r.title, track: r.track, sector: r.sector };
  for (const r of DECLINING_ROLES) if (r.match.some(re => re.test(t))) return { k: 'd', t: r.title };
  return null;
}

// Role Finder score: growth adverts move up, declining ones move down. Stays 0 to 100.
export const SCORE_BONUS = 10;
export function adjustScore(score, tag) {
  const s = Number(score) || 0;
  if (!tag) return s;
  return Math.max(0, Math.min(100, s + (tag.k === 'g' ? SCORE_BONUS : -SCORE_BONUS)));
}

// Companies House last accounts type -> size used by Company Finder.
// Micro, dormant and no accounts yet are left out: they rarely pay agency fees.
export function sizeFromAccounts(type) {
  const t = String(type || '').toLowerCase();
  if (!t || t === 'null' || t === 'dormant' || t === 'no-accounts-type-available' || t === 'initial') return null;
  if (t === 'micro-entity') return 'Micro';
  if (['full', 'group', 'medium', 'audited-abridged', 'partial-exemption'].includes(t)) return 'Medium or larger';
  return 'Small';
}
export function sizeWorked(size) { return size === 'Small' || size === 'Medium or larger'; }

export function industryByKey(key) { return INDUSTRIES.find(i => i.key === key) || null; }
export function roleByKey(key) { return GROWTH_ROLES.find(r => r.key === key) || null; }

// Advanced search query for one page of companies in an industry.
// incorporated_to keeps out companies under two years old.
export function advancedSearchPath(ind, { location, startIndex, size, today }) {
  const p = new URLSearchParams();
  ind.sic.forEach(c => p.append('sic_codes', c));
  p.set('company_status', 'active');
  p.set('company_type', 'ltd,plc');
  const d = new Date((today || new Date().toISOString().slice(0, 10)) + 'T00:00:00Z');
  d.setUTCFullYear(d.getUTCFullYear() - 2);
  p.set('incorporated_to', d.toISOString().slice(0, 10));
  if (location && !/^(uk|united kingdom|uk wide|uk-wide|nationwide|gb|great britain)$/i.test(String(location).trim())) p.set('location', String(location).trim());
  p.set('size', String(size || 100));
  p.set('start_index', String(startIndex || 0));
  return '/advanced-search/companies?' + p.toString();
}

// One Companies House advanced search item -> Company Finder row fields
export function fromChItem(it, ind) {
  const a = it.registered_office_address || {};
  return {
    company_number: String(it.company_number || ''),
    name: String(it.company_name || '').trim(),
    industry: ind.key, sector: ind.sector, track: ind.track,
    address: [a.address_line_1, a.address_line_2, a.locality, a.region, a.postal_code].filter(Boolean).join(', '),
    locality: a.locality || a.region || '',
    postcode: a.postal_code || '',
    created: it.date_of_creation || '',
    sic: (it.sic_codes || []).join(','),
  };
}

// Growing role titles an industry hires, for the lead notes and the page
export function industryRoleTitles(ind) {
  return (ind.roles || []).map(k => (roleByKey(k) || {}).title).filter(Boolean);
}

// ---------- Build 87: 2027 Growth in Gap Briefs and cold outreach ----------

// Company Finder leads carry role_seen "2027 Growth: <role titles>". That is not an advert, so cold emails must not say they were advertising it.
export function isGrowthSeen(roleSeen) { return /^\s*2027 Growth\b/i.test(String(roleSeen || '')); }
export function growthTitlesFromSeen(roleSeen) {
  const m = String(roleSeen || '').match(/^\s*2027 Growth:\s*(.+)$/i);
  return m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [];
}
// "a, b and c" in lower case, at most two titles
export function titleList(titles) {
  const t = (titles || []).slice(0, 2).map(x => x.charAt(0).toLowerCase() + x.slice(1));
  return t.length > 1 ? t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1] : (t[0] || '');
}
// Is this cold contact a 2027 Growth one, and which growing roles to name
export function growthContext(c) {
  const seen = String((c && c.roleSeen) || '');
  if (isGrowthSeen(seen)) return { growth: true, advert: false, titles: growthTitlesFromSeen(seen) };
  const t = seen ? tagRole(seen) : null;
  if (t && t.k === 'g') return { growth: true, advert: true, titles: [t.t] };
  return { growth: false, advert: !!seen, titles: [] };
}

// One 2027 Growth problem per sector for the Problem chart (Gap Briefs rotate through them, cold emails prefer them for growth contacts).
// Qualitative only, no figures, in line with the rest of the chart.
export const GROWTH_PROBLEMS = [
  { id: 'g27-it', sector: 'IT and Technology',
    problem: 'Cyber security, data and full stack roles are among the fastest growing jobs to 2032, so every employer is about to chase the same small pool.',
    impact: 'Security and data projects wait for people, salaries climb mid-process and offers are lost to faster employers.',
    root_cause: 'Hiring starts when the role opens instead of building a bench of screened people before the demand arrives.',
    questions: 'Which technical roles do you expect to add in 2027?\nHow long did your last security or data hire take?\nWho covers that work today while a seat is empty?' },
  { id: 'g27-ai', sector: 'AI and Emerging Technologies',
    problem: 'AI, machine learning, automation and data roles are top of the World Economic Forum fastest growing jobs list to 2032.',
    impact: 'Automation plans stall for want of the people to build and run them, and consultants fill the gap at a premium.',
    root_cause: 'Job specs written for a unicorn, and no plan to grow skills from inside alongside outside hires.',
    questions: 'Which automation or AI projects are planned for 2027?\nDo you have the people to deliver them today?\nWould you hire, train from within, or both?' },
  { id: 'g27-eng', sector: 'Engineering and Technical',
    problem: 'Solar, electric vehicle, environmental and automation engineers are among the fastest growing roles to 2032, and the trained pool is small.',
    impact: 'Green and automation contracts are won but delivery slips, and engineers are poached mid-project.',
    root_cause: 'Few employers are building the pipeline now, with apprenticeships, cross-training and screened candidates ready to go.',
    questions: 'Are solar, EV or automation projects on your 2027 plan?\nWho in your team could be cross-trained into them?\nHow quickly could you add two engineers if a big contract landed?' },
  { id: 'g27-health', sector: 'Health and Social Care',
    problem: 'Nurses, care workers and health technicians are among the largest growing jobs to 2032, so competition for good people keeps rising.',
    impact: 'Rotas run on agency staff and overtime, quality suffers and good people burn out and leave.',
    root_cause: 'Recruiting in reaction to gaps instead of a steady pipeline, and retention treated separately from hiring.',
    questions: 'How much of your rota is covered by agency staff today?\nHow many care or nursing roles will you need in the first half of 2027?\nWhat does a good new starter need from week one to stay?' },
  { id: 'g27-con', sector: 'Construction and Infrastructure',
    problem: 'Construction trades and labourers are among the largest growing jobs to 2032, with more projects chasing the same people.',
    impact: 'Programmes slip, subcontract rates climb and the best trades go to whoever pays and moves fastest.',
    root_cause: 'Labour planned job by job, with no bank of reliable, vetted people to call on.',
    questions: 'Which projects start in the first quarter of 2027?\nDo you have the trades lined up for them?\nWould a temp to perm route help you try people before committing?' },
  { id: 'g27-drv', sector: 'Driving and Logistics',
    problem: 'HGV, bus and delivery drivers are among the largest growing jobs to 2032, while experienced drivers keep retiring.',
    impact: 'Vehicles stand idle, agency driver costs rise and customer delivery promises are missed.',
    root_cause: 'Little investment in new licence holders and no steady flow of vetted drivers.',
    questions: 'How many vehicles stood idle last month for want of a driver?\nHow many drivers do you expect to need in 2027?\nWould you take on newly qualified drivers with the right support?' },
  { id: 'g27-mfg', sector: 'Manufacturing and Industrial',
    problem: 'Food processing, agricultural and horticultural roles are among the largest growing jobs to 2032.',
    impact: 'Lines run short, overtime and agency use climb, and seasonal peaks hit output.',
    root_cause: 'Hiring for peaks at the last minute, with no pool of people who already know the work.',
    questions: 'When is your next peak in 2027?\nHow many extra people will it need?\nWould trying people on a temp to perm basis first suit you?' },
  { id: 'g27-cat', sector: 'Catering and Hospitality',
    problem: 'Food and beverage serving roles are among the largest growing jobs to 2032, so good front of house and kitchen staff are in demand.',
    impact: 'Service suffers, managers cover shifts themselves and good staff move for small pay rises.',
    root_cause: 'Constant re-hiring for the same roles instead of building a reliable core team.',
    questions: 'How many of your team joined in the last six months?\nWhich roles do you re-hire most often?\nWhat would a settled core team change for you in 2027?' },
  { id: 'g27-fin', sector: 'Accountancy and Finance',
    problem: 'Actuaries, statisticians and data analysts are among the fastest growing roles to 2032, while routine bookkeeping and payroll clerk roles shrink.',
    impact: 'Finance teams need more analysis and less data entry, and the people who can do both are hard to find.',
    root_cause: 'Roles defined as they were five years ago instead of the skills the team will need next.',
    questions: 'Which finance roles in your team will change most by 2027?\nDo you need more analysis or more processing?\nWho could you develop into that work?' },
];
export const PROBLEM_SEED_MARKER = '__seed-growth-2027-problems-v1';

// The 2027 Growth problem for a sector, when it is in the chart and active
export function growthProblemFor(sector, problems) {
  return (problems || []).find(p => String(p.id).startsWith('gp-g27-') && p.sector === sector && p.active !== 'FALSE') || null;
}

// Email 1 lines for a 2027 Growth contact (the server adds greeting, sign off and footer)
export function growthEmail1({ company, ownerFirst, sectorLower, titles, problem, question, advertRole }) {
  const list = titleList(titles);
  if (advertRole) {
    return { extra: `It is also one of the roles the World Economic Forum expects to grow most to 2032, so competition for good people will only increase from here.` };
  }
  const co = company || 'your business';
  return {
    subject: `Hiring for 2027 at ${co}`,
    body: `I'm ${ownerFirst} from Live 2 Help Recruitment. The World Economic Forum's latest Future of Jobs Report puts ${list || 'roles in your field'} among the fastest growing jobs to 2032, which means more employers chasing the same people from next year.\n\n` +
      `${problem}\n\nWe are building pools of screened ${list || sectorLower + ' candidates'} now, ahead of 2027, so our clients can hire in days rather than months.\n\n` +
      `${question || 'Are you planning to grow the team in 2027?'}\n\nIf recruitment sits with someone else, could you point me in the right direction?`,
  };
}
