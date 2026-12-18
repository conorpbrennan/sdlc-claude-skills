// Checks run by /sdlc:verify before it dispatches the verifier: paths a
// criterion names that do not exist, criteria that need a live system, and the
// ignore list for untracked files in the recorder's dirty-tree check.
'use strict';

const fs = require('fs');
const path = require('path');

const { gitRead, splitNul } = require('./git-read');
const { sectionBounds, ACCEPTANCE_HEADING } = require(path.join(__dirname, 'feature-file'));
const verification = require('./verification');

const KIND_MISSING_PATH = 'missing-path';
const KIND_NEEDS_LIVE = 'needs-live';
const DEFERRED_HEADING = '## Deferred';
const STATUS_UNTRACKED = '??';
const NEEDS_LIVE_PATTERN = new RegExp([
    '\\b(deploy(ed|ment)?|upload(ed)?|live|production|prod|staging|publish(ed)?|kubectl)\\b',
    '\\bs3://',
    '\\bs3 buckets?\\b',
    '\\b(liveness|readiness) probe\\b',
    '\\bprobe the (cluster|service|endpoint)\\b',
    '\\b(cluster|k8s)\\b(\\W+\\w+){0,3}\\W+pods\\b',
    '\\bpods\\W+(\\w+\\W+){0,3}(in|on|of) the (cluster|k8s)\\b',
].join('|'), 'i');
const CRITERION_LINE = /^\d+\.\s+(.+)$/;
const BACKTICKED = /`([^`\n]+)`/g;
const HAS_EXTENSION = /\.[a-z][a-z0-9]{0,4}$/;
const URL_PREFIX = /^[a-z][a-z0-9+.-]*:\/\//i;
const EXCLUDED_CHARS = /[\s<>*{}]/;
const EXCLUDED_START = /^[-~$]/;

// Args:
//   criterion: string, one acceptance criterion's text.
// Returns:
//   string[]: backticked tokens that look like repo paths (contain `/` or end
//   in a short lowercase extension; no whitespace, `<`, `>`, `*`, `{`, `}`,
//   no leading `-`, `~` or `$`; not a URL), in order of appearance.
function pathTokens(criterion) {
    const tokens = [];
    for (const m of String(criterion).matchAll(BACKTICKED)) {
        const t = m[1];
        if (EXCLUDED_CHARS.test(t) || EXCLUDED_START.test(t) || URL_PREFIX.test(t)) continue;
        if (t.includes('/') || HAS_EXTENSION.test(t)) tokens.push(t);
    }
    return tokens;
}

// Args:
//   root: string, the repository toplevel.
// Returns:
//   Set<string>: every path tracked in HEAD. Throws Error on a git read error.
function trackedInHead(root) {
    const r = gitRead(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { cwd: root });
    if (r.out === null) throw new Error('git ls-tree HEAD failed: ' + r.error);
    return new Set(splitNul(r.out));
}

// Args:
//   root: string, the repository toplevel.
//   criteria: string[], the criteria texts; criterion n is criteria[n - 1].
// Returns:
//   { findings: { criterion: number, kind: string, detail: string }[] }:
//   `missing-path` (detail is the token) for a backticked path neither tracked
//   in HEAD nor on disk (a token without `/` counts as tracked when any
//   tracked path has that basename), once per distinct token per criterion,
//   `needs-live` (detail is the matched word) for a
//   criterion that mentions a deploy, upload or live system (s3:// or an S3 bucket,
//   a liveness or readiness probe, pods near a cluster word; a bare `S3` step id
//   or `probe the parser` does not match). Throws Error when
//   git cannot be read, so a caller fails closed.
function preflight({ root, criteria }) {
    const tracked = trackedInHead(root);
    const basenames = new Set(Array.from(tracked, p => path.posix.basename(p)));
    const findings = [];
    criteria.forEach((text, i) => {
        const n = i + 1;
        for (const token of new Set(pathTokens(text))) {
            const bare = token.replace(/\/+$/, '');
            const inHead = bare.includes('/')
                ? tracked.has(bare) || Array.from(tracked).some(p => p.startsWith(bare + '/'))
                : basenames.has(bare);
            if (!inHead && !fs.existsSync(path.join(root, bare))) {
                findings.push({ criterion: n, kind: KIND_MISSING_PATH, detail: token });
            }
        }
        const live = NEEDS_LIVE_PATTERN.exec(text);
        if (live) findings.push({ criterion: n, kind: KIND_NEEDS_LIVE, detail: live[0] });
    });
    return { findings };
}

// Args:
//   content: string, the feature record.
//   numbers: number[], criterion positions (1-based, in Acceptance order).
//   reason: string, why they are deferred.
// Returns:
//   string: the record with those criteria removed from `## Acceptance` (other
//   lines untouched) and added under `## Deferred` as
//   `- <text> (deferred: <reason>)`, in criterion order. Throws Error for an
//   empty reason, no numbers, or a number that is not an integer in range.
function deferCriteria(content, numbers, reason) {
    const why = String(reason).replace(/\s+/g, ' ').trim();
    if (!why) throw new Error('a reason is required');
    if (!Array.isArray(numbers) || numbers.length === 0) throw new Error('no criterion numbers given');
    const bounds = sectionBounds(content, ACCEPTANCE_HEADING);
    if (!bounds) throw new Error('no ' + ACCEPTANCE_HEADING + ' section');
    const lines = content.slice(bounds.start, bounds.end).split('\n');
    const total = lines.filter(l => CRITERION_LINE.test(l.trim())).length;
    for (const n of numbers) {
        if (!Number.isInteger(n) || n < 1 || n > total) throw new Error('criterion ' + n + ' is not in 1..' + total);
    }
    const wanted = new Set(numbers);
    const kept = [];
    const moved = [];
    let seen = 0;
    for (const line of lines) {
        const m = CRITERION_LINE.exec(line.trim());
        if (m && wanted.has(++seen)) moved.push('- ' + m[1].trim() + ' (deferred: ' + why + ')');
        else kept.push(line);
    }
    const hasNext = bounds.end < content.length;
    const acceptance = kept.join('\n').replace(/\s+$/, '') + '\n\n';
    const updated = content.slice(0, bounds.start) + acceptance + content.slice(bounds.end);
    const items = moved.join('\n') + '\n';

    const deferred = sectionBounds(updated, DEFERRED_HEADING);
    if (deferred) {
        const body = updated.slice(deferred.start, deferred.end).replace(/\s+$/, '');
        const more = deferred.end < updated.length;
        return updated.slice(0, deferred.start) + body + '\n' + items + (more ? '\n' : '') + updated.slice(deferred.end);
    }
    const at = bounds.start + acceptance.length;
    return updated.slice(0, at) + DEFERRED_HEADING + '\n\n' + items + (hasNext ? '\n' : '') + updated.slice(at);
}

