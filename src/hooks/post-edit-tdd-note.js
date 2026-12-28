#!/usr/bin/env node
// PostToolUse hook on Edit|Write|MultiEdit: says at edit time what the TDD gate
// will say at commit time. When an implementation file is saved and no test file
// has an uncommitted change, it prints one note with the two ways through.
//
// Why: the commit gate reads edit order from the session transcript, so an
// implementation edited before its test is `code_first` for good. Told at the
// commit, Claude has already built the change and must split it. Told at the
// edit, it can commit the test first and never meet the block.
//
// Feedback only: it never blocks and never exits non-zero. It prints once per
// session per HEAD, so at most once before each commit. It reads `git status`
// and writes only its marker inside the git directory.
'use strict';

const fs = require('fs');
const path = require('path');
const tddOrder = require('./lib/tdd-order');
const { gitRead, locateRepo, splitNul } = require('./lib/git-read');
const { stepStates } = require('./lib/steps');

const STEP_ID = 'tdd-edit-note';
const MANDATE_STEP_ID = 'tdd-mandate';
const EVENT = 'PostToolUse';
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);
const MARKER_NAME = '.claude-tdd-edit-note';
const SESSION_UNKNOWN = 'nosession';
const HEAD_UNBORN = 'unborn';
// --no-optional-locks: status must not rewrite the index under a parallel git command.
const STATUS_ARGS = ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'];
const HEAD_ARGS = ['rev-parse', '--verify', '-q', 'HEAD'];
// `git status --porcelain` entry: two status letters, a space, then the path.
const STATUS_PREFIX_LENGTH = 3;
const RENAME_OR_COPY = /[RC]/;
const DELETED_ONLY = /^(D | D|DD)$/;
const SEP = '\n';

// Lists the paths `git status --porcelain -z` reports as added or changed.
//
// Args:
//   raw: the command's output.
// Returns:
//   repo-relative paths. A rename gives its new path only. A deletion gives none:
//   a deleted test adds no test code.
function changedPaths(raw) {
    const fields = splitNul(raw || '');
    const out = [];
    for (let i = 0; i < fields.length; i++) {
        const status = fields[i].slice(0, STATUS_PREFIX_LENGTH - 1);
        const file = fields[i].slice(STATUS_PREFIX_LENGTH);
        // A rename or copy is followed by one more field, the path it came from.
        if (RENAME_OR_COPY.test(status)) i++;
        if (file && !DELETED_ONLY.test(status)) out.push(file);
    }
    return out;
}

// Finds the edited file and the repository that holds it.
//
// Args:
//   input: the parsed hook stdin object.
// Returns:
//   { rel, toplevel, gitDir }, or null when this is not an edit of a file inside
//   a repository.
function locateEdit(input) {
    if (!input || !EDIT_TOOLS.has(input.tool_name)) return null;
    const named = tddOrder.extractEventPath(input.tool_input);
    if (!named) return null;
    const file = path.resolve(input.cwd || process.cwd(), named);
    if (!fs.existsSync(path.dirname(file))) return null;
    // git reports the real toplevel, so the edited path must be resolved to match it.
    const dir = fs.realpathSync(path.dirname(file));
    const repo = locateRepo(dir);
    if (!repo.gitDir) return null;
    const rel = path.relative(repo.toplevel, path.join(dir, path.basename(file))).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..')) return null;
    return { rel, toplevel: repo.toplevel, gitDir: path.resolve(dir, repo.gitDir) };
}

// Says whether the mandate and this note are both switched on for the repository.
//
// Args:
//   toplevel: the repository root.
// Returns:
//   true when both steps are on.
function stepsOn(toplevel) {
    const { states } = stepStates([MANDATE_STEP_ID, STEP_ID], { repoRoot: toplevel });
    return states[MANDATE_STEP_ID].on && states[STEP_ID].on;
}

// Builds the marker body for this session at this HEAD.
//
// Args:
//   input: the parsed hook stdin object.
//   toplevel: the repository root.
// Returns:
//   the body. It changes with the session and with every commit.
function markerBody(input, toplevel) {
    const head = gitRead(HEAD_ARGS, { cwd: toplevel });
    const sha = head.out ? head.out.trim() : HEAD_UNBORN;
    return String(input.session_id || SESSION_UNKNOWN) + SEP + sha;
}

// Lists the files with an uncommitted change.
//
// Args:
//   toplevel: the repository root.
// Returns:
//   repo-relative paths, or null when git status could not be read.
function pendingPaths(toplevel) {
    const status = gitRead(STATUS_ARGS, { cwd: toplevel });
    return status.out === null ? null : changedPaths(status.out);
}

// Args:
//   rel: the edited file, repo-relative.
// Returns:
//   the note text.
function noteText(rel) {
    return [
        'sdlc tdd-edit-note:',
        `${rel} was edited and no test file has an uncommitted change.`,
        'The commit gate blocks an implementation change with no test (no_tests).',
        'It also blocks a test edited after its implementation in the same session (code_first). A test written from here on counts as edited after this file.',
        'To pass: write the test, stage it and commit it on its own first, then commit this file.',
        'For a change that existing tests already cover, put `Refactor: <reason>; covered by <test path>` in the last paragraph of the commit message.',
        'This note prints once before each commit.',
    ].join(SEP);
}

// Decides what the hook prints for one PostToolUse event.
//
// Args:
//   input: the parsed hook stdin object.
// Returns:
//   the hook output object, or null to print nothing.
function decide(input) {
    const edit = locateEdit(input);
    if (!edit) return null;
    if (tddOrder.isTestFile(edit.rel) || tddOrder.isExemptPath(edit.rel)) return null;
    if (!stepsOn(edit.toplevel)) return null;
    const marker = path.join(edit.gitDir, MARKER_NAME);
    const body = markerBody(input, edit.toplevel);
    let seen = null;
    try { seen = fs.readFileSync(marker, 'utf-8'); } catch (e) { /* no marker yet */ }
    if (seen === body) return null;
    // A read failure is not "no test change": say nothing when the answer is unknown.
    // A file git status does not list (gitignored) is never committed: no note.
    const pending = pendingPaths(edit.toplevel);
    if (!pending || !pending.includes(edit.rel) || pending.some(tddOrder.isTestFile)) return null;
    try { fs.writeFileSync(marker, body); } catch (e) { /* the note may repeat; it never blocks */ }
    return { hookSpecificOutput: { hookEventName: EVENT, additionalContext: noteText(edit.rel) } };
}

function main() {
    let raw = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => {
        try {
            const out = decide(JSON.parse(raw));
            if (out) console.log(JSON.stringify(out));
        } catch (e) { /* feedback only: any failure prints nothing */ }
        process.exit(0);
    });
}

if (require.main === module) main();

module.exports = { changedPaths, decide, noteText, MARKER_NAME, STEP_ID };
