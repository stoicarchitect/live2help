// Build 77.2: the two documents for a Perm Bridge placement.
//   contract - the temporary worker agreement, signed by the worker
//   adf      - the assignment details form (confirmation of placement), signed by the site manager who confirms the hours
// Pure: the words and the layout. Routes, tokens and storage are in server.js. Wording is drafted for Daniel Brown to approve.
// No em dashes anywhere in the documents.
//   confirm  - build 81: the Assignment Confirmation (Terms of Engagement v2.1, Schedule 1), which replaces the ADF for workers added from build 81
import crypto from 'crypto';

export const DOC_VERSION = { contract: '1.3 (December 2026)', adf: '1.1 (December 2026)', confirm: '1.0 (December 2026)' }; // 1.1: weekly pay on Fridays and weekly hours confirmation (build 78)
export const DOC_TITLES = { contract: 'Temporary Worker Agreement', adf: 'Assignment Details and Confirmation of Placement', confirm: 'Assignment Confirmation' };
export const CONSENT = {
  contract: 'I have read this agreement and I agree to it. I understand that it applies from the first day I started work on this assignment, and that the date I sign is shown in the signature record.',
  adf: 'I have read this form and I confirm, on behalf of my company, that the details and terms above are correct and agreed.',
  confirm: 'I have read this Assignment Confirmation and I confirm, on behalf of my company, that the details are correct and that the assignment runs on the Live 2 Help Terms of Engagement, version 2.1, including Schedule 1 (Perm Bridge).',
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = n => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ''; };
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : 0; };

// the facts a document is built from, taken from the placement, the client's billing record and the settings
export function docVars({ placement: p, billing, settings: st, fee, today, breakdown, otRate }) {
  const b = billing || {};
  return {
    company: p.company || '', regName: b.reg_name || p.company || '', siteAddress: b.reg_address || '',
    worker: p.candidate_name || '', role: p.role || '', startDate: p.start_date || '',
    hours: num(p.hours_per_week) || 37.5, payRate: num(p.pay_rate), otPayMult: num(p.ot_pay_mult) || st.ot_pay_mult,
    holidayMode: p.holiday_mode === 'rolled' ? 'rolled' : 'accrued',
    payFrequency: p.pay_frequency === 'monthly' ? 'monthly' : 'weekly',
    holidayPct: p.holiday_pct === '' || p.holiday_pct == null ? st.holiday_pct : num(p.holiday_pct),
    guaranteeStart: p.guarantee_start || p.start_date || '', guaranteeWeeks: num(p.guarantee_weeks) || st.guarantee_weeks,
    plannedTransfer: p.planned_transfer_date || '', chargeRate: num(p.charge_rate), otChargeMult: num(p.ot_charge_mult) || st.ot_charge_mult,
    termsDays: p.terms_days === '' || p.terms_days == null ? st.terms_days : num(p.terms_days), vatPct: p.vat_pct === '' || p.vat_pct == null ? st.vat_pct : num(p.vat_pct),
    po: p.po_number || '', contactName: p.billing_name || '', contactEmail: p.billing_email || '', hoursName: p.hours_confirm_name || '', hoursEmail: p.hours_confirm_email || '', cutoffHour: num(st.auto_confirm_hour) || 17,
    fee: fee || null, feeTermsDays: num(b.payment_terms_days) || 30, ref: String(p.id || '').toUpperCase(), prepared: today || '',
    // build 81
    type: p.assignment_type === 'trial' ? 'trial' : p.assignment_type === 'cover' ? 'cover' : '', clientFound: p.client_found === 'Yes', extHireUntil: p.ext_hire_until || '', site: p.site_address || '',
    breakdown: breakdown || null, otRate: otRate || 0,
    // build 92: the sickness section with day one SSP. Saved with each new document, so a contract made before keeps its words and version
    sickV: 92, sspRate: num(st.ssp_weekly_rate) || 123.25, sspPct: num(st.ssp_pct) || 80, qualDays: qualDaysText(p.qual_days),
  };
}

