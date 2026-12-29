// Tests for the marker state pre-commit-review.js logs when it asks for a review.
// The timing log's `detail` on a review-required block says what the marker held
// at that moment, so /sdlc:review-timing can tell a first ask from a repeat.
// Runs the real hook against a scratch repository.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const HOOK = path.join(__dirname, 'pre-commit-review.js');
const { markerStateForLog } = require('./pre-commit-review.js');
const gitRead = require('./lib/git-read.js');

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-asks-')));
const GIT_ENV = {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const MARKER = '.claude-last-review';
const MINUTE_MS = 60 * 1000;
const DIFF = 'd'.repeat(40);
const OTHER = 'e'.repeat(40);
const COV = 'c'.repeat(40);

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
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
}

console.log('review-asks tests');
console.log('=================');

console.log('\nmarkerStateForLog (each row: marker body, fresh, expected state):');
{
    const pass = (diff, cov) => ['PASS', diff, cov, 'code-reviewer:round1:PASS'].join('\n');
    const blocked = diff => ['BLOCK', diff, 'review-required: Code review required before commit', COV].join('\n');
    // [name, body, fresh, expected]
    const rows = [
        ['no marker file', null, false, 'no-marker'],
        ['a PASS for this diff and coverage, past its age limit', pass(DIFF, COV), false, 'pass-expired'],
        ['a PASS for this diff and coverage, still fresh', pass(DIFF, COV), true, 'pass-not-accepted'],
        ['a PASS for another diff', pass(OTHER, COV), true, 'pass-other-diff'],
        ['a PASS for this diff and another coverage.xml', pass(DIFF, OTHER), true, 'pass-other-coverage'],
        ['this hook\'s own block for the same diff', blocked(DIFF), false, 'after-block-same-diff'],
        ['this hook\'s own block for another diff', blocked(OTHER), false, 'after-block-other-diff'],
        ['an empty marker', '', true, 'marker-unreadable'],
        ['a marker that is neither PASS nor BLOCK', 'FAIL\n' + DIFF, true, 'marker-unreadable'],
    ];
    for (const [name, body, fresh, expected] of rows) {
        assert(name, markerStateForLog(body, fresh, DIFF, COV), expected);
    }
    assert('an unreadable staged diff never reads as the same diff',
        markerStateForLog(pass(DIFF, COV), true, null, COV), 'pass-other-diff');
}

console.log('\nThe hook logs the state on each review-required block:');
{
    const root = fs.mkdtempSync(path.join(scratch, 'w-'));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['commit', '-q', '--allow-empty', '-m', 'init']);
    fs.writeFileSync(path.join(repo, 'src', 'billing.py'), 'def total(xs):\n    return sum(xs)\n');
    git(repo, ['add', '-A']);
    const userCfg = path.join(root, 'sdlc-review.json');
    // The TDD step is off so the review gate is what answers.
    fs.writeFileSync(userCfg, JSON.stringify({ steps: { tdd: false } }));
    const log = path.join(root, 'timing.jsonl');
    const env = {
        ...process.env, ...GIT_ENV, HOME: root, SDLC_REVIEW_CONFIG_USER: userCfg,
        CLAUDE_CONFIG_DIR: path.join(root, 'claude'), TDD_MANDATE_CONFIG: path.join(root, 'tdd.json'),
        REVIEW_POLICY_CONFIG: path.join(root, 'policy.json'), TIMING_LOG_PATH: log,
    };
    const marker = path.join(repo, '.git', MARKER);
    const stdin = JSON.stringify({
        session_id: 's1', transcript_path: '', cwd: repo, hook_event_name: 'PreToolUse',
        tool_name: 'Bash', tool_input: { command: 'git commit -m "add billing"' },
    });
    // Runs the hook and returns the last hook.end line it logged.
    const ask = () => {
        spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8', env, cwd: repo });
        return fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l))
            .filter(e => e.event === 'hook.end').pop();
    };
    // Sets the marker's age, as time passing would.
    const age = ms => { const t = new Date(Date.now() - ms); fs.utimesSync(marker, t, t); };

    // Stages one more function, so the staged diff changes.
    let n = 0;
    const changeDiff = () => {
        n += 1;
        fs.appendFileSync(path.join(repo, 'src', 'billing.py'), `\ndef extra_${n}(xs):\n    return len(xs) + ${n}\n`);
        git(repo, ['add', '-A']);
    };
    const writePass = () => fs.writeFileSync(marker,
        ['PASS', gitRead.stagedDiffHash(repo), 'none', 'code-reviewer:round1:PASS'].join('\n'));

    let end = ask();
    assert('the first ask: no marker', [end.via, end.detail], ['review-required', 'no-marker']);

    end = ask();
    assert('the same diff asked again is answered by the lock, not as a new ask', end.via === 'review-required', false);

    changeDiff();
    end = ask();
    assert('the diff changed before any PASS: after the hook\'s own block for another diff',
        [end.via, end.detail], ['review-required', 'after-block-other-diff']);

    writePass();
    end = ask();
    assert('a fresh PASS for this diff approves', [end.decision, end.via], ['approve', 'marker-match']);

    // The approve released the lock. A commit that then waits past the marker's
    // age limit is asked for a review again.
    age(11 * MINUTE_MS);
    end = ask();
    assert('a PASS older than the marker age limit: expired', [end.via, end.detail], ['review-required', 'pass-expired']);

    writePass();
    changeDiff();
    end = ask();
    assert('the diff changed after a PASS: a PASS for another diff',
        [end.via, end.detail], ['review-required', 'pass-other-diff']);
}

fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
