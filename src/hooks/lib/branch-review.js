// Branch-review library: resolves the base ref, hashes the branch diff and judges
// a branch-review marker.
//
// The branch diff is `<base>...HEAD` (the changes since the merge base), with the
// feature records left out as the commit gate's hash does. A marker records that
// diff's hash; the marker is fresh while the hash still matches. The marker's own
// HEAD is for the detail line only: a commit that touches only `features/*.md`
// moves HEAD but not the hash, and must stay fresh.
//
// Every git read goes through git-read.js. A failed read yields null or the ERROR
// state, never an empty hash and never FRESH.
const crypto = require('crypto');
const fs = require('fs');
const { gitRead, splitNul, HASH_EXCLUDE_PATHSPECS } = require('./git-read');

const STATE = {
    FRESH: 'fresh',
    MISSING: 'missing',
    STALE: 'stale',
    EMPTY: 'empty',
    ERROR: 'error',
};

// The tag the recipe writes as the marker's fourth line. `<n>` is the round.
const RECIPE_TAG = 'code-reviewer-deep:round<n>';

const SOURCE_CONFIG = 'config';
const SOURCE_ORIGIN_HEAD = 'origin-head';
const MARKER_PASS = 'PASS';
const DETACHED_HEAD = 'HEAD';
const ORIGIN_HEAD_REF = 'refs/remotes/origin/HEAD';
const REMOTES_PREFIX = 'refs/remotes/';
const RANGE_SEPARATOR = '...HEAD';
const BASE_HINT = 'set `base` in the config entry, or run `git remote set-head origin -a`';
const HASH_DIFF_ARGS = ['diff', '--no-ext-diff', '--no-textconv', '--text'];
const SHORT_LEN = 12;
const MIXED_LABEL = 'mixed files';
const EXCLUDE_MAGIC = ':(top,exclude,glob)';

// Quotes one shell word in single quotes, the same escaping as `shellQuote` in
// pre-commit-review.js (which this module does not import).
// Args: s - any value. Returns: the single-quoted string.
function shellQuote(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

// Args: cwd - a directory in the repository. Returns: { name, detached, error }.
// `name` is the branch, or `HEAD` when detached; null on a read error.
function readBranch(cwd) {
    const r = gitRead(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd });
    if (r.out === null) return { name: null, detached: false, error: r.error };
    const name = r.out.trim();
    if (!name) return { name: null, detached: false, error: 'git printed no branch name' };
    return { name, detached: name === DETACHED_HEAD, error: null };
}

// Args: cwd - a directory in the repository; configBase - the configured base ref
// (a string) or anything else for "not configured".
// Returns: { ref, source, error }. `ref` is null with a one-line `error` when the
// base cannot be resolved to a commit.
function resolveBase(cwd, configBase) {
    let ref;
    let source;
    if (typeof configBase === 'string') {
        ref = configBase.trim();
        source = SOURCE_CONFIG;
    } else {
        const r = gitRead(['symbolic-ref', '--quiet', ORIGIN_HEAD_REF], { cwd });
        if (r.out === null || !r.out.trim().startsWith(REMOTES_PREFIX)) {
            return { ref: null, source: null, error: 'origin/HEAD is not set: ' + BASE_HINT };
        }
        ref = r.out.trim().slice(REMOTES_PREFIX.length);
        source = SOURCE_ORIGIN_HEAD;
    }
    if (!ref || ref.startsWith('-')) {
        return { ref: null, source, error: 'base ref is empty or starts with "-": ' + BASE_HINT };
    }
    const v = gitRead(['rev-parse', '--verify', '--quiet', ref + '^{commit}'], { cwd });
    if (v.out === null || !v.out.trim()) {
        return { ref: null, source, error: 'base ref "' + ref + '" is not a commit: ' + BASE_HINT };
    }
    return { ref, source, error: null };
}

