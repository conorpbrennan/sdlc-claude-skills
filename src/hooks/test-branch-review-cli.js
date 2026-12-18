// Tests for branch-review-cli.js: `plan` and `check-report`. Written before the
// implementation. Each case runs the CLI as a child process in a scratch
// repository on branch feat-x (one commit ahead of origin/main) with
// BRANCH_REVIEW_REPOS_CONFIG and the user review config pointed at scratch files.
// Drop git's repository-locating variables: inherited from a git hook, they
// would aim every git call here at the outer repository (src/test-suite-isolation.js).
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const { checkFresh, STATE } = require('./lib/branch-review.js');
const { markerPaths } = require('./lib/review-markers.js');
const { agent } = require('./lib/plugin-names.js');

const CLI = path.join(__dirname, 'branch-review-cli.js');
const BRANCH = 'feat-x';
const MAIN = 'main';
const BASE_REF = 'origin/main';
const PLAN = 'plan';
const CHECK = 'check-report';
const EXIT_OK = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;
const BASH = 'bash';
const SECTION_COUNT = 7;
const EVIDENCE = 'Checked it at src/a.js:12 and found the issue.';
const DEFAULT_CAP = 8000;
const DEFAULT_PASS_LINES = 6000;

let passed = 0;
let failed = 0;

// Args: name - string; actual, expected - any JSON-able values.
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

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();

const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'branch-review-cli-')));
const HOME_DIR = path.join(SCRATCH, 'home');
fs.mkdirSync(HOME_DIR);
let counter = 0;

// Args: dir - a repository; body - the repos config content (object) or null for
// no file. Returns: string, the env path of the repos config.
function reposConfig(body) {
    const file = path.join(SCRATCH, 'repos-' + (counter++) + '.json');
    if (body !== null) fs.writeFileSync(file, JSON.stringify(body));
    return file;
}

// Args: name - scratch directory name. Returns: string, a repository on branch
// feat-x one commit ahead of origin/main (origin/HEAD set). The commit changes
// a.js (2 lines) and adds pkg/b.js (3 lines): 5 changed lines in two groups.
function newRepo(name) {
    const dir = path.join(SCRATCH, name);
    const remote = path.join(SCRATCH, name + '-origin.git');
    fs.mkdirSync(dir);
    git(['init', '-q', '--bare', '-b', MAIN, remote], SCRATCH);
    git(['init', '-q', '-b', MAIN], dir);
    git(['config', 'user.email', 't@example.com'], dir);
    git(['config', 'user.name', 'T'], dir);
    fs.writeFileSync(path.join(dir, 'a.js'), 'module.exports = 1;\n');
    git(['add', '-A'], dir);
    git(['commit', '-q', '-m', 'init'], dir);
    git(['remote', 'add', 'origin', remote], dir);
    git(['push', '-q', '-u', 'origin', MAIN], dir);
    git(['remote', 'set-head', 'origin', MAIN], dir);
    git(['checkout', '-q', '-b', BRANCH], dir);
    fs.writeFileSync(path.join(dir, 'a.js'), 'module.exports = 2;\n');
    fs.mkdirSync(path.join(dir, 'pkg'));
    fs.writeFileSync(path.join(dir, 'pkg', 'b.js'), '1\n2\n3\n');
    git(['add', '-A'], dir);
    git(['commit', '-q', '-m', 'change'], dir);
    return dir;
}

// Args: args - CLI argv; cwd - working directory; reposFile - repos config path.
// Returns: { status, json, stderr }; json is the parsed stdout line or null.
function run(args, cwd, reposFile, extraEnv) {
    const r = spawnSync('node', [CLI, ...args], {
        cwd,
        encoding: 'utf-8',
        env: {
            ...process.env,
            HOME: HOME_DIR,
            BRANCH_REVIEW_REPOS_CONFIG: reposFile || reposConfig(null),
            SDLC_REVIEW_CONFIG_USER: path.join(SCRATCH, 'no-user-config.json'),
            ...(extraEnv || {}),
        },
    });
    let json = null;
    try {
        json = JSON.parse(r.stdout.trim());
    } catch (e) {
        json = null;
    }
    return { status: r.status, json, stderr: r.stderr, stdout: r.stdout };
}

