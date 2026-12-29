// Tests for tools/suite-stamp.js: a green suite run is reused only while the
// working tree and the command are unchanged; coverage.xml is put back as the
// run left it.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isolateGitEnv } = require('../src/hooks/lib/isolate-git-env.js');

isolateGitEnv();

const TOOL = path.join(__dirname, 'suite-stamp.js');
const CMD = 'echo ran >> "$RUNS"';

// Returns: { dir, runs, git } - a scratch repository with one commit, and the
//   file the suite command appends to (outside the repository).
function makeRepo() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-stamp-'));
    const dir = path.join(root, 'repo');
    fs.mkdirSync(path.join(dir, 'features'), { recursive: true });
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'app.py'), 'x = 1\n');
    fs.writeFileSync(path.join(dir, 'features', 'f.md'), 'record\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'init');
    return { dir, runs: path.join(root, 'runs'), git };
}

function tool(repo, args, env) {
    return spawnSync('node', [TOOL, ...args], {
        cwd: repo.dir, encoding: 'utf-8', env: { ...process.env, RUNS: repo.runs, ...env },
    });
}

// Runs `run` or `check` on a command, which travels in a file outside the repo.
function suite(repo, mode, command, env) {
    const file = path.join(path.dirname(repo.runs), 'cmd');
    fs.writeFileSync(file, command + '\n');
    return tool(repo, [mode, '--cmd-file', file], env);
}

const write = (repo, rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo.dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo.dir, rel), body);
};