// Args: p - an excludePaths entry. Returns: true when it is a non-empty string
// that does not start with "-" or ":" and holds no NUL or newline. The
// pathspec is built as `:(top,exclude,glob)<p>`, so a leading "-" is never an
// option; the check keeps a stray option or extra pathspec magic out of the config.
function isSafeExclude(p) {
    return typeof p === 'string' && p !== '' && !/^[-:]/.test(p) && !/[\0\n]/.test(p);
}

// Args: excludes - excludePaths entries (default none).
// Returns: the pathspec list every hash and numstat uses: HASH_EXCLUDE_PATHSPECS
// then one `:(top,exclude,glob)<p>` per safe entry. Unsafe entries are dropped.
// Every caller builds its pathspecs here so they all hash the same bytes.
function hashPathspecs(excludes = []) {
    return [...HASH_EXCLUDE_PATHSPECS, ...excludes.filter(isSafeExclude).map(p => EXCLUDE_MAGIC + p)];
}

// Args: cwd; base - a resolved base ref; excludes - excludePaths entries.
// Returns: [{ path, added, removed }] for the branch diff, or null on a read
// error. A binary row (`-`) counts 0 lines.
function numstat(cwd, base, excludes = []) {
    const r = gitRead(
        ['diff', '--numstat', '-z', '--no-renames', base + RANGE_SEPARATOR, '--', ...hashPathspecs(excludes)],
        { cwd });
    if (r.out === null) return null;
    const entries = [];
    for (const rec of splitNul(r.out)) {
        const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(rec);
        if (!m) return null;
        entries.push({
            path: m[3],
            added: m[1] === '-' ? 0 : Number(m[1]),
            removed: m[2] === '-' ? 0 : Number(m[2]),
        });
    }
    return entries;
}

// Args: entries - numstat rows { path, added, removed }, in path order;
// maxPassLines - the most changed lines one pass should hold;
// maxPassFiles - the most files one pass should hold.
// Returns: [{ files, lines }]. Consecutive files fill a group until the next
// file would pass either limit; a file over the line limit is its own group.
function packGroups(entries, maxPassLines, maxPassFiles) {
    const groups = [];
    let cur = null;
    for (const e of entries) {
        const n = e.added + e.removed;
        const full = cur !== null && cur.files.length > 0 &&
            (cur.lines + n > maxPassLines || cur.files.length >= maxPassFiles);
        if (cur === null || full) {
            cur = { files: [], lines: 0 };
            groups.push(cur);
        }
        cur.files.push(e.path);
        cur.lines += n;
    }
    return groups;
}

// Args: groups - [{ files, lines }]. Returns: [{ label, files, lines }].
// `label` is the top-level dir all the group's files share, with " (part n/m)"
// when that dir fills several groups, else MIXED_LABEL (also for a root file).
function labelGroups(groups) {
    const dirOf = p => {
        const i = p.indexOf('/');
        return i < 0 ? null : p.slice(0, i);
    };
    const dirs = groups.map(g => {
        const set = new Set(g.files.map(dirOf));
        return set.size === 1 ? [...set][0] : null;
    });
    const perDir = new Map();
    for (const d of dirs) perDir.set(d, (perDir.get(d) || 0) + 1);
    const seen = new Map();
    return groups.map((g, i) => {
        const dir = dirs[i];
        let label = MIXED_LABEL;
        if (dir !== null) {
            const m = perDir.get(dir);
            const k = (seen.get(dir) || 0) + 1;
            seen.set(dir, k);
            label = m > 1 ? dir + ' (part ' + k + '/' + m + ')' : dir;
        }
        return { label, files: g.files, lines: g.lines };
    });
}

// Args: entries - numstat rows { path, added, removed }, in path order;
// maxPassLines - the most changed lines one pass should hold;
// maxPassFiles - the most files one pass should hold (default no limit).
// Returns: [{ label, files, lines }], see packGroups and labelGroups. `files` is
// the array of paths, `lines` is added plus removed.
function groupByLines(entries, maxPassLines, maxPassFiles = Infinity) {
    return labelGroups(packGroups(entries, maxPassLines, maxPassFiles));
}

