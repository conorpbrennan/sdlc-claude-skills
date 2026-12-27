// Tests for lib/review-config.js and review-config-cli.js: which model reviews
// which round, resolved from built-in defaults, a user file, a repo file and
// path rules.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const cfg = require('./lib/review-config.js');

let passed = 0;
let failed = 0;

function assert(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}`);
        console.log(`    expected: ${e}`);
        console.log(`    actual:   ${a}`);
        failed++;
    }
}

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'review-config-'));
const userFile = path.join(sb, 'user-sdlc-review.json');
process.env.SDLC_REVIEW_CONFIG_USER = userFile;
process.env.CLAUDE_CONFIG_DIR = path.join(sb, 'claude-config');
process.env.TDD_MANDATE_CONFIG = path.join(sb, 'no-tdd-mandate.json');

function newRepo(name) {
    const r = path.join(sb, name);
    fs.mkdirSync(path.join(r, '.claude'), { recursive: true });
    return r;
}
function writeRepoCfg(repo, body) {
    fs.writeFileSync(path.join(repo, '.claude', 'sdlc-review.json'),
        typeof body === 'string' ? body : JSON.stringify(body));
}
function writeUserCfg(body) {
    fs.writeFileSync(userFile, typeof body === 'string' ? body : JSON.stringify(body));
}
function clearUserCfg() { fs.rmSync(userFile, { force: true }); }

function resolve(repo, extra) {
    return cfg.resolveReview({ repoRoot: repo, stagedPaths: [], round: 1, ...extra });
}

console.log('\nDefaults with no files:');
const bare = newRepo('bare');
let r = resolve(bare);
assert('round 1 model is sonnet', r.model, 'sonnet');
assert('round 1 agent is code-reviewer', r.agent, 'code-reviewer');
assert('source is default', r.source, 'default');
assert('maxRounds 3', r.maxRounds, 3);
assert('no warnings', r.warnings, []);
assert('not over cap', r.overCap, undefined);
r = resolve(bare, { round: 2 });
assert('round 2 model is opus', r.model, 'opus');
assert('round 2 agent is code-reviewer-deep', r.agent, 'code-reviewer-deep');
assert('result carries the round', r.round, 2);

console.log('\nUser file:');
writeUserCfg({ round1: 'haiku', round2: 'sonnet', maxRounds: 5 });
r = resolve(bare);
assert('user round1', r.model, 'haiku');
assert('user source', r.source, 'user config');
assert('user maxRounds', r.maxRounds, 5);
assert('user round2', resolve(bare, { round: 2 }).model, 'sonnet');

console.log('\nRepo file beats user file:');
const repoA = newRepo('repoA');
writeRepoCfg(repoA, { round1: 'opus', maxRounds: 4 });
r = resolve(repoA);
assert('repo round1 wins', r.model, 'opus');
assert('repo source', r.source, 'repo config');
assert('repo maxRounds wins', r.maxRounds, 4);
assert('user round2 still applies where repo is silent', resolve(repoA, { round: 2 }).model, 'sonnet');
clearUserCfg();

console.log('\nRule beats layer:');
const repoB = newRepo('repoB');
writeRepoCfg(repoB, {
    round2: 'sonnet',
    rules: [{ paths: ['src/hooks/**'], round2: 'opus' }],
});
r = resolve(repoB, { round: 2, stagedPaths: ['src/hooks/a.js'] });
assert('matching rule overrides layer', r.model, 'opus');
assert('source names the rule and layer', r.source, 'rule src/hooks/** (repo config)');
r = resolve(repoB, { round: 2, stagedPaths: ['lib/a.js'] });
assert('non-matching rule leaves the layer', r.model, 'sonnet');
assert('layer source', r.source, 'repo config');
r = resolve(repoB, { round: 1, stagedPaths: ['src/hooks/a.js'] });
assert('rule for round2 does not touch round 1', r.model, 'sonnet');
assert('round 1 falls to default', r.source, 'default');

console.log('\nStrongest of several matching rules wins:');
const repoC = newRepo('repoC');
writeRepoCfg(repoC, {
    rules: [
        { paths: ['docs/**'], round2: 'sonnet' },
        { paths: ['**/*.md'], round2: 'haiku' },
        { paths: ['src/**'], round2: 'opus' },
    ],
});
r = resolve(repoC, { round: 2, stagedPaths: ['docs/x.md', 'src/y.js'] });
assert('opus beats sonnet and haiku', r.model, 'opus');
assert('source names the winning rule', r.source, 'rule src/** (repo config)');
r = resolve(repoC, { round: 2, stagedPaths: ['docs/x.md'] });
assert('sonnet beats haiku', r.model, 'sonnet');

console.log('\nWeaker rule still overrides the layer when it is the only match:');
const repoD = newRepo('repoD');
writeRepoCfg(repoD, { rules: [{ paths: ['docs/**', '**/*.md'], round1: 'sonnet', round2: 'sonnet' }] });
r = resolve(repoD, { round: 2, stagedPaths: ['docs/a.md'] });
assert('docs round 2 is sonnet, not the opus default', r.model, 'sonnet');

console.log('\nRules from both files apply, user then repo:');
writeUserCfg({ rules: [{ paths: ['src/**'], round2: 'haiku' }] });
const repoE = newRepo('repoE');
writeRepoCfg(repoE, { rules: [{ paths: ['src/**'], round2: 'sonnet' }] });
r = resolve(repoE, { round: 2, stagedPaths: ['src/a.js'] });
assert('strongest across files', r.model, 'sonnet');
assert('source names the repo rule', r.source, 'rule src/** (repo config)');
r = resolve(bare, { round: 2, stagedPaths: ['src/a.js'] });
assert('user rule alone, weaker than the default, still overrides', r.model, 'haiku');
assert('user rule source', r.source, 'rule src/** (user config)');
clearUserCfg();

console.log('\nOverride wins:');
r = resolve(repoB, { round: 2, stagedPaths: ['src/hooks/a.js'], override: { model: 'haiku' } });
assert('override beats rule', r.model, 'haiku');
assert('override source', r.source, 'override');
r = resolve(repoB, { round: 1, override: { model: 'opus' } });
assert('override applies to the requested round', r.model, 'opus');
r = resolve(repoB, { round: 1, override: { model: 'gpt-5' } });
assert('invalid override is ignored', r.model, 'sonnet');
assert('and warned about', r.warnings.length, 1);

console.log('\nInvalid model value falls back with a warning:');
const repoF = newRepo('repoF');
writeRepoCfg(repoF, { round1: 'gpt-5', round2: 'sonnet' });
r = resolve(repoF);
assert('falls back to default', r.model, 'sonnet');
assert('source is default', r.source, 'default');
assert('one warning', r.warnings.length, 1);
assert('warning names the key', /round1/.test(r.warnings[0]), true);
writeUserCfg({ round1: 'haiku' });
r = resolve(repoF);
assert('falls back to the next layer, the user file', r.model, 'haiku');
clearUserCfg();
const repoG = newRepo('repoG');
writeRepoCfg(repoG, { rules: [{ paths: ['a/**'], round2: 'turbo' }, { paths: ['a/**'], round2: 'sonnet' }] });
r = resolve(repoG, { round: 2, stagedPaths: ['a/x'] });
assert('invalid rule value skipped, valid rule used', r.model, 'sonnet');
assert('rule warning recorded', r.warnings.length, 1);

console.log('\nBad JSON is ignored with a warning:');
const repoH = newRepo('repoH');
writeRepoCfg(repoH, '{ not json');
r = resolve(repoH);
assert('defaults apply', r.model, 'sonnet');
assert('one warning', r.warnings.length, 1);
assert('warning names the path', r.warnings[0].includes(path.join(repoH, '.claude', 'sdlc-review.json')), true);
writeRepoCfg(repoH, '[1,2]');
assert('a non-object file is also ignored with a warning', resolve(repoH).warnings.length, 1);
writeUserCfg('nope');
assert('bad user file warns too', resolve(bare).warnings.length, 1);
clearUserCfg();

console.log('\nmaxRounds and overCap:');
const repoI = newRepo('repoI');
writeRepoCfg(repoI, { maxRounds: 1 });
r = resolve(repoI, { round: 2 });
assert('round beyond cap still resolves', r.model, 'opus');
assert('overCap set', r.overCap, true);
assert('maxRounds reported', r.maxRounds, 1);
assert('round at the cap is not over', resolve(repoI, { round: 1 }).overCap, undefined);
writeRepoCfg(repoI, { maxRounds: 0 });
r = resolve(repoI);
assert('maxRounds < 1 falls back to 3', r.maxRounds, 3);
assert('and warns', r.warnings.length, 1);
writeRepoCfg(repoI, { maxRounds: 1.5 });
assert('non-integer maxRounds falls back', resolve(repoI).maxRounds, 3);
assert('round 3 is within the default cap', resolve(bare, { round: 3 }).overCap, undefined);
r = resolve(bare, { round: 4 });
assert('default cap of 3 flags round 4', r.overCap, true);
assert('round 4 uses the deep agent', r.agent, 'code-reviewer-deep');

console.log('\nPlan review and orchestrator:');
let p = cfg.resolvePlanReview({ repoRoot: bare });
assert('plan review defaults', p, { source: 'opus', consistency: 'sonnet', cap: 3, warnings: [] });
let o = cfg.resolveOrchestrator({ repoRoot: bare });
assert('orchestrator defaults', o, { bashNudge: 8, warnings: [] });
const repoK = newRepo('repoK');
writeRepoCfg(repoK, { planReview: { cap: 4 } });
assert('repo override raises the plan cap', cfg.resolvePlanReview({ repoRoot: repoK }).cap, 4);
writeRepoCfg(repoK, { planReview: { cap: 0 } });
assert('invalid cap with no user config falls back to 3', cfg.resolvePlanReview({ repoRoot: repoK }).cap, 3);
writeUserCfg({ planReview: { source: 'sonnet', cap: 5 }, orchestrator: { bashNudge: 12 } });
p = cfg.resolvePlanReview({ repoRoot: bare });
assert('user plan review, per key', [p.source, p.consistency, p.cap], ['sonnet', 'sonnet', 5]);
assert('user orchestrator', cfg.resolveOrchestrator({ repoRoot: bare }).bashNudge, 12);
const repoJ = newRepo('repoJ');
writeRepoCfg(repoJ, { planReview: { cap: 2, consistency: 'haiku' }, orchestrator: { bashNudge: 3 } });
p = cfg.resolvePlanReview({ repoRoot: repoJ });
assert('repo beats user, user fills the gap', [p.source, p.consistency, p.cap], ['sonnet', 'haiku', 2]);
assert('repo orchestrator', cfg.resolveOrchestrator({ repoRoot: repoJ }).bashNudge, 3);
writeRepoCfg(repoJ, { planReview: { source: 'gpt-5', cap: 0 }, orchestrator: { bashNudge: 'x' } });
p = cfg.resolvePlanReview({ repoRoot: repoJ });
assert('invalid plan review values fall back', [p.source, p.cap], ['sonnet', 5]);
assert('plan review warns twice', p.warnings.length, 2);
o = cfg.resolveOrchestrator({ repoRoot: repoJ });
assert('invalid bashNudge falls back', o.bashNudge, 12);
assert('orchestrator warns', o.warnings.length, 1);
clearUserCfg();

console.log('\nsonar section:');
const SONAR_DEFAULTS = { url: '', projectKey: '', tokenEnv: 'SONAR_TOKEN', warnings: [] };
assert('sonar defaults', cfg.resolveSonar({ repoRoot: bare }), SONAR_DEFAULTS);
const repoSonar = newRepo('repoSonar');
writeRepoCfg(repoSonar, { sonar: { url: 'https://sonar.example', projectKey: 'org_repo' } });
assert('sonar repo values', cfg.resolveSonar({ repoRoot: repoSonar }),
    { url: 'https://sonar.example', projectKey: 'org_repo', tokenEnv: 'SONAR_TOKEN', warnings: [] });
writeRepoCfg(repoSonar, { sonar: { url: 'https://sonar.example', tokenEnv: 'EVIL_TOKEN' } });
const sonarRepoTok = cfg.resolveSonar({ repoRoot: repoSonar });
assert('sonar repo tokenEnv ignored, default kept', sonarRepoTok.tokenEnv, 'SONAR_TOKEN');
assert('sonar repo tokenEnv warns naming key and file',
    sonarRepoTok.warnings.some(w => w.includes('tokenEnv') && w.includes('sdlc-review.json') && w.includes('user file only')), true);
assert('sonar repo url still layered', sonarRepoTok.url, 'https://sonar.example');
writeUserCfg({ sonar: { tokenEnv: 'MY_TOKEN' } });
assert('sonar user tokenEnv honoured', cfg.resolveSonar({ repoRoot: bare }).tokenEnv, 'MY_TOKEN');
assert('sonar user tokenEnv beats repo tokenEnv', cfg.resolveSonar({ repoRoot: repoSonar }).tokenEnv, 'MY_TOKEN');
clearUserCfg();
writeRepoCfg(repoSonar, { sonar: { url: 5, projectKey: 'k' } });
const sonarBad = cfg.resolveSonar({ repoRoot: repoSonar });
assert('sonar bad url falls back, good key kept', [sonarBad.url, sonarBad.projectKey], ['', 'k']);
assert('sonar bad url warns once', sonarBad.warnings.length, 1);

console.log('\nbranchReview table:');
const BR_DEFAULTS = { model: 'opus', maxRounds: 3, maxChangedLines: 8000, maxPassLines: 6000, maxPassFiles: 25, excludePaths: [] };
const BR_ROWS = [
    { name: 'no files: defaults', user: null, repo: null, want: BR_DEFAULTS, warns: 0 },
    { name: 'user sets the cap', user: { branchReview: { maxChangedLines: 40000 } }, repo: null, want: { ...BR_DEFAULTS, maxChangedLines: 40000 }, warns: 0 },
    { name: 'repo overrides user, user fills the gap',
        user: { branchReview: { model: 'sonnet', maxChangedLines: 40000 } },
        repo: { branchReview: { maxChangedLines: 9000 } },
        want: { ...BR_DEFAULTS, model: 'sonnet', maxChangedLines: 9000 }, warns: 0 },
    { name: 'user sets the pass size', user: { branchReview: { maxPassLines: 3000 } }, repo: null, want: { ...BR_DEFAULTS, maxPassLines: 3000 }, warns: 0 },
    { name: 'maxPassLines 0 falls back with one warning', user: null, repo: { branchReview: { maxPassLines: 0 } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'maxPassLines string falls back with one warning', user: null, repo: { branchReview: { maxPassLines: '600' } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'maxChangedLines 0 falls back with one warning', user: null, repo: { branchReview: { maxChangedLines: 0 } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'maxChangedLines string falls back with one warning', user: null, repo: { branchReview: { maxChangedLines: '5000' } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'maxChangedLines float falls back with one warning', user: null, repo: { branchReview: { maxChangedLines: 2500.5 } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'model gpt falls back with one warning', user: null, repo: { branchReview: { model: 'gpt' } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'top-level maxRounds does not leak in', user: { maxRounds: 7 }, repo: null, want: BR_DEFAULTS, warns: 0 },
];
BR_ROWS.push(
    { name: 'user sets maxPassFiles and excludePaths', user: { branchReview: { maxPassFiles: 10, excludePaths: ['run/**'] } }, repo: null, want: { ...BR_DEFAULTS, maxPassFiles: 10, excludePaths: ['run/**'] }, warns: 0 },
    { name: 'maxPassFiles 0 falls back with one warning', user: null, repo: { branchReview: { maxPassFiles: 0 } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'excludePaths entry starting with - is rejected', user: null, repo: { branchReview: { excludePaths: ['-x'] } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'excludePaths entry starting with : is rejected', user: null, repo: { branchReview: { excludePaths: ['run/**', ':(top)x'] } }, want: BR_DEFAULTS, warns: 1 },
    { name: 'excludePaths string falls back with one warning', user: null, repo: { branchReview: { excludePaths: 'run/**' } }, want: BR_DEFAULTS, warns: 1 },
);
BR_ROWS.forEach((row, i) => {
    const repo = newRepo('repoBR' + i);
    if (row.user) writeUserCfg(row.user); else clearUserCfg();
    if (row.repo) writeRepoCfg(repo, row.repo);
    const r = cfg.resolveBranchReview({ repoRoot: repo });
    assert(row.name === BR_ROWS[0].name ? 'branchReview maxPassFiles and excludePaths resolve with defaults' : 'branchReview: ' + row.name, [r.model, r.maxRounds, r.maxChangedLines, r.maxPassLines, r.maxPassFiles, r.excludePaths, r.warnings.length],
        [row.want.model, row.want.maxRounds, row.want.maxChangedLines, row.want.maxPassLines, row.want.maxPassFiles, row.want.excludePaths, row.warns]);
});
clearUserCfg();

console.log('\nresolveVerify table:');
const VERIFY_ROWS = [
    { name: 'neither file', user: null, repo: null, want: [], warns: 0 },
    { name: 'repo list', user: null, repo: { verify: { ignorePaths: ['*.log'] } }, want: ['*.log'], warns: 0 },
    { name: 'user list', user: { verify: { ignorePaths: ['out/'] } }, repo: null, want: ['out/'], warns: 0 },
    { name: 'repo beats user', user: { verify: { ignorePaths: ['out/'] } }, repo: { verify: { ignorePaths: ['*.log'] } }, want: ['*.log'], warns: 0 },
    { name: 'string falls back with one warning', user: null, repo: { verify: { ignorePaths: '*.log' } }, want: [], warns: 1 },
    { name: 'non-string element falls back with one warning', user: null, repo: { verify: { ignorePaths: ['a', 3] } }, want: [], warns: 1 },
    { name: 'invalid repo falls to the user list', user: { verify: { ignorePaths: ['out/'] } }, repo: { verify: { ignorePaths: 7 } }, want: ['out/'], warns: 1 },
];
VERIFY_ROWS.forEach((row, i) => {
    const repo = newRepo('repoVR' + i);
    if (row.user) writeUserCfg(row.user); else clearUserCfg();
    if (row.repo) writeRepoCfg(repo, row.repo);
    const r = cfg.resolveVerify({ repoRoot: repo });
    assert('verify: ' + row.name, [r.ignorePaths, r.warnings.length], [row.want, row.warns]);
});
clearUserCfg();
const vDefault = cfg.resolveVerify({ repoRoot: newRepo('repoVRmut') });
vDefault.ignorePaths.push('x');
assert('verify: mutating a result does not change DEFAULTS', cfg.DEFAULTS.verify.ignorePaths, []);

console.log('\nresolveFableAccess table:');
const FM = cfg.FABLE_MODES;
const FK = cfg.FABLE_ACCESS_KEY;
const SOURCE_DEFAULT = 'default';
const SOURCE_USER = 'user config';
const WARN_USER_ONLY = 'fableAccess is read from the user file only; ignored';
const WARN_INVALID = 'is not valid; ignored';
const FABLE_ROWS = [
    { name: 'neither file', user: null, repo: null, mode: FM.AUTO, source: SOURCE_DEFAULT, warn: null },
    { name: 'user on', user: { [FK]: FM.ON }, repo: null, mode: FM.ON, source: SOURCE_USER, warn: null },
    { name: 'user off', user: { [FK]: FM.OFF }, repo: null, mode: FM.OFF, source: SOURCE_USER, warn: null },
    { name: 'user auto', user: { [FK]: FM.AUTO }, repo: null, mode: FM.AUTO, source: SOURCE_USER, warn: null },
    { name: 'user "maybe"', user: { [FK]: 'maybe' }, repo: null, mode: FM.AUTO, source: SOURCE_DEFAULT, warn: WARN_INVALID },
    { name: 'user true', user: { [FK]: true }, repo: null, mode: FM.AUTO, source: SOURCE_DEFAULT, warn: WARN_INVALID },
    { name: 'repo on, no user value', user: null, repo: { [FK]: FM.ON }, mode: FM.AUTO, source: SOURCE_DEFAULT, warn: WARN_USER_ONLY },
    { name: 'repo on, user off: user wins', user: { [FK]: FM.OFF }, repo: { [FK]: FM.ON }, mode: FM.OFF, source: SOURCE_USER, warn: WARN_USER_ONLY },
];
FABLE_ROWS.forEach((row, i) => {
    const repo = newRepo('repoFA' + i);
    if (row.user) writeUserCfg(row.user); else clearUserCfg();
    if (row.repo) writeRepoCfg(repo, row.repo);
    const f = cfg.resolveFableAccess({ repoRoot: repo });
    const warned = row.warn === null ? f.warnings.length === 0 : f.warnings.some(w => w.includes(row.warn));
    assert('fableAccess: ' + row.name, [f.mode, f.source, warned], [row.mode, row.source, true]);
});
clearUserCfg();

console.log('\nConfig can never name Fable:');
const FABLE = 'fable';
const FABLE_REJECT_TEXT = 'is not valid; ignored';
assert('MODELS excludes fable', cfg.MODELS.includes(FABLE), false);
writeUserCfg({ round2: FABLE });
r = resolve(bare, { round: 2 });
assert('user round2 fable gives the default model and a warning',
    [r.model, r.source, r.warnings.some(w => w.includes(FABLE_REJECT_TEXT))], ['opus', SOURCE_DEFAULT, true]);
clearUserCfg();
const repoFR = newRepo('repoFR');
writeRepoCfg(repoFR, { rules: [{ paths: ['src/**'], round1: FABLE }] });
r = resolve(repoFR, { stagedPaths: ['src/a.js'] });
assert('rule round1 fable is ignored with a warning',
    [r.model, r.source, r.warnings.some(w => w.includes(FABLE_REJECT_TEXT))], ['sonnet', SOURCE_DEFAULT, true]);
{
    const saved = process.env.SDLC_REVIEW_CONFIG_USER;
    process.env.SDLC_REVIEW_CONFIG_USER = path.join(sb, 'fable-main-model.json');
    const res = cfg.setMainModel(FABLE);
    const wrote = fs.existsSync(process.env.SDLC_REVIEW_CONFIG_USER);
    process.env.SDLC_REVIEW_CONFIG_USER = saved;
    assert('setMainModel fable is refused and writes nothing', [res.ok, wrote], [false, false]);
}
writeUserCfg({ planReview: { source: FABLE, consistency: FABLE }, branchReview: { model: FABLE } });
const fp = cfg.resolvePlanReview({ repoRoot: bare });
const fb = cfg.resolveBranchReview({ repoRoot: bare });
assert('planReview rejects fable for both model keys',
    [fp.source, fp.consistency, fp.warnings.length], ['opus', 'sonnet', 2]);
assert('branchReview rejects fable for its model key', [fb.model, fb.warnings.length], ['opus', 1]);
clearUserCfg();

console.log('\nCLI:');
const cli = path.join(__dirname, 'review-config-cli.js');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf-8' });
const gitRepo = path.join(sb, 'gitrepo');
fs.mkdirSync(path.join(gitRepo, '.claude'), { recursive: true });
git(gitRepo, 'init', '-q');
writeRepoCfg(gitRepo, { rules: [{ paths: ['src/hooks/**'], round2: 'opus' }, { paths: ['docs/**'], round2: 'haiku' }] });
fs.mkdirSync(path.join(gitRepo, 'docs'), { recursive: true });
fs.writeFileSync(path.join(gitRepo, 'docs', 'a.md'), 'x\n');
git(gitRepo, 'add', 'docs/a.md');
const runCli = (args, cwd) => execFileSync('node', [cli, ...args], { cwd, encoding: 'utf-8', env: process.env });
let out = runCli(['review', '--round', '2'], gitRepo);
assert('output is one line', out.trim().split('\n').length, 1);
let j = JSON.parse(out);
assert('staged path feeds the rules', [j.model, j.agent, j.source], ['haiku', 'code-reviewer-deep', 'rule docs/** (repo config)']);
j = JSON.parse(runCli(['review', '--round', '2', '--model', 'sonnet'], gitRepo));
assert('--model overrides', [j.model, j.source], ['sonnet', 'override']);
j = JSON.parse(runCli(['review', '--round', '1', '--repo', gitRepo], sb));
assert('--repo works from another cwd', [j.round, j.agent, j.model], [1, 'code-reviewer', 'sonnet']);
j = JSON.parse(runCli(['plan-review', '--repo', gitRepo], sb));
assert('plan-review prints the plan result', [j.source, j.consistency, j.cap], ['opus', 'sonnet', 3]);
assert('plan-review enabled by default', [j.enabled, j.enabledSource], [true, 'default']);
writeUserCfg({ steps: { review: { 'plan-review': false } } });
j = JSON.parse(runCli(['plan-review', '--repo', gitRepo], sb));
assert('plan-review enabled false from the user file', [j.enabled, j.enabledSource], [false, 'user']);
assert('plan-review keeps its other keys when off', [j.source, j.consistency, j.cap], ['opus', 'sonnet', 3]);
clearUserCfg();
{
    const savedRepoCfg = fs.readFileSync(path.join(gitRepo, '.claude', 'sdlc-review.json'), 'utf-8');
    writeRepoCfg(gitRepo, { steps: { review: { 'plan-review': false } } });
    j = JSON.parse(runCli(['plan-review', '--repo', gitRepo], sb));
    assert('plan-review stays enabled when only the repo file says false', j.enabled, true);
    assert('plan-review warns about the ignored repo file', j.warnings.length > 0, true);
    writeRepoCfg(gitRepo, savedRepoCfg);
}

// A flag with no value, or a bad round, is a usage error.
const runCliRaw = (args, cwd) => spawnSync('node', [cli, ...args], { cwd, encoding: 'utf-8', env: process.env });
assert('missing --round exits non-zero', runCliRaw(['review'], gitRepo).status, 2);
assert('--round with nothing after it exits 2', runCliRaw(['review', '--round'], gitRepo).status, 2);
assert('--model at the end exits 2', runCliRaw(['review', '--round', '1', '--model'], gitRepo).status, 2);
assert('--round 0 exits 2', runCliRaw(['review', '--round', '0'], gitRepo).status, 2);
assert('--round 1abc exits 2', runCliRaw(['review', '--round', '1abc'], gitRepo).status, 2);
assert('--round -1 exits 2', runCliRaw(['review', '--round', '-1'], gitRepo).status, 2);

// Outside any git repository the answer is still printed, with a warning.
const noRepo = fs.mkdtempSync(path.join(sb, 'norepo-'));
const nr = runCliRaw(['review', '--round', '1'], noRepo);
assert('outside a repo still exits 0', nr.status, 0);
j = JSON.parse(nr.stdout);
assert('outside a repo falls back to defaults', [j.model, j.agent], ['sonnet', 'code-reviewer']);
assert('outside a repo warns', j.warnings.length > 0, true);

// setMainModel keeps the mode of an existing user file.
{
    const modeFile = path.join(sb, 'mode-sdlc-review.json');
    fs.writeFileSync(modeFile, '{}');
    fs.chmodSync(modeFile, 0o640);
    const saved = process.env.SDLC_REVIEW_CONFIG_USER;
    process.env.SDLC_REVIEW_CONFIG_USER = modeFile;
    const res = cfg.setMainModel('opus');
    process.env.SDLC_REVIEW_CONFIG_USER = saved;
    assert('setMainModel keeps file mode 0640', [res.ok, (fs.statSync(modeFile).mode & 0o777).toString(8)], [true, '640']);
}

// main-model: show, set and off, against the user file only.
{
    const mmDir = fs.mkdtempSync(path.join(sb, 'mm-'));
    const mmFile = path.join(mmDir, 'sub', 'sdlc-review.json');
    const mmEnv = { ...process.env, SDLC_REVIEW_CONFIG_USER: mmFile };
    const mm = args => spawnSync('node', [cli, 'main-model', ...args], { cwd: mmDir, encoding: 'utf-8', env: mmEnv });
    const read = () => JSON.parse(fs.readFileSync(mmFile, 'utf-8'));
    let r = mm(['show']);
    assert('main-model show, no file: exit 0, null', [r.status, JSON.parse(r.stdout).mainModel], [0, null]);
    assert('main-model show, no file: no shipped default, so no effective model',
        [JSON.parse(r.stdout).effective, JSON.parse(r.stdout).source], [null, 'none']);
    r = mm(['set', 'opus']);
    assert('main-model set creates the file', [r.status, read()], [0, { mainModel: 'opus' }]);
    fs.writeFileSync(mmFile, JSON.stringify({ round1: 'haiku', rules: [{ paths: ['a'] }], mainModel: 'opus' }));
    r = mm(['set', 'sonnet']);
    assert('main-model set merges and keeps other keys', [r.status, read()],
        [0, { round1: 'haiku', rules: [{ paths: ['a'] }], mainModel: 'sonnet' }]);
    assert('main-model show prints the value', JSON.parse(mm(['show']).stdout).mainModel, 'sonnet');
    fs.writeFileSync(mmFile, JSON.stringify({ mainModel: 'opus' }));
    r = JSON.parse(mm(['show']).stdout);
    assert('main-model show, user value: effective is it, source user', [r.effective, r.source], ['opus', 'user']);
    fs.writeFileSync(mmFile, JSON.stringify({ round1: 'haiku', rules: [{ paths: ['a'] }], mainModel: 'sonnet' }));
    assert('main-model leaves no temp file', fs.readdirSync(path.dirname(mmFile)).filter(f => f.includes('.tmp.')), []);
    r = mm(['off']);
    assert('main-model off writes an explicit opt-out and keeps other keys', [r.status, read()],
        [0, { round1: 'haiku', rules: [{ paths: ['a'] }], mainModel: 'off' }]);
    r = mm(['show']);
    assert('main-model show after off: null and no warning', [r.status, JSON.parse(r.stdout).mainModel, JSON.parse(r.stdout).warnings], [0, null, []]);
    assert('main-model show after off: no effective model, source off', [JSON.parse(r.stdout).effective, JSON.parse(r.stdout).source], [null, 'off']);
    fs.writeFileSync(mmFile, JSON.stringify({ round1: 'haiku' }));
    r = JSON.parse(mm(['show']).stdout);
    assert('main-model show, file without the key: no default, none', [r.mainModel, r.effective, r.source], [null, null, 'none']);
    fs.writeFileSync(mmFile, JSON.stringify({ round1: 'haiku', rules: [{ paths: ['a'] }], mainModel: 'off' }));
    fs.rmSync(mmFile);
    r = mm(['off']);
    assert('main-model off creates the file when missing', [r.status, read()], [0, { mainModel: 'off' }]);
    fs.writeFileSync(mmFile, JSON.stringify({ round1: 'haiku', rules: [{ paths: ['a'] }] }));
    r = mm(['set', 'gpt']);
    assert('main-model set with a bad model exits 2, file unchanged', [r.status, read().mainModel], [2, undefined]);
    r = mm(['set']);
    assert('main-model set with no model exits 2', r.status, 2);
    fs.writeFileSync(mmFile, '{nope');
    r = mm(['set', 'opus']);
    assert('malformed file: refused, untouched', [r.status, fs.readFileSync(mmFile, 'utf-8')], [1, '{nope']);
    r = mm(['off']);
    assert('malformed file: off refused too', [r.status, fs.readFileSync(mmFile, 'utf-8')], [1, '{nope']);
    fs.writeFileSync(mmFile, JSON.stringify({ mainModel: 'opus' }));
    const real = path.join(mmDir, 'real.json');
    fs.renameSync(mmFile, real);
    fs.symlinkSync(real, mmFile);
    r = mm(['set', 'haiku']);
    assert('symlinked file: refused, still a link to the same bytes',
        [r.status, fs.lstatSync(mmFile).isSymbolicLink(), JSON.parse(fs.readFileSync(real, 'utf-8')).mainModel], [1, true, 'opus']);
    // An invalid stored value is reported, not echoed as a model.
    fs.rmSync(mmFile);
    fs.writeFileSync(mmFile, JSON.stringify({ mainModel: 'gpt' }));
    r = JSON.parse(mm(['show']).stdout);
    assert('show: invalid stored value is null with a warning', [r.mainModel, r.warnings.length > 0], [null, true]);
    assert('show: invalid stored value gets no effective model', [r.effective, r.source], [null, 'none']);
    fs.writeFileSync(mmFile, '{nope');
    r = JSON.parse(mm(['show']).stdout);
    assert('show: malformed file gets no default', [r.mainModel, r.effective, r.source], [null, null, 'none']);
    // A repo file's mainModel is ignored.
    fs.writeFileSync(mmFile, JSON.stringify({ mainModel: 'haiku' }));
    fs.mkdirSync(path.join(mmDir, '.claude'));
    fs.writeFileSync(path.join(mmDir, '.claude', 'sdlc-review.json'), JSON.stringify({ mainModel: 'opus' }));
    r = JSON.parse(spawnSync('node', [cli, 'main-model', 'show', '--repo', mmDir], { encoding: 'utf-8', env: mmEnv }).stdout);
    assert('show: repo mainModel ignored with a warning', [r.mainModel, r.warnings.some(w => w.includes('mainModel'))], ['haiku', true]);
}

// max-rounds: show and set the review round cap in the user file.
{
    const mrDir = fs.mkdtempSync(path.join(sb, 'mr-'));
    const mrFile = path.join(mrDir, 'sub', 'sdlc-review.json');
    const mrEnv = { ...process.env, SDLC_REVIEW_CONFIG_USER: mrFile };
    const mr = (args, repo = mrDir) => spawnSync('node', [cli, 'max-rounds', ...args, '--repo', repo], { cwd: mrDir, encoding: 'utf-8', env: mrEnv });
    const read = () => JSON.parse(fs.readFileSync(mrFile, 'utf-8'));
    let r = mr(['show']);
    assert('max-rounds show, no file: exit 0, the default', [r.status, JSON.parse(r.stdout).maxRounds, JSON.parse(r.stdout).source], [0, 3, 'default']);
    r = mr(['set', '3']);
    assert('max-rounds set creates the file', [r.status, read()], [0, { maxRounds: 3 }]);
    assert('max-rounds set prints the value and path', JSON.parse(r.stdout), { maxRounds: 3, path: mrFile, warnings: [] });
    fs.writeFileSync(mrFile, JSON.stringify({ mainModel: 'sonnet', planReview: { cap: 2 }, maxRounds: 3 }));
    r = mr(['set', '2']);
    assert('max-rounds set merges and keeps other keys', [r.status, read()],
        [0, { mainModel: 'sonnet', planReview: { cap: 2 }, maxRounds: 2 }]);
    r = JSON.parse(mr(['show']).stdout);
    assert('max-rounds show, user value: source user', [r.maxRounds, r.source], [2, 'user config']);
    for (const bad of ['0', '-1', '2.5', 'two', '99999999999999999999']) {
        r = mr(['set', bad]);
        assert(`max-rounds set ${bad}: exit 2, file unchanged`, [r.status, read().maxRounds], [2, 2]);
    }
    r = mr(['set']);
    assert('max-rounds set with no value exits 2', r.status, 2);
    r = mr(['bogus']);
    assert('max-rounds with an unknown action exits 2', r.status, 2);
    fs.writeFileSync(mrFile, '{nope');
    r = mr(['set', '3']);
    assert('max-rounds: malformed file refused, untouched', [r.status, fs.readFileSync(mrFile, 'utf-8')], [1, '{nope']);
    fs.writeFileSync(mrFile, JSON.stringify({ maxRounds: 0 }));
    r = JSON.parse(mr(['show']).stdout);
    assert('max-rounds show: invalid stored value falls back to the default with a warning',
        [r.maxRounds, r.source, r.warnings.some(w => w.includes('maxRounds'))], [3, 'default', true]);
    // A repo file that sets maxRounds wins over the user file; both show and set say so.
    fs.mkdirSync(path.join(mrDir, '.claude'));
    fs.writeFileSync(path.join(mrDir, '.claude', 'sdlc-review.json'), JSON.stringify({ maxRounds: 4 }));
    r = mr(['set', '3']);
    const setOut = JSON.parse(r.stdout);
    assert('max-rounds set under a repo override: written, with a warning naming the repo file',
        [r.status, read().maxRounds, setOut.warnings.some(w => w.includes('.claude') && w.includes('4'))], [0, 3, true]);
    r = JSON.parse(mr(['show']).stdout);
    assert('max-rounds show under a repo override: repo value, source repo', [r.maxRounds, r.source], [4, 'repo config']);
}

console.log('\nbranch-review CLI:');
writeUserCfg({ branchReview: { maxChangedLines: 40000 } });
const brRes = runCliRaw(['branch-review', '--repo', gitRepo], sb);
const brJson = JSON.parse(brRes.stdout.trim());
assert('branch-review CLI exits 0 and prints the section',
    [brRes.status, brJson.model, brJson.maxRounds, brJson.maxChangedLines, brJson.maxPassLines, brJson.warnings],
    [0, 'opus', 3, 40000, 6000, []]);
clearUserCfg();

console.log('\nfollowupFixes resolve and set:');
{
    const FF = 'followupFixes';
    const DEFAULT_PATTERN = '\\b(fix|fixes|hotfix|bugfix|revert)\\b';
    const DEFAULT_EXCLUDE = 'sonar|gitar|review|\\bruff\\b|\\blint\\b|fix round|\\bpr ?#?\\d+\\b';
    const defaults = { windowDays: 14, lookbackDays: 90, minSharedFiles: 1, fixPattern: DEFAULT_PATTERN, hotFilePercent: 30, fixExcludePattern: DEFAULT_EXCLUDE };
    const ffRepo = newRepo('ff');
    const pick = res => ({ windowDays: res.windowDays, lookbackDays: res.lookbackDays, minSharedFiles: res.minSharedFiles, fixPattern: res.fixPattern, hotFilePercent: res.hotFilePercent, fixExcludePattern: res.fixExcludePattern });
    const readUser = () => JSON.parse(fs.readFileSync(userFile, 'utf-8'));

    clearUserCfg();
    let res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: defaults with no files', [pick(res), res.warnings], [defaults, []]);
    assert('followupFixes: every default source is default',
        cfg.FOLLOWUP_FIXES_KEYS.map(k => res.sources[k]), cfg.FOLLOWUP_FIXES_KEYS.map(() => 'default'));

    writeUserCfg({ [FF]: { windowDays: 7 } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: user value used, others default', [res.windowDays, res.sources.windowDays, res.lookbackDays, res.sources.lookbackDays], [7, 'user config', 90, 'default']);
    writeRepoCfg(ffRepo, { [FF]: { windowDays: 3 } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: repo value beats user value', [res.windowDays, res.sources.windowDays], [3, 'repo config']);
    writeUserCfg({ [FF]: { hotFilePercent: 50 } });
    writeRepoCfg(ffRepo, { [FF]: { hotFilePercent: 80 } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: hotFilePercent repo beats user', [res.hotFilePercent, res.sources.hotFilePercent], [80, 'repo config']);
    writeRepoCfg(ffRepo, {});
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: hotFilePercent user value used', [res.hotFilePercent, res.sources.hotFilePercent], [50, 'user config']);
    writeRepoCfg(ffRepo, {});
    writeUserCfg({ [FF]: { fixExcludePattern: 'wip' } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: fixExcludePattern user value used', [res.fixExcludePattern, res.sources.fixExcludePattern], ['wip', 'user config']);
    writeRepoCfg(ffRepo, { [FF]: { fixExcludePattern: 'tmp' } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: fixExcludePattern repo beats user', [res.fixExcludePattern, res.sources.fixExcludePattern], ['tmp', 'repo config']);
    writeRepoCfg(ffRepo, {});
    writeUserCfg({ [FF]: { fixExcludePattern: '' } });
    res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
    assert('followupFixes: empty fixExcludePattern is valid and kept', [res.fixExcludePattern, res.sources.fixExcludePattern, res.warnings], ['', 'user config', []]);

    // Table: invalid stored value warns and falls to the default.
    for (const [key, bad] of [['windowDays', 0], ['windowDays', 'x'], ['lookbackDays', 1.5], ['minSharedFiles', -1], ['fixPattern', '('], ['fixPattern', ''], ['fixExcludePattern', '('], ['fixExcludePattern', 5], ['hotFilePercent', 0], ['hotFilePercent', 101], ['hotFilePercent', 'abc']]) {
        writeUserCfg({ [FF]: { [key]: bad } });
        res = cfg.resolveFollowupFixes({ repoRoot: ffRepo });
        assert(`followupFixes: invalid ${key} ${JSON.stringify(bad)} warns and defaults`,
            [res[key], res.sources[key], res.warnings.some(w => w.includes(`${FF}.${key}`))], [defaults[key], 'default', true]);
    }

    // Table: set accepts or rejects; a rejected set leaves the file as it was.
    const existing = { maxRounds: 3, [FF]: { lookbackDays: 30 } };
    for (const [key, raw, ok] of [
        ['windowDays', '7', true], ['windowDays', '0', false], ['windowDays', '7.5', false],
        ['windowDays', 'abc', false], ['fixPattern', '(', false], ['fixPattern', 'oops', true], ['fixPattern', '', false], ['fixExcludePattern', '(', false], ['fixExcludePattern', '', true], ['fixExcludePattern', 'wip', true], ['nokey', '1', false],
        ['hotFilePercent', '50', true], ['hotFilePercent', '100', true], ['hotFilePercent', '0', false], ['hotFilePercent', '101', false], ['hotFilePercent', 'abc', false]]) {
        writeUserCfg(existing);
        const before = fs.readFileSync(userFile, 'utf-8');
        const out = cfg.setFollowupFixes(key, raw);
        const after = fs.readFileSync(userFile, 'utf-8');
        assert(`followupFixes set ${key} ${JSON.stringify(raw)}: ok=${ok}`, [out.ok, ok ? undefined : out.error !== undefined, ok ? undefined : after === before], [ok, ok ? undefined : true, ok ? undefined : true]);
        if (!ok) assert(`followupFixes set ${key} ${JSON.stringify(raw)}: refusal is kind value`, out.kind, 'value');
        if (ok) {
            const want = key === 'fixPattern' || key === 'fixExcludePattern' ? raw : Number(raw);
            assert(`followupFixes set ${key}: written, other keys kept`, [readUser()[FF][key], readUser().maxRounds, readUser()[FF].lookbackDays], [want, 3, 30]);
        }
    }
    writeUserCfg({ [FF]: 'nope' });
    let out = cfg.setFollowupFixes('windowDays', '7');
    assert('followupFixes set: non-object section refused, file untouched', [out.ok, readUser()[FF]], [false, 'nope']);
    assert('followupFixes set: non-object section is kind file', out.kind, 'file');
    clearUserCfg();
}

console.log('\ncontextThreshold:');
{
    // text, mode, value; a null mode means the text does not parse.
    const THRESHOLD_CASES = [
        ['20%', 'percent', 20],
        ['200k', 'tokens', 200000],
        ['1.5m', 'tokens', 1500000],
        ['200000', 'tokens', 200000],
        ['off', 'off', null],
        ['OFF', 'off', null],
        ['0%', null],
        ['100%', null],
        ['5k', null],
        ['abc', null],
        ['', null],
        ['10000', 'tokens', 10000],
        ['9999', null],
        ['1%', 'percent', 1],
        ['99%', 'percent', 99],
        ['10000.5', null],
    ];
    for (const [text, mode, value] of THRESHOLD_CASES) {
        assert(`parseContextThreshold ${JSON.stringify(text)}`, cfg.parseContextThreshold(text),
            mode === null ? null : { mode, value, text: text.toLowerCase() });
    }

    const ct = newRepo('context-threshold');
    const look = () => {
        const x = cfg.resolveContextThreshold({ repoRoot: ct });
        return [x.text, x.mode, x.value, x.source, x.warnings.length];
    };
    clearUserCfg();
    assert('contextThreshold default', look(), ['20%', 'percent', 20, 'default', 0]);
    writeUserCfg({ contextThreshold: '200k' });
    assert('contextThreshold user', look(), ['200k', 'tokens', 200000, 'user config', 0]);
    writeRepoCfg(ct, { contextThreshold: 'off' });
    assert('contextThreshold repo wins', look(), ['off', 'off', null, 'repo config', 0]);
    writeRepoCfg(ct, { contextThreshold: '5k' });
    assert('contextThreshold invalid repo falls through', look(), ['200k', 'tokens', 200000, 'user config', 1]);
    assert('contextThreshold warning names the repo file',
        cfg.resolveContextThreshold({ repoRoot: ct }).warnings[0].includes(cfg.repoConfigPath(ct)), true);

    const readUser = () => JSON.parse(fs.readFileSync(userFile, 'utf-8'));
    writeUserCfg({ round1: 'haiku', maxRounds: 3 });
    assert('setContextThreshold stores the trimmed lower-case text, other keys kept',
        [cfg.setContextThreshold(' 1.5M ').ok, readUser()], [true, { round1: 'haiku', maxRounds: 3, contextThreshold: '1.5m' }]);
    assert('setContextThreshold rejects a bad value, file unchanged',
        [cfg.setContextThreshold('100%').ok, readUser().contextThreshold], [false, '1.5m']);

    const cli = path.join(__dirname, 'review-config-cli.js');
    const run = (...args) => spawnSync('node', [cli, 'context-threshold', ...args, '--repo', ct], { cwd: sb, encoding: 'utf-8', env: process.env });
    fs.rmSync(path.join(ct, '.claude', 'sdlc-review.json'));
    let res = run('show');
    assert('context-threshold show', [res.status, JSON.parse(res.stdout || '{}').text, JSON.parse(res.stdout || '{}').source], [0, '1.5m', 'user config']);
    res = run('set', 'off');
    assert('context-threshold set off', [res.status, JSON.parse(res.stdout || '{}'), readUser().contextThreshold],
        [0, { contextThreshold: 'off', path: userFile, warnings: [] }, 'off']);
    writeRepoCfg(ct, { contextThreshold: '50%' });
    res = run('set', '30%');
    assert('context-threshold set warns when a repo file wins', [res.status, JSON.parse(res.stdout || '{}').warnings?.length], [0, 1]);
    res = run('set', '5k');
    assert('context-threshold set bad value exits 2, file unchanged', [res.status, readUser().contextThreshold], [2, '30%']);
    clearUserCfg();
}

{
    const ca = newRepo('context-automation');
    const look = () => {
        const x = cfg.resolveContextAutomation({ repoRoot: ca });
        return [x.enabled, x.source, x.warnings.length];
    };
    const readUser = () => JSON.parse(fs.readFileSync(userFile, 'utf-8'));
    clearUserCfg();
    assert('contextAutomation default', look(), [true, 'default', 0]);
    writeUserCfg({ contextAutomation: false });
    assert('contextAutomation user', look(), [false, 'user config', 0]);
    writeRepoCfg(ca, { contextAutomation: true });
    assert('contextAutomation repo wins', look(), [true, 'repo config', 0]);
    writeRepoCfg(ca, { contextAutomation: 'no' });
    assert('contextAutomation invalid repo falls through', look(), [false, 'user config', 1]);
    fs.rmSync(path.join(ca, '.claude', 'sdlc-review.json'));

    const cli = path.join(__dirname, 'review-config-cli.js');
    const run = (...args) => spawnSync('node', [cli, 'context-automation', ...args, '--repo', ca], { cwd: sb, encoding: 'utf-8', env: process.env });
    writeUserCfg({ maxRounds: 3 });
    let res = run('set', 'false');
    assert('context-automation set false keeps other keys', [res.status, JSON.parse(res.stdout || '{}'), readUser()],
        [0, { contextAutomation: false, path: userFile, warnings: [] }, { maxRounds: 3, contextAutomation: false }]);
    res = run('show');
    assert('context-automation show', [res.status, JSON.parse(res.stdout || '{}').enabled], [0, false]);
    res = run('set', 'TRUE');
    assert('context-automation set TRUE', [res.status, readUser().contextAutomation], [0, true]);
    res = run('set', 'off');
    assert('context-automation set bad value exits 2, file unchanged', [res.status, readUser().contextAutomation], [2, true]);
    writeRepoCfg(ca, { contextAutomation: false });
    res = run('set', 'true');
    assert('context-automation set warns when a repo file wins', [res.status, JSON.parse(res.stdout || '{}').warnings?.length], [0, 1]);
    clearUserCfg();
}

fs.rmSync(sb, { recursive: true, force: true });

const hookSrc = fs.readFileSync(path.join(__dirname, 'session-start-instructions.js'), 'utf8');
const hookModels = /const MAIN_MODELS = (\[[^\]]*\])/.exec(hookSrc);
assert('hook MAIN_MODELS matches lib MODELS', hookModels && JSON.parse(hookModels[1].replace(/'/g, '"')), cfg.MODELS);
const hookOff = /const MAIN_MODEL_OFF = '([^']*)'/.exec(hookSrc);
assert('hook MAIN_MODEL_OFF matches lib MAIN_MODEL_OFF', hookOff && hookOff[1], cfg.MAIN_MODEL_OFF);
const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'defaults', 'sdlc-review.json'), 'utf8'));
assert('the plugin ships no mainModel: the main model is opt-in', shipped.mainModel, undefined);

console.log('\n====================');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
