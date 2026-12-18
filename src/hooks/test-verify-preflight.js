// Tests for lib/verify-preflight.js and verify-preflight-cli.js: the checks
// /sdlc:verify runs before it dispatches the verifier.
//
// Written before the implementation. Library functions run in-process; the CLI
// runs as a child process in scratch repositories on branch feat-x, with the
// user config pointed at a missing file.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const pre = require('./lib/verify-preflight.js');
const { parseAcceptance } = require('./lib/feature-file.js');

const CLI = path.join(__dirname, 'verify-preflight-cli.js');
const BRANCH = 'feat-x';
const RECORD_REL = 'features/feat-x.md';

let passed = 0;
let failed = 0;

function assert(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}\n    expected: ${e}\n    actual:   ${a}`);
        failed++;
    }
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-preflight-'));
const NO_USER_CONFIG = path.join(SCRATCH, 'no-user-config.json');

// Args:
//   name: string, scratch directory name.
//   record: string, the feature record text.
//   files: object, relative path -> content, committed with the record.
// Returns:
//   string: a repository on branch feat-x with one commit.
function newRepo(name, record, files) {
    const dir = path.join(SCRATCH, name);
    fs.mkdirSync(path.join(dir, 'features'), { recursive: true });
    git(['init', '-q', '-b', BRANCH], dir);
    git(['config', 'user.email', 't@example.com'], dir);
    git(['config', 'user.name', 'T'], dir);
    fs.writeFileSync(path.join(dir, RECORD_REL), record);
    for (const [rel, text] of Object.entries(files || {})) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), text);
    }
    git(['add', '-A'], dir);
    git(['commit', '-q', '-m', 'init'], dir);
    return dir;
}

// Args:
//   cwd: string, directory to run in.
//   args: string[], CLI arguments.
// Returns:
//   { status, json, stderr }: json is the parsed first stdout line or null.
function cli(cwd, args) {
    const env = { ...process.env, HOME: SCRATCH, SDLC_REVIEW_CONFIG_USER: NO_USER_CONFIG };
    const r = spawnSync('node', [CLI, ...args], { cwd, env, encoding: 'utf-8' });
    let json = null;
    try { json = JSON.parse(r.stdout.split('\n')[0]); } catch (e) { json = null; }
    return { status: r.status, json, stderr: r.stderr };
}

const rec = lines => '# Feature: X\n\n## Acceptance\n\n' + lines.join('\n') + '\n\n## History\n';

try {
    console.log('pathTokens table:');
    const TOKEN_ROWS = [
        ['plain path', 'Edit `src/a.js` now', ['src/a.js']],
        ['bare file with extension', 'See `README.md`', ['README.md']],
        ['two tokens', '`a/b.js` and `c.json`', ['a/b.js', 'c.json']],
        ['command with spaces', 'run `node src/a.js check`', []],
        ['placeholder', 'use `<repo>/x.js`', []],
        ['glob star', 'matches `src/*.js`', []],
        ['brace', 'matches `src/{a,b}.js`', []],
        ['flag', 'pass `--reason`', []],
        ['url', 'see `https://example.com/a.js`', []],
        ['home', 'in `~/.claude/x.json`', []],
        ['env var', 'in `$HOME/x.json`', []],
        ['config key', 'set `verify.ignorePaths`', []],
        ['no slash no ext', 'the `record` word', []],
        ['unticked path ignored', 'src/a.js is not backticked', []],
    ];
    for (const [name, text, want] of TOKEN_ROWS) assert('pathTokens: ' + name, pre.pathTokens(text), want);

    console.log('\nmatchesIgnore table:');
    const IGNORE_ROWS = [
        ['*.log basename at root', '*.log', 'daily.log', true],
        ['*.log basename at depth', '*.log', 'a/b/daily.log', true],
        ['*.log other ext', '*.log', 'daily.txt', false],
        ['* stays in a segment', 'a/*.log', 'a/b/x.log', false],
        ['* matches in a segment', 'a/*.log', 'a/x.log', true],
        ['** crosses segments', 'a/**/x.log', 'a/b/c/x.log', true],
        ['** matches zero segments', 'a/**/x.log', 'a/x.log', true],
        ['trailing slash prefix', 'out/', 'out/a/b.txt', true],
        ['trailing slash needs the directory', 'out/', 'outside.txt', false],
        ['trailing slash dir at depth', 'out/', 'x/out/b.txt', true],
        ['anchored dir prefix', 'x/out/', 'y/x/out/b.txt', false],
        ['anchored dir prefix hit', 'x/out/', 'x/out/b.txt', true],
        ['slash pattern is anchored', 'a/x.log', 'b/a/x.log', false],
        ['exact basename', 'notes.txt', 'd/notes.txt', true],
        ['regex chars are literal', 'a+b.txt', 'aab.txt', false],
    ];
    for (const [name, pat, file, want] of IGNORE_ROWS) {
        assert('matchesIgnore: ' + name, pre.matchesIgnore(pat, file), want);
    }

    console.log('\ndeferCriteria table:');
    const BASE = rec(['1. one `a.js`', '2. two deploy', '3. three']);
    const AFTER_2 = '# Feature: X\n\n## Acceptance\n\n1. one `a.js`\n3. three\n\n' +
        '## Deferred\n\n- two deploy (deferred: needs a deploy)\n\n## History\n';
    const deferred = pre.deferCriteria(BASE, [2], 'needs a deploy');
    assert('moves criterion 2 under ## Deferred', deferred, AFTER_2);
    assert('parseAcceptance has one fewer', parseAcceptance(deferred), ['one `a.js`', 'three']);
    const two = pre.deferCriteria(BASE, [3, 1], 'later');
    assert('two numbers, deferred in criterion order', two.includes('- one `a.js` (deferred: later)\n- three (deferred: later)\n'), true);
    const again = pre.deferCriteria(deferred, [1], 'more');
    assert('extends an existing ## Deferred', (again.match(/## Deferred/g) || []).length, 1);
    assert('extension keeps earlier items first', again.indexOf('two deploy') < again.indexOf('one `a.js` (deferred'), true);
    const lastSection = pre.deferCriteria('# F\n\n## Acceptance\n\n1. a\n2. b\n', [1], 'r');
    assert('Acceptance as the last section', lastSection, '# F\n\n## Acceptance\n\n2. b\n\n## Deferred\n\n- a (deferred: r)\n');
    const THROW_ROWS = [
        ['number too high', [4], 'r'],
        ['number zero', [0], 'r'],
        ['empty reason', [1], '   '],
        ['no numbers', [], 'r'],
        ['non-integer', [1.5], 'r'],
    ];
    for (const [name, nums, reason] of THROW_ROWS) {
        let threw = false;
        try { pre.deferCriteria(BASE, nums, reason); } catch (e) { threw = true; }
        assert('deferCriteria rejects ' + name, threw, true);
    }

    console.log('\npreflight in a scratch repo:');
    {
        const dir = newRepo('p1', 'x', { 'src/a.js': '1\n' });
        const r = pre.preflight({ root: dir, criteria: [
            'ok `src/a.js`', 'bad `src/nope.js`', 'is deployed to production', 'dir `src/`', 'plain text',
        ] });
        assert('findings', r.findings, [
            { criterion: 2, kind: 'missing-path', detail: 'src/nope.js' },
            { criterion: 3, kind: 'needs-live', detail: 'deployed' },
        ]);
        fs.writeFileSync(path.join(dir, 'new.json'), '{}');
        const onDisk = pre.preflight({ root: dir, criteria: ['`new.json` exists'] });
        assert('a path only on disk is not missing', onDisk.findings, []);
        const sub = newRepo('p2', 'x', { 'src/hooks/deep.js': '1\n', 'top.js': '1\n' });
        fs.writeFileSync(path.join(sub, 'untracked-root.js'), '1\n');
        const PATH_ROWS = [
            ['bare name tracked at depth', '`deep.js`', []],
            ['bare name at repo root on disk', '`untracked-root.js`', []],
            ['bare name tracked nowhere', '`ghost.js`', [{ criterion: 1, kind: 'missing-path', detail: 'ghost.js' }]],
            ['slash token needs the full path', '`hooks/deep.js`', [{ criterion: 1, kind: 'missing-path', detail: 'hooks/deep.js' }]],
            ['same token twice gives one finding', '`ghost.js` and `ghost.js`', [{ criterion: 1, kind: 'missing-path', detail: 'ghost.js' }]],
            ['distinct tokens each reported', '`ghost.js` and `src/nope.js`', [
                { criterion: 1, kind: 'missing-path', detail: 'ghost.js' },
                { criterion: 1, kind: 'missing-path', detail: 'src/nope.js' }]],
        ];
        for (const [name, text, want] of PATH_ROWS) {
            assert('preflight: ' + name, pre.preflight({ root: sub, criteria: [text] }).findings, want);
        }
        let threw = false;
        try { pre.preflight({ root: path.join(SCRATCH, 'not-a-repo'), criteria: ['`a.js`'] }); } catch (e) { threw = true; }
        assert('a git read error throws (fail closed)', threw, true);
    }
    const LIVE_ROWS = [
        ['deploy', true], ['uploaded to S3', true], ['goes live', true], ['production', true], ['staging', true],
        ['published', true], ['prod', true],
        ['read s3://bucket/x', true], ['probe the dev pod', false], ['probe the cluster', true], ['kubectl get pods', true], ['step S3 lands', false], ['probe the parser', false], ['upload to s3://bucket', true], ['an S3 bucket', true], ['readiness probe', true], ['restart the cluster pods', true], ['the dev dependency', false], ['olive oil', false], ['delivery', false], ['reproduce', false],
    ];
    for (const [text, want] of LIVE_ROWS) {
        assert('needs-live pattern: ' + text, new RegExp(pre.NEEDS_LIVE_PATTERN.source, 'i').test(text), want);
    }

    console.log('\nCLI check:');
    {
        const dir = newRepo('c1', rec(['1. edits `src/nope.js`', '2. fine']), { 'src/a.js': '1\n' });
        const r = cli(dir, ['check']);
        assert('exit 1 on a missing path', r.status, 1);
        assert('names criterion and path', r.json.findings, [{ criterion: 1, kind: 'missing-path', detail: 'src/nope.js' }]);
        assert('ok false, feature and dirty reported', [r.json.ok, r.json.feature, r.json.dirty], [false, RECORD_REL, []]);
        const viaRepo = cli(SCRATCH, ['check', '--repo', dir]);
        assert('--repo works from elsewhere', viaRepo.status, 1);
    }
    {
        const dir = newRepo('c2', rec(['1. ships on `src/a.js`', '2. runs in production']), { 'src/a.js': '1\n' });
        const r = cli(dir, ['check']);
        assert('exit 1 on needs-live', r.status, 1);
        assert('kind needs-live for 2', r.json.findings.map(f => [f.criterion, f.kind]), [[2, 'needs-live']]);
    }
    {
        const dir = newRepo('c3', rec(['1. ships on `src/a.js`']), { 'src/a.js': '1\n' });
        const clean = cli(dir, ['check']);
        assert('clean repo exit 0', clean.status, 0);
        assert('clean repo JSON', clean.json, { ok: true, feature: RECORD_REL, findings: [], dirty: [] });
        fs.writeFileSync(path.join(dir, 'daily.log'), 'x');
        const dirty = cli(dir, ['check']);
        assert('untracked file is dirty, exit 1', [dirty.status, dirty.json.dirty], [1, ['daily.log']]);
        fs.mkdirSync(path.join(dir, '.claude'));
        fs.writeFileSync(path.join(dir, '.claude', 'sdlc-review.json'), JSON.stringify({ verify: { ignorePaths: ['*.log'] } }));
        // The config file itself is untracked; ignore it too so only daily.log is under test.
        fs.writeFileSync(path.join(dir, '.claude', 'sdlc-review.json'),
            JSON.stringify({ verify: { ignorePaths: ['*.log', '.claude/'] } }));
        assert('ignorePaths hides untracked files: clean', cli(dir, ['check']).status, 0);
        fs.writeFileSync(path.join(dir, 'src', 'a.js'), '2\n');
        assert('a modified tracked file is dirty', cli(dir, ['check']).json.dirty, ['src/a.js']);
    }
    {
        const dir = newRepo('c4', rec(['1. a']), {});
        git(['switch', '-q', '-c', 'main'], dir);
        const r = cli(dir, ['check']);
        assert('no record for the branch: exit 2', r.status, 2);
        assert('usage error: exit 2', cli(dir, ['bogus']).status, 2);
        assert('not a repo: exit 2', cli(SCRATCH, ['check']).status, 2);
    }

    console.log('\nCLI defer:');
    {
        const dir = newRepo('d1', rec(['1. one', '2. two deploy', '3. three']), {});
        const r = cli(dir, ['defer', '2', '--reason', 'needs a deploy']);
        assert('exit 0', r.status, 0);
        const text = fs.readFileSync(path.join(dir, RECORD_REL), 'utf-8');
        assert('criteria one fewer, order kept', parseAcceptance(text), ['one', 'three']);
        assert('reason recorded', text.includes('- two deploy (deferred: needs a deploy)'), true);
        assert('JSON names the deferred numbers', r.json.deferred, [2]);
        assert('missing reason: exit 2, record untouched', [cli(dir, ['defer', '1']).status, fs.readFileSync(path.join(dir, RECORD_REL), 'utf-8')], [2, text]);
        assert('out of range: exit 2', cli(dir, ['defer', '9', '--reason', 'r']).status, 2);
    }
} finally {
    fs.rmSync(SCRATCH, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
