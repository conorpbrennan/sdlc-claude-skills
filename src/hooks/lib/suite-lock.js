// One full test suite at a time per host, for tools/suite-stamp.js run.
//
// The lock is a directory: /tmp/sdlc-suite.lock, on Windows
// %ProgramData%\sdlc-suite.lock (C:\ProgramData when that is unset).
// SDLC_SUITE_LOCK_DIR overrides it. It is not built from os.tmpdir(), because
// TMPDIR can differ between sessions.
//
// The holder writes one file in it, holder-<pid>-<random>, with the pid of the
// runner, the pid of the suite's process group and the start time. The lock is
// held only by a run that, after writing its file, finds no other file there.
// A holder is stale when both pids are dead; an unreadable or half-written one,
// or a directory with no file, only once it is older than GRACE_MS. A stale
// file is removed by its own name, so a waiter cannot remove a newer holder's.
// Only holder files are removed, and the directory only when empty. A directory
// holding other names and no holder is not the lock's: the wait ends at once.
//
// Limits: a pid reused by another process reads as alive. A runner killed
// between starting the suite and recording its pid leaves a lock that reads as
// stale while the suite runs. A stale lock of another user in a sticky /tmp
// cannot be removed: waiters give up and name the directory.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIX = 'holder-';
// A holder file's whole name: the prefix, the runner's pid, six random bytes.
const HOLDER_NAME = new RegExp(`^${PREFIX}\\d+-[0-9a-f]{12}$`);
const GRACE_MS = 5000;
const POLL_MS = 200;
const REPORT_MS = 60000;
const DEFAULT_WAIT_SECONDS = 1800;
// Set for the suite, so that a suite-stamp run inside it does not wait for itself.
const HELD_ENV = 'SDLC_SUITE_LOCK_HELD';
const WINDOWS = process.platform === 'win32';

// Returns: the lock directory.
function lockDir() {
    if (process.env.SDLC_SUITE_LOCK_DIR) return path.resolve(process.env.SDLC_SUITE_LOCK_DIR);
    if (!WINDOWS) return '/tmp/sdlc-suite.lock';
    return path.join(process.env.ProgramData || 'C:\\ProgramData', 'sdlc-suite.lock');
}

// Returns: the seconds to wait for the lock, from SDLC_SUITE_LOCK_WAIT.
function waitSeconds() {
    const text = process.env.SDLC_SUITE_LOCK_WAIT;
    const n = Number(text);
    return text && Number.isFinite(n) && n >= 0 ? n : DEFAULT_WAIT_SECONDS;
}

const isPid = (pid) => Number.isInteger(pid) && pid > 0 && pid < 2 ** 31;

// Args:
//   target: a pid, or minus a process group id.
// Returns: true unless the system says there is no such process.
function alive(target) {
    try {
        process.kill(target, 0);
        return true;
    } catch (e) {
        return e.code !== 'ESRCH';
    }
}

const suiteAlive = (child) => isPid(child) && (alive(child) || (!WINDOWS && alive(-child)));

// Returns: true when the path was last written more than GRACE_MS ago; false
//   when it is newer or cannot be read.
function old(target) {
    try {
        return Date.now() - fs.lstatSync(target).mtimeMs > GRACE_MS;
    } catch (_) {
        return false;
    }
}

// Returns: the holder in a file, or null when it cannot be read or has no
//   valid runner pid.
function readHolder(file) {
    try {
        const holder = JSON.parse(fs.readFileSync(file, 'utf-8'));
        return isPid(holder?.pid) ? holder : null;
    } catch (_) {
        return null;
    }
}

// Removes a file or an empty directory.
// Returns: null, or the error code when it is still there.
function remove(target, how) {
    try {
        how(target);
        return null;
    } catch (e) {
        return e.code === 'ENOENT' ? null : e.code;
    }
}

// Removes a holder file when it is stale.
// Returns: { holder, error } - the live or unreadable holder found, and the code
//   of a failed removal; each null when there is none.
function clearEntry(file) {
    const holder = readHolder(file);
    const stale = holder ? !alive(holder.pid) && !suiteAlive(holder.child) : old(file);
    if (!stale) return { holder, error: null };
    return { holder: null, error: remove(file, fs.unlinkSync) };
}

