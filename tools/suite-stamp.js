#!/usr/bin/env node
// Run a test suite once per working tree.
//
//   suite-stamp.js run   --cmd-file <file>
//     Runs the one-line command in the file with bash -e and pipefail. A green run that left the tree unchanged is
//     stamped in <git dir>/.claude-suite-stamps.json, and a coverage.xml it wrote
//     (created, or gave a new mtime) is copied into the git dir. Exits with the command's status, and says SLOW
//     when it took longer than five minutes. The command's stamp is dropped before
//     it starts and again when it ends red, so a red or killed run leaves none.
//     Only one run per host runs its suite at a time (src/hooks/lib/suite-lock.js);
//     the others wait, and exit 2 without running after SDLC_SUITE_LOCK_WAIT
//     seconds (default 1800). Every exit 2 from an error met before the suite
//     started says "The suite was not run."
//     Not covered: runs that do not share the lock (another SDLC_SUITE_LOCK_DIR, a
//     run started inside a suite, or the limits in suite-lock.js) can overlap. Then
//     a green run that ends after a red one still stamps, as does one that ended
//     while a run that was later killed was going.
//     SIGINT, SIGTERM and SIGHUP go to the suite's
//     process group, and an interrupted run is not stamped. check never waits.
//   suite-stamp.js check --cmd-file <file>
//     Exits 0 when that command is stamped green on the current tree and coverage.xml
//     is as it was at the end of that run. When the run wrote coverage.xml and it
//     has since changed or gone, the run's copy is written back first. A file the
//     run did not write is never restored. Else exits 1 with the reason. Exits 2 on bad usage or outside a repository.
//
// The tree is every tracked and untracked, non-ignored file. Feature records, the
// plan run's tracker and reports (run/tracker.md, run/reports/*.md) and coverage
// output are left out. Ignored files, the environment and databases are not
// covered, so a stamp expires after an hour. Assume-unchanged and skip-worktree
// files that are there are hashed as they are on disk. With uncommitted work in a submodule
// nothing is stamped or reused: the tree id cannot see it.
'use strict';

const { execFileSync, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const suiteLock = require('../src/hooks/lib/suite-lock.js');

const STAMP_FILE = '.claude-suite-stamps.json';
const TTL_MINUTES = 60;
const DEFAULT_SLOW_SECONDS = 300;
const COVERAGE_FILE = 'coverage.xml';
const COVERAGE_COPY = '.claude-suite-coverage-';
// Paperwork and coverage output, which no suite reads. The run/ paths are the
// plan run's tracker and reports (skills/plan-spec/reference.md, section 19).
const LEFT_OUT = [
    ':(top,glob)features/*.md', ':(top)run/tracker.md', ':(top,glob)run/reports/*.md',
    ':(glob)**/coverage.xml', ':(glob)**/.coverage', ':(glob)**/.coverage.*',
];
const USAGE = 'usage: suite-stamp.js run|check --cmd-file <file>';
// Room for one line per tracked file.
const GIT_OUTPUT_LIMIT = 256 * 1024 * 1024;
// For every git call on the scratch index. `add` leaves paths outside a sparse
// checkout alone, even when they are there. A split scratch index would write
// shared index files into the git dir, and could expire the live index's one.
const SCRATCH_CONFIG = ['-c', 'core.sparseCheckout=false', '-c', 'core.splitIndex=false'];
const NOT_RUN = 'The suite was not run.';
const DIRTY_SUBMODULE = 'a submodule has uncommitted work';
const FORWARDED = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// Args:
//   args: git arguments.
//   env: extra environment variables.
//   input: git's stdin, or none.
//   encoding: of stdin and stdout.
// Returns: git's stdout, trimmed. Throws when git fails.
function git(args, env, input, encoding = 'utf-8') {
    return execFileSync('git', args, {
        input, encoding, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env },
        maxBuffer: GIT_OUTPUT_LIMIT,
    }).trim();
}

// Returns: { gitDir, top } as absolute paths. Throws outside a repository.
function locate() {
    return {
        gitDir: path.resolve(git(['rev-parse', '--git-dir'])),
        top: git(['rev-parse', '--show-toplevel']),
    };
}

