// Tests that the three brief rules for implementers are written in each of the
// three places a brief comes from: the implementer agent, plan-spec section
// 21.1 and the orchestrate command.
// Plain node: labelled assertions, exit 1 on any failure.
require('./hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// One marker phrase per rule.
const RULES = [
    ['literal program names', 'Write program names literally in shell commands'],
    ['loops end on bad data', 'Every loop ends on bad data'],
    ['messages state what was checked', 'A message states only what the code checked'],
];

// Each rule must sit in the part of the file that reaches the implementer, not
// just anywhere in it.
const PLACES = [
    ['agents/implementer.md', /\n## Contract\n([\s\S]*?)(?=\n## )/],
    ['skills/plan-spec/reference.md', /\nRules for you specifically:\n([\s\S]*?)\n<the §19 block>/],
    ['commands/orchestrate.md', /\n## Duties while the mode is on\n([\s\S]*?)(?=\n## |$)/],
];

const flat = (text) => text.replace(/\s+/g, ' ');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const section = (file, pattern) => flat((pattern.exec(read(file)) || [])[1] || '');

const checks = [];
for (const [file, pattern] of PLACES) {
    const text = section(file, pattern);
    for (const [name, marker] of RULES) {
        checks.push([`${file} holds the rule: ${name}`, text.includes(marker)]);
    }
}
checks.push(['commands/orchestrate.md says to put the rules in every implementer brief',
    section(...PLACES[2]).includes('Put these three rules in every implementer brief')]);

let failed = 0;
for (const [label, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
    if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
