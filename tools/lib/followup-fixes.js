// Pure analysis for tools/followup-fixes.js: which change commits were followed
// by a fix commit on the same files inside a window. No git, no fs.
'use strict';

const SECONDS_PER_DAY = 86400;
const REGEX_FLAGS = 'i';
const TOP_FILES_LIMIT = 10;
const IGNORED_DIR_PREFIX = 'features/';
const IGNORED_SUFFIX = '.md';
const PERCENT = 100;
const PERCENT_DECIMALS = 10;
// Below this many commits a per-file percentage is noise, so no file is hot.
const MIN_COMMITS_FOR_HOT = 20;

// True when a path is a feature record or a doc. Those change on nearly every
// commit and would link unrelated commits, so they never count as overlap.
// Args: file (string, repo-relative path).
// Returns: boolean.
function isIgnoredFile(file) {
    return file.startsWith(IGNORED_DIR_PREFIX) || file.endsWith(IGNORED_SUFFIX);
}

// The non-ignored, non-hot files of a commit.
// Args: commit ({ files: string[] }), hot (Set of hot file paths).
// Returns: Set of path strings.
function countedFiles(commit, hot) {
    return new Set(commit.files.filter(f => !isIgnoredFile(f) && !hot.has(f)));
}

// Finds files that almost every commit touches (version files, lockfiles). They
// say nothing about which change a fix repairs.
// Args: commits ([{ files: string[] }]), hotFilePercent (number, 1 to 100).
// Returns: [{ file, percent }] for files in MORE than hotFilePercent percent of
//   the commits, percent rounded to one decimal, highest first, ties by name.
//   Empty when there are fewer than MIN_COMMITS_FOR_HOT commits.
function findHotFiles(commits, hotFilePercent) {
    if (commits.length < MIN_COMMITS_FOR_HOT) return [];
    const perFile = new Map();
    for (const k of commits) {
        for (const file of new Set(k.files)) {
            if (!isIgnoredFile(file)) perFile.set(file, (perFile.get(file) || 0) + 1);
        }
    }
    return [...perFile.entries()]
        .filter(([, n]) => n * PERCENT > hotFilePercent * commits.length)
        .map(([file, n]) => ({ file, percent: Math.round(n * PERCENT * PERCENT_DECIMALS / commits.length) / PERCENT_DECIMALS }))
        .sort((x, y) => y.percent - x.percent || (x.file < y.file ? -1 : x.file > y.file ? 1 : 0));
}

// Index of the first commit in a ts-sorted list whose ts is not below `ts`.
// Args: list ([{ ts }] ascending by ts), ts (epoch s).
// Returns: integer in 0..list.length; the commit before it is the latest strictly earlier one.
function lowerBound(list, ts) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].ts < ts) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

// Maps each counted file to the change commits that touched it, oldest first.
// Args: changes ([{ sha, ts }] ascending by ts), fileSets (Map sha -> Set of files).
// Returns: Map file -> [change commit].
function indexByFile(changes, fileSets) {
    const byFile = new Map();
    for (const ch of changes) {
        for (const file of fileSets.get(ch.sha)) {
            if (!byFile.has(file)) byFile.set(file, []);
            byFile.get(file).push(ch);
        }
    }
    return byFile;
}

// Change commits a fix is linked to. For each counted file of the fix the only
// candidate is the latest earlier change that touched it, and only inside the window.
// A change is linked when it is that candidate for at least minSharedFiles files.
// Args: fix ({ sha, ts }), fileSets (Map sha -> Set), byFile (from indexByFile),
//   windowSec (number), minSharedFiles (number).
// Returns: [sha] of the linked change commits.
function linkedChanges(fix, fileSets, byFile, windowSec, minSharedFiles) {
    const tally = new Map();
    for (const file of fileSets.get(fix.sha)) {
        const list = byFile.get(file) || [];
        const at = lowerBound(list, fix.ts);
        if (!at) continue;
        const last = list[at - 1];
        if (fix.ts - last.ts > windowSec) continue;
        tally.set(last.sha, (tally.get(last.sha) || 0) + 1);
    }
    return [...tally].filter(([, n]) => n >= minSharedFiles).map(([sha]) => sha);
}