// Args: repo - a repository; cap - number; passLines - optional number. Writes the repo config with that cap and pass size.
function setCap(repo, cap, passLines) {
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'sdlc-review.json'), JSON.stringify({ branchReview: { maxChangedLines: cap, ...(passLines ? { maxPassLines: passLines } : {}) } }));
}

// Each setup returns { repo, repos } for one row.
const plain = n => ({ repo: newRepo(n), repos: null });
const rows = [
    ['normal branch', () => plain('normal'), EXIT_OK, {
        ok: true, branch: BRANCH, base: BASE_REF, baseSource: 'origin-head', changedLines: 5, files: ['a.js', 'pkg/b.js'],
        cap: DEFAULT_CAP, passLines: DEFAULT_PASS_LINES, passFiles: 25, excluded: [], overCap: false, groups: [], agent: agent('code-reviewer-deep'), dirty: false, warnings: [],
    }],
    ['cap 5 and 5 lines is not over', () => {
        const r = newRepo('cap-equal');
        setCap(r, 5);
        return { repo: r, repos: null };
    }, EXIT_OK, { ok: true, cap: 5, overCap: false, groups: [] }],
    ['cap 4 is over, two groups cover every file', () => {
        const r = newRepo('cap-over');
        setCap(r, 4);
        return { repo: r, repos: null };
    }, EXIT_OK, {
        ok: true, cap: 4, overCap: true,
        passLines: DEFAULT_PASS_LINES,
        groups: [{ label: 'mixed files', files: ['a.js', 'pkg/b.js'], lines: 5 }],
    }],
    ['cap 4 and passLines 3 split into one group per file', () => {
        const r = newRepo('pass-lines');
        setCap(r, 4, 3);
        return { repo: r, repos: null };
    }, EXIT_OK, {
        ok: true, overCap: true, passLines: 3,
        groups: [{ label: 'mixed files', files: ['a.js'], lines: 2 }, { label: 'pkg', files: ['pkg/b.js'], lines: 3 }],
    }],
    ['config base override without origin/HEAD', () => {
        const r = newRepo('cfg-base');
        git(['remote', 'set-head', 'origin', '-d'], r);
        return { repo: r, repos: reposConfig({ repos: { [r]: { base: BASE_REF } } }) };
    }, EXIT_OK, { ok: true, base: BASE_REF, baseSource: 'config' }],
    ['unlisted repo in a config file falls back to origin/HEAD', () => {
        const r = newRepo('unlisted');
        return { repo: r, repos: reposConfig({ repos: { '/nowhere': { base: 'x' } } }) };
    }, EXIT_OK, { ok: true, baseSource: 'origin-head', warnings: [] }],
    ['broken config file warns and falls back', () => {
        const r = newRepo('bad-cfg');
        const file = reposConfig(null);
        fs.writeFileSync(file, '{not json');
        return { repo: r, repos: file };
    }, EXIT_OK, { ok: true, baseSource: 'origin-head', warningCount: 1 }],
    ['invalid config base', () => {
        const r = newRepo('bad-base');
        return { repo: r, repos: reposConfig({ repos: { [r]: { base: '-x' } } }) };
    }, EXIT_FAIL, { ok: false }],
    ['detached HEAD', () => {
        const r = newRepo('detached');
        git(['checkout', '-q', '--detach'], r);
        return { repo: r, repos: null };
    }, EXIT_FAIL, { ok: false }],
    ['no base', () => {
        const r = newRepo('no-base');
        git(['remote', 'set-head', 'origin', '-d'], r);
        return { repo: r, repos: null };
    }, EXIT_FAIL, { ok: false }],
    ['empty range', () => {
        const r = newRepo('empty');
        git(['checkout', '-q', MAIN], r);
        return { repo: r, repos: null };
    }, EXIT_FAIL, { ok: false }],
    ['not a repository', () => ({ repo: fs.mkdtempSync(path.join(SCRATCH, 'norepo-')), repos: null }), EXIT_FAIL, { ok: false }],
    ['dirty tree', () => {
        const r = newRepo('dirty');
        fs.writeFileSync(path.join(r, 'untracked.txt'), 'x\n');
        return { repo: r, repos: null };
    }, EXIT_OK, { ok: true, dirty: true }],
];

