// Tests for tools/make-history-fixture.js.
// Run: node tools/test-make-history-fixture.js
'use strict';

require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const FIXTURE = path.join(__dirname, 'make-history-fixture.js');
const FOLLOWUP = path.join(__dirname, 'followup-fixes.js');
const GIT = 'git';
const NODE = 'node';
const DAY = 86400;
const NOW = 1800000000;
const EXIT_GIT = 1;
const EXIT_USAGE = 2;
const SEP = '\x1f';
// Date forms the fixture script accepts; each must also be accepted by git as GIT_AUTHOR_DATE.
const DATE_FORMS = ['2026-01-02T10:00:00Z', '2026-01-02T10:00:00+01:00', '2026-01-02 10:00:00', '2026-01-02T10:00:00', '2026-01-02T10:00'];
let passed = 0;
let failed = 0;

// Records one check.
// Args: name (string), cond (boolean), detail (any value shown on failure).
// Returns: undefined.
function ok(name, cond, detail) {
    if (cond) { passed += 1; console.log('  PASS: ' + name); }
    else { failed += 1; console.log('  FAIL: ' + name + (detail !== undefined ? ' -- ' + JSON.stringify(detail) : '')); }
}

// Runs a command with extra environment variables.
// Args: cmd (string), args (string[]), env (object of extra variables), cwd (string).
// Returns: the spawnSync result with string stdout and stderr.
function run(cmd, args, env, cwd) {
    return spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, cwd });
}

// Writes a spec file and runs the fixture script on it.
// Args: tmp (string, scratch parent), dir (string, fixture path), spec (any JSON value).
// Returns: the spawnSync result.
function build(tmp, dir, spec) {
    const specPath = path.join(tmp, 'spec-' + Math.random().toString(36).slice(2) + '.json');
    fs.writeFileSync(specPath, JSON.stringify(spec));
    return run(NODE, [FIXTURE, dir, specPath], {}, tmp);
}

// Runs git in a fixture repo.
// Args: dir (string), args (string[]).
// Returns: trimmed stdout (string).
function git(dir, args) {
    return run(GIT, args, {}, dir).stdout.trim();
}

// Builds a commit step.
// Args: daysAgo (number), message (string), files (object path to text).
// Returns: the spec step object.
function commit(daysAgo, message, files) {
    return { op: 'commit', date: new Date((NOW - daysAgo * DAY) * 1000).toISOString(), message, files };
}

// Dates, subjects, merge parents, append, and the printed JSON line.
// Args: none. Returns: undefined.
function testBuild() {
    console.log('build');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mhf-build-'));
    const dir = path.join(tmp, 'r');
    const r = build(tmp, dir, [
        commit(30, 'add a', { 'a.txt': 'one' }),
        commit(20, 'fix: a', { 'a.txt': 'two', 'sub/b.txt': 'b' }),
        { op: 'branch', name: 'feat' },
        commit(10, 'on feat', { 'c.txt': 'c' }),
        { op: 'checkout', name: 'main' },
        { op: 'merge', name: 'feat', date: '2026-01-02T03:04:05Z', message: 'Merge feat' },
    ]);
    const line = r.stdout.trim().split('\n');
    const printed = line.length === 1 && line[0] ? JSON.parse(line[0]) : {};
    ok('a: exit 0, one JSON line with dir, commits and head', r.status === 0 && printed.dir === dir && printed.commits === 4 && printed.head === git(dir, ['rev-parse', 'HEAD']), [r.status, r.stdout, r.stderr]);
    // Dates are read as epoch seconds. The ISO form (%aI) prints UTC as "+00:00"
    // on an older git and as "Z" on a newer one (seen on 2.56.1).
    const log = git(dir, ['log', '--first-parent', '--reverse', `--format=%at${SEP}%ct${SEP}%s`]).split('\n');
    const d = n => String(NOW - n * DAY);
    const merged = String(Date.parse('2026-01-02T03:04:05Z') / 1000);
    ok('b: exact dates and subjects', log[0] === `${d(30)}${SEP}${d(30)}${SEP}add a` && log[1] === `${d(20)}${SEP}${d(20)}${SEP}fix: a` && log[2] === `${merged}${SEP}${merged}${SEP}Merge feat`, log);
    ok('c: merge step gives two parents', git(dir, ['rev-list', '--parents', '-n1', 'HEAD']).split(' ').length === 3);
    ok('d: second commit to a path appends', fs.readFileSync(path.join(dir, 'a.txt'), 'utf8') === 'one\ntwo\n' && fs.existsSync(path.join(dir, 'sub', 'b.txt')));
    DATE_FORMS.forEach((form, i) => {
        const fdir = path.join(tmp, 'form' + i);
        const fr = build(tmp, fdir, [{ ...commit(5, 'form ' + i, { 'a.txt': 'a' }), date: form }]);
        ok(`e: date form ${form} builds a commit`, fr.status === 0 && git(fdir, ['log', '--format=%s']) === 'form ' + i, [fr.status, fr.stderr]);
    });
    fs.rmSync(tmp, { recursive: true, force: true });
}

