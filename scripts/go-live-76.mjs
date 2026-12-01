// Build 76: run once Daniel Brown approves the growth engine batch, then commit what it changes.
//   node scripts/go-live-76.mjs
// 1. Rebuilds the open role forms (r009) so they ask for the current employer and the reason for leaving.
// 2. Adds the same two questions to the older hand-built Transport Coordinator form.
// The page goes live with scripts/promote-preview.mjs, and the server switch with POST /api/growth/switch {"on": true}.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('node', [path.join(root, 'scripts', 'build-role-form.mjs'), path.join(root, 'forms', 'r009.json')], { stdio: 'inherit' });

const tc = path.join(root, 'apply', 'transport-coordinator', 'index.html');
let s = fs.readFileSync(tc, 'utf8');
if (s.includes('id="currentEmployer"')) console.log('Transport Coordinator form already has the questions');
else {
  const anchor = '    <hr class="section-divider">\n    <div class="section-title">Your Transport Experience</div>';
  if (!s.includes(anchor)) throw new Error('Could not find where to add the questions on the Transport Coordinator form');
  s = s.replace(anchor, `    <div class="field">
      <label for="currentEmployer">Who is your current or most recent employer? <span class="req">*</span></label>
      <input type="text" id="currentEmployer" name="currentEmployer" maxlength="200" required>
    </div>

    <div class="field">
      <label for="reasonForLeaving">Why are you looking to leave, or why did you leave? <span class="req">*</span></label>
      <textarea id="reasonForLeaving" name="reasonForLeaving" maxlength="1000" required></textarea>
    </div>

` + anchor);
  fs.writeFileSync(tc, s);
  console.log('Added the two questions to apply/transport-coordinator/index.html');
}
console.log('Next: commit apply/, then node scripts/promote-preview.mjs and node scripts/build-preview.mjs, commit dashboard/ and dashboard-next/.');