console.log('plan:');
for (const [name, setup, wantStatus, want] of rows) {
    const { repo, repos } = setup();
    const res = run([PLAN], repo, repos);
    const j = res.json || {};
    assert(name + ' (exit)', res.status, wantStatus);
    const got = {};
    for (const k of Object.keys(want)) got[k] = k === 'warningCount' ? (j.warnings || []).length : j[k];
    assert(name + ' (facts)', got, want);
    if (wantStatus === EXIT_FAIL) assert(name + ' (error text, no plan fields)', [typeof j.error, 'head' in j, 'base' in j], ['string', false, false]);
}

console.log('plan, shape and --repo:');
{
    const repo = newRepo('shape');
    const res = run([PLAN, '--repo', repo], SCRATCH, null);
    const j = res.json;
    assert('--repo from another cwd works', [res.status, j.ok, j.toplevel], [EXIT_OK, true, repo]);
    assert('head is the full sha', j.head, git(['rev-parse', 'HEAD'], repo));
    assert('keys', Object.keys(j).sort(), ['agent', 'base', 'baseSource', 'branch', 'cap', 'changedLines', 'dirty', 'excluded', 'files',
        'groups', 'head', 'markerPath', 'maxRounds', 'model', 'ok', 'overCap', 'passFiles', 'passLines', 'recipe', 'toplevel', 'warnings']);
    assert('markerPath is the branch marker', j.markerPath, markerPaths(repo).branch);
    assert('plan writes nothing', fs.existsSync(j.markerPath), false);
}

console.log('plan, usage:');
assert('--repo without a value exits 2', run([PLAN, '--repo'], SCRATCH, null).status, EXIT_USAGE);
assert('unknown subcommand exits 2', run(['bogus'], SCRATCH, null).status, EXIT_USAGE);
assert('check-report without a file exits 2', run([CHECK], SCRATCH, null).status, EXIT_USAGE);

console.log('recipe:');
{
    const repo = newRepo('recipe');
    const j = run([PLAN], repo, null).json;
    const markerFile = markerPaths(repo).branch;
    assert('before the recipe the marker is missing', checkFresh({ cwd: repo, base: j.base, markerFile }).state, STATE.MISSING);
    const r = spawnSync(BASH, ['-c', j.recipe], { cwd: repo, encoding: 'utf-8' });
    assert('recipe exits 0', r.status, EXIT_OK);
    assert('after the recipe the marker is fresh', checkFresh({ cwd: repo, base: j.base, markerFile }).state, STATE.FRESH);
}

// Args: trailer - the BRANCH_GATE line. Returns: string, a report with seven sections.
function report(trailer) {
    const out = [];
    for (let n = 1; n <= SECTION_COUNT; n++) out.push('## Q' + n + ' question', EVIDENCE, '');
    out.push('## Not read', 'None', trailer);
    return out.join('\n');
}
const reportFile = (name, text) => {
    const f = path.join(SCRATCH, name);
    fs.writeFileSync(f, text);
    return f;
};

