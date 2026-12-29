// Tests for deferTestsOnlyReview: unless the user sdlc-review.json sets the key
// to false (or cannot be used), pre-commit-review.js approves a commit whose staged code is only test files
// that add test code, and the review of the next commit is told to read it.
// Runs the real hook against scratch repositories.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const HOOK = path.join(__dirname, 'pre-commit-review.js');
const reviewConfig = require('./lib/review-config.js');

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'defer-tests-')));
const GIT_ENV = {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const KEY = reviewConfig.DEFER_TESTS_ONLY_KEY;
const VIA_DEFERRED = 'tests-only-deferred';
const VIA_REVIEW = 'review-required';
const TEST_FILE = 'tests/test_billing.py';
const TEST_BODY = 'def test_total():\n    from src.billing import total\n    assert total([1, 2]) == 3\n';
const IMPL_FILE = 'src/billing.py';
const IMPL_BODY = 'def total(xs):\n    return sum(xs)\n';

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

function git(repo, args) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();
}

// Builds a scratch repository on a feature branch with its own config files.
//
// Args:
//   opts: { user } the user sdlc-review.json object, a string for its raw text,
//     or null for no file; { userIsDir } puts a directory at its path, which
//     cannot be read; { repo } the repo file's object; { tdd } the object of
//     tdd-mandate.json; { committed } files committed before the test's own;
//     { moves } [from, to] pairs staged as renames.
// Returns:
//   { repo, env, log } the repository, the hook's environment and its timing log.
function world(opts) {
    const o = Object.assign({ user: {}, userIsDir: false, repo: null, tdd: null, committed: null, moves: [] }, opts);
    const root = fs.mkdtempSync(path.join(scratch, 'w-'));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['commit', '-q', '--allow-empty', '-m', 'init']);
    git(repo, ['checkout', '-q', '-b', 'feat']);
    if (o.repo) {
        fs.mkdirSync(path.join(repo, '.claude'));
        fs.writeFileSync(path.join(repo, '.claude', 'sdlc-review.json'), JSON.stringify(o.repo));
        git(repo, ['add', '-A']);
        git(repo, ['commit', '-q', '-m', 'repo config']);
    }
    const userCfg = path.join(root, 'sdlc-review.json');
    if (o.userIsDir) fs.mkdirSync(userCfg);
    else if (typeof o.user === 'string') fs.writeFileSync(userCfg, o.user);
    else if (o.user !== null) fs.writeFileSync(userCfg, JSON.stringify(o.user));
    const log = path.join(root, 'timing.jsonl');
    const env = {
        ...process.env, ...GIT_ENV, HOME: root, SDLC_REVIEW_CONFIG_USER: userCfg,
        CLAUDE_CONFIG_DIR: path.join(root, 'claude'), TDD_MANDATE_CONFIG: path.join(root, 'tdd.json'),
        REVIEW_POLICY_CONFIG: path.join(root, 'policy.json'), TIMING_LOG_PATH: log,
    };
    const w = { repo, env, log };
    if (o.tdd) fs.writeFileSync(env.TDD_MANDATE_CONFIG, JSON.stringify(o.tdd));
    if (o.committed) commit(w, o.committed);
    for (const [from, to] of o.moves) {
        fs.mkdirSync(path.dirname(path.join(repo, to)), { recursive: true });
        git(repo, ['mv', from, to]);
    }
    return w;
}

// Stages the files and commits them. Returns the commit's short sha.
function commit(w, files) {
    stage(w, files);
    git(w.repo, ['commit', '-q', '-m', 'c']);
    return git(w.repo, ['rev-parse', '--short', 'HEAD']);
}

