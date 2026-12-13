// Tests for `review-config-cli.js followup-fixes show | set`: exit codes and
// output, driven through child_process against a scratch user config file.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, 'review-config-cli.js');
const SUBCOMMAND = 'followup-fixes';
const SHOW = 'show';
const SET = 'set';
const EXIT_OK = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;
const KEYS = ['windowDays', 'lookbackDays', 'minSharedFiles', 'fixPattern', 'hotFilePercent', 'fixExcludePattern'];
const USER_SOURCE = 'user config';
const DEFAULT_SOURCE = 'default';

let passed = 0;
let failed = 0;

// Args: name - string; actual, expected - JSON-able values.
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

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'followup-fixes-cli-'));
const repo = path.join(sb, 'repo');
fs.mkdirSync(repo);
const userFile = path.join(sb, 'sub', 'user.json');
const env = { ...process.env, SDLC_REVIEW_CONFIG_USER: userFile, HOME: sb, CLAUDE_CONFIG_DIR: path.join(sb, 'cc') };

// Args: args - CLI args after the subcommand. Returns: spawnSync result.
function run(args) {
    return spawnSync('node', [CLI, SUBCOMMAND, ...args, '--repo', repo], { cwd: sb, encoding: 'utf-8', env });
}

console.log('\nfollowup-fixes show:');
let r = run([SHOW]);
let shown = JSON.parse(r.stdout);
assert('show exits 0 and prints all the keys with sources',
    [r.status, KEYS.every(k => k in shown), KEYS.every(k => shown.sources[k] === DEFAULT_SOURCE)], [EXIT_OK, true, true]);

console.log('\nfollowup-fixes set:');
r = run([SET, 'windowDays', '7']);
assert('set windowDays 7 exits 0', r.status, EXIT_OK);
shown = JSON.parse(run([SHOW]).stdout);
assert('show after set reports 7 from user config', [shown.windowDays, shown.sources.windowDays], [7, USER_SOURCE]);

// Table: every rejected set exits 2 and leaves the file byte for byte unchanged.
const before = fs.readFileSync(userFile, 'utf-8');
for (const args of [[SET, 'windowDays', '0'], [SET, 'hotFilePercent', '101'], [SET, 'hotFilePercent', '0'], [SET, 'fixPattern', '('], [SET, 'fixExcludePattern', '('], [SET, 'nokey', '1'], [SET, 'windowDays'], ['bogus']]) {
    r = run(args);
    assert(`${args.join(' ')} exits 2, file unchanged`, [r.status, fs.readFileSync(userFile, 'utf-8') === before], [EXIT_USAGE, true]);
}

// An empty value is valid for fixExcludePattern: it means exclude nothing.
r = run([SET, 'fixExcludePattern', '']);
shown = JSON.parse(run([SHOW]).stdout);
assert('set fixExcludePattern "" exits 0 and show reports it empty from user config', [r.status, shown.fixExcludePattern, shown.sources.fixExcludePattern], [EXIT_OK, '', USER_SOURCE]);

// A file that cannot be safely written exits 1.
fs.writeFileSync(userFile, '{nope');
r = run([SET, 'windowDays', '5']);
assert('set against a malformed file exits 1, file untouched', [r.status, fs.readFileSync(userFile, 'utf-8')], [EXIT_FAIL, '{nope']);

// A symlinked user file and a non-object section are file problems: exit 1.
const linkTarget = path.join(sb, 'target.json');
fs.writeFileSync(linkTarget, '{}');
fs.rmSync(userFile);
fs.symlinkSync(linkTarget, userFile);
r = run([SET, 'windowDays', '5']);
assert('set against a symlinked user file exits 1, target untouched', [r.status, fs.readFileSync(linkTarget, 'utf-8')], [EXIT_FAIL, '{}']);
fs.rmSync(userFile);
fs.writeFileSync(userFile, JSON.stringify({ followupFixes: 'nope' }));
r = run([SET, 'windowDays', '5']);
assert('set against a non-object followupFixes exits 1', r.status, EXIT_FAIL);

// A repo value for the same key wins; set says so on stderr.
fs.writeFileSync(userFile, '{}');
fs.mkdirSync(path.join(repo, '.claude'));
fs.writeFileSync(path.join(repo, '.claude', 'sdlc-review.json'), JSON.stringify({ followupFixes: { windowDays: 4 } }));
r = run([SET, 'windowDays', '9']);
assert('set under a repo override exits 0 and warns on stderr', [r.status, /repo/.test(r.stderr) && r.stderr.includes('4')], [EXIT_OK, true]);

fs.rmSync(sb, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