const row = (k, v) => [k, v];
const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
function qualDaysText(q) {
  const d = [...new Set(String(q || '').split(/[^0-9]+/).map(Number).filter(n => n >= 1 && n <= 7))].sort((a, b) => a - b);
  const list = d.length ? d : [1, 2, 3, 4, 5];
  if (list.join(',') === '1,2,3,4,5') return 'Monday to Friday';
  return list.map(n => DAYS[n]).join(', ').replace(/, ([^,]+)$/, ' and $1');
}
// build 92: sickness, for contracts made from build 92 on
function sickBlocks(v) {
  return [{ h: '6. Sickness and absence' },
    { p: ['If you are too ill to work, call or message both us and the client before your shift starts on your first day off, and tell us when you expect to return. Keep us up to date while you are off.',
      'For an absence of up to 7 days in a row, counting days you do not normally work, you can self-certify: we will ask you to confirm the dates and the reason. If you are off for more than 7 days in a row, you must give us a fit note from your doctor or hospital, and a new one before each fit note runs out.',
      `You are entitled to **Statutory Sick Pay (SSP) from your first day off sick**, for the days you normally work (${v.qualDays}). SSP is the lower of the statutory weekly rate (${gbp(v.sspRate)} a week from April 2026, set by the government each April) and ${v.sspPct}% of your average weekly earnings, divided across the days you normally work. It is paid through our payroll with the rest of your pay, and is shown on your payslip. It can be paid for up to 28 weeks. We do not pay company sick pay on top of SSP.`,
      'Your holiday keeps building up while you are off sick. You must not take time off without agreement, except for sickness or an emergency. If you do not tell us you are off, or do not give us a fit note when one is needed, SSP may be held back for those days as the law allows.'] }];
}
function contractBlocks(v) {
  const hh = String(v.cutoffHour || 17).padStart(2, '0') + ':00';
  const hrs = `${v.hours} hours a week, as set by ${v.company}'s rota`;
  return {
    title: DOC_TITLES.contract, subtitle: `${v.worker} - ${v.role} at ${v.company}`, version: v.sickV ? DOC_VERSION.contract : v.type ? '1.2 (December 2026)' : '1.1 (December 2026)', // documents are rebuilt from their saved facts, so a contract keeps the version and words it was made with
    blocks: [
      { p: ['This agreement is between **Live 2 Help Recruitment Ltd** ("we", "us", the employment business) and **' + v.worker + '** ("you").'] },
      { h: '1. What this agreement is' },
      { p: [`We employ you under a contract of employment and supply you to ${v.company} (the "client") to work for them on a temporary assignment. You are our employee, paid through our payroll. You are not employed by the client while this agreement lasts. We do not have to find you work, and you do not have to accept any assignment we offer.`,
        `This agreement applies from ${longDate(v.startDate)}, the first day you started work on this assignment. It records the terms that have applied from that day. The date you sign is shown in the signature record at the end.`] },
      { h: '2. Your assignment' },
      { table: [row('Client', v.regName), row('Position', v.role), row('Place of work', v.site || v.siteAddress || 'The client site, as confirmed by the client'), row('Start date', longDate(v.startDate)), row('Hours', hrs),
        row('Expected length', v.plannedTransfer ? `Until you move to the client's own payroll, planned for ${longDate(v.plannedTransfer)}, or until the assignment ends sooner under section 9` : 'Until the assignment ends under section 9'), row('Day to day direction', `The client tells you what work to do and how. We remain your employer.`)] },
      { h: '3. Pay' },
      { table: [row('Hourly rate', `${gbp(v.payRate)} an hour, before tax and National Insurance`), row('Overtime', `Hours worked beyond ${v.hours} in a week, when the client has agreed them in advance, are paid at ${v.otPayMult} times your hourly rate`),
        row('Paid', v.payFrequency === 'monthly' ? 'Monthly through our payroll, in arrears, on the last working day of the month, for the confirmed hours of the weeks ending in that month' : 'Weekly through our payroll, in arrears. Each week runs Monday to Sunday and is paid on the Friday after (the working day before if that Friday is a bank holiday)'), row('Payslip', 'You will get a payslip for every payment')] },
      { p: [`We deduct income tax and National Insurance as the law requires. We will pay you for the hours you have worked whether or not the client has paid us. Each Monday we email you, and the client, the hours we have for the week before. Please check them and confirm, or tell us if anything is wrong, using the link in the email. If we have not heard from you by ${hh} on the Tuesday, we take the hours as right. We will not hold your pay back because of a delay on the client's side without good reason. If you think a payment is wrong, tell us and we will check it promptly.`] },
      { h: '4. Holiday' },
      { p: v.holidayMode === 'rolled'
        ? [`You are entitled to 5.6 weeks paid holiday each year, which includes bank holidays, in proportion to the time you work. Because your hours vary from week to week, your holiday pay is paid as you go: ${v.holidayPct}% of your pay for the hours you work is added to each week and shown separately on your payslip. Because it is paid as you go, you are not paid again when you take time off. Tell us and the client as early as you can before you want to take time off. Time off is agreed with the client.`]
        : [`You are entitled to 5.6 weeks paid holiday each year, which includes bank holidays, in proportion to the time you work. Your holiday builds up as you work, at ${v.holidayPct}% of the hours you work (about ${(v.hours * v.holidayPct / 100).toFixed(1)} hours of holiday for a ${v.hours} hour week). We keep a record of your balance and will tell you what it is whenever you ask.`,
          `When you take time off, you are paid for the holiday hours you take at your normal hourly rate, in the same way as for hours worked, and it is shown on your payslip. You can only take as much holiday as you have built up. Tell us and the client as early as you can before you want to take time off, and time off is agreed with the client. Holiday you have built up but not taken when this agreement ends, or when you move to the client's payroll, is paid to you in your final pay at your normal hourly rate. Holiday is not paid on top of your hourly rate while you are working.`] },
      { h: '5. Pension' },
      { p: ['You may be enrolled in a workplace pension under the auto-enrolment rules when you meet the age and earnings conditions. We will write to you if that applies.'] },
      ...(v.sickV ? sickBlocks(v) : [{ h: '6. Sickness and absence' },
        { p: ['If you cannot come to work, call or message both the client and us before your shift starts, and tell us when you expect to return. You may get Statutory Sick Pay if you qualify. You must not take time off without agreement, except for sickness or an emergency.'] }]),
      { h: '7. Your conduct and safety at work' },
      { p: ['You must follow the client\'s site rules, safety instructions and reasonable instructions, and wear the protective equipment you are given. Report any accident, injury or near miss to the client and to us straight away. You must keep client and customer information confidential, both during and after the assignment, and look after any property you are given.'] },
      { h: '8. Agency Workers Regulations' },
      { p: ['After 12 weeks in the same role with the same client, you have the right to the same basic working and employment conditions as someone the client employs directly in that role. This covers pay, working time, rest breaks and holiday. We will ask the client for that information and tell you what it means for you. The 12 weeks count from your start date, and some breaks count towards it.'] },
      { h: '9. Ending the assignment' },
      { p: ['Either of us can end this agreement and the assignment by giving one week\'s notice in writing. We can end it immediately for gross misconduct, serious breach of the client\'s safety rules, or if you no longer have the right to work in the UK. The client can end the assignment at any time, and we will tell you straight away. If it ends, we pay you everything you have earned up to the end date, including any holiday pay owed, and give you a P45.'] },
      { h: '10. Moving to the client permanently' },
      { p: [`${v.company} ${v.type === 'trial' ? 'may take you on as their own permanent employee after a trial period, which is not guaranteed' : 'plans to take you on as their own permanent employee'}${v.plannedTransfer ? (v.type === 'trial' ? '. The date discussed is ' : ' from ') + longDate(v.plannedTransfer) : ''}. If that happens, your employment with us ends on the day before you start with them, and we will pay you everything owed and give you a P45. You will not be charged any fee. We may charge the client a placement fee, which is a matter between us and the client. Nothing in this agreement stops you working for the client or for anyone else, once your assignment has ended.`] },
      { h: '11. Right to work' },
      { p: ['We must check that you have the right to work in the UK before you start, and keep copies of what we see. You confirm that the documents and information you give us are genuine and correct, and you will tell us straight away if your right to work changes.'] },
      { h: '12. Your information' },
      { p: ['We keep and use your details to employ and pay you, and to meet our legal duties. We share what is needed with the client (for example your name and the hours you work) and with our accountant and payroll provider. Our privacy notice explains how we use your information and your rights. Ask us for a copy at any time.'] },
      { h: '13. Key information' },
      { table: [row('Type of work', v.role), row('Pay rate', `${gbp(v.payRate)} an hour`), row('How you are paid', v.payFrequency === 'monthly' ? 'By us, through payroll, monthly in arrears' : 'By us, through payroll, weekly in arrears (each Friday)'), row('Notice', 'One week on either side'), row('Fees charged to you', 'None. We do not charge you anything for finding you work or for this agreement'),
        row('Expenses', 'None are paid unless we agree them in writing before you spend anything'), row('Any questions', 'Daniel Brown, Managing Director, dan.brown@live2helprecruitment.co.uk')] },
      { h: '14. General' },
      { p: ['This agreement is the whole agreement between us for this assignment. Any change must be agreed in writing. It is governed by the law of England and Wales.'] },
    ],
    sign: { party: 'worker', label: `Signed by ${v.worker}`, askAddress: true, agency: 'Daniel Brown, Managing Director, for Live 2 Help Recruitment Ltd' },
  };
}