console.log('check-report:');
const reportRows = [
    ['passing report', reportFile('pass.md', report('BRANCH_GATE: PASS')), EXIT_OK, 'PASS'],
    ['failing report', reportFile('fail.md', report('BRANCH_GATE: FAIL')), EXIT_FAIL, 'FAIL'],
    ['missing file', path.join(SCRATCH, 'no-such.md'), EXIT_USAGE, undefined],
    ['no Not read section', reportFile('no-nr.md', report('BRANCH_GATE: PASS').replace('## Not read\nNone\n', '')), EXIT_FAIL, 'FAIL'],
];
for (const [name, file, wantStatus, wantVerdict] of reportRows) {
    const res = run([CHECK, file], SCRATCH, null);
    assert(name + ' (exit, verdict)', [res.status, res.json ? res.json.verdict : undefined], [wantStatus, wantVerdict]);
}

const seamsFile = reportFile('seams.md', report('BRANCH_GATE: PASS').replace('## Not read', '## Seams\nsrc/a.js:3 -> src/b.js:9\n## Not read'));
assert('--group before the path fails a report with no Seams',
    run([CHECK, '--group', reportFile('noseams.md', report('BRANCH_GATE: PASS'))], SCRATCH, null).status, EXIT_FAIL);
assert('--group after the path passes a report with Seams', run([CHECK, seamsFile, '--group'], SCRATCH, null).status, EXIT_OK);
assert('without --group Seams is not required', run([CHECK, reportFile('noseams2.md', report('BRANCH_GATE: PASS'))], SCRATCH, null).status, EXIT_OK);

assert('plan --group exits 2', run(['plan', '--group'], SCRATCH, null).status, EXIT_USAGE);
assert('known --group exits 2', run(['known', '--group', seamsFile], SCRATCH, null).status, EXIT_USAGE);
assert('status --group exits 2', run(['status', '--group'], SCRATCH, null).status, EXIT_USAGE);
const emptySeams = reportFile('emptyseams.md', report('BRANCH_GATE: PASS').replace('## Not read', '## Seams\n## Not read'));
assert('--group fails an empty Seams section', run([CHECK, emptySeams, '--group'], SCRATCH, null).status, EXIT_FAIL);
assert('usage text names --group', run(['bogus'], SCRATCH, null).stderr.includes('--group'), true);

// known: one line per finding across reports, de-duplicated on title and evidence.
const findingBlock = (id, title, ev) => '### F' + id + ' CONFIRMED IMPORTANT ' + title + '\nSee ' + ev + ' here.\n';
const knownA = reportFile('known-a.md', report('BRANCH_GATE: FAIL').replace('BRANCH_GATE: FAIL', findingBlock(1, 'Slow loop', 'src/a.js:12') + findingBlock(2, 'Bad name', 'src/b.js:3') + 'BRANCH_GATE: FAIL'));
const knownB = reportFile('known-b.md', report('BRANCH_GATE: FAIL').replace('BRANCH_GATE: FAIL', findingBlock(1, 'Slow loop', 'src/a.js:12') + findingBlock(2, 'New one', 'src/c.js:9') + 'BRANCH_GATE: FAIL'));
const knownRes = run(['known', knownA, knownB], SCRATCH, null);
assert('known prints one line per finding across two reports, de-duplicated',
    [knownRes.status, knownRes.stdout.trim().split('\n')],
    [EXIT_OK, ['- F1 CONFIRMED IMPORTANT Slow loop (src/a.js:12)', '- F2 CONFIRMED IMPORTANT Bad name (src/b.js:3)', '- F2 CONFIRMED IMPORTANT New one (src/c.js:9)']]);
const critBlock = '### F1 CONFIRMED CRITICAL Open hole\nSee src/z.js:1 here.\n### F2 PLAUSIBLE ADVISORY No evidence\nNothing.\n';
const knownC = reportFile('known-c.md', report('BRANCH_GATE: FAIL').replace('BRANCH_GATE: FAIL', critBlock + findingBlock(3, 'Slow loop', 'src/a.js:12') + 'BRANCH_GATE: FAIL'));
const knownCRes = run(['known', knownC], SCRATCH, null);
const critLine = '- F1 CONFIRMED CRITICAL Open hole (src/z.js:1)';
const critHead = 'Open CRITICAL findings to re-check:';
assert('known lists CONFIRMED CRITICAL under a heading after the others',
    [knownCRes.status, knownCRes.stdout.trim().split('\n')],
    [EXIT_OK, ['- F2 PLAUSIBLE ADVISORY No evidence', '- F3 CONFIRMED IMPORTANT Slow loop (src/a.js:12)', critHead, critLine]]);
