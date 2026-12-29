#!/usr/bin/env node
// Run a test suite once per working tree.
//
//   suite-stamp.js run   --cmd-file <file>
//     Runs the one-line command in the file with bash -e and pipefail. A green run that left the tree unchanged is
//     stamped in <git dir>/.claude-suite-stamps.json. Exits with the command's
//     status, and says SLOW when it took longer than five minutes. The command's stamp
//     is dropped before it starts, so a red or killed run leaves none.
//   suite-stamp.js check --cmd-file <file>
//     Exits 0 when that command is stamped green on the current tree and
//     coverage.xml is the one that run left; else 1 with the reason. Exits 2 on
//     bad usage or outside a repository.
//
// The tree is every tracked and untracked, non-ignored file. Feature records and
// coverage output are left out. Ignored files, the environment and databases are
// not covered, so a stamp expires after an hour. With uncommitted work in a
// submodule nothing is stamped or reused: the tree id cannot see it.
'use strict';

const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const STAMP_FILE = '.claude-suite-stamps.json';
const TTL_MINUTES = 60;
const DEFAULT_SLOW_SECONDS = 300;
const COVERAGE_FILE = 'coverage.xml';
const LEFT_OUT = [':(top,glob)features/*.md', ':(glob)**/coverage.xml', ':(glob)**/.coverage', ':(glob)**/.coverage.*'];
const USAGE = 'usage: suite-stamp.js run|check --cmd-file <file>';
const DIRTY_SUBMODULE = 'a submodule has uncommitted work';

// Args:
//   args: git arguments.
//   env: extra environment variables.
// Returns: git's stdout, trimmed. Throws when git fails.
function git(args, env) {
    return execFileSync('git', args, {
        encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env },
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
        git(['-C', repo.top, 'add', '-A'], env);
        git(['-C', repo.top, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...LEFT_OUT], env);
        return git(['-C', repo.top, 'write-tree'], env);
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Returns: the hash of ./coverage.xml, or null when there is none.
function coverageId() {
    return fs.existsSync(COVERAGE_FILE) ? sha(fs.readFileSync(COVERAGE_FILE)) : null;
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

// Writes the stamp for a key, or drops it when stamp is null.
function saveStamp(repo, key, stamp) {
    const stamps = readStamps(repo);
    if (stamp) stamps[key] = stamp;
    else delete stamps[key];
    fs.writeFileSync(path.join(repo.gitDir, STAMP_FILE), JSON.stringify(stamps));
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

// Args:
//   repo: the locate() result.
//   command: the shell command.
// Returns: the command's exit status.
function run(repo, command) {
    const before = treeId(repo);
    const start = Date.now();
    const key = stampKey(repo, command);
    saveStamp(repo, key, null);
    const status = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', command], { stdio: 'inherit' }).status ?? 1;
    const seconds = Math.round((Date.now() - start) / 1000);
    if (seconds >= slowLimit()) {
        process.stderr.write(`SLOW: the suite took ${seconds}s (limit ${slowLimit()}s). Report it; do not skip or delete tests.\n`);
    }
    if (status !== 0) return status;
    const reason = unstampable(repo, before);
    if (reason) process.stderr.write(`suite-stamp: not stamped, ${reason}\n`);
    saveStamp(repo, key, reason ? null : { tree: before, coverage: coverageId(), at: Date.now(), seconds });
    return status;
}

// Returns: why the stamp cannot be reused, or null when it can.
function staleReason(repo, stamp) {
    if (!stamp) return 'no green run of this command is recorded';
    if (Date.now() - stamp.at > TTL_MINUTES * 60 * 1000) return `the green run is older than ${TTL_MINUTES} minutes`;
    const problem = submoduleProblem(repo);
    if (problem) return problem;
    if (stamp.tree !== treeId(repo)) return 'the working tree changed since the green run';
    if (stamp.coverage !== coverageId()) return `${COVERAGE_FILE} changed since the green run`;
    return null;
}

// Args:
//   repo: the locate() result.
//   command: the shell command.
// Returns: 0 when the green run can be reused, else 1.
function check(repo, command) {
    const stamp = readStamps(repo)[stampKey(repo, command)];
    const reason = staleReason(repo, stamp);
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
function main(argv) {
    const [mode, ...rest] = argv;
    const action = { run, check }[mode];
    try {
        const command = action ? commandFrom(rest) : null;
        if (!command) {
            process.stderr.write(USAGE + '\n');
            return 2;
        }
        return action(locate(), command);
    } catch (e) {
        process.stderr.write(`suite-stamp: ${String(e.message).split('\n')[0]}\n`);
        return 2;
    }
}

process.exitCode = main(process.argv.slice(2));