const read = (repo, rel) => {
    const file = path.join(repo.dir, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null;
};

// Returns: the paths of the coverage copies kept in the git dir.
const copies = (repo) => fs.readdirSync(path.join(repo.dir, '.git'))
    .filter((f) => f.startsWith('.claude-suite-coverage-'))
    .map((f) => path.join(repo.dir, '.git', f));

test('check after a green run, by what changed since', () => {
    const FULL = '<full/>\n';
    const PART = '<partial/>\n';
    const OLD = '<old/>\n';
    const WRITES = CMD + " && printf '<full/>\\n' > coverage.xml";
    const rm = (r) => fs.rmSync(path.join(r.dir, 'coverage.xml'));
    const rewrite = (r) => write(r, 'coverage.xml', PART);
    // A run that writes coverage.xml over `found`, and one that leaves it alone.
    const wrote = (found = null) => ({ cmd: WRITES, found, kept: 1 });
    const none = (found = null) => ({ cmd: CMD, found, kept: 0 });
    // [name, change, check's exit, coverage.xml after check, the run]
    const rows = [
        ['nothing', () => {}, 0, FULL],
        ['feature record edited', (r) => write(r, 'features/f.md', 'new\n'), 0, FULL],
        ['change committed unchanged', (r) => r.git('commit', '-q', '--allow-empty', '-m', 'e'), 0, FULL],
        ['plan run report written', (r) => write(r, 'run/reports/S1-implementer-1.md', 'r\n'), 0, FULL],
        ['tracker written', (r) => write(r, 'run/tracker.md', 't\n'), 0, FULL],
        ['other file under run/', (r) => write(r, 'run/config.py', 'y = 1\n'), 1, FULL],
        ['data file under run/reports/', (r) => write(r, 'run/reports/d.json', '{}\n'), 1, FULL],
        ['run/reports below the top', (r) => write(r, 'src/run/reports/x.md', 'x\n'), 1, FULL],
        ['tracked file edited', (r) => write(r, 'app.py', 'x = 2\n'), 1, FULL],
        ['untracked file added', (r) => write(r, 'new.py', 'y = 1\n'), 1, FULL],
        ['coverage.xml rewritten', rewrite, 0, FULL],
        ['coverage.xml deleted', rm, 0, FULL],
        ['coverage.xml and tree changed', (r) => { rewrite(r); write(r, 'app.py', 'x = 2\n'); }, 1, PART],
        ['coverage.xml rewritten, copy altered', (r) => {
            rewrite(r);
            for (const f of copies(r)) fs.writeFileSync(f, 'other\n');
        }, 1, PART],
        ['coverage.xml deleted, copy gone', (r) => { rm(r); copies(r).forEach((f) => fs.rmSync(f)); }, 1, null],
        ['run overwrote an older file', rewrite, 0, FULL, wrote(OLD)],
        ['run rewrote identical content', rm, 0, FULL, wrote(FULL)],
        ['run wrote none, file untouched', () => {}, 0, OLD, none(OLD)],
        ['run wrote none, file then rewritten', rewrite, 1, PART, none(OLD)],
        ['run wrote none, file then deleted', rm, 1, null, none(OLD)],
        ['coverage.xml appears after a run without one', rewrite, 1, PART, none()],
    ];
    for (const [name, change, expected, after, { cmd, found, kept } = wrote()] of rows) {
        const repo = makeRepo();
        if (found) {
            write(repo, 'coverage.xml', found);
            // Backdated, so a rewrite during the run always moves the mtime.
            const then = new Date('2026-01-01T00:00:00Z');
            fs.utimesSync(path.join(repo.dir, 'coverage.xml'), then, then);
        }
        assert.strictEqual(suite(repo, 'run', cmd).status, 0, name);
        assert.strictEqual(copies(repo).length, kept, name);
        change(repo);
        assert.strictEqual(suite(repo, 'check', cmd).status, expected, name);
        assert.strictEqual(read(repo, 'coverage.xml'), after, name);
    }
});

test('runs that must not be reusable', () => {
    const rows = [
        ['failing command', 'exit 3', 3],
        ['failing command in a pipe', 'false | tail -1', 1],
        ['earlier command fails', 'false; true', 1],
        ['run that changes the tree', 'echo x > made.py', 0],
    ];
    for (const [name, cmd, rc] of rows) {
        const repo = makeRepo();
        assert.strictEqual(suite(repo, 'run', cmd).status, rc, name);
        assert.strictEqual(suite(repo, 'check', cmd).status, 1, name);
    }
});

test('a red or killed run drops the earlier green stamp', () => {
    const rows = [
        ['red', 'test ! -e "$RUNS.stop"', { status: 1, signal: null }],
        ['killed', 'if [ -e "$RUNS.stop" ]; then kill -9 $PPID; fi', { status: null, signal: 'SIGKILL' }],
    ];
    for (const [name, cmd, expected] of rows) {
        const repo = makeRepo();
        assert.strictEqual(suite(repo, 'run', cmd).status, 0, name);
        fs.writeFileSync(repo.runs + '.stop', 'x');
        const { status, signal } = suite(repo, 'run', cmd);
        assert.deepStrictEqual({ status, signal }, expected, name);
        assert.strictEqual(suite(repo, 'check', cmd).status, 1, name);
    }
});

// Run A waits on marker files while run B of the same command goes green.
test('a run that ends red drops the stamp an overlapping green run wrote', async () => {
    const repo = makeRepo();
    const cmd = 'if [ "$ROLE" = A ]; then touch "$RUNS.started";'
        + ' while [ ! -e "$RUNS.go" ]; do sleep 0.05; done; exit 1; fi';
    assert.strictEqual(suite(repo, 'run', cmd).status, 0);
    const file = path.join(path.dirname(repo.runs), 'cmd');
    const a = spawn('node', [TOOL, 'run', '--cmd-file', file], {
        cwd: repo.dir, stdio: 'ignore', env: { ...process.env, RUNS: repo.runs, ROLE: 'A' },
    });
    const ended = new Promise((resolve) => a.on('exit', resolve));
    try {
        const deadline = Date.now() + 30000;
        while (!fs.existsSync(repo.runs + '.started')) {
            assert.ok(Date.now() < deadline, 'run A never started');
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.strictEqual(suite(repo, 'run', cmd).status, 0);
        assert.strictEqual(suite(repo, 'check', cmd).status, 0);
    } finally {
        fs.writeFileSync(repo.runs + '.go', 'x');
    }
    assert.strictEqual(await ended, 1);
    assert.strictEqual(suite(repo, 'check', cmd).status, 1);
});

// Git re-reads a same-size file only while its mtime is not older than the
// index's, so the scratch index has to keep the real index's mtime.
test('a same-size edit in the same second as the index write is seen', () => {
    const repo = makeRepo();
    const when = new Date('2026-01-01T00:00:00Z');
    const app = path.join(repo.dir, 'app.py');
    repo.git('config', 'core.trustctime', 'false');
    fs.utimesSync(app, when, when);
    repo.git('add', 'app.py');
    fs.utimesSync(path.join(repo.dir, '.git', 'index'), when, when);
    assert.strictEqual(suite(repo, 'run', CMD).status, 0);
    write(repo, 'app.py', 'x = 9\n');
    fs.utimesSync(app, when, when);
    assert.strictEqual(suite(repo, 'check', CMD).status, 1);
});

test('submodules that cannot be checked, or hold uncommitted work, are not stamped', () => {
    const broken = makeRepo();
    const head = broken.git('rev-parse', 'HEAD').toString().trim();
    fs.mkdirSync(path.join(broken.dir, 'sm'));
    broken.git('update-index', '--add', '--cacheinfo', `160000,${head},sm`);
    const r = suite(broken, 'run', CMD);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /not stamped, submodules cannot be checked/);
    assert.strictEqual(suite(broken, 'check', CMD).status, 1);

    for (const rel of ['app.py', 'new.py']) {
        const sub = makeRepo();
        const repo = makeRepo();
        repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'sm');
        repo.git('commit', '-q', '-m', 'add sm');
        assert.strictEqual(suite(repo, 'run', CMD).status, 0, rel);
        assert.strictEqual(suite(repo, 'check', CMD).status, 0, rel);
        write(repo, path.join('sm', rel), 'z = 3\n');
        assert.match(suite(repo, 'check', CMD).stdout, /submodule has uncommitted/, rel);
        assert.match(suite(repo, 'run', CMD).stderr, /not stamped/, rel);
    }
});