// Args:
//   pattern: string, a gitignore-lite pattern: `*` within a segment, `**`
//     across segments, `?` one non-slash character, a trailing `/` for a
//     directory prefix, no `/` (other than a trailing one) for any depth.
//   file: string, a repo-relative path with `/` separators.
// Returns:
//   boolean: whether the pattern matches the path.
function matchesIgnore(pattern, file) {
    const dirOnly = pattern.endsWith('/');
    const body = pattern.replace(/\/+$/, '').replace(/^\//, '');
    const anchored = body.includes('/') || pattern.startsWith('/');
    let re = '';
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c === '*' && body[i + 1] === '*') {
            if (body[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
        } else if (c === '*') re += '[^/]*';
        else if (c === '?') re += '[^/]';
        else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    const head = anchored ? '^' : '^(?:.*/)?';
    return new RegExp(head + re + (dirOnly ? '/.*$' : '$')).test(file);
}

// Args:
//   root: string, the repository toplevel.
//   ignorePaths: string[], patterns from `verify.ignorePaths`.
// Returns:
//   string[] | null: the dirty paths (feature records excluded) after dropping
//   untracked entries that match a pattern. A modified, staged or deleted
//   tracked path is never dropped. null on a git read error.
function dirtyAfterIgnore(root, ignorePaths) {
    const entries = verification.dirtyEntries(root);
    if (entries === null) return null;
    const kept = entries.filter(e => !(e.status === STATUS_UNTRACKED && ignorePaths.some(p => matchesIgnore(p, e.path))));
    return Array.from(new Set(kept.map(e => e.path)));
}

module.exports = {
    KIND_MISSING_PATH,
    KIND_NEEDS_LIVE,
    NEEDS_LIVE_PATTERN,
    pathTokens,
    preflight,
    deferCriteria,
    matchesIgnore,
    dirtyAfterIgnore,
};
