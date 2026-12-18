#!/usr/bin/env node
// PostToolUse hook on Edit|Write|MultiEdit: after a Python file is saved in a repo listed
// in hygiene-repos.json, reports functions on the touched lines whose cognitive
// complexity is over the repo's maxComplexity, plus ruff PT018/PT011 hits and
// S5778 hits on those lines. Feedback only: it never blocks and never exits
// non-zero. Reads the saved file and writes only the once-per-session marker.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { scoreFile, isHygieneRepo } = require('./lib/complexity');
const { locateRepo } = require('./lib/git-read');
const { stepState } = require('./lib/steps');

const STEP_ID = 'post-edit-complexity';
const EVENT = 'PostToolUse';
const TOOL_EDIT = 'Edit';
const TOOL_WRITE = 'Write';
const TOOL_MULTI = 'MultiEdit';
const PLATFORM_WINDOWS = 'win32';
const WINDOWS_EXT = '.exe';
const PY_EXT = '.py';
const DEFAULT_LIMIT = 15;
const ENV_REPOS_CONFIG = 'HYGIENE_REPOS_CONFIG';
const KEY_REPOS = 'repos';
const KEY_LIMIT = 'maxComplexity';
const RUFF = 'ruff';
// Must stay under the hook's timeout (10 s) in hooks/hooks.json, key hooks.PostToolUse[].hooks[].timeout
// of the post-edit-complexity.js entry; change them together.
const TOTAL_BUDGET_MS = 9000;
const RUFF_MIN_TIMEOUT_MS = 1000;
const START_MS = Date.now();
const RUFF_MAX_BUFFER = 4 * 1024 * 1024;
const RULES_PT = 'PT018,PT011';
const RULE_C901 = 'C901';
const RUFF_NOT_FOUND = 'ruff not found: skipped the PT018, PT011 and C901 checks';
const MARKER_PREFIX = 'sdlc-post-edit-complexity-';
const SESSION_UNKNOWN = 'nosession';
const SESSION_UNSAFE = /[^A-Za-z0-9_-]/g;
const SEP = '\n';

// Lists the file names an executable may have on a platform.
//
// Args:
//   name: executable name without extension.
//   platform: a process.platform value.
// Returns:
//   names to try in order: the .exe form first on Windows.
function executableNames(name, platform) {
    return platform === PLATFORM_WINDOWS ? [name + WINDOWS_EXT, name] : [name];
}

// Finds an executable on PATH (no shell, no uvx).
//
// Args:
//   name: executable name.
// Returns:
//   the absolute path, or null.
function findOnPath(name) {
    for (const d of (process.env.PATH || '').split(path.delimiter)) {
        if (!d) continue;
        for (const n of executableNames(name, process.platform)) {
            const p = path.join(d, n);
            try {
                fs.accessSync(p, fs.constants.X_OK);
                if (fs.statSync(p).isFile()) return p;
            } catch (e) { /* try the next name or directory */ }
        }
    }
    return null;
}

// Args:
//   elapsedMs: milliseconds spent since the hook started.
// Returns:
//   the ruff timeout: the total budget left, never under RUFF_MIN_TIMEOUT_MS.
function ruffTimeout(elapsedMs) {
    return Math.max(RUFF_MIN_TIMEOUT_MS, TOTAL_BUDGET_MS - elapsedMs);
}

// Reads the repo's maxComplexity from hygiene-repos.json.
//
// Args:
//   dir: directory inside the repo.
// Returns:
//   a positive number, DEFAULT_LIMIT when the key is absent or anything fails.
function repoLimit(dir) {
    try {
        const repo = locateRepo(dir);
        const cfgPath = process.env[ENV_REPOS_CONFIG] || path.join(os.homedir(), '.claude', 'hygiene-repos.json');
        const entry = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))[KEY_REPOS][repo.toplevel];
        const n = entry && entry[KEY_LIMIT];
        return typeof n === 'number' && n > 0 ? n : DEFAULT_LIMIT;
    } catch (e) {
        return DEFAULT_LIMIT;
    }
}

