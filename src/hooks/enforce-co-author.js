// PreToolUse hook: block a `git commit` whose message lacks a Co-Authored-By
// trailer, so every Claude-generated commit is attributed.
//
// The message is read where git reads it: -m/--message text, the -F/--file
// file, a heredoc on `-F -`, and --trailer values. Matching the raw command
// text instead read neither a message file nor a commit's real shape: `-F
// msg.txt` was passed unread whenever its path held no "-m", and `echo 'git
// commit -m x'` was blocked.
'use strict';

// A hook that throws prints nothing, and PreToolUse reads no decision as
// "proceed", so a crash here -- a broken lib file included -- must block.
// Registered before any require for that reason.
process.on('uncaughtException', (e) => {
    const reason = 'Pre-commit hook enforce-co-author failed: ' +
        String((e && e.message) || e).split('\n')[0].slice(0, 200);
    // The lib/hook-output.js deny shape, inline: no require has run yet.
    try {
        console.log(JSON.stringify({
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
            decision: 'block',
            reason,
        }));
    } catch (_) { /* nothing more */ }
    process.exit(0);
});

const fs = require('fs');
const { tokenize, findDirectoryChange } = require('./lib/commit-command');
const { readSegmentMessages } = require('./lib/commit-message');
const hookOutput = require('./lib/hook-output');
const steps = require('./lib/steps');

const STEP_ID = 'enforce-co-author';

// A trailer is a line of its own, starting at the margin: a mention inside a
// sentence is not one, and git reads an indented line as a continuation.
const TRAILER_LINE_RE = /^co-authored-by:/im;
// --trailer takes `key: value` or `key=value`.
const TRAILER_OPTION_RE = /^[ \t]*co-authored-by[ \t]*[:=]/i;
const MISSING = 'Git commits must include a Co-Authored-By trailer for Claude attribution';

function approve() {
    console.log(JSON.stringify({ decision: 'approve' }));
    process.exit(0);
}

function block(reason) {
    console.log(JSON.stringify(hookOutput.deny(reason)));
    process.exit(0);
}

let hookData = {};
try { hookData = JSON.parse(fs.readFileSync(0, 'utf-8')); } catch (e) { /* no input: nothing to check */ }
const command = (hookData.tool_input && hookData.tool_input.command) || '';

// Args:
//   seg: one simple command from tokenize(): { words, heredocs, stdinSources }.
//   changesDirectory: whether any segment of the command runs cd/pushd/popd.
// Returns:
//   null when the segment is not a commit, or its message carries the
//   trailer, or it writes no new message (editor, -C/--fixup reuse, an
//   --amend that keeps its message); otherwise the reason to block.
function checkCommit(seg, changesDirectory) {
    const got = readSegmentMessages(seg, { command, cwd: process.cwd(), changesDirectory });
    if (!got) return null;
    if (got.trailers.some(t => TRAILER_OPTION_RE.test(t))) return null;
    if (!got.hasMessage) return null;
    if (got.problem) return got.problem;
    if (got.texts.some(t => TRAILER_LINE_RE.test(t))) return null;
    // A -m value is only known when the shell runs: fall back to the command
    // text, which carries it for `-m "$(cat <<EOF ...)"`.
    if (got.dynamic && TRAILER_LINE_RE.test(command)) return null;
    return MISSING;
}

const segments = tokenize(command);
const changesDirectory = segments.some(seg => findDirectoryChange(seg.words) !== null);
for (const seg of segments) {
    const reason = checkCommit(seg, changesDirectory);
    if (!reason) continue;
    // Config is read only here, on a commit this hook would block, and once
    // per run: the first reason ends the hook either way.
    const step = steps.stepState(STEP_ID, { cwd: hookData.cwd || process.cwd() });
    for (const w of step.warnings) process.stderr.write('enforce-co-author: ' + w + '\n');
    if (!step.on) approve();
    block(reason);
}
approve();