// Copies an index with its mtime. Git re-reads a same-size file only while the
// file's mtime is not older than the index's; a fresh mtime would hide an edit
// made in the same second as the index was written.
function copyIndex(from, to) {
    fs.copyFileSync(from, to);
    const { atime, mtime } = fs.statSync(from);
    fs.utimesSync(to, atime, mtime);
}

// Returns: true when something is at the path, a dangling link included.
function present(file) {
    try {
        fs.lstatSync(file);
        return true;
    } catch (_) {
        return false;
    }
}

// Clears the index flags that make `add` pass over an edited file:
// assume-unchanged, and skip-worktree where the file is there. A skip-worktree
// file that is absent, as in a sparse checkout, keeps its flag and its entry.
// Args:
//   top: the working tree.
//   env: names the scratch index. Never call this on the live one.
function clearIndexFlags(top, env) {
    const at = ['-C', top, ...SCRATCH_CONFIG];
    // "<tag> <path>": a lower-case tag is assume-unchanged, S or s skip-worktree.
    // latin1 keeps each byte of a path, which need not be UTF-8.
    const entries = git([...at, 'ls-files', '-v', '-z'], env, undefined, 'latin1').split('\0').filter(Boolean)
        .map((entry) => ({ tag: entry[0], file: entry.slice(2) }));
    const clear = (flag, wanted) => {
        const files = entries.filter(wanted).map(({ file }) => `${file}\0`).join('');
        if (files) git([...at, 'update-index', flag, '-z', '--stdin'], env, Buffer.from(files, 'latin1'));
    };
    clear('--no-assume-unchanged', ({ tag }) => tag !== tag.toUpperCase());
    clear('--no-skip-worktree', ({ tag, file }) => tag.toUpperCase() === 'S'
        && present(Buffer.concat([Buffer.from(`${top}/`), Buffer.from(file, 'latin1')])));
}

// Hashes the working tree through a scratch index, so the real one is not touched.
// Args:
//   repo: the locate() result.
// Returns: a git tree id.
function treeId(repo) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-index-'));
    const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
    try {
        const index = path.join(repo.gitDir, 'index');
        if (fs.existsSync(index)) copyIndex(index, env.GIT_INDEX_FILE);
        clearIndexFlags(repo.top, env);
        git(['-C', repo.top, ...SCRATCH_CONFIG, 'add', '-A'], env);
        git(['-C', repo.top, ...SCRATCH_CONFIG, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...LEFT_OUT], env);
        return git(['-C', repo.top, ...SCRATCH_CONFIG, 'write-tree'], env);
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Returns: the hash of ./coverage.xml, or null when there is none.
function coverageId() {
    return fs.existsSync(COVERAGE_FILE) ? sha(fs.readFileSync(COVERAGE_FILE)) : null;
}

// Returns: the mtime of ./coverage.xml in nanoseconds, or null when there is none.
function coverageMtime() {
    return fs.statSync(COVERAGE_FILE, { bigint: true, throwIfNoEntry: false })?.mtimeNs ?? null;
}

// Returns: the stamps by key; {} when the file is missing or unreadable.
function readStamps(repo) {
    try {
        return JSON.parse(fs.readFileSync(path.join(repo.gitDir, STAMP_FILE), 'utf-8'));
    } catch (_) {
        return {};
    }
}

// Returns: the stamp key for a command run from the current directory.
function stampKey(repo, command) {
    return sha(path.relative(repo.top, fs.realpathSync(process.cwd())) + '\0' + command);
}

// Returns: why submodules rule out a stamp, or null. Uncommitted or untracked
//   files at any depth are invisible to the tree id.
function submoduleProblem(repo) {
    try {
        const status = git(['-C', repo.top, 'submodule', 'foreach', '--quiet', '--recursive', 'git status --porcelain']);
        return status ? DIRTY_SUBMODULE : null;
    } catch (_) {
        return 'submodules cannot be checked';
    }
}

// Returns: the path of the coverage.xml copy kept for a stamp key.
function coverageCopy(repo, key) {
    return path.join(repo.gitDir, `${COVERAGE_COPY}${key}.xml`);
}

// Writes the stamp for a key, or drops it and its coverage copy when stamp is
// null. The stamp file is renamed into place, so a reader never sees half of it.
function saveStamp(repo, key, stamp) {
    const stamps = readStamps(repo);
    if (stamp) stamps[key] = stamp;
    else {
        delete stamps[key];
        fs.rmSync(coverageCopy(repo, key), { force: true });
    }
    const file = path.join(repo.gitDir, STAMP_FILE);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(stamps));
    fs.renameSync(temp, file);
}