// Writes files and stages everything.
function stage(w, files) {
    for (const [rel, text] of Object.entries(files)) {
        const p = path.join(w.repo, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
    }
    git(w.repo, ['add', '-A']);
}

// Runs the hook for a commit command. Returns the decision the hook logged, the
// gate that made it, the message Claude is shown on a block, and stderr.
function commitAttempt(w, command) {
    const stdin = JSON.stringify({
        session_id: 's1', transcript_path: '', cwd: w.repo, hook_event_name: 'PreToolUse',
        tool_name: 'Bash', tool_input: { command: command || 'git commit -m "x"' },
    });
    const r = spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8', env: w.env, cwd: w.repo });
    const end = fs.readFileSync(w.log, 'utf8').trim().split('\n').map(l => JSON.parse(l))
        .filter(e => e.event === 'hook.end').pop();
    const out = (r.stdout || '').trim();
    return { decision: end.decision, via: end.via, message: out ? (JSON.parse(out).systemMessage || '') : '', stderr: r.stderr || '' };
}

console.log('defer-tests-only tests');
console.log('======================');

console.log('\nThe key (each row: user file, repo file, expected enabled and source):');
{
    // [name, world options, enabled, source, warns]
    const rows = [
        ['no user file', { user: null }, true, 'default', false],
        ['absent', { user: {} }, true, 'default', false],
        ['true in the user file', { user: { [KEY]: true } }, true, 'user config', false],
        ['false in the user file', { user: { [KEY]: false } }, false, 'user config', false],
        ['a string in the user file', { user: { [KEY]: 'false' } }, false, 'user config', true],
        ['null in the user file', { user: { [KEY]: null } }, false, 'user config', true],
        ['a corrupt user file', { user: '{ "deferTestsOnlyReview": false,' }, false, 'user config', true],
        ['a user file that is not an object', { user: '[]' }, false, 'user config', true],
        ['an unreadable user file', { userIsDir: true }, false, 'user config', true],
        ['true in the repo file only', { repo: { [KEY]: true } }, true, 'default', true],
        ['false in the repo file only', { repo: { [KEY]: false } }, true, 'default', true],
        ['repo true, user false', { user: { [KEY]: false }, repo: { [KEY]: true } }, false, 'user config', true],
    ];
    for (const [name, opts, enabled, source, warns] of rows) {
        const w = world(opts);
        const saved = process.env.SDLC_REVIEW_CONFIG_USER;
        process.env.SDLC_REVIEW_CONFIG_USER = w.env.SDLC_REVIEW_CONFIG_USER;
        const r = reviewConfig.resolveDeferTestsOnly({ repoRoot: w.repo });
        if (saved === undefined) delete process.env.SDLC_REVIEW_CONFIG_USER; else process.env.SDLC_REVIEW_CONFIG_USER = saved;
        assert(name, [r.enabled, r.source, r.warnings.length > 0], [enabled, source, warns]);
    }
}

console.log('\nA tests-only commit (each row: config, staged files, command, expected gate):');
{
    const ON = { [KEY]: true };
    const EXEMPT = { exempt_paths: ['scripts/'] };
    const SCRIPT = { 'scripts/deploy.py': IMPL_BODY };
    const HELPERS = { 'src/helpers.py': IMPL_BODY };
    // [name, world options, files to stage, command, expected via]
    const rows = [
        ['key on: approved without a review', { user: ON }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_DEFERRED],
        ['key on, a docs file staged with the test', { user: ON }, { [TEST_FILE]: TEST_BODY, 'docs/notes.md': 'x\n' }, undefined, VIA_DEFERRED],
        ['key absent: approved without a review', { user: {} }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_DEFERRED],
        ['no user file: approved without a review', { user: null }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_DEFERRED],
        ['key false: review required', { user: { [KEY]: false } }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_REVIEW],
        ['key malformed: review required', { user: { [KEY]: 'yes' } }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_REVIEW],
        ['user file corrupt: review required', { user: '{' }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_REVIEW],
        ['key false in the repo file only: still approved', { repo: { [KEY]: false } }, { [TEST_FILE]: TEST_BODY }, undefined, VIA_DEFERRED],
        ['key true in the repo file, false in the user file: review required', { user: { [KEY]: false }, repo: ON },
            { [TEST_FILE]: TEST_BODY }, undefined, VIA_REVIEW],
        ['key on, implementation staged with the test: review required', { user: ON },
            { [TEST_FILE]: TEST_BODY, [IMPL_FILE]: IMPL_BODY }, undefined, VIA_REVIEW],
        ['key on, an amend: review required', { user: ON }, { [TEST_FILE]: TEST_BODY }, 'git commit --amend -m "x"', VIA_REVIEW],
        ['key on, a test in a language the classifier cannot read: review required', { user: ON },
            { 'tests/test-run.sh': 'set -e\ntest "$(echo ok)" = ok\n' }, undefined, VIA_REVIEW],
        ['implementation renamed into tests/: review required', { committed: HELPERS, moves: [['src/helpers.py', 'tests/helpers.py']] },
            { [TEST_FILE]: TEST_BODY }, undefined, VIA_REVIEW],
        ['exempt source staged with the test: review required', { tdd: EXEMPT }, { [TEST_FILE]: TEST_BODY, ...SCRIPT }, undefined, VIA_REVIEW],
        ['exempt_paths set, docs and config with the test: approved', { tdd: EXEMPT },
            { [TEST_FILE]: TEST_BODY, 'scripts/notes.md': 'x\n', 'config.json': '{}\n' }, undefined, VIA_DEFERRED],
    ];
    for (const [name, opts, files, command, via] of rows) {
        const w = world(opts);
        stage(w, files);
        const r = commitAttempt(w, command);
        assert(name, r.via, via);
    }
}

console.log('\nA tests-only diff that adds no test code is not deferred:');
{
    const w = world({ user: { [KEY]: true } });
    stage(w, { [TEST_FILE]: TEST_BODY + '\ndef test_empty():\n    from src.billing import total\n    assert total([]) == 0\n' });
    git(w.repo, ['commit', '-q', '-m', 'tests']);
    stage(w, { [TEST_FILE]: TEST_BODY });
    const r = commitAttempt(w);
    assert('a commit that only removes a test', [r.decision, r.via === VIA_DEFERRED], ['block', false]);
}

console.log('\nThe review of the next commit is told to read the deferred one:');
{
    const w = world({ user: { [KEY]: true } });
    stage(w, { [TEST_FILE]: TEST_BODY });
    assert('the tests-only commit is deferred', commitAttempt(w).via, VIA_DEFERRED);
    git(w.repo, ['commit', '-q', '-m', 'add billing tests']);
    const sha = git(w.repo, ['rev-parse', '--short', 'HEAD']);
    stage(w, { [IMPL_FILE]: IMPL_BODY });
    const r = commitAttempt(w);
    assert('the implementation commit still needs a review', [r.decision, r.via], ['block', VIA_REVIEW]);
    assert('its message names the deferred commit and how to read it',
        [r.message.includes('git show ' + sha), /tests-only commit/.test(r.message)], [true, true]);
    // Past the 30 s repeat window the lock answers a retry, and replays its note.
    const marker = path.join(w.repo, '.git', '.claude-last-review');
    const old = new Date(Date.now() - 31 * 1000);
    fs.utimesSync(marker, old, old);
    const again = commitAttempt(w);
    assert('a retry while the review runs repeats the note',
        [again.via, again.message.includes('git show ' + sha)], ['review-in-flight', true]);
}
{
    const w = world({ user: { [KEY]: false } });
    stage(w, { [TEST_FILE]: TEST_BODY });
    git(w.repo, ['commit', '-q', '-m', 'add billing tests']);
    stage(w, { [IMPL_FILE]: IMPL_BODY });
    const r = commitAttempt(w);
    assert('with the key off the message does not mention a deferred commit',
        [r.via, /git show/.test(r.message)], [VIA_REVIEW, false]);
}
{
    const w = world({ user: { [KEY]: true } });
    stage(w, { [IMPL_FILE]: IMPL_BODY, [TEST_FILE]: TEST_BODY });
    git(w.repo, ['commit', '-q', '-m', 'both']);
    stage(w, { 'src/tax.py': 'def tax(x):\n    return x * 2\n', 'tests/test_tax.py': 'def test_tax():\n    assert True\n' });
    const r = commitAttempt(w);
    assert('with the key on and no tests-only commit before, no note', [r.via, /git show/.test(r.message)], [VIA_REVIEW, false]);
}

console.log('\nAn amend is told to read the tests-only commit it rewrites:');
{
    const w = world({});
    const head = commit(w, { [TEST_FILE]: TEST_BODY });
    stage(w, { [IMPL_FILE]: IMPL_BODY });
    const r = commitAttempt(w, 'git commit --amend -m "x"');
    assert('the amend is reviewed and names HEAD', [r.via, r.message.includes('git show ' + head)], [VIA_REVIEW, true]);
}
{
    const w = world({});
    const first = commit(w, { [TEST_FILE]: TEST_BODY });
    const head = commit(w, { 'tests/test_tax.py': 'def test_tax():\n    assert 1 + 1 == 2\n' });
    stage(w, { [IMPL_FILE]: IMPL_BODY });
    const r = commitAttempt(w, 'git commit --amend -m "x"');
    assert('two tests-only commits: the amend names both',
        [r.message.includes('git show ' + first), r.message.includes('git show ' + head)], [true, true]);
}

console.log('\nA commit holding exempt source was not deferred, so no note names it:');
{
    const w = world({ tdd: { exempt_paths: ['scripts/'] } });
    commit(w, { [TEST_FILE]: TEST_BODY, 'scripts/deploy.py': IMPL_BODY });
    stage(w, { [IMPL_FILE]: IMPL_BODY });
    const r = commitAttempt(w);
    // The TDD split-commit rule still counts it as the test commit.
    assert('the next commit passes TDD, with no note', [r.via, /git show/.test(r.message)], [VIA_REVIEW, false]);
}

console.log('\nThe hook writes the key\'s warnings to stderr (each row: config, expected text):');
{
    // [name, world options, text in stderr, or null for no warning]
    const rows = [
        ['a bad value', { user: { [KEY]: 'yes' } }, 'is not true or false'],
        ['a corrupt user file', { user: '{' }, 'sdlc-review.json'],
        ['the key in a repo file', { repo: { [KEY]: false } }, 'is read from the user file only'],
        ['a good config', {}, null],
    ];
    for (const [name, opts, text] of rows) {
        const w = world(opts);
        stage(w, { [TEST_FILE]: TEST_BODY });
        const { stderr } = commitAttempt(w);
        const seen = text === null ? stderr.includes(KEY) : stderr.includes('pre-commit-review: ') && stderr.includes(text);
        assert(name, seen, text !== null);
    }
}

fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
