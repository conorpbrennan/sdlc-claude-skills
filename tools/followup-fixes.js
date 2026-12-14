#!/usr/bin/env node
// Followup-fix report: how often a commit was followed by a fix commit on the
// same files inside a window (a fix is linked to the last commit that touched each file). It measures how often the gates (tests, review,
// Sonar) missed something. Heuristic: fix commits are found by subject pattern.
//
//   node tools/followup-fixes.js [--repo <path>] [--json] [--now <epoch>]
//                                [--window-days <n>] [--lookback-days <n>]
//                                [--hot-file-percent <n>] [--rev <ref>]
//
// Exit 0 on success, 2 for a usage error or bad flag value, 1 when git fails
// or the path is not a repo.
'use strict';

const { execFileSync } = require('child_process');
const { analyze, classify, summarisePrs } = require('./lib/followup-fixes.js');
const { resolveFollowupFixes, FOLLOWUP_FIXES_KEYS } = require('../src/hooks/lib/review-config.js');

const GIT = 'git';
const EXIT_OK = 0;
const EXIT_GIT = 1;
const EXIT_USAGE = 2;
const SECONDS_PER_DAY = 86400;
const MS_PER_SECOND = 1000;
const RECORD_SEP = '\x1e';
const FIELD_SEP = '\x1f';
const LOG_FORMAT = `--format=%x1e%H%x1f%ct%x1f%s`;
const MERGE_FORMAT = '--format=%H%x1f%ct%x1f%P%x1f%s';
const DEFAULT_REV = 'HEAD';
const END_OF_OPTIONS = '--end-of-options';
const COMMIT_SUFFIX = '^{commit}';
const TWO_PARENTS = 2;
const FIRST_PARENT_SUFFIX = '^1';
const SECOND_PARENT_SUFFIX = '^2';
const RANGE_SEP = '..';
const PARENT_SEP = ' ';
const LINE_SEP = '\n';
const SHA_SHORT = 7;
const MAX_GIT_OUTPUT = 512 * 1024 * 1024;
const FLAG_REPO = '--repo';
const FLAG_JSON = '--json';
const FLAG_NOW = '--now';
const FLAG_WINDOW = '--window-days';
const FLAG_LOOKBACK = '--lookback-days';
const FLAG_HOT = '--hot-file-percent';
const FLAG_REV = '--rev';
const KEY_WINDOW = 'windowDays';
const KEY_LOOKBACK = 'lookbackDays';
const KEY_HOT = 'hotFilePercent';
const HOT_MAX = 100;
const VALUE_FLAGS = [FLAG_REPO, FLAG_NOW, FLAG_WINDOW, FLAG_LOOKBACK, FLAG_HOT, FLAG_REV];
const OPTION_PREFIX = '-';
const CAVEAT = 'Heuristic: fix commits are found by subject pattern. An escape links a fix to the last commit that touched each of its files; gate fixes (fixExcludePattern) are excluded from the first rate; tune fixPattern, fixExcludePattern, windowDays, minSharedFiles and hotFilePercent with /sdlc:followup-fixes set.';
const PERCENT = 100;
const NONE = '(none)';

// A bad invocation or value; the CLI prints its message and exits 2.
class UsageError extends Error {}