// Line terminators at the edges of a new_string.
const EDGE_NEWLINES = /^[\r\n]+|[\r\n]+$/g;
const LEADING_NEWLINES = /^[\r\n]*/;

// Rule: the touched range is the lines the visible text of new_string occupies.
//   - Leading newlines only end the line above, so they are skipped: the range starts
//     on the first line that holds text.
//   - Trailing newlines (LF or CRLF) only end the last edited line, so they are not
//     counted: the range ends on the last line that holds text.
//   - A new_string with no visible text (empty, whitespace, only newlines) touches
//     no line: null.
//
// Args:
//   text: the saved file content.
//   at: offset of piece in text.
//   piece: the new_string, found in text at offset at.
// Returns:
//   {from, to} (1-based, inclusive), or null when piece has no visible text.
function linesOf(text, at, piece) {
    const body = piece.replace(EDGE_NEWLINES, '');
    if (!body.trim()) return null;
    const start = at + LEADING_NEWLINES.exec(piece)[0].length;
    const from = text.slice(0, start).split(SEP).length;
    return { from, to: from + body.split(SEP).length - 1 };
}

// Locates one edit in the saved text.
//
// Args:
//   edit: {new_string, replace_all} of an Edit or one MultiEdit entry.
//   text: the saved file content.
// Returns:
//   {from, to} (1-based, inclusive), or null when nothing can be located.
//   Also null when the edit is ambiguous: replace_all, or a new_string that
//   occurs more than once in the saved file. The whole new_string is the
//   string that must be unique, because it is what the Edit wrote verbatim;
//   a unique piece pins the edit even if its stripped body repeats elsewhere.
//   A missed report is acceptable, a report on an untouched function is not.
function editRange(edit, text) {
    const piece = edit && edit.new_string;
    if (typeof piece !== 'string' || !piece) return null;
    if (edit.replace_all === true) return null;
    const at = text.indexOf(piece);
    if (at < 0 || text.indexOf(piece, at + 1) >= 0) return null;
    return linesOf(text, at, piece);
}

// Works out the line ranges an edit touched.
//
// Args:
//   input: the parsed hook stdin object (tool_name, tool_input).
//   file: path of the saved file.
// Returns:
//   an array of {from, to} ranges (1-based, inclusive): one for an Edit, one per
//   locatable entry of a MultiEdit, the whole file for a Write. null when no
//   range can be located (every edit ambiguous or absent).
function touchedRanges(input, file) {
    if (input.tool_name === TOOL_WRITE) return [{ from: 1, to: Infinity }];
    let edits;
    if (input.tool_name === TOOL_EDIT) edits = [input.tool_input];
    else if (input.tool_name === TOOL_MULTI && Array.isArray(input.tool_input.edits)) edits = input.tool_input.edits;
    else return null;
    const text = fs.readFileSync(file, 'utf8');
    const ranges = edits.map((e) => editRange(e, text)).filter(Boolean);
    return ranges.length ? ranges : null;
}

// Args:
//   ranges: array of {from, to}.
//   start: first line of the span.
//   end: last line of the span.
// Returns:
//   true when the span overlaps any of the ranges.
function overlaps(ranges, start, end) {
    return ranges.some((r) => start <= r.to && end >= r.from);
}

// Lists the scorer's findings on the touched lines.
//
// Args:
//   scored: scoreFile output ({functions, rules}).
//   range: the touched line range.
//   limit: complexity limit.
// Returns:
//   an array of report lines.
function scorerLines(scored, range, limit) {
    const lines = [];
    for (const f of scored.functions || []) {
        if (f.score > limit && overlaps(range, f.start, f.end)) lines.push(`${f.name}: complexity ${f.score}, limit ${limit}`);
    }
    for (const h of (scored.rules && scored.rules.s5778) || []) {
        if (overlaps(range, h.line, h.line)) lines.push(`line ${h.line}: S5778 pytest.raises body holds ${h.calls} calls; keep one`);
    }
    return lines;
}