// Args: cwd; base - a resolved base ref; excludes - excludePaths entries.
// Returns: the SHA-1 of the branch diff as a git blob hash, or null on a read
// error. Equal to the shell pipeline in markerRecipe in a SHA-1 repository; in a
// SHA-256 repository the two differ and no marker matches (fails closed).
function diffHash(cwd, base, excludes = []) {
    const r = gitRead(
        [...HASH_DIFF_ARGS, base + RANGE_SEPARATOR, '--', ...hashPathspecs(excludes)],
        { cwd, raw: true });
    if (r.out === null) return null;
    const buf = Buffer.isBuffer(r.out) ? r.out : Buffer.from(r.out);
    return crypto.createHash('sha1')
        .update('blob ' + buf.length + '\0')
        .update(buf)
        .digest('hex');
}

// Args: { toplevel, markerPath, base, tag } - strings; excludes - excludePaths entries.
// Returns: one shell line that recomputes HEAD and the diff hash at write time and
// writes `PASS\n<head>\n<hash>\n<tag>` to markerPath. Every value is single-quoted.
function markerRecipe({ toplevel, markerPath, base, tag, excludes = [] }) {
    const top = shellQuote(toplevel);
    const specs = hashPathspecs(excludes).map(shellQuote).join(' ');
    const head = '"$(git -C ' + top + ' rev-parse HEAD)"';
    const hash = '"$(git -C ' + top + ' ' + HASH_DIFF_ARGS.join(' ') + ' ' +
        shellQuote(base + RANGE_SEPARATOR) + ' -- ' + specs +
        ' | git -C ' + top + ' hash-object --stdin)"';
    return "printf 'PASS\\n%s\\n%s\\n%s' " + head + ' ' + hash + ' ' + shellQuote(tag) +
        ' > ' + shellQuote(markerPath);
}

// Args: file - the marker path. Returns: { head, diff, tag }, or null when the
// file is missing, unreadable, its first line is not PASS, or line 2 or 3 is empty.
// The tag may be empty.
function readMarker(file) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf-8');
    } catch (e) {
        return null;
    }
    const lines = text.split('\n');
    if (lines[0] !== MARKER_PASS || !lines[1] || !lines[2]) return null;
    return { head: lines[1], diff: lines[2], tag: lines[3] || '' };
}

// Args: { cwd, base, markerFile, excludes }. Returns: { state, detail } with state one of
// STATE. Order: numstat unreadable is ERROR; no rows is EMPTY; no marker is
// MISSING; hash unreadable is ERROR; a differing hash is STALE; else FRESH.
function checkFresh({ cwd, base, markerFile, excludes = [] }) {
    const rows = numstat(cwd, base, excludes);
    if (rows === null) return { state: STATE.ERROR, detail: 'could not read the diff against ' + base };
    if (rows.length === 0) return { state: STATE.EMPTY, detail: 'no changes ahead of ' + base };
    const marker = markerFile ? readMarker(markerFile) : null;
    if (!marker) return { state: STATE.MISSING, detail: 'no branch review marker' };
    const hash = diffHash(cwd, base, excludes);
    if (hash === null) return { state: STATE.ERROR, detail: 'could not hash the diff against ' + base };
    const at = ' (reviewed at ' + marker.head.slice(0, SHORT_LEN) + ')';
    if (hash !== marker.diff) return { state: STATE.STALE, detail: 'the branch diff changed since the review' + at };
    return { state: STATE.FRESH, detail: 'the branch diff matches the review' + at };
}

module.exports = {
    STATE,
    RECIPE_TAG,
    readBranch,
    resolveBase,
    isSafeExclude,
    hashPathspecs,
    numstat,
    groupByLines,
    diffHash,
    markerRecipe,
    readMarker,
    checkFresh,
};