function adfBlocks(v) {
  const hh = String(v.cutoffHour || 17).padStart(2, '0') + ':00';
  const f = v.fee;
  return {
    title: DOC_TITLES.adf, subtitle: `${v.worker} - ${v.role} at ${v.company}`, version: DOC_VERSION.adf,
    blocks: [
      { p: [`This form confirms the placement of **${v.worker}** with **${v.regName}** (the "client") by **Live 2 Help Recruitment Ltd** ("we", "us"). It adds to the Terms of Engagement 2026 and the Data Sharing Agreement that the client has already signed. If anything here differs for this assignment, this form applies.`] },
      { h: '1. The assignment' },
      { table: [row('Worker', v.worker), row('Position', v.role), row('Client', v.regName), row('Place of work', v.siteAddress || 'The client site'), row('Start date', longDate(v.startDate)), row('Basic hours', `${v.hours} hours a week`),
        row('Who we are to the worker', 'We employ and pay the worker for the whole assignment, and the client directs the day to day work')] },
      { h: '2. What we charge while the worker is with us' },
      { table: [row('Charge rate', `${gbp(v.chargeRate)} an hour for each hour worked`), row('Overtime', `Hours beyond ${v.hours} a week, agreed in advance by the client, are charged at ${v.otChargeMult} times the charge rate`),
        row('VAT', v.vatPct > 0 ? `${v.vatPct}% is added to each invoice` : 'Not charged on these invoices unless the law changes'), row('Invoices', 'One invoice each week, for the hours confirmed for that week'),
        row('Payment terms', `${v.termsDays} days from the invoice date, by bank transfer to the account on the invoice`), row('Hours confirmed by', v.hoursName ? v.hoursName + (v.hoursEmail ? ', ' + v.hoursEmail : '') : 'The site manager, to be named by the client'), row('Invoices go to', v.contactName ? v.contactName + (v.contactEmail ? ', ' + v.contactEmail : '') : 'The client contact named on the invoice'), row('Purchase order', v.po || 'None required unless the client tells us')] },
      { h: '3. Weekly hours' },
      { p: [`Each Monday we email ${v.hoursName ? v.hoursName + (v.hoursEmail ? ' (' + v.hoursEmail + ')' : '') : 'the site manager named by the client'} the hours for the week before (Monday to Sunday), with a link to confirm them or raise a query. We invoice from the confirmed hours.`,
        `Hours that have not been confirmed or queried by ${hh} on the Tuesday after the week are taken as confirmed by the client, and we invoice them. If the client raises a query by then, we do not invoice that week until it is agreed. If the email reaches the client late, the client has at least 24 hours from receiving it to confirm or query.`] },
      { h: '4. Moving the worker onto the client payroll' },
      { p: [`The client intends to take the worker on as their own permanent employee${v.plannedTransfer ? ' from ' + longDate(v.plannedTransfer) : ''}. The client will tell us the start date in writing at least one week before it.`,
        f ? `On that date a placement fee of **${gbp(f.fee)}** is payable to us. It is ${f.rate < 1 ? Math.round(f.rate * 10000) / 100 : f.rate}% of an annual salary of ${gbp(f.salary)}, worked out from the hourly rate of ${gbp(v.payRate)} for ${v.hours} hours a week over 52 weeks. If the agreed salary is different, the fee is worked out on that salary using the same bands in the Terms of Engagement 2026. The fee is invoiced when the worker starts on the client payroll, and is due ${v.feeTermsDays} days after the invoice date.`
          : 'On that date a placement fee is payable to us, worked out under the Terms of Engagement 2026 on the permanent salary.',
        'No separate fee is charged for the temporary period, and we do not charge a fee to the worker. If the client engages the worker directly or through anyone else without first telling us, the placement fee is payable.'] },
      { h: '5. Guarantee' },
      { p: [`The ${v.guaranteeWeeks} week guarantee in the Terms of Engagement 2026 runs from ${longDate(v.guaranteeStart)}, the first day the worker started with the client. If the worker leaves, or the client has to end the placement for a reason covered by the guarantee within that time, we will find a replacement or credit the fee as the Terms of Engagement 2026 set out.`] },
      { h: '6. If the worker is not taken on' },
      { p: ['The assignment carries on at the charge rate above until either of us ends it by giving one week\'s notice. No placement fee is payable if the worker is not engaged by the client.'] },
      { h: '7. The client\'s responsibilities' },
      { ul: ['Give the worker a site induction, any training and equipment needed for the work, and a safe place to work.', 'Report any accident, injury or near miss to us straight away.', 'Keep working time and rest breaks within the law, and tell us before agreeing any overtime.',
        'After 12 weeks in the same role, give us accurate information about the pay and conditions of comparable employees, so we can meet the Agency Workers Regulations.', 'Tell us at once if the worker is absent, late or not suitable.'] },
      { h: '8. General' },
      { p: ['The person signing confirms they are allowed to sign for the client. This form is governed by the law of England and Wales.'] },
    ],
    sign: { party: 'client', label: `Signed for ${v.regName}`, askTitle: true, agency: 'Daniel Brown, Managing Director, for Live 2 Help Recruitment Ltd' },
  };
}