test('a stamp is for one command, expires, and leaves the index alone', () => {
    const repo = makeRepo();
    write(repo, 'new.py', 'y = 1\n');
    const before = repo.git('status', '--porcelain').toString();
    suite(repo, 'run', CMD);
    assert.strictEqual(repo.git('status', '--porcelain').toString(), before);
    assert.strictEqual(suite(repo, 'check', CMD + ' -v').status, 1);
    const file = path.join(repo.dir, '.git', '.claude-suite-stamps.json');
    const stamps = JSON.parse(fs.readFileSync(file, 'utf-8'));
    for (const s of Object.values(stamps)) s.at -= 61 * 60 * 1000;
    fs.writeFileSync(file, JSON.stringify(stamps));
    assert.match(suite(repo, 'check', CMD).stdout, /older than 60 minutes/);
});

test('run takes --cmd-file with quotes intact, warns when slow, and exits 2 otherwise', () => {
    const repo = makeRepo();
    assert.strictEqual(suite(repo, 'run', 'echo \'a b\' >> "$RUNS"').status, 0);
    assert.strictEqual(fs.readFileSync(repo.runs, 'utf-8'), 'a b\n');
    for (const args of [[], ['run'], ['run', '--', CMD], ['bogus', '--cmd-file', 'x']]) {
        assert.strictEqual(tool(repo, args).status, 2, args.join(' '));
    }
    // bash -e lets `false && true` on one line pass on to the next, so one line only.
    for (const mode of ['run', 'check']) {
        const r = suite(repo, mode, 'false && true\ntrue');
        assert.strictEqual(r.status, 2, mode);
        assert.match(r.stderr, /one line/, mode);
    }
    for (const [limit, stderr] of [[0, /SLOW: the suite took/], [3600, /^(?![\s\S]*SLOW)/]]) {
        const slow = suite(makeRepo(), 'run', CMD, { SUITE_SLOW_SECONDS: String(limit) });
        assert.strictEqual(slow.status, 0, slow.stderr);
        assert.match(slow.stderr, stderr);
    }
});