// Copies ./coverage.xml into the git dir when the run wrote it, and else removes
// any copy for the key, so that an older file is never restored.
// Args:
//   repo: the locate() result.
//   key: the stamp key.
//   before: coverageMtime() from before the run.
// Returns: the hash of ./coverage.xml, or null when there is none.
function keepCoverage(repo, key, before) {
    const after = coverageMtime();
    const copy = coverageCopy(repo, key);
    if (after !== null && after !== before) fs.copyFileSync(COVERAGE_FILE, copy);
    else fs.rmSync(copy, { force: true });
    return coverageId();
}

// Puts back the coverage.xml of the stamped run, from a copy that still has the
// stamped hash. There is no copy when the run did not write the file.
// Args:
//   repo: the locate() result.
//   key: the stamp key.
//   wanted: the hash of coverage.xml at the end of the run, or null for none.
// Returns: null when ./coverage.xml is now as it was then, else the reason.
function restoreCoverage(repo, key, wanted) {
    if (wanted === coverageId()) return null;
    const copy = coverageCopy(repo, key);
    const data = wanted && fs.existsSync(copy) ? fs.readFileSync(copy) : null;
    if (!data || sha(data) !== wanted) return `${COVERAGE_FILE} changed since the green run`;
    fs.writeFileSync(COVERAGE_FILE, data);
    return null;
}

// Returns: why a green run must not be stamped, or null when it may be.
function unstampable(repo, before) {
    const problem = submoduleProblem(repo);
    if (problem) return problem;
    return treeId(repo) === before ? null : 'the run changed the working tree';
}

// Returns: the seconds after which a run is reported as slow.
function slowLimit() {
    const n = Number(process.env.SUITE_SLOW_SECONDS);
    return process.env.SUITE_SLOW_SECONDS && Number.isFinite(n) ? n : DEFAULT_SLOW_SECONDS;
}

// Notes the suite's process group in the lock. A suite the lock cannot name must
// not go on, as a waiter could take the lock for stale: its group is killed.
// SIGKILL, so that nothing in the group can ignore it and the wait for the exit ends.
// Args:
//   lock: the suite-lock acquire() result.
//   pid: the suite's process group leader.
// Returns: true when recorded.
function recordSuite(lock, pid) {
    try {
        lock.record(pid);
        return true;
    } catch (e) {
        try {
            process.kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL');
        } catch (_) {
            // The group has already ended.
        }
        process.stderr.write(`suite-stamp: could not record the suite in the lock (${e.message}). `
            + 'The suite was killed; nothing is stamped.\n');
        return false;
    }
}

// Runs the command in its own process group, so that the lock can name it.
// Args:
//   command: the shell command.
//   lock: the suite-lock acquire() result.
// Returns: once the suite has ended, the exit status; 128 plus the signal number
//   when a signal to this process was passed on and the command still exited 0;
//   1 when the lock could not record the suite, however it exited.
function runSuite(command, lock) {
    return new Promise((resolve) => {
        const windows = process.platform === 'win32';
        const child = spawn('bash', ['-e', '-o', 'pipefail', '-c', command], {
            stdio: 'inherit', detached: !windows, env: { ...process.env, ...lock.env },
        });
        let interrupted = 0;
        let recorded = true;
        const forward = (signal) => {
            interrupted = 128 + os.constants.signals[signal];
            try {
                process.kill(windows ? child.pid : -child.pid, signal);
            } catch (_) {
                // The group has already ended.
            }
        };
        const done = (status) => {
            for (const signal of FORWARDED) process.removeListener(signal, forward);
            resolve(recorded ? status || interrupted : 1);
        };
        for (const signal of FORWARDED) process.on(signal, forward);
        child.on('error', () => done(1));
        child.on('exit', (code) => done(code ?? 1));
        if (child.pid) recorded = recordSuite(lock, child.pid);
    });
}