// Runs ruff and keeps the hits on touched lines.
//
// Args:
//   ruffPath: absolute path of ruff.
//   file: the saved file.
//   range: the touched line range.
//   limit: complexity limit, used only when withC901.
//   withC901: true when the scorer failed and ruff must check complexity.
// Returns:
//   an array of report lines; empty on any ruff failure.
function ruffLines(ruffPath, file, range, limit, withC901) {
    const select = withC901 ? `${RULES_PT},${RULE_C901}` : RULES_PT;
    const args = ['check', '--no-cache', '--select', select, '--no-fix', '--output-format', 'json'];
    if (withC901) args.push('--config', `lint.mccabe.max-complexity=${limit}`);
    args.push(file);
    let out = '';
    try {
        out = execFileSync(ruffPath, args, { encoding: 'utf8', timeout: ruffTimeout(Date.now() - START_MS), maxBuffer: RUFF_MAX_BUFFER, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
        out = e && typeof e.stdout === 'string' ? e.stdout : '';
    }
    try {
        return JSON.parse(out)
            .filter((h) => h.location && overlaps(range, h.location.row, h.location.row))
            .map((h) => `line ${h.location.row}: ${h.code} ${h.message}`);
    } catch (e) {
        return [];
    }
}

// Claims the once-per-session "ruff not found" line.
//
// Args:
//   sessionId: the hook's session_id, or undefined.
// Returns:
//   true the first time for a session, false after.
function claimRuffNotice(sessionId) {
    const safe = typeof sessionId === 'string' && sessionId ? sessionId.replace(SESSION_UNSAFE, '_') : SESSION_UNKNOWN;
    const marker = path.join(os.tmpdir(), MARKER_PREFIX + safe);
    try {
        fs.writeFileSync(marker, '', { flag: 'wx' });
        return true;
    } catch (e) {
        return false;
    }
}

// Asks the steps resolver whether this hook's step is on; a failure counts as on.
//
// Args:
//   dir: directory to resolve the repo layer from.
// Returns:
//   true when on.
function stepIsOn(dir) {
    try {
        return stepState(STEP_ID, { cwd: dir }).on;
    } catch (e) {
        return true;
    }
}

// Collects the report lines for one saved Python file.
//
// Args:
//   input: the parsed hook stdin object.
//   file: the saved file path.
//   dir: its directory.
// Returns:
//   an array of report lines (possibly empty).
function collect(input, file, dir) {
    const range = touchedRanges(input, file);
    if (!range) return [];
    const limit = repoLimit(dir);
    const scored = scoreFile(file);
    const lines = scored ? scorerLines(scored, range, limit) : [];
    const ruffPath = findOnPath(RUFF);
    if (!ruffPath) return claimRuffNotice(input.session_id) ? lines.concat([RUFF_NOT_FOUND]) : lines;
    return lines.concat(ruffLines(ruffPath, file, range, limit, !scored));
}

// Decides what to print for one Edit or Write result.
//
// Args:
//   input: the parsed hook stdin object.
// Returns:
//   the object to print, or null to stay silent.
function decide(input) {
    const ti = input && input.tool_input;
    const file = ti && ti.file_path;
    if (typeof file !== 'string' || path.extname(file) !== PY_EXT) return null;
    const dir = path.dirname(file);
    if (!isHygieneRepo(dir) || !stepIsOn(dir)) return null;
    const lines = collect(input, file, dir);
    if (!lines.length) return null;
    return { hookSpecificOutput: { hookEventName: EVENT, additionalContext: `sdlc post-edit-complexity:${SEP}${lines.join(SEP)}` } };
}

if (require.main === module) {
    let raw = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => {
        try {
            const out = decide(JSON.parse(raw));
            if (out) process.stdout.write(JSON.stringify(out));
        } catch (e) {
            // Fail open: this is feedback only and must never break an edit.
        }
    });
}

module.exports = { ruffTimeout, executableNames };