// build 81: confirms one assignment under Schedule 1 of the Terms of Engagement v2.1. The rules are in the Terms, so this document only
// states the facts of the assignment and what they mean for this worker, and never sets a different rule.
function confirmBlocks(v) {
  const hh = String(v.cutoffHour || 17).padStart(2, '0') + ':00', b = v.breakdown || {}, trial = v.type === 'trial';
  const hours = v.hoursName ? v.hoursName + (v.hoursEmail ? ', ' + v.hoursEmail : '') : 'To be named by the client';
  const assignment = [row('Worker', v.worker), row('Role', v.role), row('Client', v.regName), row('Site', v.site || v.siteAddress || 'The client site'), row('Start date', longDate(v.startDate)),
    row('Expected length', v.plannedTransfer ? `Until ${longDate(v.plannedTransfer)}, when the worker is planned to join the client's payroll` : trial ? 'Up to 12 weeks' : 'Until the client is ready to take the worker onto its own payroll'),
    row('Basic hours', `${v.hours} hours a week`), row('Hours contact', hours)];
  const joining = trial
    ? { p: [`This is a Perm Bridge Trial. If the client takes ${v.worker} onto its own payroll, a Conversion Fee is payable under paragraph 9.2 of Schedule 1. It depends on the complete weeks worked and the annual equivalent salary of the role:`] }
    : { p: [v.clientFound
      ? `This is a Perm Bridge Cover assignment. The client found ${v.worker} itself and asked us only to employ them in the meantime, so **no Transfer Fee is payable** when they join the client's payroll.`
      : `This is a Perm Bridge Cover assignment and we introduced ${v.worker} to the client, so a **Transfer Fee applies** when they join the client's payroll. It is the permanent placement fee in clause 3.3 of the Terms, worked out on the salary they join on.${v.fee ? ` On the current pay rate and hours, an annual salary of ${gbp(v.fee.salary)}, that is ${v.fee.rate}%, or **${gbp(v.fee.fee)}**.` : ''} Weekly charges already paid are not deducted.`] };
  const blocks = [
    { p: [`This confirms the supply of **${v.worker}** to **${v.regName}** (the "client") by **Live 2 Help Recruitment Ltd** ("we", "us") as a **Perm Bridge ${trial ? 'Trial' : 'Cover'}**. It is the Assignment Confirmation described in Schedule 1 (Perm Bridge) of our Terms of Engagement, version 2.1, and those Terms apply to this assignment.`] },
    { h: '1. The assignment' }, { table: assignment.concat([row('Type', trial ? 'Perm Bridge Trial' : 'Perm Bridge Cover')]) },
    { h: '2. The hourly charge' },
    { table: [row('Worker\'s pay rate', `${gbp(b.pay)} an hour`), row(`Holiday accrual (${b.holiday_pct}%)`, gbp(b.holiday)), row('Employer National Insurance', gbp(b.ni)), row('Employer pension', b.pension > 0 ? gbp(b.pension) : 'None at present'), row('Our margin', gbp(b.margin)), row('Charge rate', `**${gbp(v.chargeRate)} an hour** for each hour worked`),
      row('Overtime', `Hours beyond ${v.hours} a week, agreed in advance by the client, are paid to the worker at ${v.otPayMult} times their rate and charged at ${gbp(v.otRate)} an hour, with the same margin`), row('VAT', v.vatPct > 0 ? `${v.vatPct}% is added to each invoice` : 'Not charged unless the law changes')] },
    { h: '3. Hours and invoices' },
    { table: [row('Confirming hours', `Each Monday we email the hours contact the hours for the week before. Hours not confirmed or corrected by ${hh} on the Tuesday are treated as confirmed`), row('Invoices', `One a week, due ${v.termsDays} days from the invoice date, by bank transfer or Pay by Bank`), row('Invoices go to', v.contactName ? v.contactName + (v.contactEmail ? ', ' + v.contactEmail : '') : 'The client\'s accounts contact'), row('Purchase order', v.po || 'None given')] },
    { h: '4. Joining the client\'s payroll' }, joining];
  if (trial) blocks.push({ table: [row('Salary up to £25,000', '£1,500 in weeks 1 to 8, £750 in weeks 9 to 12, nil after 12 complete weeks'), row('£25,001 to £35,000', '£2,000 in weeks 1 to 8, £1,000 in weeks 9 to 12, nil after 12 complete weeks'), row('£35,001 and above', '£3,000 in weeks 1 to 8, £1,500 in weeks 9 to 12, nil after 12 complete weeks')] });
  blocks.push({ table: [
    row('Extended Hire Period', trial ? 'To the end of the worker\'s 12th complete week. The client can choose this instead of the fee by telling us in writing before the worker joins its payroll'
      : v.clientFound ? 'Not needed, because no Transfer Fee applies'
        : v.extHireUntil ? `To ${longDate(v.extHireUntil)}. The client can choose this instead of the fee by telling us in writing before the worker joins its payroll` : 'To be agreed in writing if the client wants to choose it instead of the fee'),
    row('Notice', 'The client tells us in writing at least 5 Business Days before the worker joins its payroll, with the start date and salary'),
    row('Guarantee', 'Our 3-month replacement guarantee runs from the day the worker joins the client\'s payroll, if every invoice for the worker was paid within terms')] });
  blocks.push({ h: '5. After 12 weeks' }, { p: ['Once the worker has completed 12 weeks in the same role, the law entitles them to the same basic pay and working conditions as a comparable employee of the client. Please give us those details before the assignment starts, and tell us if they change. Paragraph 7 of Schedule 1 explains how the charge is adjusted.'] },
    { h: '6. Signing' }, { p: ['The person signing confirms they are allowed to sign for the client, and that they have read the Terms of Engagement, version 2.1.'] });
  return { title: DOC_TITLES.confirm, subtitle: `${v.worker} - ${v.role} at ${v.company}`, version: DOC_VERSION.confirm, blocks, sign: { party: 'client', label: `Signed for ${v.regName}`, askTitle: true, agency: 'Daniel Brown, Managing Director, for Live 2 Help Recruitment Ltd' } };
}

