// Tests for the branch-review skill, its reviewer prompt and its command.
// They read the three files and assert the properties the gate relies on.
// Drop git's repository-locating variables (src/test-suite-isolation.js).
require('./hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const path = require('path');
const { parseReport } = require('./hooks/lib/branch-report.js');

const ROOT = path.join(__dirname, '..');
const PROMPT_PATH = path.join(ROOT, 'skills', 'branch-review-run', 'reviewer-prompt.md');
const SKILL_PATH = path.join(ROOT, 'skills', 'branch-review-run', 'SKILL.md');
const COMMAND_PATH = path.join(ROOT, 'commands', 'branch-review.md');
const QUESTION_COUNT = 7;
const PASS_TRAILER = 'BRANCH_GATE: PASS';
const FAIL_TRAILER = 'BRANCH_GATE: FAIL';
const TDD_TRAILER_LINE = /^\s*TDD_GATE:\s*(PASS|FAIL)/m;

let passed = 0;
let failed = 0;

// Args: name - the case name; cond - truthy when it holds; detail - shown on failure.
// Returns: nothing; counts the result.
function ok(name, cond, detail) {
    if (cond) { passed += 1; console.log('  PASS: ' + name); }
    else { failed += 1; console.log('  FAIL: ' + name + (detail !== undefined ? ' -- ' + detail : '')); }
}

// Args: file - an absolute path. Returns: string, the file text, or '' when absent.
function read(file) {
    try { return fs.readFileSync(file, 'utf-8'); } catch (e) { return ''; }
}

const prompt = read(PROMPT_PATH);
const skill = read(SKILL_PATH);
const command = read(COMMAND_PATH);

console.log('reviewer-prompt.md: headings and trailer:');
{
    const headings = prompt.split('\n').filter(l => /^## Q\d/.test(l));
    const want = [1, 2, 3, 4, 5, 6, 7].map(n => '## Q' + n);
    const got = headings.map(h => h.split(' ').slice(0, 2).join(' '));
    ok('headings Q1 to Q7 in order', JSON.stringify(got) === JSON.stringify(want), got.join(','));
    ok('exactly seven question headings', headings.length === QUESTION_COUNT, headings.length);
    ok('names both trailers', prompt.includes(PASS_TRAILER) && prompt.includes(FAIL_TRAILER));
    ok('holds the threat-model words', ['ADVISORY', 'honest mistakes', 'not adversarial'].every(p => prompt.includes(p)));
    ok('has no TDD_GATE trailer line', !TDD_TRAILER_LINE.test(prompt));
    ok('switches off the staged snapshot check and its line', /Do not\s+write\s+a\s+`REVIEWED_STAGED`\s+line/.test(prompt));
    ok('overrides the containing-function rule', prompt.includes('containing function only') && prompt.includes('git show HEAD:'));
    const TITLES = ['Handoffs between files', 'Where two writers meet', 'Timing', 'Repeated requests in flight', 'Flags and modes', 'Tests', 'Anything else spanning files'];
    ok('exact Q titles', JSON.stringify(headings.map(h => h.replace(/^## Q\d /, ''))) === JSON.stringify(TITLES), headings.join('|'));
    ok('never mentions a round number', !/round\s*\d/i.test(prompt));
}

console.log('\nreviewer-prompt.md: a report built from its headings parses:');
{
    const titles = prompt.split('\n').filter(l => /^## Q\d/.test(l));
    const body = titles.map(t => t + '\nsrc/a.js:10 reads the field src/b.js:22 writes.\n').join('\n');
    const report = body + '\n### F1 CONFIRMED ADVISORY Help text drifts\nsrc/a.js:3 and src/b.js:9.\n\n## Not read\nNone\n\n' + PASS_TRAILER + '\n';
    const res = parseReport(report);
    ok('sample report passes parseReport', res.verdict === 'PASS', JSON.stringify(res.problems));
    ok('the same report without a trailer fails', parseReport(report.replace(PASS_TRAILER, '')).verdict !== 'PASS');
}

console.log('\nreviewer-prompt.md: report file, format and budget:');
{
    ok('has the section before the trailer', prompt.indexOf('## Report file, format and budget') > 0 &&
        prompt.indexOf('## Report file, format and budget') < prompt.indexOf('## Trailer'));
    ok('states the evidence token format', prompt.includes('path/file.ext:NN'));
    ok('states the tool-call budget and write-by line', prompt.includes('at most 40 tool calls') && prompt.includes('by call 30'));
    ok('has the <report path> placeholder', prompt.includes('<report path>'));
    ok('tells the reviewer to run check-report on it', prompt.includes('branch-review-cli.js check-report <report path>'));
}

console.log('\nbranch-review loop: seams, not read, known findings:');
{
    ok('prompt has Seams, Not read and known-findings slots',
        prompt.includes('## Seams') && prompt.includes('## Not read') && prompt.includes('<known findings>') &&
        prompt.includes('Do not report them again unless the fix is wrong') &&
        prompt.includes('a range counts as its first line') && !prompt.includes('A range or a bare file name is rejected'));
    ok('SKILL allows parallel group passes and runs the cross-file pass last',
        skill.includes('at most 4') && skill.includes('in parallel') &&
        /cross-file pass[^.]*(after|last)/i.test(skill) && skill.includes('passFiles') && skill.includes('## Seams') &&
        skill.includes('pass=<label>') && !skill.includes('one after another'));
    ok('SKILL round n>1 fills known findings from branch-review-cli.js known',
        skill.includes('branch-review-cli.js known') && skill.includes('<known findings>') && /first round[^.]*none/i.test(skill) &&
        skill.includes('notRead'));
}

console.log('\nbranch-review loop: cross-file placeholders and cut:');
{
    const flat = skill.replace(/\s+/g, ' ');
    const pflat = prompt.replace(/\s+/g, ' ');
    ok('<pass file cap> is the number SKILL fills with passFiles; <pass files> is only a list in the prompt',
        /`<pass file cap>`[^.]*`passFiles`/.test(flat) && pflat.includes('<pass file cap>') &&
        !/<pass files>\s+(files|cap)/.test(pflat) && !/no more than <pass files>/.test(pflat));
    ok('SKILL: skipped only when no group report has a seam line; None found items are not seam files',
        flat.includes('no group report has a seam line') && /None found, checked:[^.]*not seam files/.test(flat));
    ok('prompt: the seam-only rule wins for the cross-file pass',
        /cross-file pass[^.]*seam-only rule wins/i.test(pflat));
    ok('SKILL passes <deferred files>; prompt sends them to ## Seams deferred and does not read them',
        flat.includes('<deferred files>') && pflat.includes('<deferred files>') &&
        /<deferred files>[^.]*## Seams deferred|## Seams deferred[^.]*<deferred files>/.test(pflat) &&
        /<deferred files>[^.]*(none|"none")/i.test(flat) && /do not read/i.test(pflat));
}

console.log('\nbranch-review loop: placeholder table covers every pass type:');
{
    // Placeholders are the lowercase `<words>` tokens of the prompt (letters and spaces only),
    // minus the format examples that are prose: <path> (git show HEAD:<path>), <n> and <title> (the F<n> line).
    const PROSE_TOKENS = ['<path>', '<n>', '<title>'];
    const placeholders = [...new Set(prompt.match(/<[a-z ]+>/g) || [])].filter(t => !PROSE_TOKENS.includes(t));
    const PASS_TYPES = ['group', 'single', 'cross-file', 'follow-up'];
    const rows = {};
    for (const line of skill.split('\n')) {
        const cells = line.split('|').map(c => c.trim());
        const m = /^`(<[a-z ]+>)`$/.exec(cells[1] || '');
        if (line.trim().startsWith('|') && m) rows[m[1]] = cells.slice(2, -1);
    }
    ok('prompt holds the expected placeholders', placeholders.length >= 10 && placeholders.includes('<pass scope>') &&
        placeholders.includes('<deferred files>'), placeholders.join(','));
    ok('every prompt placeholder has a row in the SKILL.md table', placeholders.every(t => rows[t]),
        'missing: ' + placeholders.filter(t => !rows[t]).join(','));
    ok('every row has a non-empty cell for each of the four pass types',
        placeholders.every(t => rows[t] && rows[t].length === PASS_TYPES.length && rows[t].every(c => c.length > 0)),
        JSON.stringify(rows));
    const header = skill.split('\n').find(l => /^\s*\|\s*Placeholder/i.test(l)) || '';
    ok('table header names the four pass types in order', PASS_TYPES.every((p, i) =>
        new RegExp(p, 'i').test(header.split('|').map(c => c.trim())[i + 2] || '')), header);
    const deferred = (rows['<deferred files>'] || [])[2] || '';
    ok('cross-file <deferred files> cell covers the nothing-cut case', /none/i.test(deferred) && /cut/i.test(deferred), deferred);
    ok('prompt: "none" <pass files> means read the pass scope; "none" <deferred files> means no Seams deferred section',
        /<pass files>[^.]*"none"[^.]*pass scope/.test(prompt.replace(/\s+/g, ' ')) &&
        /<deferred files>[^.]*"none"[^.]*no `## Seams deferred`/.test(prompt.replace(/\s+/g, ' ')));
    const pflat2 = prompt.replace(/\s+/g, ' ');
    ok('prompt: the cross-file paragraph says to ignore it in any other pass',
        /In any other pass, ignore this paragraph/.test(pflat2) && !/Read only the files in <pass files>, at most/.test(pflat2));
    ok('prompt: exit 1 from a CRITICAL, FAIL trailer or Not read bullet is correct and is never edited away',
        !/rerun until it exits 0/.test(pflat2) && /CONFIRMED CRITICAL finding[^.]*correct result/.test(pflat2) && /Never drop a finding/.test(pflat2));
}

console.log('\nbranch-review loop: bounded Not read follow-up:');
{
    const flat = skill.replace(/\s+/g, ' ');
    const pflat = prompt.replace(/\s+/g, ' ');
    ok('prompt: seam files cut by the cap go under ## Seams deferred; Not read is for assigned files',
        prompt.includes('## Seams deferred') && /Not read[^.]*assigned/i.test(pflat) && !/rest under `## Not read`/.test(pflat));
    ok('SKILL: follow-up covers at most passFiles files, one per original pass, second Not read is FAIL',
        /follow-up[^.]*at most `passFiles`/.test(flat) && /at most one follow-up per (original )?pass/i.test(flat) &&
        /follow-up report[^.]*Not read[^.]*FAIL/i.test(flat) && /no third pass/i.test(flat));
    ok('SKILL step 4: follow-up label is <label>+notread and counts as PASS when it passes',
        skill.includes('<label>+notread') && /failed only on `?notRead`?[^.]*follow-up[^.]*PASS/i.test(flat));
    ok('prompt: Not read None has no bullet and the report order is stated',
        pflat.includes('Write `None` with no bullet. A bullet is read as a file name.') &&
        /seven[^.]*## Seams[^.]*findings[^.]*## Seams deferred[^.]*## Not read/i.test(pflat));
}

console.log('\nSKILL.md:');
{
    const needles = ['branch-review-cli.js', 'check-report', 'maxRounds', 'round-cap stop', 'sdlc:code-reviewer-deep', 'reviewer-prompt.md', 'timing-log.js', '<report path>', 'passLines'];
    for (const n of needles) ok('names ' + n, skill.includes(n));
    ok('has no git hash-object', !skill.includes('git hash-object'));
    ok('has no printf', !skill.includes('printf'));
    ok('has name and argument-hint frontmatter', /^name: branch-review-run$/m.test(skill) && /^argument-hint:/m.test(skill));
}

console.log('\ncommands/branch-review.md:');
{
    const needles = ['sdlc:branch-review-run', '`on`', '`off`', '`status`', 'branch-review-cli.js', 'enable', 'disable'];
    for (const n of needles) ok('names ' + n, command.includes(n));
    ok('has no writeFileSync or renameSync', !/writeFileSync|renameSync/.test(command));
    ok('has description and Arguments line', /^description:/m.test(command) && /^## Arguments:/m.test(command));
}

console.log('\nSkill and command names:');
{
    const skillName = (/^name: (.+)$/m.exec(skill) || [])[1];
    ok('skill name differs from the command name (a clash loops the Skill tool)', skillName !== 'branch-review');
}

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
