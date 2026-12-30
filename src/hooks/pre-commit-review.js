// PreToolUse hook: block `git commit` when staged code has not passed review.
//
// Checks, in the order they run. Each names what it looks at; the timing
// log's `via` field carries the same names.
//   command shape      -> block when the command stages, changes directory,
//                         or commits from somewhere other than the index
//                         (lib/commit-command.js). No lock, no marker.
//   repository         -> approve when the cwd is genuinely not a repo;
//                         block when git could not tell (bad GIT_DIR, git
//                         missing). No lock, no marker.
//   staged code        -> approve when no code file is staged; block when
//                         the index cannot be read.
//   marker             -> approve when a fresh PASS marker matches both the
//                         staged-diff hash and the coverage.xml hash: the
//                         review passed. Releases the lock. A fresh BLOCK
//                         marker for the same diff and coverage.xml repeats
//                         its reason for 30 s so an unchanged retry is not
//                         re-dispatched.
//   review in flight   -> block when a fresh lock is bound to this diff and
//                         no marker matched: a review was requested and has
//                         not passed. The lock never approves. A lock for a
//                         different diff is stale and removed.
//   tdd mandate        -> on by default everywhere: block impl edited before
//                         its test, or impl with no test in the diff and no
//                         test-only commit just before it. Order
//                         comes from the session transcript; when it cannot
//                         be known, a test must still be present. Runs before
//                         every fast path, and only a `continue` verdict lets
//                         one approve.
//   classifier         -> approve a diff whose every changed line is blank or
//                         a whole comment (or, opt-in, a few non-trivial lines
//                         confined to presentational paths); writes the marker.
//   tests-only         -> unless deferTestsOnlyReview (user file only) is false:
//                         approve a commit whose staged code is only test files
//                         that add test code. The review of the next commit is
//                         told to read it. Writes the marker.
//   coverage           -> Python repos with coverage.xml: approve when
//                         diff-cover and branch thresholds are met; block
//                         with a gap-patching message when they are not;
//                         wait for the parallel hygiene hook to refresh a
//                         stale coverage.xml first.
//   review required    -> block, write the lock, and tell Claude how to run
//                         the review and write the marker.
//
// Every `--amend` is gated like any other commit: it rewrites HEAD with
// whatever is staged, and staged code is what these checks exist to review.
// A hook that throws prints nothing, and PreToolUse reads no decision as
// "proceed". Every failure must be a block, including our own, so this
// is registered before any require: a truncated lib file from a partial
// install must block too, not exit silently. Only when run as the hook: a
// process that requires this file for its exports (the test suite) keeps its
// own crash handling, or a throw there would also exit 0.
if (require.main === module) process.on('uncaughtException', (e) => {
    const reason = 'Pre-commit hook pre-commit-review failed: ' + String((e && e.message) || e).split('\n')[0].slice(0, 200);
    try {
        // The lib/hook-output.js deny shape, inline: no require has run yet.
        const message = 'PRE_COMMIT_GATE: ' + reason +
            '. The hook itself crashed, so the commit cannot be checked. Report this; the ' +
            'hook source is in sdlc-claude-skills/src/hooks/pre-commit-review.js.';
        console.log(JSON.stringify({
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: message },
            decision: 'block',
            reason,
            systemMessage: message,
        }));
    } catch (_) { /* nothing more we can do */ }
    process.exit(0);
});

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const timingLog = require('./timing-log');
const tddOrder = require('./lib/tdd-order');
const commitCommand = require('./lib/commit-command');
const hookOutput = require('./lib/hook-output');
const gitRead = require('./lib/git-read');
const commitMessage = require('./lib/commit-message');
const { cmd, agent, skill } = require('./lib/plugin-names');
const reviewConfig = require('./lib/review-config');
const steps = require('./lib/steps');

const MARKER_MAX_AGE_MS = 10 * 60 * 1000;
const BLOCK_MARKER_MAX_AGE_MS = 30 * 1000;
const LOCK_MAX_AGE_MS = 5 * 60 * 1000;
const FAST_PASS_LOG_MAX_LINES = 1000;
// How long the coverage gate waits for the hygiene hook to refresh coverage.xml,
// unless COV_WAIT_TIMEOUT_MS overrides it. This hook's timeout in hooks/hooks.json
// must outlast it; src/test-plugin-layout.js checks the two against each other.
const COV_WAIT_DEFAULT_MS = 120 * 1000;
// The timing log's `detail` on a block: the cause in one line, short enough to group by.
const LOG_DETAIL_MAX_CHARS = 80;
// The timing log's `agent` when the hook did not fire inside a sub-agent.
const AGENT_MAIN = 'main';
// The gate name, and marker tag, of a tests-only commit approved with no review.
const VIA_TESTS_ONLY_DEFERRED = 'tests-only-deferred';
// The timing log's `detail` on a review-required block (markerStateForLog).
const MARKER_STATE = Object.freeze({
    NONE: 'no-marker',
    PASS_EXPIRED: 'pass-expired',
    PASS_NOT_ACCEPTED: 'pass-not-accepted',
    PASS_OTHER_DIFF: 'pass-other-diff',
    PASS_OTHER_COVERAGE: 'pass-other-coverage',
    BLOCK_SAME_DIFF: 'after-block-same-diff',
    BLOCK_OTHER_DIFF: 'after-block-other-diff',
    UNREADABLE: 'marker-unreadable',
});
// Ceiling for the code-only staged diff read. Node's execSync default is
// 1 MiB, which a fixture-heavy commit overflowed in Sep 2026; the read threw,
// was treated as an empty diff, and the commit was approved as trivial.
const DIFF_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

// One shared definition of what code is, in lib/source-files.js -- four hooks used
// to carry their own copy. That file also records the behaviour change that came
// with the consolidation: `.sh` and `.ps1` are new to these lists, so shell is
// reviewed for the first time.
const sourceFiles = require('./lib/source-files');
const addedTests = require('./lib/added-tests');
const {
    SOURCE_EXTENSIONS,
    EXCLUDE_PATTERNS,
    isSourcePath,
    classifierUnderstands,
    coverageMeasurable,
} = sourceFiles;

const classifier = require('./lib/diff-classifier');
const { classifyDiff, matchesAnyGlob } = classifier;

// ---------------------------------------------------------------------------
// I/O helpers (not exported)
// ---------------------------------------------------------------------------

function approve() {
    console.log(JSON.stringify({ decision: 'approve' }));
    process.exit(0);
}

// Args: reason - a block reason. Returns: it on one line, cut to LOG_DETAIL_MAX_CHARS.
function logDetail(reason) {
    return String(reason || '').replace(/\s+/g, ' ').trim().slice(0, LOG_DETAIL_MAX_CHARS);
}

// Names what the review marker held when a review was asked for, for the timing
// log. /sdlc:review-timing groups review-required blocks by it, which shows
// whether a review was asked for again because a PASS aged out, the diff or
// coverage.xml changed after it, or no review had run.
//
// Args:
//   markerBody: the marker file's text, or null when there is no file.
//   fresh: the marker is within MARKER_MAX_AGE_MS.
//   diffHash: the staged diff's hash, or null when it could not be read.
//   covHash: coverage.xml's hash, or 'none'.
// Returns:
//   one of the MARKER_STATE values.
function markerStateForLog(markerBody, fresh, diffHash, covHash) {
    if (markerBody === null) return MARKER_STATE.NONE;
    const parts = markerBody.split('\n');
    const sameDiff = !!diffHash && parts[1] === diffHash;
    if (parts[0] === 'PASS') {
        if (!sameDiff) return MARKER_STATE.PASS_OTHER_DIFF;
        if (parts[2] !== covHash) return MARKER_STATE.PASS_OTHER_COVERAGE;
        return fresh ? MARKER_STATE.PASS_NOT_ACCEPTED : MARKER_STATE.PASS_EXPIRED;
    }
    if (parts[0] === 'BLOCK') return sameDiff ? MARKER_STATE.BLOCK_SAME_DIFF : MARKER_STATE.BLOCK_OTHER_DIFF;
    return MARKER_STATE.UNREADABLE;
}

function isFileFresh(filePath, maxAge) {
    try { return (Date.now() - fs.statSync(filePath).mtimeMs) < maxAge; }
    catch (e) { return false; }
}

function readMarkerBody(filePath) {
    try { return fs.readFileSync(filePath, 'utf-8').trimEnd(); }
    catch (e) { return null; }
}


// Returns { files, error }. files is null when the index could not be read:
// an unreadable index is not an empty one, and Gate 3 must not approve on it.
function readStagedCodeFiles() {
    const r = gitRead.gitRead(['diff', '--cached', '--name-only', '-z'], { maxBuffer: DIFF_MAX_BUFFER_BYTES });
    if (r.out === null) return { files: null, error: r.error };
    const files = gitRead.splitNul(r.out);
    return { files: files.filter(isSourcePath), error: null };
}

function readStagedDiff(codeFiles, opts) {
    // Diff ONLY the staged code files. Fixture bytes (.xml, .json, .csv) can
    // never change the classification but can inflate the read past any
    // buffer. Paths go as argv entries, never through a shell string.
    //
    // Returns { text, bytes, error }. On failure text is null, NOT '' -- an
    // unreadable diff must never be mistaken for an empty one. Gate 3b treats
    // null as "cannot classify" and skips the fast path (fail closed). An
    // empty read over a non-empty codeFiles list is also a failure: a path
    // listed by --name-only always yields diff output, so '' means the
    // pathspecs matched nothing (e.g. resolved against a subdirectory cwd).
    //
    // NB: the marker hash (Gate 3a) deliberately keeps hashing the FULL
    // staged diff; its job is to detect any change to the commit, not only
    // to code. Do not narrow that read to match this one.
    const o = opts || {};
    const maxBuffer = o.maxBuffer ||
        parseInt(process.env.REVIEW_DIFF_MAX_BUFFER || '', 10) || DIFF_MAX_BUFFER_BYTES;
    try {
        // -U1: one line of context gives each changed line its predecessor, so the
        // classifier can see a line continued from the one before it.
        // --text: a NUL byte or a `-diff`/`binary` attribute (an untracked
        // .gitattributes is enough) would otherwise print `Binary files ...
        // differ` with no +/- lines. --no-ext-diff, --no-textconv: a configured
        // driver or filter could rewrite the lines the classifier reads.
        // --no-color: `color.ui=always` (user or repo config, or GIT_CONFIG_COUNT)
        // wraps every header in ANSI codes, and no section would be recognised.
        // --submodule=short: `diff.submodule=log|diff` prints a gitlink bump as bare
        // `Submodule ...` lines with no `diff --git` header, index line or hunk.
        // The env drops GIT_DIFF_OPTS (`--unified=0` there overrides -U1 and
        // hides a continued line's predecessor) and GIT_EXTERNAL_DIFF.
        const env = { ...process.env };
        delete env.GIT_DIFF_OPTS;
        delete env.GIT_EXTERNAL_DIFF;
        // --literal-pathspecs: a staged file named `:(exclude)x.py` is a path,
        // not pathspec magic that drops its sibling `x.py` from the read.
        const text = execFileSync('git', ['--literal-pathspecs', 'diff', '--cached', '--text', '--no-ext-diff', '--no-textconv',
            '--no-color', '--submodule=short', '-U1', '--', ...(codeFiles || [])], {
            encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer, cwd: o.cwd, env,
        });
        const bytes = Buffer.byteLength(text);
        if (bytes === 0 && codeFiles && codeFiles.length > 0) {
            return { text: null, bytes: 0, error: 'empty diff for ' + codeFiles.length + ' staged code file(s)' };
        }
        return { text, bytes, error: null };
    } catch (e) {
        const error = e && e.code === 'ENOBUFS'
            ? 'diff exceeded ' + maxBuffer + ' bytes'
            : String((e && e.message) || e).split('\n')[0].slice(0, 200);
        return { text: null, bytes: null, error };
    }
}