export function buildDoc(kind, vars) {
  if (kind === 'contract') return contractBlocks(vars);
  if (kind === 'adf') return adfBlocks(vars);
  if (kind === 'confirm') return confirmBlocks(vars);
  throw new Error('Unknown document');
}

// the document is fixed when it is sent: the hash covers the words, so a change after sending is noticed
export function docHash(kind, vars) {
  const d = buildDoc(kind, vars);
  return crypto.createHash('sha256').update(JSON.stringify([kind, d.version, d.blocks])).digest('hex');
}

const bold = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
export function docHtml(doc) {
  return doc.blocks.map(b => {
    if (b.h) return `<h2>${esc(b.h)}</h2>`;
    if (b.p) return b.p.map(t => `<p>${bold(t)}</p>`).join('');
    if (b.ul) return `<ul>${b.ul.map(t => `<li>${bold(t)}</li>`).join('')}</ul>`;
    if (b.table) return `<div class="tw"><table><tbody>${b.table.map(r => `<tr><td>${esc(r[0])}</td><td>${bold(r[1])}</td></tr>`).join('')}</tbody></table></div>`;
    return '';
  }).join('');
}

// PDF: same words, with the signature record at the end. PDFDocument and logo come from server.js
export function buildPdf({ PDFDocument, logo, doc, record }) {
  const NAVY = '#0B0B18', GOLD = '#C9A84C', GREY = '#4A4D5C';
  const pdf = new PDFDocument({ size: 'A4', margin: 54, bufferPages: true });
  const chunks = []; pdf.on('data', c => chunks.push(c));
  const done = new Promise(r => pdf.on('end', () => r(Buffer.concat(chunks))));
  // black band across the top: the logo has a black background, so it sits in a band instead of floating on white
  pdf.rect(0, 0, 595.28, 92).fill('#000000');
  if (logo) { try { pdf.image(logo, 54, 8, { height: 76 }); } catch (e) { /* logo optional */ } }
  pdf.rect(0, 92, 595.28, 3).fill(GOLD);
  pdf.font('Helvetica-Bold').fontSize(9).fillColor(GOLD).text('LIVE 2 HELP RECRUITMENT LTD', 300, 42, { align: 'right', width: 241 });
  pdf.font('Helvetica-Bold').fontSize(20).fillColor(NAVY).text(doc.title, 54, 118, { width: 487 });
  pdf.font('Helvetica').fontSize(11).fillColor('#9A7B22').text(doc.subtitle, 54, pdf.y + 2, { width: 487 });
  pdf.font('Helvetica').fontSize(8.5).fillColor('#6B6F80').text(`Version ${doc.version}${record && record.reference ? '   Reference ' + record.reference : ''}`, 54, pdf.y + 2, { width: 487 });
  pdf.moveTo(54, pdf.y + 6).lineTo(541, pdf.y + 6).strokeColor(GOLD).lineWidth(1.5).stroke(); pdf.moveDown(1);
  const runs = (t, size, color) => {
    const parts = String(t).split(/(\*\*.+?\*\*)/g).filter(Boolean);
    parts.forEach((s, i) => { const b = /^\*\*.+\*\*$/.test(s); pdf.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(b ? NAVY : color).text(b ? s.slice(2, -2) : s, { continued: i < parts.length - 1, width: 487 }); });
    if (!parts.length) pdf.text('');
  };
  const room = n => { if (pdf.y + n > 770) pdf.addPage(); };
  doc.blocks.forEach(b => {
    pdf.x = 54; // table rows move the cursor sideways, so every block starts back at the left margin
    if (b.h) { room(110); pdf.moveDown(0.7); pdf.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text(b.h, { width: 487 }); pdf.moveTo(54, pdf.y + 1).lineTo(541, pdf.y + 1).strokeColor(GOLD).lineWidth(0.8).stroke(); pdf.moveDown(0.5); }
    else if (b.p) b.p.forEach(t => { room(50); pdf.x = 54; runs(t, 10, GREY); pdf.moveDown(0.6); });
    else if (b.ul) b.ul.forEach(t => { room(30); pdf.x = 54; pdf.font('Helvetica').fontSize(10).fillColor(GREY).text('-  ', { continued: true, width: 487 }); runs(t, 10, GREY); pdf.moveDown(0.3); });
    else if (b.table) b.table.forEach(r => {
      const hgt = Math.max(pdf.heightOfString(String(r[1]).replace(/\*\*/g, ''), { width: 330 }), 14) + 8; room(hgt + 4);
      const y = pdf.y; pdf.rect(54, y, 487, hgt).strokeColor('#E3E1DA').lineWidth(0.5).stroke();
      pdf.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(r[0], 60, y + 4, { width: 140 });
      pdf.font('Helvetica').fontSize(9.5).fillColor(GREY).text(String(r[1]).replace(/\*\*/g, ''), 205, y + 4, { width: 330 });
      pdf.y = y + hgt;
    });
    if (b.table) pdf.moveDown(0.6);
  });
  // signature record
  room(260); pdf.moveDown(1);
  pdf.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text('Signatures', 54, pdf.y, { width: 487 }); pdf.moveTo(54, pdf.y + 1).lineTo(541, pdf.y + 1).strokeColor(GOLD).lineWidth(0.8).stroke(); pdf.moveDown(0.6);
  const sigBlock = (title, s, fallback) => {
    room(120); const y = pdf.y;
    pdf.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(title, 54, y, { width: 487 });
    if (s) {
      if (s.png) { try { pdf.image(s.png, 54, y + 16, { fit: [200, 60] }); } catch (e) { /* ignore */ } pdf.y = y + 80; }
      else { pdf.font('Helvetica-Oblique').fontSize(22).fillColor(NAVY).text(s.name, 54, y + 20, { width: 400 }); pdf.y = y + 56; }
      pdf.font('Helvetica').fontSize(9).fillColor(GREY).text(`${s.name}${s.title ? ', ' + s.title : ''}   |   Signed ${s.at ? s.at.replace('T', ' ').slice(0, 16) + ' UTC' : ''}   |   ${s.method === 'drawn' ? 'Drawn signature' : 'Typed name'}${s.address ? '\nAddress: ' + s.address : ''}`, 54, pdf.y, { width: 487 });
    } else pdf.font('Helvetica-Oblique').fontSize(9.5).fillColor('#6B6F80').text(fallback, 54, y + 18, { width: 487 });
    pdf.moveDown(1);
  };
  sigBlock(doc.sign.label, record && record.signer, 'Not yet signed');
  sigBlock(`Signed for Live 2 Help Recruitment Ltd`, record && record.counter, 'Awaiting countersignature by ' + doc.sign.agency);
  if (record && record.signer) {
    room(60); pdf.font('Helvetica').fontSize(8).fillColor('#6B6F80').text(`Consent given: ${record.consent}\nDocument fingerprint: ${record.hash}\nSigned from IP ${record.ip || 'not recorded'}.${record.effective ? '  Applies from ' + record.effective + '.' : ''}`, 54, pdf.y, { width: 487 });
  }
  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) { pdf.switchToPage(i); pdf.page.margins.bottom = 0; pdf.font('Helvetica').fontSize(8).fillColor('#9AA0AE').text(`Live 2 Help Recruitment Ltd  |  ${doc.title}  |  Page ${i + 1} of ${range.count}`, 54, 800, { width: 487, align: 'center' }); }
  pdf.end();
  return done;
}