const critOnly = reportFile('known-crit.md', report('BRANCH_GATE: FAIL').replace('BRANCH_GATE: FAIL', critBlock.split('### F2')[0] + 'BRANCH_GATE: FAIL'));
assert('known prints none, then the heading and the CRITICAL line, when only CRITICAL remain',
    run(['known', critOnly], SCRATCH, null).stdout.trim().split('\n'),
    ['none', critHead, critLine]);
assert('known de-duplicates a CRITICAL repeated across reports',
    run(['known', critOnly, critOnly], SCRATCH, null).stdout.trim().split('\n'), ['none', critHead, critLine]);
const cleanRep = reportFile('known-clean.md', report('BRANCH_GATE: PASS'));
assert('known prints just none when nothing was found', run(['known', cleanRep], SCRATCH, null).stdout.trim(), 'none');
const dupFix = reportFile('known-dup.md', report('BRANCH_GATE: FAIL').replace('BRANCH_GATE: FAIL', findingBlock(1, 'Title one', 'src/a.js:12') + findingBlock(2, 'Title two', 'src/a.js:12') + 'BRANCH_GATE: FAIL'));
assert('known de-duplicates the same fix under two titles', run(['known', dupFix], SCRATCH, null).stdout.trim().split('\n').length, 1);
assert('known on a missing file exits 2', run(['known', path.join(SCRATCH, 'no-such.md')], SCRATCH, null).status, EXIT_USAGE);

// Args: file - a path. Returns: string | null, the file's text or null when missing.
const slurp = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null);
const STEP_OFF_USER = { steps: { 'branch-review': { 'pre-pr-branch-review': false } } };

// Args: res - a run() result; want - object. Returns: the res.json fields named in want.
function pick(res, want) {
    const got = {};
    for (const k of Object.keys(want)) got[k] = res.json ? res.json[k] : undefined;
    return got;
}

console.log('enable/disable/status usage:');
{
    const repo = newRepo('usage');
    const cfg = reposConfig({ repos: {} });
    const before = slurp(cfg);
    const usageRows = [
        ['enable --mode bad', ['enable', '--mode', 'bad'], EXIT_USAGE],
        ['--mode alone', ['enable', '--mode'], EXIT_USAGE],
        ['--mode twice', ['enable', '--mode', 'advisory', '--mode', 'enforce'], EXIT_USAGE],
        ['unknown flag', ['enable', '--loud', 'x'], EXIT_USAGE],
        ['unknown subcommand', ['frobnicate'], EXIT_USAGE],
        ['disable --mode', ['disable', '--mode', 'advisory'], EXIT_USAGE],
    ];
    for (const [name, args, want] of usageRows) {
        assert(name + ' (exit, bytes equal)', [run(args, repo, cfg).status, slurp(cfg) === before], [want, true]);
    }
    const outside = fs.mkdtempSync(path.join(SCRATCH, 'outside-'));
    const res = run(['enable'], outside, cfg);
    assert('enable outside a repo (exit, ok, bytes equal)', [res.status, res.json && res.json.ok, slurp(cfg) === before], [EXIT_FAIL, false, true]);
}

