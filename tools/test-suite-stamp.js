// Tests for tools/suite-stamp.js: a green suite run is reused only while the
// working tree and the command are unchanged; coverage.xml is put back as the
// run left it.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isolateGitEnv } = require('../src/hooks/lib/isolate-git-env.js');

isolateGitEnv();
// This file may itself run inside a suite-stamp run.
delete process.env.SDLC_SUITE_LOCK_HELD;
delete process.env.SDLC_SUITE_LOCK_WAIT;

const TOOL = path.join(__dirname, 'suite-stamp.js');
const CMD = 'echo ran >> "$RUNS"';

// Returns: { dir, runs, lock, git } - a scratch repository with one commit, the
//   file the suite command appends to and its lock directory (both outside it).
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
    return { dir, runs: path.join(root, 'runs'), lock: path.join(root, 'lock'), git };
}

const envFor = (repo, env) => ({ ...process.env, RUNS: repo.runs, SDLC_SUITE_LOCK_DIR: repo.lock, ...env });

function tool(repo, args, env) {
    return spawnSync('node', [TOOL, ...args], { cwd: repo.dir, encoding: 'utf-8', env: envFor(repo, env) });
}

function commandFile(repo, command, name = 'cmd') {
    const file = path.join(path.dirname(repo.runs), name);
    fs.writeFileSync(file, command + '\n');
    return file;
}