// Removes the stale holder files in the lock directory, and the directory once
// empty.
// Returns: { holder, error }, as clearEntry; the last of each found. foreign is
//   true when the directory holds other names and no holder file.
function clearStale(dir) {
    const found = { holder: null, error: null };
    let names;
    try {
        names = fs.readdirSync(dir);
    } catch (e) {
        return { holder: null, error: e.code === 'ENOENT' ? null : e.code };
    }
    const holders = names.filter((name) => HOLDER_NAME.test(name));
    if (names.length && !holders.length) return { ...found, foreign: true };
    for (const name of holders) {
        const { holder, error } = clearEntry(path.join(dir, name));
        found.holder = holder || found.holder;
        found.error = error || found.error;
    }
    // names.length is checked first: the unlinks above give the directory a new
    // mtime, so old(dir) is false after them.
    if (names.length || old(dir)) {
        const error = remove(dir, fs.rmdirSync);
        if (error && error !== 'ENOTEMPTY') found.error = error;
    }
    return found;
}

// Makes the lock directory and this run's holder file.
// Args:
//   dir: the lock directory.
//   name: this run's holder file name.
// Returns: true when this run now holds the lock.
function take(dir, name) {
    try {
        fs.mkdirSync(dir);
    } catch (e) {
        if (e.code === 'EEXIST') return false;
        throw e;
    }
    try {
        // Readable by other users, whatever the umask, so they can see the pids.
        fs.chmodSync(dir, 0o755);
        writeHolder(path.join(dir, name), null, 'wx');
        if (fs.readdirSync(dir).length === 1) return true;
    } catch (e) {
        // Another waiter took the new, still empty directory for a dead one.
        if (e.code !== 'ENOENT') throw e;
    }
    release(dir, name);
    return false;
}

function writeHolder(file, child, flag) {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, child, at: Date.now() }), { flag });
    fs.chmodSync(file, 0o644);
}

function release(dir, name) {
    remove(path.join(dir, name), fs.unlinkSync);
    remove(dir, fs.rmdirSync);
}

// Returns: what was seen in the lock directory, for a message.
function describe({ holder, error }) {
    const failed = error ? `; removing it failed with ${error}` : '';
    if (!holder) return `no readable holder${failed}`;
    const age = Math.round((Date.now() - holder.at) / 1000);
    return `held by pid ${holder.pid}, suite group ${holder.child ?? 'not recorded'}, for ${age}s${failed}`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits for the lock. Throws after the wait limit, or at once when the lock
// directory holds only what the lock did not make.
async function wait(dir, name) {
    const limit = waitSeconds();
    const deadline = Date.now() + limit * 1000;
    let report = 0;
    while (!take(dir, name)) {
        const seen = clearStale(dir);
        if (seen.foreign) {
            throw new Error(`${dir} holds files the lock did not make; name a directory of its own. The suite was not run.`);
        }
        // Freed by the clearing above: take it without reporting a wait.
        if (!fs.existsSync(dir) && take(dir, name)) return;
        if (Date.now() >= deadline) {
            throw new Error(`gave up after ${limit}s waiting for ${dir}: ${describe(seen)}. The suite was not run.`);
        }
        if (Date.now() >= report) {
            process.stderr.write(`suite-stamp: WAITING for ${dir}: ${describe(seen)}\n`);
            report = Date.now() + REPORT_MS;
        }
        // Jittered, so that waiters which collided do not collide again.
        await sleep(POLL_MS * (0.5 + Math.random()));
    }
}

// Returns: true when this process was started by the suite of the run that
//   holds the lock.
function inherited(dir) {
    const name = path.basename(process.env[HELD_ENV] || '');
    return name.startsWith(PREFIX) && fs.existsSync(path.join(dir, name));
}

// Waits until this run may start a full suite.
// Returns: { env, record(childPid), release() }. env goes to the suite, record
//   notes its process group, release frees the lock. Inside a run that already
//   holds the lock all three do nothing. Throws when the wait limit passes or
//   the lock directory cannot be made.
async function acquire() {
    const dir = lockDir();
    if (inherited(dir)) return { env: {}, record: () => {}, release: () => {} };
    const name = `${PREFIX}${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    await wait(dir, name);
    return {
        env: { [HELD_ENV]: name },
        record: (child) => writeHolder(path.join(dir, name), child, 'w'),
        release: () => release(dir, name),
    };
}

module.exports = { acquire };