// Finds change commits that a later fix commit repaired, linking a fix to the
// last commit that touched each of its files.
//
// Args:
//   commits: [{ sha, ts (epoch s), subject, files: string[] }] in any order.
//   opts: { now (epoch s), windowDays, lookbackDays, minSharedFiles,
//           fixPattern (string, compiled case-insensitive),
//           fixExcludePattern (string, case-insensitive; a code fix whose subject
//             matches is a gate fix; empty or missing excludes nothing),
//           hotFilePercent (number, 1 to 100) }.
// Returns:
//   { changeCommits: change commits in the lookback and at least windowDays old,
//     escaped: how many of those a non-gate code fix followed,
//     rate: escaped / changeCommits, or null when changeCommits is 0,
//     escapedWithGateFixes: the same count when gate fixes are included,
//     rateWithGateFixes: escapedWithGateFixes / changeCommits, or null,
//     fixCommits: non-gate code fixes in the lookback,
//     gateFixCommits: gate fixes in the lookback,
//     nonCodeFixCommits: fix-pattern commits in the lookback with no counted file (not fixes),
//     unattributedFixes: non-gate code fixes in the lookback linked to no earlier change commit,
//     hotFiles: [{ file, percent }] files left out of the comparison as hot, see findHotFiles,
//     topFiles: [{ file, fixes }] the 10 files touched by most non-gate code fixes, ties by name,
//     escapedCommits: [{ sha, subject, fixShas }] the commits behind `escaped` }.
function analyze(commits, opts) {
    const { now, windowDays, lookbackDays, minSharedFiles, fixPattern, fixExcludePattern, hotFilePercent } = opts;
    const pattern = new RegExp(fixPattern, REGEX_FLAGS);
    const exclude = fixExcludePattern ? new RegExp(fixExcludePattern, REGEX_FLAGS) : null;
    const windowSec = windowDays * SECONDS_PER_DAY;
    const lookbackStart = now - lookbackDays * SECONDS_PER_DAY;
    const sorted = [...commits].sort((x, y) => x.ts - y.ts);
    const fixPatternHits = sorted.filter(k => pattern.test(k.subject));
    const changes = sorted.filter(k => !pattern.test(k.subject));
    const hotFiles = findHotFiles(sorted, hotFilePercent);
    const hot = new Set(hotFiles.map(h => h.file));
    const fileSets = new Map(sorted.map(k => [k.sha, countedFiles(k, hot)]));
    const byFile = indexByFile(changes, fileSets);

    const codeFixes = fixPatternHits.filter(k => fileSets.get(k.sha).size > 0);
    const isGate = k => exclude !== null && exclude.test(k.subject);
    const counted = changes.filter(k => k.ts >= lookbackStart && now - k.ts >= windowSec);
    const countedShas = new Set(counted.map(k => k.sha));
    const links = new Map(codeFixes.map(f => [f.sha, linkedChanges(f, fileSets, byFile, windowSec, minSharedFiles)]));

    // Change sha -> fix shas, over the given fixes in time order; only counted changes.
    const escapesOf = fixes => {
        const out = new Map();
        for (const f of fixes) {
            for (const sha of links.get(f.sha)) {
                if (!countedShas.has(sha)) continue;
                if (!out.has(sha)) out.set(sha, []);
                out.get(sha).push(f.sha);
            }
        }
        return out;
    };
    const plainFixes = codeFixes.filter(k => !isGate(k));
    const escapes = escapesOf(plainFixes);
    const escapedCommits = counted.filter(k => escapes.has(k.sha)).map(k => ({ sha: k.sha, subject: k.subject, fixShas: escapes.get(k.sha) }));
    const escapedWithGateFixes = escapesOf(codeFixes).size;

    const recentPlain = plainFixes.filter(f => f.ts >= lookbackStart);
    const unattributed = recentPlain.filter(f => !links.get(f.sha).length);
    const perFile = new Map();
    for (const f of recentPlain) {
        for (const file of fileSets.get(f.sha)) perFile.set(file, (perFile.get(file) || 0) + 1);
    }
    const topFiles = [...perFile.entries()]
        .map(([file, n]) => ({ file, fixes: n }))
        .sort((x, y) => y.fixes - x.fixes || (x.file < y.file ? -1 : x.file > y.file ? 1 : 0))
        .slice(0, TOP_FILES_LIMIT);
    const share = n => (counted.length ? n / counted.length : null);

    return {
        changeCommits: counted.length,
        escaped: escapedCommits.length,
        rate: share(escapedCommits.length),
        escapedWithGateFixes,
        rateWithGateFixes: share(escapedWithGateFixes),
        fixCommits: recentPlain.length,
        gateFixCommits: codeFixes.filter(k => k.ts >= lookbackStart && isGate(k)).length,
        nonCodeFixCommits: fixPatternHits.filter(k => k.ts >= lookbackStart && !fileSets.get(k.sha).size).length,
        unattributedFixes: unattributed.length,
        hotFiles,
        topFiles,
        escapedCommits,
    };
}

module.exports = { analyze, isIgnoredFile };