console.log('enable/disable cycle:');
{
    const repo = newRepo('cycle');
    const cfg = reposConfig(null);
    const steps = [
        ['status unlisted', ['status'], { listed: false, mode: null, step: 'on' }],
        ['enable', ['enable'], { action: 'created', mode: 'advisory', ok: true }],
        ['status listed', ['status'], { listed: true, mode: 'advisory', baseSource: 'origin-head', base: BASE_REF }],
        ['enable enforce', ['enable', '--mode', 'enforce'], { action: 'updated', mode: 'enforce' }],
        ['disable', ['disable'], { removed: true }],
        ['disable again', ['disable'], { removed: false, message: 'not listed' }],
    ];
    for (const [name, args, want] of steps) {
        const res = run(args, repo, cfg);
        assert(name + ' (exit, fields)', [res.status, pick(res, want)], [EXIT_OK, want]);
    }
}

console.log('status:');
{
    const statusRows = [
        ['listed advisory', repo => ({ repos: { [repo]: { mode: 'advisory' } } }), false, { step: 'on', listed: true, mode: 'advisory' }, 0],
        ['listed enforce', repo => ({ repos: { [repo]: { mode: 'enforce' } } }), false, { step: 'on', listed: true, mode: 'enforce' }, 0],
        ['unlisted', () => ({ repos: {} }), false, { step: 'on', listed: false, mode: null }, 0],
        ['step off', repo => ({ repos: { [repo]: {} } }), true, { step: 'off', listed: true, mode: 'advisory' }, 0],
        ['unparsable config', () => '{bad', false, { step: 'on', listed: false, mode: null }, 1],
    ];
    let n = 0;
    for (const [name, body, stepOff, want, warns] of statusRows) {
        const repo = newRepo('status-' + n++);
        const cfg = reposConfig(null);
        const content = body(repo);
        fs.writeFileSync(cfg, typeof content === 'string' ? content : JSON.stringify(content));
        const userFile = path.join(SCRATCH, 'user-' + n + '.json');
        if (stepOff) fs.writeFileSync(userFile, JSON.stringify(STEP_OFF_USER));
        const userBefore = slurp(userFile);
        const cfgBefore = slurp(cfg);
        const res = run(['status'], repo, cfg, { SDLC_REVIEW_CONFIG_USER: userFile });
        assert(name + ' (exit, fields, warnings)', [res.status, pick(res, want), res.json ? res.json.warnings.length : -1], [EXIT_OK, want, warns]);
        assert(name + ' (files unchanged)', [slurp(userFile) === userBefore, slurp(cfg) === cfgBefore], [true, true]);
    }
}

console.log('nested repo and step off:');
{
    const outer = newRepo('outer');
    const inner = path.join(outer, 'inner');
    fs.mkdirSync(inner);
    git(['init', '-q', '-b', MAIN], inner);
    git(['config', 'user.email', 't@example.com'], inner);
    git(['config', 'user.name', 'T'], inner);
    fs.writeFileSync(path.join(inner, 'x.js'), '1\n');
    git(['add', '-A'], inner);
    git(['commit', '-q', '-m', 'init'], inner);
    const cfg = reposConfig({ repos: { [outer]: { mode: 'enforce' } } });
    const st = run(['status'], inner, cfg);
    assert('nested status says listed false', [st.status, st.json && st.json.listed], [EXIT_OK, false]);
    const en = run(['enable'], inner, cfg);
    const repos = JSON.parse(slurp(cfg)).repos;
    assert('nested enable adds its own key', [en.status, Object.keys(repos).sort()], [EXIT_OK, [outer, fs.realpathSync(inner)].sort()]);
    assert('ancestor entry equal', repos[outer], { mode: 'enforce' });

    const userFile = path.join(SCRATCH, 'user-off.json');
    fs.writeFileSync(userFile, JSON.stringify(STEP_OFF_USER));
    const off = run(['enable'], outer, reposConfig(null), { SDLC_REVIEW_CONFIG_USER: userFile });
    assert('enable with step off (exit, ok, warning)', [off.status, off.json.ok, off.json.warnings.some(w => w.includes('/sdlc:steps on branch-review'))], [EXIT_OK, true, true]);
}


fs.rmSync(SCRATCH, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