function getStagedDiff(codeFiles, opts) {
    return readStagedDiff(codeFiles, opts).text;
}

// null on a failed read (never the hash of an empty diff).
function getStagedDiffHash() {
    return gitRead.stagedDiffHash();
}

function getCoverageXmlHash(covPath) {
    try {
        const buf = fs.readFileSync(covPath);
        return crypto.createHash('sha1').update(buf).digest('hex');
    } catch (e) { return 'none'; }
}

function loadPolicy(toplevel) {
    const configPath = process.env.REVIEW_POLICY_CONFIG ||
        path.join(os.homedir(), '.claude', 'review-policy.json');
    let repoCfg = {};
    try {
        const raw = fs.readFileSync(configPath, 'utf-8');
        repoCfg = (JSON.parse(raw)?.repos || {})[toplevel] || {};
    } catch (e) { repoCfg = {}; }
    return {
        presentational_paths: repoCfg.presentational_paths || [],
        trivial_line_threshold: repoCfg.trivial_line_threshold ?? 3,
        diff_cover_threshold: repoCfg.diff_cover_threshold ?? 95,
        branch_cover_threshold: repoCfg.branch_cover_threshold ?? 90,
        max_tests_per_commit: repoCfg.max_tests_per_commit ?? 8,
    };
}

// The advisory tests-added line for the review-required block message. It reads
// the diff the hook already read (no second `git diff`) and never decides
// anything: any failure, or a diff that could not be read, prints "unreadable".
// The diff is the one readStagedDiff takes over the staged source files, which
// include test files with a source extension.
//
// Args:
//   diffText: Text of the staged diff, or null when the read failed.
//   ceiling: The policy max_tests_per_commit.
//
// Returns:
//   One sentence ending in a full stop.
function testsAddedLine(diffText, ceiling) {
    try {
        if (diffText === null) return 'Tests added: unreadable.';
        const t = addedTests.countAddedTests(diffText);
        return 'Tests added: ' + t.testFunctions + ' functions, ' + t.parametrised + ' parametrised rows, ' +
            t.testLines + '/' + t.sourceLines + ' test/source lines (ceiling ' + ceiling + ').';
    } catch (e) {
        return 'Tests added: unreadable.';
    }
}

function appendFastPassLog(gitDir, reason, hashPrefix, fileCount) {
    const logPath = path.resolve(gitDir, '.claude-fast-pass-log');
    const line = `${new Date().toISOString()} ${reason} ${hashPrefix} files=${fileCount}\n`;
    try {
        fs.appendFileSync(logPath, line);
        // Rotate at cap (keep last FAST_PASS_LOG_MAX_LINES).
        const content = fs.readFileSync(logPath, 'utf-8');
        const lines = content.split('\n');
        if (lines.length > FAST_PASS_LOG_MAX_LINES + 100) {
            fs.writeFileSync(logPath, lines.slice(-FAST_PASS_LOG_MAX_LINES).join('\n'));
        }
    } catch (e) { /* non-fatal */ }
}

// Writes `<ISO time>\n<diff hash>\n<note>`. The hash binds the lock to the
// diff whose review was requested; a lock for another diff is stale. The
// note is what the
// review-required block told the reviewer beyond the file list (coverage
// drift, unreadable files); the retry's review-in-flight block runs before
// any of that is read again, so it repeats the note from here.
//
// Args:
//   lockPath: the review lock file.
//   diffHash: the staged-diff hash the review was requested for.
//   note: the block's notes, or '' for none.
// Returns:
//   nothing; a write failure only loses the lock.
function writeLock(lockPath, diffHash, note) {
    const body = new Date().toISOString() + '\n' + (diffHash || 'none') + '\n' + (note || '').replace(/\n/g, ' ');
    try { fs.writeFileSync(lockPath, body, 'utf-8'); }
    catch (e) { /* non-fatal */ }
}

function readLock(lockPath) {
    let body;
    try { body = fs.readFileSync(lockPath, 'utf-8'); } catch (e) { return null; }
    // Each field trimmed on its own: the note ends in the space that
    // separates it from the sentence the block puts after it.
    const [ts, diffHash, note] = body.split('\n');
    const at = Date.parse((ts || '').trim());
    return {
        at: Number.isNaN(at) ? null : at,
        diffHash: (diffHash || '').trim() || null,
        note: note || '',
        fresh: isFileFresh(lockPath, LOCK_MAX_AGE_MS),
    };
}

// What follows a gap-patch. No marker recipe: the patched tests are in the
// working tree, not the index, and a marker hashes the index, so one written
// now approves a commit that leaves them out. The gap-patcher's report ends in
// GAP_PATCH, never TDD_GATE, so no "on TDD_GATE: PASS write the marker"
// instruction can be satisfied by it.
const GAP_PATCH_REMEDY = ' Write no marker: the gap-patcher is not a review. On success, stage the ' +
    'new test files with `git add` (its own command) and retry the commit; this hook checks ' +
    'coverage again.';

// coverage.xml comes from a pytest run over the working tree, so it speaks for
// the index only where the two agree. Returns { files, ignored, error }: files
// are the paths that disagree -- a Python file whose working copy differs from
// the index (edited or deleted), or an untracked or gitignored test file or
// conftest.py, all of which pytest ran -- and null when the read failed.
// ignored is the gitignored subset, which `git add` refuses without -f.
//
// Known gaps, both outside what this read can see without guessing pytest's
// collection (testpaths, norecursedirs, python_files): other untracked Python,
// which pytest runs only if a test imports it; and a test inside a wholly
// ignored directory, which git reports as the directory alone. That second
// rule is also what keeps a .venv of packaged tests from being walked. The
// gap-patcher is told to write no test to an ignored path.
//
// One `git status`, not `git diff` plus `git ls-files`: `git diff` refreshes
// stat data and rewrites the index under index.lock, a race the feature hook's
// parallel `git add` can lose. --no-optional-locks keeps status read-only while
// still comparing content, so a touched but unchanged file is not drift.
function readCoverageDrift(toplevel) {
    const r = gitRead.gitRead(['--no-optional-locks', 'status', '--porcelain=v1', '-z',
        '--no-renames', '--untracked-files=all', '--ignore-submodules=all', '--ignored=matching'],
        { cwd: toplevel, maxBuffer: DIFF_MAX_BUFFER_BYTES });
    if (r.out === null) return { files: null, ignored: null, error: r.error };
    const ranByPytest = f => tddOrder.isTestFile(f) || path.posix.basename(f) === 'conftest.py';
    const files = [];
    const ignored = [];
    for (const entry of gitRead.splitNul(r.out)) {
        // `XY path`: X is the index against HEAD, Y the working tree against
        // the index; `??` is untracked, `!!` ignored (a directory ends in /).
        // --no-renames keeps it one path per entry.
        const xy = entry.slice(0, 2);
        const file = entry.slice(3);
        if (!file || !coverageMeasurable(file)) continue;
        if (xy === '??' || xy === '!!') {
            if (!ranByPytest(file)) continue;
            files.push(file);
            if (xy === '!!') ignored.push(file);
        } else if (xy[1] !== ' ') {
            files.push(file);
        }
    }
    return { files, ignored, error: null };
}