// Each unsafe input exits 2 and leaves nothing behind.
// Args: none. Returns: undefined.
function testUnsafe() {
    console.log('unsafe inputs');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mhf-unsafe-'));
    const good = [commit(5, 'x', { 'a.txt': 'a' })];
    const dirOf = n => path.join(tmp, n);
    const outside = path.join(__dirname, '..', 'mhf-outside-' + process.pid);
    const full = dirOf('full');
    fs.mkdirSync(full);
    fs.writeFileSync(path.join(full, 'keep'), 'k');
    const nested = path.join(dirOf('missing-parent'), 'r');
    const rows = [
        ['relative path', 'rel-dir', good, () => fs.existsSync(path.join(tmp, 'rel-dir'))],
        ['outside the temp directory', outside, good, () => fs.existsSync(outside)],
        ['parent does not exist', nested, good, () => fs.existsSync(dirOf('missing-parent'))],
        ['non-empty directory', full, good, () => fs.readdirSync(full).join() !== 'keep'],
        ['not an array', dirOf('s1'), { op: 'commit' }, () => fs.existsSync(dirOf('s1'))],
        ['unknown op', dirOf('s2'), [{ op: 'rebase' }], () => fs.existsSync(dirOf('s2'))],
        ['missing field', dirOf('s3'), [{ op: 'commit', date: '2026-01-01', files: { a: 'a' } }], () => fs.existsSync(dirOf('s3'))],
        ['unparsable date', dirOf('s4'), [{ ...good[0], date: 'last tuesday' }], () => fs.existsSync(dirOf('s4'))],
        ['impossible date', dirOf('s5'), [{ ...good[0], date: '2026-13-45' }], () => fs.existsSync(dirOf('s5'))],
        ['absolute file path', dirOf('s6'), [commit(5, 'x', { '/etc/evil': 'a' })], () => fs.existsSync(dirOf('s6'))],
        ['file path with ..', dirOf('s7'), [commit(5, 'x', { 'a/../../evil': 'a' })], () => fs.existsSync(dirOf('s7'))],
        ['date-only date', dirOf('s10'), [{ ...good[0], date: '2026-01-02' }], () => fs.existsSync(dirOf('s10'))],
        ['.git below a subdirectory', dirOf('s11'), [commit(5, 'x', { 'sub/.git/config': 'a' })], () => fs.existsSync(dirOf('s11'))],
        ['bad step after a good one', dirOf('s8'), [good[0], { op: 'nope' }], () => fs.existsSync(dirOf('s8'))],
    ];
    for (const [name, dir, spec, left] of rows) {
        const r = build(tmp, dir, spec);
        ok(`${name}: exit 2, one stderr line, nothing written`, r.status === EXIT_USAGE && r.stderr.trim().split('\n').length === 1 && r.stdout === '' && !left(), [r.status, r.stderr]);
    }
    ok('no spec file argument exits 2', run(NODE, [FIXTURE, dirOf('s9')], {}, tmp).status === EXIT_USAGE);
    fs.rmSync(tmp, { recursive: true, force: true });
}

// A git failure exits 1 with one stderr line.
// Args: none. Returns: undefined.
function testGitFailure() {
    console.log('git failure');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mhf-fail-'));
    const r = build(tmp, path.join(tmp, 'r'), [{ op: 'checkout', name: 'no-such-branch' }]);
    ok('checkout of an unknown branch exits 1 with one stderr line', r.status === EXIT_GIT && r.stderr.trim().split('\n').length === 1 && r.stdout === '', [r.status, r.stderr]);
    fs.rmSync(tmp, { recursive: true, force: true });
}

// End to end: a fixture feeds followup-fixes.
// Args: none. Returns: undefined.
function testEndToEnd() {
    console.log('end to end');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mhf-e2e-'));
    const dir = path.join(tmp, 'r');
    const b = build(tmp, dir, [commit(30, 'add a', { 'a.txt': 'one' }), commit(20, 'fix: a', { 'a.txt': 'two' })]);
    const env = { SDLC_REVIEW_CONFIG_USER: path.join(tmp, 'user.json') };
    const r = run(NODE, [FOLLOWUP, '--repo', dir, '--now', String(NOW), '--json'], env, tmp);
    const j = r.status === 0 ? JSON.parse(r.stdout) : {};
    ok('followup-fixes sees one change commit and one escape', b.status === 0 && j.escaped === 1 && j.changeCommits === 1, [b.stderr, r.stderr, j.escaped, j.changeCommits]);
    fs.rmSync(tmp, { recursive: true, force: true });
}

testBuild();
testUnsafe();
testGitFailure();
testEndToEnd();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