// Runs `run` or `check` on a command, which travels in a file outside the repo.
function suite(repo, mode, command, env) {
    const file = commandFile(repo, command);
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

// Starts `run` without waiting. Returns: { child, err(), ended }.
function start(repo, command, env) {
    const child = spawn('node', [TOOL, 'run', '--cmd-file', commandFile(repo, command)], {
        cwd: repo.dir, stdio: ['ignore', 'ignore', 'pipe'], env: envFor(repo, env),
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const ended = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
    return { child, err: () => err, ended };
}

async function until(condition, what) {
    const deadline = Date.now() + 30000;
    while (!condition()) {
        assert.ok(Date.now() < deadline, what);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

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

test('an index flag or a sparse checkout does not hide an edit from check', () => {
    const flag = (name) => (r) => r.git('update-index', `--${name}`, 'app.py');
    const edit = (rel) => (r) => write(r, rel, 'x = 2222\n');
    const both = (a, b) => (r) => { a(r); b(r); };
    const sparse = (...extra) => (r) => {
        for (const rel of ['in/a.py', 'out/b.py']) write(r, rel, 'x = 1\n');
        r.git('add', '-A');
        r.git('sparse-checkout', 'set', ...extra, 'in');
        assert.strictEqual(read(r, 'out/b.py'), null);
    };
    // A name that is not UTF-8, committed and flagged; it must reach git byte for byte.
    const odd = Buffer.from('caf\xe9.py', 'latin1');
    const oddPath = (r) => Buffer.concat([Buffer.from(`${r.dir}/`), odd]);
    const oddFlag = (name) => (r) => {
        fs.writeFileSync(oddPath(r), 'x = 1\n');
        r.git('add', '-A');
        r.git('commit', '-q', '-m', 'odd');
        execFileSync('git', ['update-index', `--${name}`, '-z', '--stdin'],
            { cwd: r.dir, input: Buffer.concat([odd, Buffer.from([0])]) });
    };
    const oddEdit = (r) => fs.writeFileSync(oddPath(r), 'x = 2222\n');
    // A split index whose shared part git may expire as soon as it writes another.
    const split = (r) => {
        r.git('config', 'core.splitIndex', 'true');
        r.git('config', 'splitIndex.sharedIndexExpire', 'now');
        r.git('update-index', '--split-index');
    };
    const hash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
    // The index entries with their flags, and the bytes of the index files.
    const liveIndex = (r) => [
        r.git('-c', 'core.sparseCheckout=false', 'ls-files', '-v').toString(),
        ...fs.readdirSync(path.join(r.dir, '.git')).filter((f) => f === 'index' || f.startsWith('sharedindex.'))
            .sort().map((f) => `${f} ${hash(path.join(r.dir, '.git', f))}`),
    ];
    // [name, before the run, after the run, check's exit]
    const rows = [
        ['assume-unchanged file edited', () => {}, both(flag('assume-unchanged'), edit('app.py')), 1],
        ['skip-worktree file edited', () => {}, both(flag('skip-worktree'), edit('app.py')), 1],
        ['flagged before the run, then edited', flag('assume-unchanged'), edit('app.py'), 1],
        ['flags set, nothing edited', () => {}, both(flag('assume-unchanged'), flag('skip-worktree')), 0],
        ['sparse checkout, nothing edited', sparse(), () => {}, 0],
        ['sparse checkout, file outside the cone written', sparse(), edit('out/b.py'), 1],
        ['sparse index, nothing edited', sparse('--sparse-index'), () => {}, 0],
        ['sparse index, file outside the cone written', sparse('--sparse-index'), edit('out/b.py'), 1],
        ['split index, file added', split, edit('new.py'), 1],
        // Only Linux file systems are sure to take such a name.
        ...(process.platform === 'linux' ? [
            ['non-UTF-8 name, assume-unchanged, edited', oddFlag('assume-unchanged'), oddEdit, 1],
            ['non-UTF-8 name, skip-worktree, edited', oddFlag('skip-worktree'), oddEdit, 1],
        ] : []),
    ];
    for (const [name, before, change, expected] of rows) {
        const repo = makeRepo();
        before(repo);
        const unrun = liveIndex(repo);
        assert.strictEqual(suite(repo, 'run', CMD).status, 0, name);
        assert.deepStrictEqual(liveIndex(repo), unrun, `${name}: the live index after run`);
        change(repo);
        const live = liveIndex(repo);
        assert.strictEqual(suite(repo, 'check', CMD).status, expected, name);
        assert.deepStrictEqual(liveIndex(repo), live, `${name}: the live index after check`);
    }
});

test('an exit 2 says the suite was not run only when it was not started', () => {
    const file = (r, command) => ['run', '--cmd-file', commandFile(r, command)];
    // The stamp file turned into a directory, so saving the result fails.
    const spoil = 'rm .git/.claude-suite-stamps.json && mkdir -p .git/.claude-suite-stamps.json/x';
    // [name, the arguments, extra environment, whether the message says not run]
    const rows = [
        ['lock directory cannot be made', (r) => file(r, CMD), (r) => ({ SDLC_SUITE_LOCK_DIR: `${r.lock}/no/lock` }), true],
        ['command of two lines', (r) => file(r, 'true\ntrue'), () => ({}), true],
        ['no command file', () => ['run', '--cmd-file', 'absent'], () => ({}), true],
        ['bad usage', () => ['run'], () => ({}), true],
        ['not a repository', (r) => file(r, CMD), () => ({ GIT_DIR: '/nonexistent' }), true],
        ['failure after the suite', (r) => file(r, spoil), () => ({}), false],
    ];
    for (const [name, args, env, notRun] of rows) {
        const repo = makeRepo();
        const r = tool(repo, args(repo), env(repo));
        assert.strictEqual(r.status, 2, `${name}: ${r.stderr}`);
        assert.match(r.stderr, /^suite-stamp: /m, name);
        assert.strictEqual(/The suite was not run\./.test(r.stderr), notRun, `${name}: ${r.stderr}`);
    }
});

test('a red, killed or tree-changing run is not reusable and drops an earlier stamp', () => {
    const red = { status: 1, signal: null };
    // [name, command, the run's result, whether a green run of it comes first]
    const rows = [
        ['failing command', 'exit 3', { status: 3, signal: null }],
        ['failing command in a pipe', 'false | tail -1', red],
        ['earlier command fails', 'false; true', red],
        ['run that changes the tree', 'echo x > made.py', { status: 0, signal: null }],
        ['red after green', 'test ! -e "$RUNS.stop"', red, true],
        ['killed after green', 'if [ -e "$RUNS.stop" ]; then kill -9 $PPID; fi',
            { status: null, signal: 'SIGKILL' }, true],
    ];
    for (const [name, cmd, expected, greenFirst] of rows) {
        const repo = makeRepo();
        if (greenFirst) {
            assert.strictEqual(suite(repo, 'run', cmd).status, 0, name);
            fs.writeFileSync(repo.runs + '.stop', 'x');
        }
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
        cwd: repo.dir, stdio: 'ignore', env: envFor(repo, { ROLE: 'A', SDLC_SUITE_LOCK_DIR: repo.lock + '-a' }),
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
    const when = new Date('2026-01-01T00:00:00Z');
    // A flag to clear makes the scratch index be rewritten before `add`.
    // [name, flag, the file it is set on]
    const rows = [
        ['no flag'],
        ['another file assume-unchanged', 'assume-unchanged', 'other.py'],
        ['another file skip-worktree', 'skip-worktree', 'other.py'],
        ['the edited file assume-unchanged', 'assume-unchanged', 'app.py'],
    ];
    for (const [name, flag, flagged] of rows) {
        const repo = makeRepo();
        const app = path.join(repo.dir, 'app.py');
        repo.git('config', 'core.trustctime', 'false');
        write(repo, 'other.py', 'y = 1\n');
        fs.utimesSync(app, when, when);
        repo.git('add', 'app.py', 'other.py');
        if (flag) repo.git('update-index', `--${flag}`, flagged);
        fs.utimesSync(path.join(repo.dir, '.git', 'index'), when, when);
        assert.strictEqual(suite(repo, 'run', CMD).status, 0, name);
        write(repo, 'app.py', 'x = 9\n');
        fs.utimesSync(app, when, when);
        assert.strictEqual(suite(repo, 'check', CMD).status, 1, name);
    }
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

test('one suite at a time: the host lock', async () => {
    const dead = spawnSync('true').pid;
    const old = new Date(Date.now() - 60000);
    // Writes a lock directory as another run would leave it.
    const plant = (lock, body, aged) => {
        fs.mkdirSync(lock);
        const file = path.join(lock, 'holder-1-0123456789ab');
        if (body !== null) fs.writeFileSync(file, body);
        if (aged) fs.utimesSync(body === null ? lock : file, old, old);
    };
    const held = (pid, child) => JSON.stringify({ pid, child, at: Date.now() });

    // [name, holder file (null: none), aged, exit status with no time to wait]
    const rows = [
        ['dead pids', held(dead, dead), false, 0],
        ['dead runner, no suite yet', held(dead, null), false, 0],
        ['no holder file, old', null, true, 0],
        ['unparsable holder, old', '{"pid":', true, 0],
        ['pid 0, old', held(0, null), true, 0],
        ['live runner', held(process.pid, dead), true, 2],
        ['no holder file, just made', null, false, 2],
        ['unparsable holder, just made', '{"pid":', false, 2],
    ];
    for (const [name, body, aged, status] of rows) {
        const repo = makeRepo();
        plant(repo.lock, body, aged);
        const r = suite(repo, 'run', CMD, { SDLC_SUITE_LOCK_WAIT: '0' });
        assert.strictEqual(r.status, status, `${name}: ${r.stderr}`);
        assert.strictEqual(fs.existsSync(repo.runs), status === 0, name);
        assert.strictEqual(fs.existsSync(repo.lock), status === 2, name);
    }

    const waiting = makeRepo();
    // A directory holding what the lock did not make: nothing in it goes, and
    // the run ends at once. [name, what is in it]
    for (const [name, files] of [['files and a subdirectory', ['notes.txt', 'holder-notes.txt', 'sub/data.json']],
        ['a space in a holder-like name', ['holder-1 copy']],
        ['a subdirectory only', ['sub/data.json']]]) {
        const repo = makeRepo();
        for (const rel of files) {
            const file = path.join(repo.lock, rel);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, 'mine');
            fs.utimesSync(file, old, old);
        }
        const r = suite(repo, 'run', CMD, { SDLC_SUITE_LOCK_WAIT: '30' });
        assert.strictEqual(r.status, 2, name);
        assert.match(r.stderr, /holds files the lock did not make.*The suite was not run/, name);
        assert.deepStrictEqual(files.filter((rel) => !fs.existsSync(path.join(repo.lock, rel))), [], name);
        assert.strictEqual(fs.existsSync(repo.runs), false, name);
    }

    // A stale holder beside an old foreign file: only the holder goes.
    const mixed = makeRepo();
    plant(mixed.lock, held(dead, dead), true);
    const notes = path.join(mixed.lock, 'notes.txt');
    fs.writeFileSync(notes, 'mine');
    fs.utimesSync(notes, old, old);
    const refused = suite(mixed, 'run', CMD, { SDLC_SUITE_LOCK_WAIT: '30' });
    assert.strictEqual(refused.status, 2, refused.stderr);
    assert.match(refused.stderr, /holds files the lock did not make.*The suite was not run/);
    assert.deepStrictEqual(fs.readdirSync(mixed.lock), ['notes.txt']);
    assert.strictEqual(fs.existsSync(mixed.runs), false);

    plant(waiting.lock, held(process.pid, null));
    const gaveUp = suite(waiting, 'run', CMD, { SDLC_SUITE_LOCK_WAIT: '1' });
    assert.strictEqual(gaveUp.status, 2);
    assert.match(gaveUp.stderr, new RegExp(`WAITING.*pid ${process.pid}`));
    assert.match(gaveUp.stderr, /gave up after 1s.*not run/);

    // A red suite releases; a suite that runs suite-stamp does not wait for itself.
    const repo = makeRepo();
    assert.strictEqual(suite(repo, 'run', 'exit 3').status, 3);
    assert.strictEqual(fs.existsSync(repo.lock), false);
    const inner = commandFile(repo, CMD, 'inner');
    const nested = suite(repo, 'run', `node '${TOOL}' run --cmd-file '${inner}'`, { SDLC_SUITE_LOCK_WAIT: '1' });
    assert.strictEqual(nested.status, 0, nested.stderr);
    assert.strictEqual(fs.readFileSync(repo.runs, 'utf-8'), 'ran\n');

    // Several waiters on one stale lock: every suite runs, none overlaps.
    const span = 'echo start >> "$RUNS"; sleep 0.3; echo end >> "$RUNS"';
    const shared = makeRepo();
    plant(shared.lock, held(dead, dead));
    const all = [1, 2, 3, 4].map(() => start(shared, span));
    assert.deepStrictEqual(await Promise.all(all.map((r) => r.ended)), [0, 0, 0, 0]);
    assert.strictEqual(fs.readFileSync(shared.runs, 'utf-8'), 'start\nend\n'.repeat(4));

    // While A holds: check still answers, and B still stamps after an edit made as it waits.
    const a = makeRepo();
    const b = makeRepo();
    const env = { SDLC_SUITE_LOCK_DIR: a.lock };
    assert.strictEqual(suite(a, 'run', CMD, env).status, 0);
    const first = start(a, 'touch "$RUNS.started"; while [ ! -e "$RUNS.go" ]; do sleep 0.05; done', env);
    let second;
    try {
        await until(() => fs.existsSync(a.runs + '.started'), 'A never started');
        assert.strictEqual(suite(a, 'check', CMD, env).status, 0);
        second = start(b, CMD, env);
        await until(() => second.err().includes('WAITING'), 'B never waited');
        assert.strictEqual(fs.existsSync(b.runs), false);
        write(b, 'app.py', 'x = 2\n');
    } finally {
        fs.writeFileSync(a.runs + '.go', 'x');
    }
    assert.deepStrictEqual([await first.ended, await second.ended], [0, 0]);
    assert.strictEqual(second.err().match(/WAITING/g).length, 1);
    assert.strictEqual(suite(b, 'check', CMD, env).status, 0, second.err());

    // A killed runner leaves its suite running: the next run waits for it.
    const orphan = makeRepo();
    const cmd = 'if [ "$ROLE" = A ]; then sleep 0.5; kill -9 $PPID; sleep 1; echo A >> "$RUNS";'
        + ' else echo B >> "$RUNS"; fi';
    const killed = start(orphan, cmd, { ROLE: 'A' });
    await until(() => killed.child.signalCode === 'SIGKILL', 'the runner was not killed');
    assert.strictEqual(suite(orphan, 'run', cmd).status, 0);
    assert.strictEqual(fs.readFileSync(orphan.runs, 'utf-8'), 'A\nB\n');

    // A signal reaches the suite's process group, releases the lock and leaves no stamp.
    for (const [name, trap, signal, status] of [
        ['suite dies', '', 'SIGTERM', 1],
        ['suite traps and exits 0', "trap 'exit 0' TERM; ", 'SIGTERM', 143],
        ['interrupt', '', 'SIGINT', 1],
    ]) {
        const r = makeRepo();
        const long = `${trap}touch "$RUNS.started"; sleep 20; echo late >> "$RUNS"`;
        const run = start(r, long);
        await until(() => fs.existsSync(r.runs + '.started'), name);
        run.child.kill(signal);
        assert.strictEqual(await run.ended, status, name);
        assert.strictEqual(fs.existsSync(r.lock), false, name);
        assert.strictEqual(fs.existsSync(r.runs), false, name);
        assert.strictEqual(suite(r, 'check', long).status, 1, name);
    }

    // The suite cannot be recorded in the lock: it is killed, or its exit 0 is not trusted.
    // [name, command, ms before the write fails, whether the suite got to finish]
    for (const [name, command, delay, ran] of [
        ['suite still running', `trap '' TERM; sleep 2; ${CMD}`, 0, false],
        ['suite already green', CMD, 1000, true],
    ]) {
        const r = makeRepo();
        const preload = path.join(path.dirname(r.runs), 'enospc.js');
        fs.writeFileSync(preload, `const fs = require('fs');
const write = fs.writeFileSync;
fs.writeFileSync = (file, data, options) => {
    if (options?.flag !== 'w' || !String(file).includes('holder-')) return write(file, data, options);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${delay});
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
};\n`);
        const failed = suite(r, 'run', command, { NODE_OPTIONS: `--require=${preload}` });
        assert.notStrictEqual(failed.status, 0, name);
        assert.match(failed.stderr, /could not record the suite in the lock.*ENOSPC/, name);
        assert.strictEqual(fs.existsSync(r.runs), ran, name);
        assert.strictEqual(fs.existsSync(r.lock), false, name);
        assert.strictEqual(suite(r, 'check', command).status, 1, name);
    }
});
