#!/usr/bin/env node
// Review guard: no edits in the tree under review. One script, six events:
//   PreToolUse Agent        a reviewer is dispatched: record the tree it reads.
//   SubagentStart           a reviewer has started: it claims the session's records.
//   PreToolUse edit tools   deny a path inside a recorded tree, from any agent.
//   PostToolUse Agent       a foreground reviewer has returned: remove its record.
//                           A background one has only been launched: it owns it.
//   PostToolUse TaskStop, SubagentStop   drop that agent's claims and records,
//                           whatever session id the stop carries.
//   PostToolUseFailure Agent   the call failed or was interrupted: remove that
//                           dispatch's record.
//
// A record is one file per dispatch, <git dir>/.claude-reviews-running/<tool_use_id>.json.
// SubagentStart does not name the dispatch, so a starting reviewer claims every
// record of its session. Beside <tool_use_id>.json:
//   <tool_use_id>.<agent_id>.claim   that agent holds the record;
//   <tool_use_id>.seen               it has been claimed at least once;
//   <tool_use_id>.owner              the agent PostToolUse named for it. Only
//                                    that agent's claim then counts.
// A record blocks edits while:
//   claimed (by its owner, if it has one): until TTL_MINUTES;
//   never claimed: for GRACE_MINUTES, so a dispatch that was denied lets go;
//   claimed once and no longer: not at all. A reviewer that starts later claims
//   it again.
// So a denied dispatch also lets go when a later reviewer of the session stops.
// Each file is written by rename or removed. A release skips an index entry that
// has vanished; that case is tested, hooks actually running at once are not.
// <state dir>/<session_id>/<tool_use_id> holds the path of each record.
//
// This is a speed guard, not the safety check (review-snapshot-cli.js is). It
// fails open with a warning on stderr. Its limits:
//   - a Bash command that writes a file is not seen;
//   - another session without the plugin is not seen;
//   - a dispatch that another hook or the owner denies blocks for
//     GRACE_MINUTES, or until a reviewer started after it stops;
//   - until PostToolUse names owners (a background launch), reviewers running
//     together hold each other's trees: each stays locked until all stop;
//   - a reviewer that SubagentStart does not report, and PostToolUse has not
//     named, is not guarded after GRACE_MINUTES;
//   - a reviewer resumed with SendMessage gets no new record;
//   - a reviewer still running after TTL_MINUTES is no longer guarded.
//
// Input (stdin): the hook event as JSON. Output: a deny object, or nothing.
// Exit 0 always. Step id: review-guard (area review).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { deny } = require('./lib/hook-output.js');
const { markerPaths } = require('./lib/review-markers.js');
const { stepState } = require('./lib/steps.js');
const { agent } = require('./lib/plugin-names.js');

