// Tests for the sonar-triage skill text and the sonar-reader agent text.
// Plain node: labelled assertions, exit 1 on any failure.
// Drop git's repository-locating variables (src/test-suite-isolation.js).
require('./hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const skill = fs.readFileSync(path.join(ROOT, 'skills', 'sonar-triage', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
const reader = fs.readFileSync(path.join(ROOT, 'agents', 'sonar-reader.md'), 'utf8').replace(/\s+/g, ' ');

const VERDICTS = ['REAL', 'VALID-COSMETIC', 'FALSE-POSITIVE', 'UNSURE'];
const OLD_LABEL = /FALSE_POSITIVE/;

const checks = [
    ['SKILL names the three verdicts',
        VERDICTS.every((v) => skill.includes(v) && reader.includes(v)) &&
        !OLD_LABEL.test(skill) && !OLD_LABEL.test(reader)],
    ['batches of at most 15',
        /at most 15 findings/.test(skill) && /grouped by rule/.test(skill) &&
        /parallel/.test(skill) && /read-only/.test(skill)],
    ['asks before mark',
        /mark[^\n]*--yes/.test(skill) && /owner'?s? (yes|answer)/i.test(skill) &&
        /never pass `--yes`/i.test(skill) && /--as accept/.test(skill) && /--comment/.test(skill)],
    ['reader prompt forbids .env',
        /never read[^\n]*\.env/i.test(reader) && /never run[^\n]*sonar-triage/i.test(reader)],
    ['reader requires a probe for rewrite suggestions',
        /probe/.test(reader) && /python3 -c/.test(reader) && /frozenset/.test(reader) &&
        /S1940/.test(reader) && /S7517/.test(reader) && /operand types/.test(reader)],
    ['evidence is path/file.ext:NN',
        reader.includes('path/file.ext:NN') && skill.includes('path/file.ext:NN')],
    ['known false positives are listed and skipped unless asked',
        /sonar-false-positives\.json/.test(skill) && /skipped unless the owner asks/.test(skill)],
];

let failed = 0;
for (const [label, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
    if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