// Runs the command and stamps the result. The caller holds the lock, so the tree
// id is taken after any wait.
// Args:
//   repo: the locate() result.
//   command: the shell command.
//   lock: the suite-lock acquire() result.
//   progress: started is set once the suite is about to run.
// Returns: the command's exit status.
async function runStamped(repo, command, lock, progress) {
    const before = treeId(repo);
    const coverageBefore = coverageMtime();
    const start = Date.now();
    const key = stampKey(repo, command);
    saveStamp(repo, key, null);
    progress.started = true;
    const status = await runSuite(command, lock);
    const seconds = Math.round((Date.now() - start) / 1000);
    if (seconds >= slowLimit()) {
        process.stderr.write(`SLOW: the suite took ${seconds}s (limit ${slowLimit()}s). Report it; do not skip or delete tests.\n`);
    }
    if (status !== 0) {
        // An overlapping run of this command may have stamped it since the start.
        saveStamp(repo, key, null);
        return status;
    }
    const reason = unstampable(repo, before);
    if (reason) process.stderr.write(`suite-stamp: not stamped, ${reason}\n`);
    saveStamp(repo, key, reason ? null : { tree: before, coverage: keepCoverage(repo, key, coverageBefore), at: Date.now(), seconds });
    return status;
}

// Args:
//   repo: the locate() result.
//   command: the shell command.
//   progress: as for runStamped().
// Returns: the command's exit status.
async function run(repo, command, progress) {
    const lock = await suiteLock.acquire();
    try {
        return await runStamped(repo, command, lock, progress);
    } finally {
        lock.release();
    }
}

// Returns: why the stamp cannot be reused, or null when it can. coverage.xml is
//   restored only after every other check has passed.
function staleReason(repo, key, stamp) {
    if (!stamp) return 'no green run of this command is recorded';
    if (Date.now() - stamp.at > TTL_MINUTES * 60 * 1000) return `the green run is older than ${TTL_MINUTES} minutes`;
    const problem = submoduleProblem(repo);
    if (problem) return problem;
    if (stamp.tree !== treeId(repo)) return 'the working tree changed since the green run';
    return restoreCoverage(repo, key, stamp.coverage);
}

// Args:
//   repo: the locate() result.
//   command: the shell command.
// Returns: 0 when the green run can be reused, else 1.
function check(repo, command) {
    const key = stampKey(repo, command);
    const stamp = readStamps(repo)[key];
    const reason = staleReason(repo, key, stamp);
    if (reason) {
        process.stdout.write(`RUN: ${reason}\n`);
        return 1;
    }
    const age = Math.round((Date.now() - stamp.at) / 60000);
    process.stdout.write(`REUSE: green ${age} min ago on tree ${stamp.tree.slice(0, 12)}, took ${stamp.seconds}s\n`);
    return 0;
}

// Returns: the command in the file argv names, or null when argv names none.
//   Throws on more than one line: bash -e does not stop at a failing `a && b`,
//   so a later line could turn a red suite green.
function commandFrom(rest) {
    if (rest[0] !== '--cmd-file' || rest.length !== 2) return null;
    const command = fs.readFileSync(rest[1], 'utf-8').trim();
    if (command.includes('\n')) throw new Error('the command must be one line; join suites with &&');
    return command;
}

// Returns: the process exit status.
async function main(argv) {
    const [mode, ...rest] = argv;
    const action = { run, check }[mode];
    const progress = { started: false };
    // Says why on stderr, and that the suite was not run when it was not.
    const fail = (why) => {
        const unsaid = mode !== 'check' && !progress.started && !why.includes(NOT_RUN);
        process.stderr.write(`suite-stamp: ${why}${unsaid ? `. ${NOT_RUN}` : ''}\n`);
        return 2;
    };
    try {
        const command = action ? commandFrom(rest) : null;
        if (!command) return fail(USAGE);
        return await action(locate(), command, progress);
    } catch (e) {
        return fail(String(e.message).split('\n')[0]);
    }
}

main(process.argv.slice(2)).then((status) => { process.exitCode = status; });