function shellQuote(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

// The one marker recipe. It recomputes both hashes at write time, so it is
// right after a fix-and-rerun (diff changed) or a coverage regeneration
// (coverage.xml changed); a recipe with hashes captured at block time is
// stale by then and costs a wasted review round. printf, not echo: bash's
// builtin echo does not expand \n. The fourth line names the agent and
// round for the timing log; the hook accepts any fourth line.
function markerRecipe(markerPath, coveragePath, tag) {
    const cov = coveragePath
        ? '"$( [ -f ' + shellQuote(coveragePath) + ' ] && sha1sum ' + shellQuote(coveragePath) + " | awk '{print $1}' || echo none )\""
        : 'none';
    return "printf 'PASS\\n%s\\n%s\\n%s' \"$(" + gitRead.HASH_PIPELINE + ")\" " +
        cov + ' ' + shellQuote(tag) + ' > ' + shellQuote(markerPath);
}

// What every review-required block tells Claude, in one place: the rounds
// policy and the marker recipe. The policy names the agents to dispatch, so
// they are namespaced; the marker tag is a label and stays bare, which
// TAG_NOTE says outright so a namespaced agent name does not leak into it.
const REVIEW_CMD = cmd('code-review-pre-commit');
// What every "on TDD_GATE: PASS" instruction asks for, up to the recipe itself.
// The recipe hashes the index as it then stands, so only this compare shows the
// reviewer saw that diff (skills/code-review-pre-commit/SKILL.md, post-review).
const STAGED_COMPARE = 'first run `node "' + path.join(__dirname, 'review-snapshot-cli.js') + '"` and compare its ' +
    '`staged` hash with the report\'s REVIEWED_STAGED line. If they differ, the report has no such line, or the ' +
    'command fails, write no marker: show both values and rerun the review. If they are equal, run exactly: ';
// Where the skill resolves each round's model, at this hook's own location
// (like TIMING_CMD below), so it runs wherever the plugin is installed.
const REVIEW_CONFIG_CMD = 'node "' + path.join(__dirname, 'review-config-cli.js') + '" review --round <n>';

// Resolves rounds 1 and 2 for this repo and these staged paths. Never throws:
// a resolver failure gives the built-in defaults and a warning, so a config
// problem cannot block a commit.
//
// Args:
//   repoRoot: repository root holding .claude/sdlc-review.json.
//   stagedPaths: repo-relative staged paths, matched against rule globs.
// Returns:
//   { round1, round2, warnings }: each round is { agent, model, source,
//   maxRounds }; warnings is an array of strings.
function resolveRounds(repoRoot, stagedPaths) {
    try {
        const r1 = reviewConfig.resolveReview({ repoRoot, stagedPaths, round: 1 });
        const r2 = reviewConfig.resolveReview({ repoRoot, stagedPaths, round: 2 });
        const warnings = Array.from(new Set(r1.warnings.concat(r2.warnings)));
        return { round1: r1, round2: r2, warnings };
    } catch (e) {
        const d = reviewConfig.DEFAULTS;
        return {
            round1: { agent: 'code-reviewer', model: d.round1, source: 'default', maxRounds: d.maxRounds },
            round2: { agent: 'code-reviewer-deep', model: d.round2, source: 'default', maxRounds: d.maxRounds },
            warnings: ['review config could not be resolved (' + (e && e.message) + '); defaults shown'],
        };
    }
}

// The rounds policy for one block: which agent and model run each round, the
// cap, and what to do when it is reached. Round 1 never uses --deep.
//
// Args:
//   rounds: the result of resolveRounds.
// Returns:
//   The policy sentence block for the block message.
function roundsPolicy(rounds) {
    const { round1: r1, round2: r2, warnings } = rounds;
    const cap = r1.maxRounds;
    return 'Round 1: ' + agent(r1.agent) + ' on ' + r1.model + ' (' + r1.source + '), whatever the change: ' +
        'do not pass --deep on round 1. After a FAIL, fix and rerun with --deep: ' + agent(r2.agent) +
        ' on ' + r2.model + ' (' + r2.source + '). Cap: ' + cap + ' rounds. ' +
        'Resolve the model for a round with: ' + REVIEW_CONFIG_CMD + '. ' +
        'After ' + cap + ' FAILs stop, show the open items, ' +
        'and ask the user to fix-and-rerun or to accept with the gap named in the commit message.' +
        (warnings.length ? ' Config warnings: ' + warnings.join('; ') + '.' : '');
}

// The round a marker tag records, from `code-reviewer-deep:round3:PASS`, or
// null when the tag names no round (such a marker keeps its old meaning).
const TAG_ROUND = /^code-reviewer(?:-deep)?:round(\d+)(?::|$)/;
function tagRound(tag) {
    const m = TAG_ROUND.exec(tag || '');
    return m ? parseInt(m[1], 10) : null;
}

// Round 1 is the everyday reviewer's, so a deep reviewer's round-1 PASS does not
// approve: it would let the costlier reviewer stand in for the gate's first pass.
const DEEP_ROUND_ONE = /^code-reviewer-deep:round1(:|$)/;
const TAG_NOTE = ' (replace code-reviewer:round1 with the bare agent name, code-reviewer or ' +
    'code-reviewer-deep, and the round used)';
// The round record the skill asks for, at this hook's own location: the
// plugin cache, a source checkout or a legacy install all hold timing-log.js
// beside this file, so the path is right wherever the toolchain lives.
const TIMING_CMD = 'node "' + path.join(__dirname, 'timing-log.js') + '" review.completed ' +
    'agent=<code-reviewer|code-reviewer-deep> round=<n> model=<m> source="<source>" verdict=<PASS|FAIL> ' +
    'critical=<n> important=<n> advisory=<n> repo="$(git rev-parse --show-toplevel)"';

function writeMarker(markerPath, diffHash, covHash, tag) {
    try {
        const body = `PASS\n${diffHash || 'none'}\n${covHash || 'none'}${tag ? '\n' + tag : ''}`;
        fs.writeFileSync(markerPath, body, 'utf-8');
    } catch (e) { /* non-fatal */ }
}

// Writes `BLOCK\n<diff hash>\n<reason>\n<coverage.xml hash>`. The coverage
// hash is taken now, not at hook start, so it is the file a quick retry will
// compare: a block cleared by fresh coverage leaves the diff unchanged, and
// only the coverage hash tells that retry apart from an unchanged one.
//
// Args:
//   markerPath: the review marker file.
//   diffHash: the staged-diff hash; nothing is written without one.
//   coveragePath: coverage.xml, or null when the repo has none.
//   shortReason: the block's reason, repeated by a quick retry.
// Returns:
//   nothing; a write failure only loses the repeat.
function writeBlockMarker(markerPath, diffHash, coveragePath, shortReason) {
    if (!diffHash) return;
    const covHash = coveragePath ? getCoverageXmlHash(coveragePath) : 'none';
    const body = ['BLOCK', diffHash, (shortReason || '').slice(0, 200), covHash].join('\n');
    try { fs.writeFileSync(markerPath, body, 'utf-8'); } catch (e) {}
}

function runDiffCover(coveragePath, toplevel, diffCoverThreshold) {
    // DIFF_COVER_CMD may be a bare command name, a full path, or a compound
    // like "node /path/mock.js" (test harness). Pass through shell so the
    // shell parses the cmd verbatim. Quote only the path args.
    //
    // Machine-readable output goes via `--format json:<tmpfile>`. The legacy
    // `--format json` (no path) was dropped in recent diff-cover; its parser
    // rejects the bare value with "dictionary update sequence element #0 has
    // length 1; 2 is required". If an even older diff-cover doesn't accept
    // `json:<path>` the spawn errors and dc.status stays null, so the outer
    // caller falls through to Gate 4 (marker-based path).
    const cmd = process.env.DIFF_COVER_CMD || 'diff-cover';
    const reportPath = path.join(
        os.tmpdir(),
        `claude-dc-${process.pid}-${Date.now()}.json`
    );
    const args = [
        coveragePath,
        '--compare-branch=HEAD',
        '--fail-under=' + diffCoverThreshold,
        '--format', 'json:' + reportPath,
    ];
    try {
        const shellCmd = cmd + ' ' + args.map(a => `"${a}"`).join(' ');
        const result = spawnSync(shellCmd, {
            cwd: toplevel, encoding: 'utf-8', timeout: 10000, shell: true,
        });
        const stdout = result.stdout || '';
        let parsed = null;
        try {
            if (fs.existsSync(reportPath)) {
                parsed = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
            }
        } catch (e) { parsed = null; }
        try { if (fs.existsSync(reportPath)) fs.unlinkSync(reportPath); } catch (e) {}
        return { status: result.status, signal: result.signal, stdout, parsed };
    } catch (e) {
        try { if (fs.existsSync(reportPath)) fs.unlinkSync(reportPath); } catch (_) {}
        return { status: null, signal: null, stdout: '', parsed: null, error: e };
    }
}

function readBranchCoverage(coveragePath, stagedFiles, toplevel) {
    // Parse coverage.xml <class filename="..."> entries for branches-covered /
    // branches-valid. Returns the minimum branch-cov percentage across the
    // staged files that are present in coverage.xml. Files absent from the
    // XML count as 100% (can't regress what isn't measured here; diff-cover
    // still catches them via line coverage).
    let xml;
    try { xml = fs.readFileSync(coveragePath, 'utf-8'); }
    catch (e) { return null; }
    const classRe = /<class\b[^>]*filename="([^"]+)"[^>]*branches-covered="(\d+)"[^>]*branches-valid="(\d+)"/g;
    const altRe = /<class\b[^>]*filename="([^"]+)"[^>]*/g; // fallback for attr ordering
    const perFile = {};
    let m;
    while ((m = classRe.exec(xml)) !== null) {
        const [, filename, covered, valid] = m;
        const v = parseInt(valid, 10);
        const pct = v === 0 ? 100 : (parseInt(covered, 10) / v) * 100;
        perFile[filename.replace(/\\/g, '/')] = pct;
    }
    const stagedNormalised = stagedFiles.map(f => f.replace(/\\/g, '/'));
    let minPct = 100;
    for (const f of stagedNormalised) {
        // Match by suffix — coverage.xml filenames may be absolute or package-relative.
        const hit = Object.keys(perFile).find(k => k === f || k.endsWith('/' + f) || f.endsWith('/' + k));
        if (hit !== undefined) minPct = Math.min(minPct, perFile[hit]);
    }
    return minPct;
}

function extractUncovered(parsed) {
    if (!parsed || !parsed.src_stats) return [];
    const out = [];
    for (const [file, stats] of Object.entries(parsed.src_stats)) {
        const lines = stats.violation_lines || stats.violation_lines_list || [];
        if (lines && lines.length) out.push({ file, lines });
    }
    return out;
}

function findCoverageXml(toplevel) {
    if (process.env.COVERAGE_XML_PATH) {
        return fs.existsSync(process.env.COVERAGE_XML_PATH)
            ? process.env.COVERAGE_XML_PATH : null;
    }
    const p = path.join(toplevel, 'coverage.xml');
    return fs.existsSync(p) ? p : null;
}

function sanitizePath(p) {
    return p.replace(/[^a-zA-Z0-9_./()\- ]/g, '_');
}

// Args:
//   paths: file paths to name in a block message.
//   max: how many to name before eliding the rest.
// Returns:
//   the first `max` paths, sanitized and comma-separated, with `, ...` when
//   some were left out.
function briefPathList(paths, max) {
    return paths.slice(0, max).map(sanitizePath).join(', ') + (paths.length > max ? ', ...' : '');
}

// --- Stale-coverage handling -------------------------------------------------
// When coverage.xml is older than any staged file we wait for the parallel
// pre-commit-hygiene hook (which runs pytest-cov) to refresh it, instead of
// running pytest-cov ourselves and racing for the same file.

function loadHygieneRepoCfg(toplevel) {
    const cfgPath = process.env.HYGIENE_REPOS_CONFIG ||
        path.join(os.homedir(), '.claude', 'hygiene-repos.json');
    try {
        const raw = fs.readFileSync(cfgPath, 'utf-8');
        return (JSON.parse(raw)?.repos || {})[toplevel] || null;
    } catch (e) { return null; }
}

function isCovCheck(check) {
    const name = (check.name || '').toLowerCase();
    const cmd = check.command || '';
    return name.includes('cov') || /--cov(-report|-branch|=|\b)/.test(cmd);
}

function hygieneHasCovCheck(repoCfg) {
    if (!repoCfg) return false;
    return (repoCfg.checks || []).some(isCovCheck);
}

function pollForFreshCoverage(covPath, newerThanMs, timeoutMs) {
    // Spin-wait for coverage.xml to become at least as fresh as `newerThanMs`.
    // Used when the hygiene hook is running pytest-cov in parallel and we want
    // to consume its result instead of duplicating the work.
    // Polling resolution is 500ms via Atomics.wait (synchronous, no timers).
    const POLL_INTERVAL_MS = 500;
    const sab = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const st = fs.statSync(covPath);
            if (st.mtimeMs >= newerThanMs) return true;
        } catch (e) {
            // Gone while waiting (the hygiene recipe's no-match path deletes
            // it): nothing will refresh it, so stop. The caller checks existence.
            return false;
        }
        const left = deadline - Date.now();
        if (left <= 0) break;
        Atomics.wait(sab, 0, 0, Math.min(POLL_INTERVAL_MS, left));
    }
    return false;
}