// Parses the command line.
// Args: argv (string[], without node and script).
// Returns: { repo, json, now, windowDays, lookbackDays, hotFilePercent, rev }: each null/false when
//   not given, except rev, which defaults to DEFAULT_REV; the numeric ones are integers.
//   Throws UsageError on a bad flag, or a rev that starts with a dash.
function parseArgs(argv) {
    const out = { repo: null, json: false, now: null, windowDays: null, lookbackDays: null, hotFilePercent: null, rev: DEFAULT_REV };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        if (flag === FLAG_JSON) { out.json = true; continue; }
        if (!VALUE_FLAGS.includes(flag)) throw new UsageError(`unknown argument ${flag}`);
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value`);
        if (flag === FLAG_REPO) { out.repo = value; continue; }
        if (flag === FLAG_REV) {
            if (value.startsWith(OPTION_PREFIX)) throw new UsageError(`${flag} must be a ref, not an option`);
            out.rev = value;
            continue;
        }
        const n = Number(value);
        const minimum = flag === FLAG_NOW ? 0 : 1;
        if (!Number.isInteger(n) || n < minimum) throw new UsageError(`${flag} must be a whole number of ${minimum} or more`);
        if (flag === FLAG_HOT && n > HOT_MAX) throw new UsageError(`${flag} must be a whole number from 1 to ${HOT_MAX}`);
        if (flag === FLAG_NOW) out.now = n;
        else if (flag === FLAG_WINDOW) out.windowDays = n;
        else if (flag === FLAG_HOT) out.hotFilePercent = n;
        else out.lookbackDays = n;
    }
    return out;
}

// Parses `git log --name-only` output in LOG_FORMAT into commits.
// Args: raw (string, git stdout).
// Returns: [{ sha, ts (epoch s), subject, files: string[] }].
function parseLog(raw) {
    const commits = [];
    for (const record of raw.split(RECORD_SEP)) {
        if (!record.trim()) continue;
        const lines = record.split('\n');
        const [sha, ts, ...subjectParts] = lines[0].split(FIELD_SEP);
        const files = lines.slice(1).filter(l => l.trim() !== '');
        commits.push({ sha, ts: Number(ts), subject: subjectParts.join(FIELD_SEP), files });
    }
    return commits;
}

// Runs git with an argument array (never a shell string).
// Args: args (string[]).
// Returns: stdout (string). Throws when git exits non-zero.
function git(args) {
    return execFileSync(GIT, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_GIT_OUTPUT });
}

// Checks that a ref names a commit in the repo.
// Args: repoRoot (string), rev (string, already checked not to start with a dash).
// Returns: undefined. Throws Error naming the ref when it is not a commit.
function verifyRev(repoRoot, rev) {
    try {
        git(['-C', repoRoot, 'rev-parse', '--verify', '--quiet', END_OF_OPTIONS, `${rev}${COMMIT_SUFFIX}`]);
    } catch (e) {
        throw new Error(`unknown ref ${rev}`);
    }
}

// Reads the merge commits on the first-parent line of a ref since a date, with the
// commits each one brought in (the PR). Merges without two parents are skipped.
// Args: repoRoot (string), rev (string), since (string, ISO date).
// Returns: [{ sha, ts (epoch s), subject, commitShas: string[] }].
function readPrs(repoRoot, rev, since) {
    const raw = git(['-C', repoRoot, 'log', '--first-parent', '--merges', `--since=${since}`, MERGE_FORMAT, END_OF_OPTIONS, rev]);
    const prs = [];
    for (const line of raw.split(LINE_SEP)) {
        if (!line) continue;
        const [sha, ts, parents, ...subjectParts] = line.split(FIELD_SEP);
        if (parents.split(PARENT_SEP).length !== TWO_PARENTS) continue;
        const range = `${sha}${FIRST_PARENT_SUFFIX}${RANGE_SEP}${sha}${SECOND_PARENT_SUFFIX}`;
        const commitShas = git(['-C', repoRoot, 'rev-list', '--no-merges', range]).split(LINE_SEP).filter(Boolean);
        prs.push({ sha, ts: Number(ts), subject: subjectParts.join(FIELD_SEP), commitShas });
    }
    return prs;
}

// Formats the PR block.
// Args: prs (object from summarisePrs).
// Returns: [string] lines.
function formatPrs(prs) {
    if (!prs.merged) return ['PRs merged: 0 (no merge commits on the first-parent line; squash merges are not grouped)'];
    return [
        `PRs merged: ${prs.merged}`,
        `with a gate fix (Sonar, Gitar, review): ${prs.withGateFix}`,
        `with a fix before merge: ${prs.withFix}`,
        `gate fixes per such PR: ${prs.gateFixesPerPr === null ? 'n/a' : prs.gateFixesPerPr.toFixed(1)}`,
    ];
}

// Formats the report as plain text.
// Args: result (object from analyze plus rev and prs), config (resolved config), sources (key -> origin).
// Returns: string, with a trailing newline.
function formatText(result, config, sources) {
    const lines = ['Config:'];
    for (const key of FOLLOWUP_FIXES_KEYS) lines.push(`  ${key}: ${config[key]} (${sources[key]})`);
    const asPercent = rate => (rate === null ? 'n/a' : `${(rate * PERCENT).toFixed(1)}%`);
    lines.push(`rev: ${result.rev}`);
    lines.push('',
        `change commits: ${result.changeCommits}`,
        `escaped: ${result.escaped}`,
        `rate: ${asPercent(result.rate)} (gate fixes excluded)`,
        `escaped with gate fixes: ${result.escapedWithGateFixes}`,
        `rate with gate fixes: ${asPercent(result.rateWithGateFixes)}`,
        `fix commits: ${result.fixCommits}`,
        `gate fixes: ${result.gateFixCommits}`,
        `non-code fixes: ${result.nonCodeFixCommits}`,
        `unattributed fixes: ${result.unattributedFixes}`,
        '', ...formatPrs(result.prs),
        '', 'Top files touched by fix commits:');
    if (!result.topFiles.length) lines.push(`  ${NONE}`);
    for (const t of result.topFiles) lines.push(`  ${t.fixes}  ${t.file}`);
    const hotList = result.hotFiles.map(h => `${h.file} (${h.percent}%)`).join(', ') || NONE;
    lines.push('', `Ignored as hot files (in more than ${config[KEY_HOT]}% of commits): ${hotList}`);
    lines.push('', 'Escaped commits:');
    if (!result.escapedCommits.length) lines.push(`  ${NONE}`);
    for (const e of result.escapedCommits) {
        lines.push(`  ${e.sha.slice(0, SHA_SHORT)}  ${e.subject}  <- ${e.fixShas.map(s => s.slice(0, SHA_SHORT)).join(', ')}`);
    }
    lines.push('', CAVEAT);
    return lines.join('\n') + '\n';
}

// Entry point.
// Args: argv (string[]).
// Returns: process exit code (number).
function main(argv) {
    let args;
    try { args = parseArgs(argv); } catch (e) {
        process.stderr.write(`followup-fixes: ${e.message}\n`);
        return EXIT_USAGE;
    }
    let repoRoot;
    let raw;
    let prs;
    let settings;
    try {
        repoRoot = git(['-C', args.repo || process.cwd(), 'rev-parse', '--show-toplevel']).trim();
        settings = resolveFollowupFixes({ repoRoot });
        const config = { ...settings };
        if (args.windowDays !== null) { config[KEY_WINDOW] = args.windowDays; settings.sources[KEY_WINDOW] = 'flag'; }
        if (args.lookbackDays !== null) { config[KEY_LOOKBACK] = args.lookbackDays; settings.sources[KEY_LOOKBACK] = 'flag'; }
        if (args.hotFilePercent !== null) { config[KEY_HOT] = args.hotFilePercent; settings.sources[KEY_HOT] = 'flag'; }
        settings = config;
        const now = args.now !== null ? args.now : Math.floor(Date.now() / MS_PER_SECOND);
        const sinceSec = now - (config[KEY_LOOKBACK] + config[KEY_WINDOW]) * SECONDS_PER_DAY;
        const since = new Date(sinceSec * MS_PER_SECOND).toISOString();
        verifyRev(repoRoot, args.rev);
        raw = git(['-C', repoRoot, 'log', '--no-merges', `--since=${since}`, '--name-only', LOG_FORMAT, END_OF_OPTIONS, args.rev]);
        prs = readPrs(repoRoot, args.rev, since);
        args.now = now;
    } catch (e) {
        const msg = String(e.stderr || e.message).trim().split('\n')[0];
        process.stderr.write(`followup-fixes: git failed: ${msg}\n`);
        return EXIT_GIT;
    }
    for (const w of settings.warnings) process.stderr.write(`warning: ${w}\n`);
    const config = {};
    for (const key of FOLLOWUP_FIXES_KEYS) config[key] = settings[key];
    const commits = parseLog(raw);
    const opts = { now: args.now, ...config };
    const prSummary = summarisePrs({ prs, commitClass: classify(commits, opts) });
    const result = { ...analyze(commits, opts), rev: args.rev, prs: prSummary };
    if (args.json) process.stdout.write(JSON.stringify({ ...result, config, sources: settings.sources }, null, 2) + '\n');
    else process.stdout.write(formatText(result, config, settings.sources));
    return EXIT_OK;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseArgs, parseLog, formatText };
