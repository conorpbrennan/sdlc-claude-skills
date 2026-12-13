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

// Number of files two sets share.
// Args: a, b (Set of strings).
// Returns: integer count.
function sharedCount(a, b) {
    let n = 0;
    for (const f of a) if (b.has(f)) n += 1;
    return n;
}

// Finds change commits that a later fix commit followed on the same files.
//
// Args:
//   commits: [{ sha, ts (epoch s), subject, files: string[] }] in any order.
//   opts: { now (epoch s), windowDays, lookbackDays, minSharedFiles,
//           fixPattern (string, compiled case-insensitive),
//           hotFilePercent (number, 1 to 100) }.
// Returns:
//   { changeCommits: change commits in the lookback and at least windowDays old,
//     escaped: how many of those a fix followed,
//     rate: escaped / changeCommits, or null when changeCommits is 0,
//     fixCommits: fix commits in the lookback,
//     unattributedFixes: fix commits in the lookback linked to no earlier change commit,
//     hotFiles: [{ file, percent }] files left out of the comparison as hot, see findHotFiles,
//     topFiles: [{ file, fixes }] the 10 files touched by most fix commits, ties by name,
//     escapedCommits: [{ sha, subject, fixShas }] }.
function analyze(commits, opts) {
    const { now, windowDays, lookbackDays, minSharedFiles, fixPattern, hotFilePercent } = opts;
    const pattern = new RegExp(fixPattern, REGEX_FLAGS);
    const windowSec = windowDays * SECONDS_PER_DAY;
    const lookbackStart = now - lookbackDays * SECONDS_PER_DAY;
    const sorted = [...commits].sort((x, y) => x.ts - y.ts);
    const fixes = sorted.filter(k => pattern.test(k.subject));
    const changes = sorted.filter(k => !pattern.test(k.subject));
    const hotFiles = findHotFiles(sorted, hotFilePercent);
    const hot = new Set(hotFiles.map(h => h.file));
    const fileSets = new Map(sorted.map(k => [k.sha, countedFiles(k, hot)]));
    const links = (change, fix) => fix.ts > change.ts && fix.ts - change.ts <= windowSec
        && sharedCount(fileSets.get(change.sha), fileSets.get(fix.sha)) >= minSharedFiles;

    const counted = changes.filter(k => k.ts >= lookbackStart && now - k.ts >= windowSec);
    const escapedCommits = [];
    for (const change of counted) {
        const fixShas = fixes.filter(f => links(change, f)).map(f => f.sha);
        if (fixShas.length) escapedCommits.push({ sha: change.sha, subject: change.subject, fixShas });
    }

    const recentFixes = fixes.filter(f => f.ts >= lookbackStart);
    const unattributed = recentFixes.filter(f => !changes.some(ch => links(ch, f)));

    const perFile = new Map();
    for (const f of recentFixes) {
        for (const file of fileSets.get(f.sha)) perFile.set(file, (perFile.get(file) || 0) + 1);
    }
    const topFiles = [...perFile.entries()]
        .map(([file, n]) => ({ file, fixes: n }))
        .sort((x, y) => y.fixes - x.fixes || (x.file < y.file ? -1 : x.file > y.file ? 1 : 0))
        .slice(0, TOP_FILES_LIMIT);

    return {
        changeCommits: counted.length,
        escaped: escapedCommits.length,
        rate: counted.length ? escapedCommits.length / counted.length : null,
        fixCommits: recentFixes.length,
        unattributedFixes: unattributed.length,
        hotFiles,
        topFiles,
        escapedCommits,
    };
}

module.exports = { analyze, isIgnoredFile };