// ---------------------------------------------------------------------------
// Gate 3e: the TDD mandate. On by default in every repository; see
// lib/steps.js and the `steps.tdd` switch (/sdlc:steps) for the ways out.
// ---------------------------------------------------------------------------

function loadTddOrderRepos() {
    const cfgPath = process.env.TDD_ORDER_REPOS_CONFIG ||
        path.join(os.homedir(), '.claude', 'tdd-order-repos.json');
    try {
        const raw = fs.readFileSync(cfgPath, 'utf-8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed?.repos) ? parsed.repos : [];
    } catch (e) { return []; }
}

function repoIsOptedIn(toplevel, repos) {
    if (!toplevel) return false;
    const norm = s => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const target = norm(toplevel);
    return repos.some(r => norm(r) === target);
}

// null when the index could not be read (never [] for a failure).
function getAllStagedPaths() {
    const r = gitRead.gitRead(['diff', '--cached', '--name-only', '-z'], { maxBuffer: DIFF_MAX_BUFFER_BYTES });
    return r.out === null ? null : gitRead.splitNul(r.out);
}

// Returns { action: 'block'|'continue', status, firstTestPath, firstImplPath, mode, reason }.
// action='continue' means the gate did not fire (skip / dry-run / not code_first).
// action='block' means caller should emit a block decision.
// Paths in the commit that will exist after this command. For an ordinary commit
// that is the staged set. For `--amend` it is the staged set UNION the files already
// in HEAD, because an amend rewrites that commit: a test committed alongside the
// implementation is part of the result even though `git diff --cached` -- which
// compares the index to the commit being amended -- cannot see it. Without this, the
// first amend of a follow-up fix in any repository is blocked as `no_tests`, with
// advice to "add a paired test" that already exists and no remedy short of
// disabling the mandate.
function pathsInResultingCommit(isAmend) {
    const staged = getAllStagedPaths();
    if (staged === null || !isAmend) return staged;
    const head = gitRead.gitRead(['show', '--name-only', '-z', '--pretty=format:', 'HEAD']);
    if (head.out === null) return staged;   // cannot read HEAD: judge the staged set
    const fromHead = gitRead.splitNul(head.out).map(f => f.trim()).filter(Boolean);
    return Array.from(new Set([...staged, ...fromHead]));
}

// The staged diff of the commit's test paths, for the "a test adds a non-comment
// line" check in lib/tdd-order.js. Returns { text, error }; text is null on any failure.
//
// Read at the toplevel, where the repo-relative names resolve. For `--amend` the
// index is compared with the amended commit's PARENT, not HEAD, so a test that HEAD
// already carries still counts -- the same reason pathsInResultingCommit unions in
// HEAD's files. A root commit has no parent: compare with the empty tree.
//
// The flags pin what is read against ordinary config, as in readStagedDiff:
// --no-color, --text, --no-ext-diff, --no-textconv, --literal-pathspecs (a path is
// never pathspec magic), --no-renames (a renamed test's added lines are seen as
// added), explicit prefixes and core.quotePath=false (so headers name the path the
// way testPaths spell it).
function readStagedTestDiff(testPaths, isAmend, toplevel) {
    const cwd = toplevel || undefined;
    let base = [];
    if (isAmend) {
        const parent = gitRead.gitRead(['rev-parse', '--verify', '--quiet', 'HEAD~1^{commit}'], { cwd });
        if (parent.out !== null && parent.out.trim()) {
            base = [parent.out.trim()];
        } else {
            // Unresolved: a root commit, or a failure. Tell them apart.
            const head = gitRead.gitRead(['rev-list', '--parents', '-n', '1', 'HEAD'], { cwd });
            if (head.out === null) return { text: null, error: head.error };
            if (head.out.trim().split(/\s+/).length !== 1) {
                return { text: null, error: 'HEAD~1 did not resolve: ' + (parent.error || 'no output') };
            }
            const empty = gitRead.gitRead(['hash-object', '-t', 'tree', '/dev/null'], { cwd });
            if (empty.out === null || !empty.out.trim()) {
                return { text: null, error: 'empty tree: ' + (empty.error || 'no output') };
            }
            base = [empty.out.trim()];
        }
    }
    return readTestDiff(['--cached', ...base], testPaths, cwd);
}

// `git diff -U0 <revs> -- <testPaths>`, with the flags readStagedTestDiff
// describes. Returns { text, error }; text is null on any failure.
function readTestDiff(revs, testPaths, cwd) {
    const env = { ...process.env };
    delete env.GIT_DIFF_OPTS;
    delete env.GIT_EXTERNAL_DIFF;
    try {
        const text = execFileSync('git', ['-c', 'core.quotePath=false', '--literal-pathspecs', 'diff', ...revs,
            '--no-color', '--text', '--no-ext-diff', '--no-textconv', '--no-renames',
            '--src-prefix=a/', '--dst-prefix=b/', '-U0', '--', ...testPaths], {
            encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: DIFF_MAX_BUFFER_BYTES, cwd, env,
        });
        return { text, error: null };
    } catch (e) {
        const stderr = (e && e.stderr ? String(e.stderr) : '').trim();
        const error = e && e.code === 'ENOBUFS'
            ? 'diff exceeded ' + DIFF_MAX_BUFFER_BYTES + ' bytes'
            : (stderr || String((e && e.message) || e)).split('\n')[0].slice(0, 200);
        return { text: null, error };
    }
}

// The paths of commit `rev` when it is a test-only commit that added test code
// (tddOrder.isTestOnlyCommit). A merge is never test-only.
//
// Args:
//   rev: the revision to read.
//   toplevel: the repository's toplevel, where repo-relative paths resolve.
// Returns:
//   string[] of both sides of every rename, or null when the commit is not
//   test-only or any read failed.
function testOnlyCommitPaths(rev, toplevel) {
    const cwd = toplevel || undefined;
    const list = gitRead.gitRead(['rev-list', '--parents', '-n', '1', rev, '--'], { cwd });
    if (list.out === null || !list.out.trim()) return null;
    const [commit, ...parents] = list.out.trim().split(/\s+/);
    if (parents.length > 1) return null;
    let parent = parents[0];
    if (!parent) {
        const empty = gitRead.gitRead(['hash-object', '-t', 'tree', '/dev/null'], { cwd });
        if (empty.out === null || !empty.out.trim()) return null;
        parent = empty.out.trim();
    }
    const names = gitRead.gitRead(['diff', '--name-only', '-z', '--no-renames', parent, commit], { cwd });
    if (names.out === null) return null;
    const paths = gitRead.splitNul(names.out);
    const testPaths = paths.filter(tddOrder.isTestFile);
    if (testPaths.length === 0) return null;
    const diff = readTestDiff([parent, commit], testPaths, cwd).text;
    return tddOrder.isTestOnlyCommit(paths, diff) ? paths : null;
}

// Was the commit before the one being made a test-only commit? That commit is
// HEAD, or HEAD~1 for an amend, which rewrites HEAD. This lets a change split
// into two commits, test first, pass: the implementation commit alone has no
// test path and reads as `no_tests`. Only the commit directly before counts, so
// one test commit licenses one more. Any read that fails answers false, which
// leaves the `no_tests` block standing.
//
// Args:
//   isAmend: the command amends HEAD.
//   toplevel: the repository's toplevel.
// Returns:
//   boolean.
function priorCommitIsTestOnly(isAmend, toplevel) {
    return testOnlyCommitPaths(isAmend ? 'HEAD~1' : 'HEAD', toplevel) !== null;
}

// Is every source path a test file? The review deferral is stricter than the
// TDD gate: `exempt_paths` excuses a file from needing a test, not from review.
//
// Args:
//   paths: repo-relative paths.
// Returns:
//   boolean.
function everySourcePathIsTest(paths) {
    return paths.every(p => tddOrder.isTestFile(p) || !sourceFiles.isSourcePath(p));
}

// Is the staged commit tests-only: at least one test path, no other source path,
// and a staged test diff that adds test code? A rename counts as both its old
// and its new path. Any read that fails answers false, which leaves the review
// standing.
//
// Args:
//   toplevel: the repository's toplevel, where repo-relative paths resolve.
// Returns:
//   boolean.
function stagedIsTestsOnly(toplevel) {
    const r = gitRead.gitRead(['diff', '--cached', '--name-only', '-z', '--no-renames'],
        { maxBuffer: DIFF_MAX_BUFFER_BYTES });
    if (r.out === null) return false;
    const paths = gitRead.splitNul(r.out);
    const testPaths = paths.filter(tddOrder.isTestFile);
    if (testPaths.length === 0 || !everySourcePathIsTest(paths)) return false;
    return tddOrder.isTestOnlyCommit(paths, readStagedTestDiff(testPaths, false, toplevel).text);
}

// The line that tells a review to read commit `rev`, if deferTestsOnlyReview
// could have let it through with no review of its own.
//
// Args:
//   rev: the revision to read.
//   label: how the line names the commit.
//   toplevel: the repository's toplevel.
// Returns:
//   the line with a trailing space, or '' when the commit was not deferrable.
function deferredCommitLine(rev, label, toplevel) {
    const paths = testOnlyCommitPaths(rev, toplevel);
    if (paths === null || !everySourcePathIsTest(paths)) return '';
    const short = gitRead.gitRead(['rev-parse', '--short', rev], { cwd: toplevel || undefined });
    const sha = short.out && short.out.trim() ? short.out.trim() : rev;
    return label + ' (' + sha + ') is a tests-only commit, which ' +
        reviewConfig.DEFER_TESTS_ONLY_KEY + ' lets through with no review of its own. ' +
        'Have the reviewer read it too: git show ' + sha + '. ';
}

// The deferred commits a review must also read: the one before the commit being
// made and, for an amend, the HEAD being rewritten, whose content the staged
// diff does not show.
//
// Args:
//   isAmend: the command amends HEAD, so the commit before is HEAD~1.
//   toplevel: the repository's toplevel.
// Returns:
//   the lines, or '' when neither commit is a deferred one.
function deferredTestsLine(isAmend, toplevel) {
    const before = deferredCommitLine(isAmend ? 'HEAD~1' : 'HEAD', 'The commit before this one', toplevel);
    if (!isAmend) return before;
    return before + deferredCommitLine('HEAD', 'The commit being amended', toplevel);
}

// Resolves deferTestsOnlyReview and writes the resolver's warnings to stderr.
//
// Args:
//   toplevel: the repository's toplevel.
// Returns:
//   boolean: whether a tests-only commit may be deferred.
function deferTestsOnlyEnabled(toplevel) {
    const read = reviewConfig.resolveDeferTestsOnly({ repoRoot: toplevel });
    for (const w of read.warnings) process.stderr.write('pre-commit-review: ' + w + '\n');
    return read.enabled;
}

// Does `name` occur in `text` as a whole word (not inside a longer identifier)?
//
// Args:
//   text: the file text.
//   name: the test name from a `<path>::<name>` ref.
// Returns:
//   boolean.
function containsWholeWord(text, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(?<![A-Za-z0-9_])' + escaped + '(?![A-Za-z0-9_])').test(text);
}

// Check one ref of a declared refactor, in order: a test file; in HEAD; not
// changed by this commit; the name (if any) present at HEAD. Every git read that
// fails answers with a problem, which blocks.
//
// Args:
//   ref: {path, name|null}.
//   changedPaths: paths in the resulting commit.
//   toplevel: the repository's toplevel.
// Returns:
//   string|null: the problem text, or null when the ref holds.
function refactorRefProblem(ref, changedPaths, toplevel) {
    const cwd = toplevel || undefined;
    const prefix = 'Refactor declared, but ';
    // `./tests/x.py` reads in git but would not match a changed path: normalise first.
    if (ref.path.includes('\\')) {
        return prefix + ref.path + ' uses a backslash; write the path with forward slashes.';
    }
    const refPath = path.posix.normalize(ref.path);
    if (refPath === '..' || refPath.startsWith('../') || path.posix.isAbsolute(refPath)) {
        return prefix + ref.path + ' is not a test file in the repo.';
    }
    if (!tddOrder.isTestFile(refPath)) return prefix + refPath + ' is not a test file.';
    if (gitRead.gitRead(['cat-file', '-e', 'HEAD:' + refPath], { cwd }).out === null) {
        return prefix + refPath + ' is not in HEAD. Commit the covering test first.';
    }
    if (changedPaths.includes(refPath)) {
        return prefix + refPath + ' is changed in this commit. Commit test changes on their own first.';
    }
    if (ref.name === null) return null;
    const blob = gitRead.gitRead(['show', 'HEAD:' + refPath], { cwd });
    if (blob.out === null || !containsWholeWord(blob.out, ref.name)) {
        return prefix + ref.name + ' was not found in ' + refPath + ' at HEAD.';
    }
    return null;
}

// Find the first declaration among the message texts, or say why there is none.
//
// Args:
//   read: { texts, problem, dynamic } from readCommitMessages.
// Returns:
//   {declaration, problem}: `declaration` is the parsed trailer or null; `problem`
//   is a block message or null. A dynamic message is unknown, so it has neither.
//   A message that could not be read blocks only when a `Refactor:` line was
//   already seen in what was read; otherwise the commit stays `no_tests`.
function findRefactorDeclaration(read) {
    if (read.dynamic) return { declaration: null, problem: null };
    const declaration = read.texts.map(tddOrder.parseRefactorDeclaration).find(Boolean) || null;
    const sawKey = declaration !== null || read.texts.some(tddOrder.looksLikeRefactorDeclaration);
    if (read.problem && sawKey) {
        return { declaration: null, problem: 'Refactor declared, but the message could not be read: ' + read.problem + '.' };
    }
    if (sawKey && (declaration === null || declaration.refs.length === 0)) {
        return { declaration: null, problem: 'Refactor declared but no "covered by" refs were found. ' +
            'Use: Refactor: <reason>; covered by <test path>' };
    }
    return { declaration, problem: null };
}

// A `no_tests` commit may carry a declared refactor naming existing, unchanged
// tests. The full review still runs (see tddAllowsFastPath in main).
//
// Args:
//   command: the whole commit command.
//   changedPaths: paths in the resulting commit.
//   toplevel: the repository's toplevel.
// Returns:
//   null when there is no usable declaration (stay `no_tests`), else a gate
//   result: `continue` with status `declared-refactor`, or a `no_tests` block
//   carrying `refactorProblem`.
function declaredRefactorVerdict(command, changedPaths, toplevel) {
    if (!command || !tddOrder.declaredRefactorEnabled()) return null;
    const found = findRefactorDeclaration(commitMessage.readCommitMessages(command));
    const blocked = problem => ({ action: 'block', status: 'no_tests', reason: 'no_tests', refactorProblem: problem });
    if (found.problem) return blocked(found.problem);
    if (!found.declaration) return null;
    for (const ref of found.declaration.refs) {
        const problem = refactorRefProblem(ref, changedPaths, toplevel);
        if (problem) return blocked(problem);
    }
    const refs = found.declaration.refs.map(r => r.name ? r.path + '::' + r.name : r.path);
    timingLog.logEvent('tdd.declared_refactor', { refs: refs.length });
    return { action: 'continue', status: 'declared-refactor', reason: 'status:declared-refactor',
        refs, declaredReason: found.declaration.reason };
}

// The reviewer line for a declared refactor. Passing it on to the reviewer is
// skills/code-review-pre-commit/SKILL.md (S7b).
//
// Args:
//   tddGate: the verdict from evaluateTddOrderGate.
// Returns:
//   string: the line plus a trailing space, or '' for any other verdict.
function declaredRefactorLine(tddGate) {
    if (tddGate.status !== 'declared-refactor') return '';
    return 'This commit declares a refactor (' + tddGate.declaredReason + '). Run ' + tddGate.refs.join(', ') +
        ' on the staged tree; TDD_GATE: FAIL if any fails, or if the diff changes behaviour ' +
        '(a new branch, a new public name, a changed return). ';
}

// Matches the line declaredRefactorLine writes, to strip it from a stored note.
const DECLARED_LINE_RE = /This commit declares a refactor \([\s\S]*?a changed return\)\. /;

/**
 * The TDD-order verdict for the staged commit.
 *
 * @param {string} toplevel Repository root.
 * @param {string} transcriptPath Transcript path from the hook input.
 * @param {boolean} isAmend True when the command is an amend.
 * @param {{on: boolean, source: string}} tddState The `tdd-mandate` state from lib/steps.js.
 * @param {string} [command] The commit command, read for a declared refactor.
 * @returns {{action: string, status?: string, reason?: string}} `continue` or `block`.
 */
function evaluateTddOrderGate(toplevel, transcriptPath, isAmend, tddState, command) {
    // On by default, everywhere. This used to require an allowlist at
    // ~/.claude/tdd-order-repos.json, and since that file was never created -- and
    // a read failure yielded an empty list -- the gate never ran anywhere at all.
    // `loadTddOrderRepos` is kept exported for callers, but no longer governs:
    // under default-on an opt-IN list has nothing left to say.
    if (!tddState.on) {
        return { action: 'continue', reason: 'step-off:' + tddState.source };
    }
    const stagedPaths = pathsInResultingCommit(isAmend);
    if (stagedPaths === null) {
        // Fail closed: a repo whose index cannot be read gets no TDD-order
        // verdict, and no verdict is not a pass.
        return { action: 'block', status: 'unreadable', reason: 'staged-paths-unreadable' };
    }
    if (stagedPaths.length === 0) {
        return { action: 'continue', reason: 'no-staged-paths' };
    }
    let result;
    let testDiffError = null;
    try {
        // Presence means the test diff ADDS a non-comment line, so read it. Only test paths
        // are diffed; with none, the classifier says `no_tests` without it.
        const testPaths = stagedPaths.filter(tddOrder.isTestFile);
        let testDiff = '';
        if (testPaths.length > 0) {
            const read = readStagedTestDiff(testPaths, isAmend, toplevel);
            testDiff = read.text;
            testDiffError = read.error;
        }
        result = tddOrder.classifyTddOrder({ stagedPaths, transcriptPath, testDiff });
    } catch (e) {
        // Fail closed: a classifier that throws gave no verdict, and no verdict
        // is not a pass. `continue` here would open every fast path below with
        // the mandate never checked.
        return {
            action: 'block',
            status: 'classifier-error',
            reason: 'classifier-error: ' + String((e && e.message) || e || 'unknown').split('\n')[0].slice(0, 200),
        };
    }
    // Block both code_first (impl edited before test) and no_tests (impl touched,
    // no test file in the diff). Together they mean every substantive code change
    // arrives with a paired test, edited in the right order.
    //
    // Order is read from the session transcript. With no transcript -- or when the
    // staged files were edited in an earlier session -- order is genuinely
    // unknowable, and the classifier returns `not_applicable` rather than guessing.
    // Presence is still checked in that case, because `no_tests` is decided from the
    // index alone: an unverifiable ORDER is not an excuse for a missing TEST.
    //
    // To bypass for a genuine edge case: `touch .claude/tdd-mandate.disabled` in the
    // repo, or add it to `exempt_repos` in ~/.claude/tdd-mandate.json. Both are
    // deliberate and visible in the tree or the config, rather than an environment
    // variable someone forgets is set.
    if (result.status === 'unreadable') {
        // The test diff could not be read: no verdict, and no verdict is not a pass.
        return {
            action: 'block',
            status: 'unreadable',
            reason: 'test-diff-unreadable: ' + (testDiffError || 'unknown'),
        };
    }
    // Two commits, test first: the test is in the commit before, not this one.
    if (result.status === 'no_tests' && priorCommitIsTestOnly(isAmend, toplevel)) {
        return { action: 'continue', reason: 'status:test-committed-first' };
    }
    // A declared refactor, only for `no_tests` (code_first is untouched): tests that
    // exist in HEAD and are unchanged here cover a change that adds none.
    if (result.status === 'no_tests') {
        const declared = declaredRefactorVerdict(command, stagedPaths, toplevel);
        if (declared) return declared;
    }
    if (result.status === 'code_first' || result.status === 'no_tests') {
        return {
            action: 'block',
            status: result.status,
            firstTestPath: result.firstTestPath || '',
            firstImplPath: result.firstImplPath || '',
            reason: result.status,
        };
    }
    return { action: 'continue', reason: 'status:' + result.status };
}

// ---------------------------------------------------------------------------
// Main (hook entrypoint)
// ---------------------------------------------------------------------------

function main() {
    let hookData = {};
    try { hookData = JSON.parse(fs.readFileSync(0, 'utf-8')); } catch (e) {}
    const input = hookData.tool_input?.command || '';

    const shape = commitCommand.classifyCommitCommand(input);
    if (shape.kind === 'not-a-commit') {
        process.exit(0);
    }

    // The steps resolver is the next decision after the not-a-commit exit,
    // before any effect: one read for both steps this hook hosts.
    const stepRead = steps.stepStates(['tdd-mandate', 'review-gate'], { cwd: process.cwd() });
    for (const w of stepRead.warnings) process.stderr.write('pre-commit-review: ' + w + '\n');
    const tddState = stepRead.states['tdd-mandate'];
    const reviewOn = stepRead.states['review-gate'].on;

    const hookTimer = timingLog.timer();
    // `agent`: the sub-agent type the commit was run in, from the hook input, else
    // "main". /sdlc:review-timing groups blocks by it.
    const hookMeta = { hook: 'pre-commit-review', agent: hookData.agent_type || AGENT_MAIN };
    function endHook(decision, extra) {
        timingLog.logEvent('hook.end', { ...hookMeta, decision, total_ms: hookTimer(), ...(extra || {}) });
    }
    // The one way out on a block: the decision on stdout for the harness,
    // the hook.end event for the timing log, then exit. Lock and marker
    // writes stay at the call sites, since each check decides differently.
    // `detail` is the cause within the gate, for the checks that have more than one.
    function block(via, reason, systemMessage, detail) {
        console.log(JSON.stringify(hookOutput.deny(reason, systemMessage)));
        endHook('block', detail ? { via, detail } : { via });
        process.exit(0);
    }
    timingLog.logEvent('hook.start', { ...hookMeta });

    // Both steps off: nothing here has a say. The only exit that skips the shape check.
    if (!tddState.on && !reviewOn) { endHook('approve', { via: 'step-off' }); approve(); }

    // Command shape: the index must be what will be committed. Deliberately no lock
    // and no marker: a retry with the same command shape must block again.
    if (shape.kind === 'unreliable') {
        block('command-unreliable', shape.reason,
            commitCommand.blockMessage(shape.reason), logDetail(shape.reason));
    }

    // Repository: not in one -> approve. "Could not tell" is not "not a
    // repo": a bad GIT_DIR or a broken git breaks every later read too, so
    // block here, with no lock and no marker.
    const repo = gitRead.locateRepo();
    // A `cd` before the commit may leave the repository the hook inspected.
    const cdReason = commitCommand.directoryChangeReason(shape.cds, process.cwd(), repo.toplevel);
    if (cdReason) {
        block('command-directory-change', cdReason,
            commitCommand.blockMessage(cdReason), logDetail(cdReason));
    }
    if (repo.notARepo) { endHook('approve', { via: 'repo-none' }); approve(); }
    if (!repo.gitDir) {
        const reason = 'Repository could not be located (' + repo.error + ')';
        block('repo-unreadable', reason,
            'PRE_COMMIT_REVIEW: ' + reason + ', so the commit cannot be checked. ' +
                'Retry; if it persists, check GIT_DIR/GIT_WORK_TREE, PATH, and the cwd.');
    }
    const gitDir = repo.gitDir;

    const MARKER_FILE = path.resolve(gitDir, '.claude-last-review');
    const LOCK_FILE = path.resolve(gitDir, '.claude-review-in-progress');

    // Staged code: none -> approve. An unreadable index is NOT
    // "no staged code": block outright, with no lock and no marker, so the
    // retry re-reads the index. Every later gate needs this list, so there
    // is nothing to fall through to.
    const staged = readStagedCodeFiles();
    if (staged.files === null) {
        const reason = 'Staged file list could not be read (' + staged.error + ')';
        timingLog.logEvent('staged_files_read', { ...hookMeta, ok: false, error: staged.error });
        block('staged-unreadable', reason,
            'PRE_COMMIT_REVIEW: ' + reason + ', so the commit cannot be checked. ' +
                'Retry; if it persists, check the repository state (index.lock, GIT_DIR, cwd).');
    }
    const codeFiles = staged.files;
    if (codeFiles.length === 0) { endHook('approve', { via: 'staged-no-code' }); approve(); }

    const toplevel = repo.toplevel;
    const policy = loadPolicy(toplevel);
    // All staged paths, the set review-config-cli.js reads, so the message and
    // the skill resolve the same rules. An unreadable index gives no paths.
    const stagedForConfig = () => getAllStagedPaths() || [];
    const diffHash = getStagedDiffHash();
    let coveragePath = findCoverageXml(toplevel);
    const covHash = coveragePath ? getCoverageXmlHash(coveragePath) : 'none';
    hookMeta.repo = toplevel || null;
    hookMeta.diff_hash_prefix = (diffHash || '').slice(0, 8);
    hookMeta.n_staged_files = codeFiles.length;

    // The TDD verdict reads the commit message (a declared refactor), which the
    // marker does not record. It is evaluated once, on first use, and the
    // gate below reuses it.
    let tddGateMemo = null;
    const currentTddGate = () => {
        if (!tddGateMemo) {
            tddGateMemo = evaluateTddOrderGate(toplevel, hookData.transcript_path, !!shape.amend, tddState, input);
        }
        return tddGateMemo;
    };
    // A marker approval, and a replayed lock note, must not hide a TDD verdict
    // that depends on the message: with the step on, they stand only when the
    // gate for THIS command says continue.
    const tddBlocksNow = () => tddState.on && currentTddGate().action !== 'continue';

    // Marker: a fresh PASS marker matching both hashes means the review passed.
    const markerBody = readMarkerBody(MARKER_FILE);
    const markerFresh = isFileFresh(MARKER_FILE, MARKER_MAX_AGE_MS);
    const markerFreshShort = isFileFresh(MARKER_FILE, BLOCK_MARKER_MAX_AGE_MS);
    if (reviewOn && markerFresh && markerBody) {
        const parts = markerBody.split('\n');
        if (parts[0] === 'PASS' && parts.length >= 3 && diffHash) {
            // Checked before the in-flight lock below: the block that asked for
            // this review left a lock for the same diff, which would otherwise
            // answer with the generic review-in-flight reason. The lock stays,
            // so the round-1 rerun's marker approves and releases it.
            if (parts[1] === diffHash && parts[2] === covHash && DEEP_ROUND_ONE.test(parts[3] || '')) {
                const reason = 'Round 1 runs on ' + agent('code-reviewer') + ', not ' +
                    agent('code-reviewer-deep') + '. Rerun round 1 with ' + REVIEW_CMD + ' --fresh (no --deep).';
                block('deep-round-one', reason,
                    'PRE_COMMIT_REVIEW: ' + reason + ' ' + roundsPolicy(resolveRounds(toplevel, stagedForConfig())) +
                    ' On TDD_GATE: PASS ' + STAGED_COMPARE +
                    markerRecipe(MARKER_FILE, coveragePath, 'code-reviewer:round1:PASS') + TAG_NOTE + '.');
            }
            // The round cap: a marker for a round past maxRounds is not accepted.
            // The lock stays, as for a deep round-1 marker. The owner decides.
            const markerRoundNo = tagRound(parts[3]);
            if (parts[1] === diffHash && parts[2] === covHash && markerRoundNo !== null) {
                const rounds = resolveRounds(toplevel, stagedForConfig());
                const cap = rounds.round1.maxRounds;
                if (markerRoundNo > cap) {
                    const layer = cap === reviewConfig.DEFAULTS.maxRounds
                        ? 'the default'
                        : 'set in ' + reviewConfig.CONFIG_NAME;
                    const reason = 'Review round ' + markerRoundNo + ' exceeds the cap of ' + cap + ' (' + layer + ')';
                    block('round-cap-exceeded', reason,
                        'PRE_COMMIT_REVIEW: ' + reason + '. This marker is not accepted. The owner decides: ' +
                        'fix the open items and accept with the gap named in the commit message, or raise ' +
                        'maxRounds in ' + reviewConfig.CONFIG_NAME + ' (repo: .claude/' + reviewConfig.CONFIG_NAME +
                        ', user: ~/.claude/' + reviewConfig.CONFIG_NAME + ').');
                }
            }
            if (parts[1] === diffHash && parts[2] === covHash && !tddBlocksNow()) {
                // The review this lock was written for has passed: measure it
                // (lock -> marker match is the sub-agent's wall clock) and
                // release it.
                const lock = readLock(LOCK_FILE);
                if (lock && lock.at !== null) {
                    timingLog.logEvent('review.completed_inferred', {
                        ...hookMeta, duration_ms: Date.now() - lock.at, marker_tag: parts[3] || null,
                    });
                }
                try { fs.unlinkSync(LOCK_FILE); } catch (e) {}
                appendFastPassLog(gitDir, 'hash-short-circuit', (diffHash || '').slice(0, 8), codeFiles.length);
                endHook('approve', { via: 'marker-match', marker_tag: parts[3] || null });
                approve();
            }
        }
        // Repeat only when nothing this hook checks has changed. A marker
        // from before the coverage hash was recorded (three lines) repeats
        // on the diff alone, as it always did. A message that carries a
        // `Refactor:` declaration is a further input (the verdict reads it), so
        // it is never answered from a prior block: the checks run again.
        const messageDeclares = tddState.on &&
            commitMessage.readCommitMessages(input).texts.some(tddOrder.looksLikeRefactorDeclaration);
        if (parts[0] === 'BLOCK' && parts.length >= 2 && diffHash &&
            markerFreshShort && parts[1] === diffHash && !messageDeclares &&
            (parts[3] === undefined || parts[3] === covHash)) {
            const priorReason = parts[2] || 'prior block (no reason recorded)';
            timingLog.logEvent('review.requested', { ...hookMeta, via: 'marker-block-repeat' });
            block('marker-block-repeat', 'Same diff blocked < 30s ago',
                'PRE_COMMIT_REVIEW: ' + priorReason + '. Nothing this hook checks has changed since ' +
                '(the staged diff and coverage.xml). Address the block above and retry, or run `rm ' +
                MARKER_FILE + '` to re-run the checks now.');
        }
    }

    // Review in flight: a fresh lock for THIS diff and no matching marker.
    // Block until the marker matches (the check above) or the requester removes the
    // lock. A lock written for a different diff is stale: the diff changed
    // after the block, so every gate below gets its normal chance.
    // Review off: no lock is read, removed or written; a later on-state finds none of ours.
    const lock = reviewOn ? readLock(LOCK_FILE) : null;
    if (lock && lock.fresh) {
        if (lock.diffHash && diffHash && lock.diffHash === diffHash && tddBlocksNow()) {
            // Same diff, but this message fails the TDD gate: the gate below
            // answers. The lock stays for the retry that fixes the message.
        } else if (lock.diffHash && diffHash && lock.diffHash === diffHash) {
            // The stored note carries the declared-refactor line of the message
            // that wrote the lock. Re-state it from the current message.
            const note = lock.note.replace(DECLARED_LINE_RE, '') +
                (tddState.on ? declaredRefactorLine(currentTddGate()) : '');
            const ago = lock.at !== null ? Math.round((Date.now() - lock.at) / 1000) : null;
            const reason = 'A review was requested' + (ago !== null ? ' ' + ago + 's ago' : '') +
                ' for this exact staged diff and no PASS marker matches it';
            block('review-in-flight', reason,
                'PRE_COMMIT_REVIEW: ' + note + reason + '. Finish that review and, on ' +
                    'TDD_GATE: PASS, ' + STAGED_COMPARE + markerRecipe(MARKER_FILE, coveragePath, 'code-reviewer:round1:PASS') +
                    TAG_NOTE + '; or run `rm ' +
                    shellQuote(LOCK_FILE) + '` to request a fresh review.');
        }
        if (!(lock.diffHash && diffHash && lock.diffHash === diffHash)) {
            try { fs.unlinkSync(LOCK_FILE); } catch (e) {}
        }
    }

    // The TDD mandate, on by default in every repository. See
    // evaluateTddOrderGate and the `steps.tdd` switch (lib/steps.js) for the rule and
    // the two ways out.
    //
    // It runs BEFORE every fast path. It used to run after the classifier, so a
    // diff the classifier called trivial was approved -- and given a PASS marker --
    // without the mandate ever being asked. No approval below this point may skip
    // it: every fast path also checks that the verdict is `continue`.
    const tddGate = currentTddGate();
    timingLog.logEvent('tdd_order_gate', {
        ...hookMeta,
        action: tddGate.action,
        status: tddGate.status || null,
        reason: tddGate.reason,
    });
    if (tddGate.action === 'block') {
        // No BLOCK marker when the gate reached no verdict (an unreadable
        // index, a classifier that threw): the retry must re-check. And never a
        // review lock: this asks for a test, not a review, and a lock would turn
        // the retry into review-in-flight, which runs before this gate and
        // offers the marker -- a way past the mandate.
        const noVerdict = tddGate.status === 'unreadable' || tddGate.status === 'classifier-error';
        let reason;
        let remedy;
        if (tddGate.status === 'unreadable' && /^test-diff-unreadable/.test(tddGate.reason || '')) {
            reason = 'TDD gate: the staged test diff could not be read (' +
                tddGate.reason.replace(/^test-diff-unreadable: /, '') + '), so the commit cannot be checked.';
            remedy = ' Retry; if it persists, check the repository state (index.lock, GIT_DIR, cwd).';
        } else if (tddGate.status === 'unreadable') {
            reason = 'TDD gate: staged file list could not be read, so the commit cannot be checked.';
            remedy = ' Retry; if it persists, check the repository state (index.lock, GIT_DIR, cwd).';
        } else if (tddGate.status === 'classifier-error') {
            reason = 'TDD gate: the TDD check failed (' + tddGate.reason + '), so the commit cannot be checked.';
            remedy = ' Report this; the check is in lib/tdd-order.js.';
        } else if (tddGate.status === 'no_tests') {
            reason = 'TDD gate: no_tests commit blocked. ' + (tddGate.refactorProblem ||
                'Impl files were touched but the test diff adds no non-comment line.');
            remedy = ' Add a paired test for the change before committing; an empty test file, ' +
                'blank lines or comments do not count. A test committed on its own in the ' +
                'commit just before also counts.';
        } else {
            const detail = (tddGate.firstTestPath && tddGate.firstImplPath)
                ? ' Impl ' + sanitizePath(tddGate.firstImplPath) +
                  ' was edited before test ' + sanitizePath(tddGate.firstTestPath) + '.'
                : '';
            reason = 'TDD gate: code_first commit blocked.' + detail;
            remedy = ' Split the commit: stage and commit the test on its own first, then ' +
                'the implementation as the next commit.';
        }
        if (!noVerdict && reviewOn) {
            writeBlockMarker(MARKER_FILE, diffHash, coveragePath, 'tdd-order: ' + tddGate.status);
        }
        timingLog.logEvent('review.requested', { ...hookMeta, via: 'tdd-order' });
        block('tdd-order', reason,
            'PRE_COMMIT_REVIEW: ' + reason + remedy +
                ' To exempt this repository: touch .claude/tdd-mandate.disabled, or add it' +
                ' to exempt_repos in ~/.claude/tdd-mandate.json. To switch the TDD gate off' +
                ' everywhere, set steps.tdd off (' + cmd('steps') + ').', logDetail(tddGate.status));
    }
    // Review off, TDD passed: approve with no marker and no lock written.
    // With the review step off, a declared refactor is approved after the ref
    // checks in the TDD gate and gets no review (its refs are not run).
    if (!reviewOn && tddGate.action === 'continue') { endHook('approve', { via: 'step-off' }); approve(); }
    // A declared refactor always gets the full review: no fast path approves it.
    const tddAllowsFastPath = tddGate.action === 'continue' && tddGate.status !== 'declared-refactor';

    // Classifier: trivial-diff fast path over the staged CODE files only.
    // A read failure (null) is not an empty diff: skip the fast path and let
    // the review gates below decide. The note is carried into the default
    // block message so the developer can see why the fast path was skipped.
    const diffRead = readStagedDiff(codeFiles, { cwd: toplevel });
    timingLog.logEvent('staged_diff_read', {
        ...hookMeta, bytes: diffRead.bytes, ok: diffRead.text !== null, error: diffRead.error,
    });
    // Why no fast path applied, prepended to the review-required message. Three
    // reasons reach it: the diff could not be read, it holds a language the
    // classifier cannot model, or coverage passed but does not cover everything
    // staged.
    let fastPathSkipNote = '';
    let semanticNote = '';
    if (diffRead.text === null) {
        fastPathSkipNote = 'Staged diff could not be read (' + diffRead.error + '), so the trivial-diff fast path was skipped. ';
    } else if (!codeFiles.every(classifierUnderstands)) {
        // Fail closed on a language the classifier has no comment syntax for. A
        // shell diff has no line it could prove trivial, and must not reach a
        // fast path through a language table that does not describe it.
        const unreadable = codeFiles.filter(f => !classifierUnderstands(f));
        fastPathSkipNote = 'Staged diff includes ' + unreadable.length + ' file(s) the ' +
            'classifier cannot read (' + briefPathList(unreadable, 3) + '), so both fast paths were skipped. ';
    } else {
        // Counts NON-TRIVIAL lines: anything but blank lines and whole comments.
        const classification = classifyDiff(diffRead.text);
        semanticNote = ' (' + classification.semanticAdded + ' non-trivial lines added, ' +
            classification.semanticRemoved + ' removed)';
        let fastPathReason = null;
        if (classification.semanticAdded === 0 && classification.semanticRemoved === 0) {
            fastPathReason = 'trivial-diff';
        } else if (
            // Presentational (Q1: kept, opt-in, off by default): at most
            // trivial_line_threshold non-trivial added lines, none removed, and
            // every staged code file inside a configured presentational_paths glob.
            classification.semanticAdded <= policy.trivial_line_threshold &&
            classification.semanticRemoved === 0 &&
            policy.presentational_paths.length > 0 &&
            codeFiles.every(f => matchesAnyGlob(f, policy.presentational_paths))
        ) {
            fastPathReason = 'presentational';
        }
        if (fastPathReason && tddAllowsFastPath) {
            writeMarker(MARKER_FILE, diffHash, covHash, fastPathReason);
            appendFastPassLog(gitDir, fastPathReason, (diffHash || '').slice(0, 8), codeFiles.length);
            endHook('approve', { via: 'classifier-' + fastPathReason });
            approve();
        }
    }

    // Tests-only deferral, on by default. A commit whose staged code is only test files
    // that add test code is approved with no review of its own: a test-first
    // change is two commits, and reviewing each cost two full reviews. The
    // review of the next commit is told to read this one (deferredTestsLine).
    // It needs a diff the classifier can read, like the fast path above, and it
    // never applies to an amend, which rewrites a commit that may hold more.
    const deferTestsOnly = deferTestsOnlyEnabled(toplevel);
    const diffReadable = diffRead.text !== null && codeFiles.every(classifierUnderstands);
    if (deferTestsOnly && diffReadable && tddAllowsFastPath && !shape.amend && stagedIsTestsOnly(toplevel)) {
        writeMarker(MARKER_FILE, diffHash, covHash, VIA_TESTS_ONLY_DEFERRED);
        appendFastPassLog(gitDir, VIA_TESTS_ONLY_DEFERRED, (diffHash || '').slice(0, 8), codeFiles.length);
        endHook('approve', { via: VIA_TESTS_ONLY_DEFERRED });
        approve();
    }
    const deferredLine = deferTestsOnly ? deferredTestsLine(!!shape.amend, toplevel) : '';

    // Coverage: hook-level threshold check (Python only, coverage.xml must exist).
    // Passes if diff-cover exits 0 AND per-file branch coverage on staged
    // files meets the policy threshold AND coverage.xml is fresher than any
    // staged source file. Also passes when diff-cover exits non-zero but
    // produces no uncovered lines (empty-gap false-positive guard). Fails
    // with actionable gaps => gap-patching dispatch.
    //
    // Staleness handling: if coverage.xml is older than any staged file and
    // the repo has a hygiene cov check configured, wait for the parallel
    // hygiene hook to refresh coverage.xml (no duplicate pytest-cov). Block
    // with a clear message when there's no hygiene cov check or the wait
    // times out (typically because hygiene's earlier checks failed).
    let effectiveCovHash = covHash;
    // Only files coverage.xml can measure. A shell-only commit used to make
    // coverage look stale, and since the hygiene cov check is itself guarded on
    // staged Python, nothing would ever refresh it: the hook waited out
    // COV_WAIT_TIMEOUT_MS (two minutes by default) and then blocked with advice
    // the developer could not act on.
    const covFiles = codeFiles.filter(coverageMeasurable);
    covGate: if (coveragePath && covFiles.length > 0) {
        const covStat = (() => { try { return fs.statSync(coveragePath); } catch (e) { return null; } })();
        const newestStagedMtime = covFiles
            .map(f => { try { return fs.statSync(path.join(toplevel, f)).mtimeMs; } catch (e) { return 0; } })
            .reduce((a, b) => Math.max(a, b), 0);
        let coverageFresh = covStat && covStat.mtimeMs >= newestStagedMtime;
        if (!coverageFresh) {
            // Hygiene hook runs pytest-cov in parallel; wait for it to refresh
            // coverage.xml rather than running pytest twice in parallel.
            const hygieneCfg = loadHygieneRepoCfg(toplevel);
            const deferToHygiene = hygieneHasCovCheck(hygieneCfg);
            const waitTimer = timingLog.timer();
            if (deferToHygiene) {
                const waitTimeoutMs = parseInt(process.env.COV_WAIT_TIMEOUT_MS || String(COV_WAIT_DEFAULT_MS), 10);
                const fresh = pollForFreshCoverage(coveragePath, newestStagedMtime, waitTimeoutMs);
                timingLog.logEvent('regen.coverage', {
                    ...hookMeta,
                    duration_ms: waitTimer(),
                    attempted: true,
                    success: fresh,
                    via: 'wait-for-hygiene',
                });
                if (!fresh && !fs.existsSync(coveragePath)) {
                    // coverage.xml vanished while waiting: treat it as absent, as
                    // when findCoverageXml returns null at the start.
                    coveragePath = null;
                    break covGate;
                }
                if (fresh) {
                    try {
                        const newStat = fs.statSync(coveragePath);
                        coverageFresh = newStat.mtimeMs >= newestStagedMtime;
                        effectiveCovHash = getCoverageXmlHash(coveragePath);
                    } catch (e) { coverageFresh = false; }
                }
            } else {
                timingLog.logEvent('regen.coverage', {
                    ...hookMeta,
                    duration_ms: waitTimer(),
                    attempted: false,
                    success: false,
                    via: 'no-hygiene-config',
                });
            }
            if (!coverageFresh) {
                // No review lock: this asks for fresh coverage, not a review. A
                // lock would send the retry to review-in-flight, which runs
                // before this gate, never measures coverage, and offers the marker.
                timingLog.logEvent('review.requested', { ...hookMeta, via: 'coverage-stale' });
                const blockTag = deferToHygiene ? 'wait-for-hygiene timed out' : 'no hygiene cov check';
                writeBlockMarker(MARKER_FILE, diffHash, coveragePath, 'coverage-stale: ' + blockTag);
                const reason = deferToHygiene
                    ? 'Hygiene did not produce fresh coverage.xml in time'
                    : 'coverage.xml is stale (older than staged files) and no hygiene cov check is configured';
                const guidance = deferToHygiene
                    ? ' Wait for the hygiene hook to finish or check why it failed (ruff/pytest), then retry the commit.'
                    : ' Regenerate manually: pytest --cov --cov-branch --cov-report=xml -q (or run ' + cmd('commit-prep') + ').';
                block('coverage-stale', reason,
                    'PRE_COMMIT_REVIEW: ' + reason + '.' + guidance);
            }
        }
        const dcTimer = timingLog.timer();
        const dc = runDiffCover(coveragePath, toplevel, policy.diff_cover_threshold);
        const dcDurationMs = dcTimer();
        const minBranchCov = readBranchCoverage(coveragePath, codeFiles, toplevel);
        const branchCovOk = minBranchCov === null || minBranchCov >= policy.branch_cover_threshold;
        timingLog.logEvent('diff_cover', {
            ...hookMeta,
            duration_ms: dcDurationMs,
            status: dc.status,
            branch_cov_ok: !!branchCovOk,
            min_branch_cov: minBranchCov,
        });
        const dcRan = dc.status !== null;
        const dcOk = dc.status === 0;
        const uncovered = dcRan ? extractUncovered(dc.parsed) : [];
        // Empty-gap guard: diff-cover sometimes returns non-zero exit while the
        // src_stats payload reports no uncovered lines (e.g. its
        // total_percent_covered metric is below threshold but every individual
        // line is covered). Dispatching a gap-patching sub-agent in that case
        // wastes ~3 minutes "fixing" nothing. If branch coverage is also fine,
        // approve as thresholds-met-empty-gap.
        const haveActionableGap = uncovered.length > 0 || (minBranchCov !== null && !branchCovOk);
        // This is the THIRD fast path, and it needs the same guard as the two
        // classifier ones. `covFiles.length > 0` is satisfied by a single staged
        // `.py`, and readBranchCoverage counts a file absent from coverage.xml as
        // 100% -- so `app.py` staged beside a `deploy.sh` containing
        // `rm -rf "$HOME/.claude"` was approved and given a `thresholds-met` PASS
        // marker, for a file neither diff-cover nor the classifier ever read. The
        // marker is the worse half: it opens the gate on the retry.
        //
        // Only the APPROVAL is withheld. The gap-block below stays unconditional:
        // a coverage gap is still a gap whatever else is staged.
        const allCoverable = codeFiles.every(coverageMeasurable);
        // Coverage measured the working tree. Wherever it passed, check that it
        // measured the index: a file it ran that the index does not hold -- an
        // unstaged test, an edited module -- would let the fast path approve a
        // commit without it. Drift withholds the approval, and the note carries
        // the files into the review-required message, so the scope review
        // reading the index is told what the index lacks. That holds on every
        // path coverage passed on, not only the fast path's.
        const drift = (dcRan && !haveActionableGap)
            ? readCoverageDrift(toplevel) : { files: [], ignored: [], error: null };
        if (drift.files === null) {
            fastPathSkipNote += 'Unstaged and untracked files could not be read (' + drift.error +
                '), so coverage.xml cannot be matched to the index and the coverage fast path was skipped. ';
        } else if (drift.files.length > 0) {
            fastPathSkipNote += 'Coverage thresholds are met, but coverage.xml was ' +
                'measured with files the index does not hold (' + briefPathList(drift.files, 5) +
                '), so the coverage fast path was skipped and a review of the staged diff will not see them. ' +
                'If they belong in this commit, stage them with ' +
                '`git add` (its own command) and retry. If not, set them aside with `git stash push ' +
                '--keep-index --include-untracked`, rerun coverage and retry, then `git stash pop` after ' +
                'the commit. ';
            if (drift.ignored.length > 0) {
                fastPathSkipNote += 'Of these, the following are gitignored, so `git add` refuses them ' +
                    'and the stash leaves them: ' + briefPathList(drift.ignored, 5) +
                    '. Move them to a path git does not ignore, or `git add -f` them if they belong in the commit. ';
            }
        }
        if (dcRan && !haveActionableGap && allCoverable && tddAllowsFastPath &&
            drift.files !== null && drift.files.length === 0) {
            const tag = dcOk ? 'thresholds-met' : 'thresholds-met-empty-gap';
            writeMarker(MARKER_FILE, diffHash, effectiveCovHash, tag);
            appendFastPassLog(gitDir, tag, (diffHash || '').slice(0, 8), codeFiles.length);
            endHook('approve', { via: 'coverage-' + tag });
            approve();
        }
        if (dcRan && !haveActionableGap && !allCoverable) {
            // Coverage is satisfied for what it can measure, but the diff also
            // carries files it cannot. Fall through to the review gate rather than
            // approving on partial evidence.
            const unmeasurable = codeFiles.filter(f => !coverageMeasurable(f));
            fastPathSkipNote += 'Coverage thresholds are met for the measurable files, but ' +
                unmeasurable.length + ' staged file(s) are outside coverage (' +
                briefPathList(unmeasurable, 3) + '), so the commit still needs a review. ';
        }
        if (dcRan && haveActionableGap) {
            // Coverage gap: gap-patching dispatch.
            const uncoveredSummary = uncovered.length
                ? uncovered.map(u => `${sanitizePath(u.file)}:${u.lines.slice(0, 10).join(',')}`).join(' ')
                : '(no per-file detail)';
            const branchNote = (!branchCovOk)
                ? ` Branch coverage ${minBranchCov.toFixed(1)}% < ${policy.branch_cover_threshold}% threshold.`
                : '';
            // No review lock: no review was requested, and the lock's retry
            // message says to write the marker on TDD_GATE: PASS. The retry
            // instead comes back through this gate, which measures again.
            timingLog.logEvent('review.requested', { ...hookMeta, via: 'coverage-gap-patch' });
            writeBlockMarker(MARKER_FILE, diffHash, coveragePath, 'coverage-gap-patch: ' + uncovered.length + ' uncovered file(s)');
            block('coverage-gap-patch', 'Coverage thresholds not met',
                'PRE_COMMIT_REVIEW: diff-cover reported uncovered lines.' + branchNote +
                    ' Dispatch ONE gap-patching sub-agent per the <gap-patching-mode> section of the ' +
                    skill('code-review-pre-commit') + ' skill. Thresholds: diff-cover ' + policy.diff_cover_threshold +
                    '%, branch ' + policy.branch_cover_threshold + '%. Uncovered: ' + uncoveredSummary +
                    '.' + GAP_PATCH_REMEDY);
        }
        // dc.status === null: diff-cover absent or errored. Fall through to the default block.
    }

    // Review required: nothing above approved. Write the lock and say how to proceed.
    timingLog.logEvent('review.requested', { ...hookMeta, via: 'review-required' });
    writeLock(LOCK_FILE, diffHash, fastPathSkipNote + deferredLine + declaredRefactorLine(tddGate));
    const fileList = codeFiles.map(sanitizePath).join(', ');
    let reason;
    if (markerFresh && markerBody === '') {
        reason = 'Review marker is empty. Run ' + REVIEW_CMD + ' --fresh and write the marker with the printf command below if the review passes.';
    } else if (markerFresh && markerBody && !['PASS', 'BLOCK'].includes(markerBody.split('\n')[0])) {
        // BLOCK is this hook's own repeat marker, not a review: reading it as one
        // said a review had failed when none had run.
        reason = 'Last review did not pass the review gate (marker body: ' + markerBody.split('\n')[0] + '). Fix the failing items and rerun ' + REVIEW_CMD + ' --fresh.';
    } else if (markerFresh && markerBody && markerBody.split('\n').length < 3) {
        reason = 'Review marker has no hashes (a legacy one-line PASS no longer approves). Rerun the review and write the marker with the printf command below.';
    } else {
        reason = 'Code review required before commit';
    }
    reason = fastPathSkipNote + reason;
    writeBlockMarker(MARKER_FILE, diffHash, coveragePath, 'review-required: ' + reason.split('\n')[0].slice(0, 120));
    block('review-required', reason,
        'PRE_COMMIT_REVIEW: ' + fastPathSkipNote + 'Run ' + REVIEW_CMD + ' --fresh on the ' +
        'staged files: ' + fileList + semanticNote + '. ' + deferredLine + declaredRefactorLine(tddGate) + testsAddedLine(diffRead.text, policy.max_tests_per_commit) + ' ' + roundsPolicy(resolveRounds(toplevel, stagedForConfig())) +
        ' On TDD_GATE: PASS ' + STAGED_COMPARE + markerRecipe(MARKER_FILE, coveragePath, 'code-reviewer:round1:PASS') +
        TAG_NOTE + '. On TDD_GATE: FAIL do not write the marker. Either way, record the round by running ' +
        'exactly: ' + TIMING_CMD + ' (fill in the placeholders).',
        markerStateForLog(markerBody, markerFresh, diffHash, covHash));
}

if (require.main === module) {
    main();
}

module.exports = {
    COV_WAIT_DEFAULT_MS,
    markerStateForLog,
    briefPathList,
    ...classifier,
    SOURCE_EXTENSIONS,
    isSourcePath,
    readBranchCoverage,
    readCoverageDrift,
    pollForFreshCoverage,
    hygieneHasCovCheck,
    isCovCheck,
    extractUncovered,
    loadTddOrderRepos,
    repoIsOptedIn,
    evaluateTddOrderGate,
    readStagedTestDiff,
    readStagedDiff,
    getStagedDiff,
    readStagedCodeFiles,
    getAllStagedPaths,
    markerRecipe,
    readLock,
    writeLock,
};