const STEP_ID = 'review-guard';
const STATE_DIR_ENV = 'SDLC_REVIEW_GUARD_STATE_DIR';
const TTL_MINUTES = 20;
const GRACE_MINUTES = 2;
const RECORD_EXT = '.json';
const CLAIM_EXT = '.claim';
const SEEN_EXT = '.seen';
const OWNER_EXT = '.owner';
const GONE = 'ENOENT';
const EVENTS = Object.freeze({
    PRE_TOOL: 'PreToolUse', POST_TOOL: 'PostToolUse', SUBAGENT_START: 'SubagentStart', SUBAGENT_STOP: 'SubagentStop',
    TOOL_FAILED: 'PostToolUseFailure',
});
const TOOL_AGENT = 'Agent';
const TOOL_TASK_STOP = 'TaskStop';
const STATUS_DONE = 'completed';
const EDIT_TOOLS = Object.freeze(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const REVIEWERS = Object.freeze([agent('code-reviewer'), agent('code-reviewer-deep')]);
const DENY_REASON = 'A review is running on this tree. Wait for its report, then edit.';
// An id becomes a file name, so nothing with a path separator or a dot passes.
const ID = /^[A-Za-z0-9_-]{1,128}$/;
// The line of the section 21.2 reviewer prompt that names the tree.
// The path ends at ":", "." or "," before a space, at " (" or at the line end.
const WORKTREE_LINE = /Work in the worktree at (.+?)(?=[:.,](?:\s|$)|[ \t]+\(|[ \t]*$)/m;
// Paths a run writes while a review is in flight; none is reviewed. A handoff
// must not wait for a reviewer: the name test is orchestrator-mode.js's, held
// to tmp/, where /sdlc:handoff writes.
const ALWAYS_ALLOWED = Object.freeze([
    /^features\/[^/]+\.md$/, /^run\/tracker\.md$/, /^run\/reports\/[^/]+\.md$/, /^tmp\/[^/]*handoff[^/]*\.md$/i,
]);

// Args:
//   message: what the guard could not do.
// Returns: nothing; writes one warning line to stderr.
function warn(message) {
    process.stderr.write(`${STEP_ID}: ${message}\n`);
}

// Args:
//   cwd: a directory of the session's repository.
// Returns: true unless the step is switched off.
function stepOn(cwd) {
    return stepState(STEP_ID, { cwd }).on;
}

// Returns: the directory holding one index directory per session. The default
//   is per user, as the temp directory can be shared; Windows has no uid and a
//   temp directory per user.
function stateRoot() {
    const user = process.getuid ? `-${process.getuid()}` : '';
    return process.env[STATE_DIR_ENV] || path.join(os.tmpdir(), `sdlc-review-guard${user}`);
}

// Args:
//   sessionId: a valid session id.
// Returns: the directory indexing that session's records.
function sessionDir(sessionId) {
    return path.join(stateRoot(), sessionId);
}

// Args:
//   file: a file to read.
// Returns: its text, or null when it is gone.
function readIfPresent(file) {
    try {
        return fs.readFileSync(file, 'utf-8');
    } catch (e) {
        if (e.code !== GONE) throw e;
        return null;
    }
}

// Args:
//   file: a file to write; its directory exists.
//   text: its content.
// Returns: nothing; the file appears whole, by rename.
function writeWhole(file, text) {
    // The leading dot keeps the temporary name out of every record's prefix.
    const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
    fs.writeFileSync(temp, text);
    fs.renameSync(temp, file);
}

// Args:
//   dir: a directory of the index.
// Returns: the names in it that are ids; [] when it is gone, or, with a
//   warning, when it cannot be listed.
function idsIn(dir) {
    try {
        return fs.readdirSync(dir).filter(name => ID.test(name));
    } catch (e) {
        if (e.code !== GONE) warn(`${dir} not listed: ${e.message}`);
        return [];
    }
}

// Args:
//   entry: an index entry.
// Returns: the record file it names, or null. An entry whose record is gone is
//   removed; an entry that is itself gone is skipped.
function indexed(entry) {
    const record = readIfPresent(entry);
    if (record === null) return null;
    if (fs.existsSync(record)) return record;
    fs.rmSync(entry, { force: true });
    return null;
}

// Args:
//   sessionId: a session id.
// Returns: the record files of that session.
function sessionRecords(sessionId) {
    if (!ID.test(String(sessionId))) return [];
    const dir = sessionDir(sessionId);
    return idsIn(dir).map(name => indexed(path.join(dir, name))).filter(Boolean);
}

// Args:
//   record: a record file.
//   suffix: what follows the record's name, starting with a dot.
// Returns: the path of that file beside the record.
function beside(record, suffix) {
    return record.slice(0, -RECORD_EXT.length) + suffix;
}

// Args:
//   record: a record file.
//   agentId: a valid agent id.
// Returns: nothing; the agent holds the record.
function claim(record, agentId) {
    writeWhole(beside(record, SEEN_EXT), '');
    writeWhole(beside(record, `.${agentId}${CLAIM_EXT}`), '');
}

// Args:
//   record: a record file.
// Returns: the agent PostToolUse named for it, or null.
function ownerOf(record) {
    return readIfPresent(beside(record, OWNER_EXT));
}

// Args:
//   record: a record file.
// Returns: nothing; removes it and every file beside it.
function removeRecord(record) {
    const dir = path.dirname(record);
    const prefix = path.basename(beside(record, '.'));
    for (const name of fs.readdirSync(dir)) {
        if (name.startsWith(prefix)) fs.rmSync(path.join(dir, name), { force: true });
    }
}

// Args:
//   input: an Agent tool event.
//   cwd: the session's directory.
// Returns: { dir, record }: the directory holding the tree's records and this
//   dispatch's record file; null when this is no reviewer dispatch or the tree
//   cannot be located (warned).
function recordOf(input, cwd) {
    const call = input.tool_input || {};
    if (!REVIEWERS.includes(call.subagent_type) || !ID.test(String(input.tool_use_id))) return null;
    const named = WORKTREE_LINE.exec(String(call.prompt || ''));
    const tree = named ? path.resolve(cwd, named[1].replace(/^[`'"]|[`'"]$/g, '')) : cwd;
    const paths = markerPaths(tree);
    if (!paths.reviews) {
        warn(`no record: no git repository read at ${tree}`);
        return null;
    }
    return { dir: paths.reviews, record: path.join(paths.reviews, `${input.tool_use_id}${RECORD_EXT}`) };
}

// Args:
//   input: PreToolUse of the Agent tool.
//   cwd: the session's directory.
// Returns: null; records the tree under review and indexes the record. A record
//   that cannot be indexed is removed and the error thrown: no release would
//   find it.
function onDispatch(input, cwd) {
    const found = recordOf(input, cwd);
    if (!found || !stepOn(cwd)) return null;
    if (!ID.test(String(input.session_id))) {
        warn('no record: the event has no usable session id');
        return null;
    }
    fs.mkdirSync(found.dir, { recursive: true });
    writeWhole(found.record, JSON.stringify({ at: Date.now() }));
    // The record goes first: an entry without one is removed by any reader.
    try {
        const index = sessionDir(input.session_id);
        fs.mkdirSync(index, { recursive: true });
        writeWhole(path.join(index, input.tool_use_id), found.record);
    } catch (e) {
        removeRecord(found.record);
        throw e;
    }
    return null;
}

// Args:
//   input: SubagentStart.
// Returns: null; a reviewer claims every record of its session.
function onStart(input) {
    if (!REVIEWERS.includes(input.agent_type) || !ID.test(String(input.agent_id))) return null;
    for (const record of sessionRecords(input.session_id)) claim(record, input.agent_id);
    return null;
}

// Args:
//   input: PostToolUse of the Agent tool. A background launch returns at once,
//     so only a completed status means the reviewer is done.
//   cwd: the session's directory.
// Returns: null; removes the record, or gives it to the launched agent.
function onReturned(input, cwd) {
    const found = recordOf(input, cwd);
    if (!found || !fs.existsSync(found.record)) return null;
    const { status, agentId } = input.tool_response || {};
    if (status === STATUS_DONE) {
        removeRecord(found.record);
    } else if (ID.test(String(agentId))) {
        writeWhole(beside(found.record, OWNER_EXT), agentId);
        claim(found.record, agentId);
    }
    return null;
}

// Args:
//   input: PostToolUseFailure of the Agent tool.
//   cwd: the session's directory.
// Returns: null; removes the failed dispatch's record.
function onFailed(input, cwd) {
    const found = recordOf(input, cwd);
    if (found && fs.existsSync(found.record)) removeRecord(found.record);
    return null;
}

// Args:
//   agentId: the agent that stopped.
// Returns: null; in every indexed session, removes the records it owns and its
//   claims on the others.
function onStop(agentId) {
    if (!ID.test(String(agentId))) return null;
    for (const record of idsIn(stateRoot()).flatMap(sessionRecords)) {
        if (ownerOf(record) === agentId) removeRecord(record);
        else fs.rmSync(beside(record, `.${agentId}${CLAIM_EXT}`), { force: true });
    }
    return null;
}

// Args:
//   record: a record file.
//   age: its age in milliseconds, under the TTL.
// Returns: true while it blocks edits.
function isHeld(record, age) {
    const prefix = path.basename(beside(record, '.'));
    const holders = fs.readdirSync(path.dirname(record))
        .filter(name => name.startsWith(prefix) && name.endsWith(CLAIM_EXT))
        .map(name => name.slice(prefix.length, -CLAIM_EXT.length));
    const owner = ownerOf(record);
    if (owner !== null) return holders.includes(owner);
    if (holders.length > 0) return true;
    return !fs.existsSync(beside(record, SEEN_EXT)) && age < GRACE_MINUTES * 60000;
}

// Args:
//   file: a record file.
// Returns: true while the record blocks edits. An expired one is deleted; an
//   unreadable one is warned about and does not count.
function isLive(file) {
    try {
        const { at } = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (!Number.isFinite(at)) throw new Error('no start time in it');
        const age = Date.now() - at;
        if (age < TTL_MINUTES * 60000) return isHeld(file, age);
        removeRecord(file);
    } catch (e) {
        warn(`record ${file} ignored: ${e.message}`);
    }
    return false;
}

// Args:
//   file: an absolute path that may not exist yet.
// Returns: { base, full }: the real path of the nearest existing directory
//   above it, and the file's path under that.
function realTarget(file) {
    let base = path.dirname(file);
    while (!fs.existsSync(base) && path.dirname(base) !== base) base = path.dirname(base);
    const real = fs.realpathSync(base);
    return { base: real, full: path.join(real, path.relative(base, file)) };
}

// Args:
//   toplevel: the tree's root.
//   rel: a path inside it, with forward slashes.
// Returns: true when the path may be edited during a review: a run file, a
//   handoff file or a gitignored one. Also true, with a warning, when git cannot say.
function isExempt(toplevel, rel) {
    if (ALWAYS_ALLOWED.some(pattern => pattern.test(rel))) return true;
    // check-ignore exits 0 for an ignored path and 1 for any other.
    const res = spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: toplevel });
    if (res.status === 1) return false;
    if (res.status !== 0) warn(`allowed ${rel}: git check-ignore exit status ${res.status}`);
    return true;
}

// Args:
//   input: PreToolUse of an edit tool.
//   cwd: the session's directory.
// Returns: a deny object when the file is in a tree under review, else null.
function onEdit(input, cwd) {
    const call = input.tool_input || {};
    const target = call.file_path || call.notebook_path;
    if (typeof target !== 'string' || target === '') return null;
    const { base, full } = realTarget(path.resolve(cwd, target));
    const paths = markerPaths(base);
    if (!paths.reviews || !fs.existsSync(paths.reviews)) return null;
    const live = fs.readdirSync(paths.reviews)
        .filter(name => name.endsWith(RECORD_EXT) && isLive(path.join(paths.reviews, name)));
    if (live.length === 0 || !stepOn(cwd)) return null;
    const rel = path.relative(paths.toplevel, full).replace(/\\/g, '/');
    return isExempt(paths.toplevel, rel) ? null : deny(DENY_REASON);
}

// Args:
//   input: the parsed hook event.
// Returns: the object to print, or null.
function decide(input) {
    const cwd = input.cwd || process.cwd();
    const { hook_event_name: event, tool_name: tool } = input;
    if (event === EVENTS.SUBAGENT_START) return onStart(input);
    if (event === EVENTS.SUBAGENT_STOP) return onStop(input.agent_id);
    if (event === EVENTS.PRE_TOOL) {
        if (tool === TOOL_AGENT) return onDispatch(input, cwd);
        return EDIT_TOOLS.includes(tool) ? onEdit(input, cwd) : null;
    }
    if (event === EVENTS.TOOL_FAILED) return tool === TOOL_AGENT ? onFailed(input, cwd) : null;
    if (event !== EVENTS.POST_TOOL) return null;
    if (tool === TOOL_AGENT) return onReturned(input, cwd);
    if (tool !== TOOL_TASK_STOP) return null;
    // TaskStop accepts a name; its response carries the resolved id.
    return onStop((input.tool_response || {}).task_id || (input.tool_input || {}).task_id);
}

// Args: none.
// Returns: nothing; reads stdin, decides and prints.
function main() {
    let raw = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', chunk => { raw += chunk; });
    process.stdin.on('end', () => {
        try {
            const out = decide(JSON.parse(raw));
            if (out) process.stdout.write(JSON.stringify(out));
        } catch (e) {
            warn(`allowed, state not read: ${e.message}`);
        }
    });
}

main();
