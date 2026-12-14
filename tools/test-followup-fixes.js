// Tests for tools/lib/followup-fixes.js (pure analysis) and tools/followup-fixes.js (CLI).
// Run: node tools/test-followup-fixes.js
'use strict';

require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { analyze, classify, summarisePrs } = require('./lib/followup-fixes.js');

const CLI = path.join(__dirname, 'followup-fixes.js');
const DAY = 86400;
const NOW = 1800000000;
const CAVEAT = 'Heuristic: fix commits are found by subject pattern. An escape links a fix to the last commit that touched each of its files; gate fixes (fixExcludePattern) are excluded from the first rate; tune fixPattern, fixExcludePattern, windowDays, minSharedFiles and hotFilePercent with /sdlc:followup-fixes set.';
const FIX_PATTERN = '\\b(fix|fixes|hotfix|bugfix|revert)\\b';
const EXCLUDE_PATTERN = 'sonar|gitar|review|\\bruff\\b|\\blint\\b|fix round|\\bpr ?#?\\d+\\b';
const CFG = { now: NOW, windowDays: 14, lookbackDays: 90, minSharedFiles: 1, fixPattern: FIX_PATTERN, hotFilePercent: 30, fixExcludePattern: EXCLUDE_PATTERN };
const SHA_KEY = 'escapedShas';
const GIT = 'git';
const HOT_REPO_COMMITS = 22;
const MAIN = 'main';
const GIT_IDENT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
let passed = 0;
let failed = 0;

// Records one check.
// Args: name (string), cond (boolean), detail (any value shown on failure).
// Returns: undefined.
function ok(name, cond, detail) {
    if (cond) { passed += 1; console.log('  PASS: ' + name); }
    else { failed += 1; console.log('  FAIL: ' + name + (detail !== undefined ? ' -- ' + JSON.stringify(detail) : '')); }
}

// Builds a commit whose timestamp is daysAgo days before NOW.
// Args: sha (string), daysAgo (number), subject (string), files (string[]).
// Returns: { sha, ts, subject, files }.
function c(sha, daysAgo, subject, files) {
    return { sha, ts: NOW - daysAgo * DAY, subject, files };
}

// Runs a command with extra environment variables.
// Args: cmd (string), args (string[]), env (object of extra variables), cwd (string).
// Returns: the spawnSync result with string stdout and stderr.
function run(cmd, args, env, cwd) {
    return spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, cwd });
}

// Makes a scratch repo: one change commit 85 days before NOW, then one fix commit.
// Args: tmp (string, parent directory), fixAfterDays (number, days between the two).
// Returns: the repo path (string).
function makeRepo(tmp, fixAfterDays) {
    const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
    run(GIT, ['init', '-q'], {}, repo);
    const commitAt = (msg, ts) => {
        fs.writeFileSync(path.join(repo, 'a.js'), msg + '\n');
        const stamp = `${ts} +0000`;
        const env = { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
        run(GIT, ['add', 'a.js'], env, repo);
        run(GIT, ['commit', '-q', '-m', msg], env, repo);
    };
    const t0 = NOW - 85 * DAY;
    commitAt('add a', t0);
    commitAt('fix a', t0 + fixAfterDays * DAY);
    return repo;
}

// Makes a scratch repo from steps run in order with fixed dates.
// Args: tmp (string, parent directory), steps ([kind, arg, daysAgo, file?][], oldest first). kind is
//   'commit' (arg is the subject; rewrites file), 'branch' (arg is a new branch name, checked out
//   from HEAD), 'checkout' (arg is a branch), or 'merge' (arg is a branch merged with --no-ff).
// Returns: the repo path (string); the first branch is MAIN.
function makeStepRepo(tmp, steps) {
    const repo = fs.mkdtempSync(path.join(tmp, 'step-'));
    run(GIT, ['init', '-q', '-b', MAIN], {}, repo);
    steps.forEach(([kind, arg, daysAgo, file], i) => {
        const stamp = `${NOW - daysAgo * DAY} +0000`;
        const env = { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp, ...GIT_IDENT };
        if (kind === 'commit') {
            fs.writeFileSync(path.join(repo, file), `${i}\n`);
            run(GIT, ['add', file], env, repo);
            run(GIT, ['commit', '-q', '-m', arg], env, repo);
        } else if (kind === 'branch') run(GIT, ['checkout', '-q', '-b', arg], env, repo);
        else if (kind === 'checkout') run(GIT, ['checkout', '-q', arg], env, repo);
        else run(GIT, ['merge', '--no-ff', '-q', '-m', `Merge ${arg}`, arg], env, repo);
    });
    return repo;
}

// Makes a scratch repo with one commit per row, each rewriting the row's file.
// Args: tmp (string, parent directory), rows ([subject, file, daysAgo][], oldest first).
// Returns: the repo path (string).
function makeSeqRepo(tmp, rows) {
    const repo = fs.mkdtempSync(path.join(tmp, 'seq-'));
    run(GIT, ['init', '-q'], {}, repo);
    rows.forEach(([subject, file, daysAgo], i) => {
        fs.writeFileSync(path.join(repo, file), `${i}\n`);
        const stamp = `${NOW - daysAgo * DAY} +0000`;
        const env = { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
        run(GIT, ['add', file], env, repo);
        run(GIT, ['commit', '-q', '-m', subject], env, repo);
    });
    return repo;
}

// Makes a scratch repo of HOT_REPO_COMMITS commits that all touch VERSION.
// Args: tmp (string, parent directory).
// Returns: the repo path (string).
function makeHotRepo(tmp) {
    const repo = fs.mkdtempSync(path.join(tmp, 'hot-'));
    run(GIT, ['init', '-q'], {}, repo);
    for (let i = 0; i < HOT_REPO_COMMITS; i++) {
        fs.writeFileSync(path.join(repo, 'VERSION'), `${i}\n`);
        fs.writeFileSync(path.join(repo, `f${i}.js`), `${i}\n`);
        const stamp = `${NOW - (85 - i) * DAY} +0000`;
        const env = { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
        run(GIT, ['add', '.'], env, repo);
        run(GIT, ['commit', '-q', '-m', `add ${i}`], env, repo);
    }
    return repo;
}

// Builds n commits that all touch version.json: c1 also touches a.txt, c2 only
// version.json, a fix 35 days ago touches a.txt and version.json.
// Args: n (number, total commits including the fix).
// Returns: commit array.
function hotSet(n) {
    const out = [c('c1', 40, 'add a', ['version.json', 'a.txt']), c('c2', 39, 'add b', ['version.json'])];
    for (let i = 3; i < n; i++) out.push(c(`c${i}`, 60 + i % 20, `add ${i}`, ['version.json', `f${i}.txt`]));
    out.push(c('fx', 35, 'fix a', ['a.txt', 'version.json']));
    return out;
}

// Builds 20 commits where `hot` of them touch shared.txt (the first change and the fix always do).
// Args: hot (number, commits touching shared.txt including those two).
// Returns: commit array of 20.
function sharedSet(hot) {
    const out = [c('c0', 40, 'add', ['shared.txt'])];
    for (let i = 1; i < 19; i++) out.push(c(`c${i}`, 60 + i % 20, `add ${i}`, i < hot - 1 ? ['shared.txt', `g${i}.txt`] : [`g${i}.txt`]));
    out.push(c('fx', 35, 'fix', ['shared.txt']));
    return out;
}

// Table of pure analysis cases, plus the fixShas and topFiles outputs.
// Args: none. Returns: undefined.
function testLibTable() {
    console.log('lib table');
    const cases = [
        ['a same file in window', [c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'fix x', ['a.js'])], {}, { changeCommits: 1, escaped: 1, unattributedFixes: 0 }],
        ['b fix outside window', [c('c1', 40, 'add x', ['a.js']), c('f1', 20, 'fix x', ['a.js'])], {}, { changeCommits: 1, escaped: 0, unattributedFixes: 1 }],
        ['c different file', [c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'fix y', ['b.js'])], {}, { changeCommits: 1, escaped: 0, unattributedFixes: 1 }],
        // d: a fix with no counted file is no longer a fix, so it is not unattributed either (reported as non-code).
        ['d only features and md overlap', [c('c1', 40, 'add x', ['features/x.md', 'README.md']), c('f1', 35, 'fix x', ['features/x.md', 'README.md'])], {}, { changeCommits: 1, escaped: 0, fixCommits: 0, unattributedFixes: 0, nonCodeFixCommits: 1 }],
        ['e minSharedFiles 2 with one shared', [c('c1', 40, 'add x', ['a.js', 'b.js']), c('f1', 35, 'fix x', ['a.js'])], { minSharedFiles: 2 }, { changeCommits: 1, escaped: 0 }],
        ['f young change left out', [c('c1', 5, 'add x', ['a.js']), c('f1', 2, 'fix x', ['a.js'])], {}, { changeCommits: 0, escaped: 0 }],
        ['g no change commits', [c('f1', 35, 'fix x', ['a.js'])], {}, { changeCommits: 0, rate: null, fixCommits: 1 }],
        ['h two fixes one change', [c('c1', 40, 'add x', ['a.js']), c('f1', 38, 'fix x', ['a.js']), c('f2', 36, 'Fix x again', ['a.js'])], {}, { changeCommits: 1, escaped: 1, rate: 1 }],
        // h: 'Fixed' left the default fixPattern, so the second subject now reads 'Fix'.
        ['i last toucher only: c1, c2, fix on a.js', [c('c1', 40, 'add x', ['a.js']), c('c2', 38, 'add y', ['a.js']), c('f1', 35, 'fix x', ['a.js'])], {}, { changeCommits: 2, escaped: 1, [SHA_KEY]: ['c2'] }],
        ['j last toucher outside the window: neither escapes', [c('c1', 40, 'add x', ['a.js']), c('c2', 30, 'add y', ['a.js']), c('f1', 15, 'fix x', ['a.js'])], {}, { changeCommits: 2, escaped: 0, unattributedFixes: 1 }],
        ['k minSharedFiles 2: one commit last-touched both files', [c('c1', 40, 'add x', ['a.js', 'b.js']), c('f1', 35, 'fix x', ['a.js', 'b.js'])], { minSharedFiles: 2 }, { escaped: 1, [SHA_KEY]: ['c1'] }],
        ['l minSharedFiles 2: last touchers differ per file', [c('c1', 40, 'add x', ['a.js', 'b.js']), c('c2', 38, 'add y', ['a.js']), c('f1', 35, 'fix x', ['a.js', 'b.js'])], { minSharedFiles: 2 }, { escaped: 0, unattributedFixes: 1 }],
        ['m gate fix: Sonar subject', [c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'Sonar fixes: a', ['a.js'])], {}, { fixCommits: 0, gateFixCommits: 1, escaped: 0, escapedWithGateFixes: 1, rate: 0, rateWithGateFixes: 1, unattributedFixes: 0 }],
        ['n empty fixExcludePattern: same fix is an escape', [c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'Sonar fixes: a', ['a.js'])], { fixExcludePattern: '' }, { fixCommits: 1, gateFixCommits: 0, escaped: 1, escapedWithGateFixes: 1, rate: 1 }],
        ['o non-code fix: features record only', [c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'fix notes', ['features/x.md'])], {}, { fixCommits: 0, nonCodeFixCommits: 1, escaped: 0, unattributedFixes: 0 }],
    ];
    for (const [name, commits, over, want] of cases) {
        const r = analyze(commits, { ...CFG, ...over });
        const got = {};
        for (const k of Object.keys(want)) got[k] = k === SHA_KEY ? r.escapedCommits.map(e => e.sha) : r[k];
        ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
    }
    // Hot-file table: [name, commits, hotFilePercent, escaped shas, hotFiles].
    const hotCases = [
        ['hot: 25 commits, version.json ignored', hotSet(25), 30, ['c1'], [{ file: 'version.json', percent: 100 }]],
        ['hot: 10 commits is below the minimum, nothing ignored', hotSet(10), 30, ['c1', 'c2'], []],
        ['hot: hotFilePercent 100 never ignores', hotSet(25), 100, ['c1', 'c2'], []],
    ];
    for (const [name, commits, pct, wantEscaped, wantHot] of hotCases) {
        const h = analyze(commits, { ...CFG, hotFilePercent: pct });
        const gotEscaped = h.escapedCommits.map(e => e.sha);
        ok(name, JSON.stringify(gotEscaped) === JSON.stringify(wantEscaped) && JSON.stringify(h.hotFiles) === JSON.stringify(wantHot), { gotEscaped, hot: h.hotFiles });
    }
    const hotTop = analyze(hotSet(25), CFG);
    ok('hot: version.json absent from topFiles', JSON.stringify(hotTop.topFiles) === JSON.stringify([{ file: 'a.txt', fixes: 1 }]), hotTop.topFiles);
    // Boundary: 20 commits at 30% is exactly 6. 6 files in it is not hot; 7 is.
    const edge = hot => analyze(sharedSet(hot), { ...CFG, hotFilePercent: 30 }).hotFiles.map(h => h.file);
    ok('hot: exactly the percent is not hot, one more is', JSON.stringify([edge(6), edge(7)]) === JSON.stringify([[], ['shared.txt']]), [edge(6), edge(7)]);

    const r = analyze([c('c1', 40, 'add x', ['a.js']), c('f1', 38, 'fix x', ['a.js']), c('f2', 36, 'fix x', ['a.js'])], CFG);
    ok('h fixShas both', JSON.stringify(r.escapedCommits) === JSON.stringify([{ sha: 'c1', subject: 'add x', fixShas: ['f1', 'f2'] }]), r.escapedCommits);
    ok('topFiles', JSON.stringify(r.topFiles) === JSON.stringify([{ file: 'a.js', fixes: 2 }]), r.topFiles);
}

// summarisePrs rows and the classify map behind them.
// Args: none. Returns: undefined.
function testSummarisePrs() {
    console.log('summarisePrs');
    const pr = (sha, commitShas) => ({ sha, ts: NOW, subject: `Merge ${sha}`, commitShas });
    const cls = entries => new Map(Object.entries(entries));
    const cases = [
        ['no PRs', [], {}, { merged: 0, withGateFix: 0, withFix: 0, gateFixCommits: 0, gateFixesPerPr: null }],
        ['two gate fixes and a change in one PR', [pr('m1', ['a', 'b', 'c'])], { a: 'gate', b: 'gate', c: 'change' }, { merged: 1, withGateFix: 1, withFix: 0, gateFixCommits: 2, gateFixesPerPr: 2 }],
        ['a plain fix and no gate fix', [pr('m1', ['a', 'b'])], { a: 'fix', b: 'change' }, { merged: 1, withGateFix: 0, withFix: 1, gateFixCommits: 0, gateFixesPerPr: null }],
        ['commits all outside the list: counted, no flags', [pr('m1', ['x', 'y'])], {}, { merged: 1, withGateFix: 0, withFix: 0, gateFixCommits: 0, gateFixesPerPr: null }],
        ['nonCode fix flags nothing', [pr('m1', ['a'])], { a: 'nonCode' }, { merged: 1, withGateFix: 0, withFix: 0, gateFixCommits: 0, gateFixesPerPr: null }],
    ];
    for (const [name, prs, classes, want] of cases) {
        const got = summarisePrs({ prs, commitClass: cls(classes) });
        ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
    }
    const map = classify([c('c1', 40, 'add x', ['a.js']), c('f1', 35, 'fix x', ['a.js']), c('g1', 34, 'Sonar fixes: a', ['a.js']), c('n1', 33, 'fix notes', ['features/x.md'])], CFG);
    ok('classify: change, fix, gate, nonCode', JSON.stringify([...map]) === JSON.stringify([['c1', 'change'], ['f1', 'fix'], ['g1', 'gate'], ['n1', 'nonCode']]), [...map]);
}

// CLI --rev and the PR block against scratch repos with merge commits.
// Args: none. Returns: undefined.
function testCliRevAndPrs() {
    console.log('cli rev and prs');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffix-rev-'));
    const env = { SDLC_REVIEW_CONFIG_USER: path.join(tmp, 'user.json') };
    const cli = (repo, extra) => run('node', [CLI, '--repo', repo, '--now', String(NOW), ...extra], env, tmp);
    const prRepo = makeStepRepo(tmp, [
        ['commit', 'add a', 60, 'a.js'],
        ['branch', 'one', 50], ['commit', 'add b', 49, 'b.js'], ['checkout', MAIN, 48], ['merge', 'one', 47],
        ['branch', 'two', 46], ['commit', 'Sonar fixes: a', 45, 'a.js'], ['checkout', MAIN, 44], ['merge', 'two', 43],
    ]);
    const ja = JSON.parse(cli(prRepo, ['--json']).stdout);
    ok('a: two merge PRs, one with a gate fix', ja.prs.merged === 2 && ja.prs.withGateFix === 1 && ja.prs.gateFixCommits === 1 && ja.prs.gateFixesPerPr === 1 && ja.rev === 'HEAD', ja.prs);
    const textA = cli(prRepo, []).stdout;
    ok('a text: PR block', ['rev: HEAD', 'PRs merged: 2', 'with a gate fix (Sonar, Gitar, review): 1', 'with a fix before merge: 0', 'gate fixes per such PR: 1'].every(l => textA.includes(l)), textA);
    const linear = makeSeqRepo(tmp, [['add 1', 'a.txt', 40], ['add 2', 'a.txt', 38]]);
    const jb = JSON.parse(cli(linear, ['--json']).stdout);
    ok('b: linear history has no PRs', jb.prs.merged === 0 && jb.prs.gateFixesPerPr === null, jb.prs);
    ok('b text: squash merges are not grouped', cli(linear, []).stdout.includes('PRs merged: 0 (no merge commits on the first-parent line; squash merges are not grouped)'));
    const stale = makeStepRepo(tmp, [
        ['commit', 'old base', 200, 'a.js'], ['branch', 'old', 199],
        ['checkout', MAIN, 198], ['commit', 'add x', 40, 'x.js'], ['commit', 'add y', 38, 'y.js'],
        ['checkout', 'old', 37],
    ]);
    const j0 = JSON.parse(cli(stale, ['--json']).stdout);
    const j1 = JSON.parse(cli(stale, ['--json', '--rev', MAIN]).stdout);
    ok('c: stale HEAD reports 0, --rev main reports the commits', j0.changeCommits === 0 && j1.changeCommits === 2 && j1.rev === MAIN, [j0.changeCommits, j1.changeCommits, j1.rev]);
    const unknown = cli(stale, ['--rev', 'nosuchref']);
    ok('d: unknown ref exits 1, one stderr line naming it', unknown.status === 1 && unknown.stderr.trim().split('\n').length === 1 && unknown.stderr.includes('nosuchref'), [unknown.status, unknown.stderr]);
    ok('d: --rev alone exits 2', cli(stale, ['--rev']).status === 2);
    ok('d: --rev -x exits 2', cli(stale, ['--rev', '-x']).status === 2);
    fs.rmSync(tmp, { recursive: true, force: true });
}

// CLI cases against scratch git repos with fixed commit dates.
// Args: none. Returns: undefined.
function testCli() {
    console.log('cli');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffix-'));
    const env = { SDLC_REVIEW_CONFIG_USER: path.join(tmp, 'user.json') };
    const cli = (repo, extra) => run('node', [CLI, '--repo', repo, '--now', String(NOW), ...extra], env, tmp);
    const near = makeRepo(tmp, 5);
    const far = makeRepo(tmp, 30);
    const j1 = JSON.parse(cli(near, ['--json']).stdout);
    ok('acceptance escaped 1 of 1', j1.escaped === 1 && j1.changeCommits === 1, j1);
    ok('json carries config and sources', !!j1.config && !!j1.sources, Object.keys(j1));
    const j2 = JSON.parse(cli(far, ['--json']).stdout);
    ok('fix 30d after, window 14: escaped 0', j2.escaped === 0 && j2.changeCommits === 1, j2);
    const j3 = JSON.parse(cli(far, ['--json', '--window-days', '60']).stdout);
    ok('window 60: escaped 1', j3.escaped === 1, j3);
    const notRepo = cli(tmp, []);
    ok('not a repo exits 1 with one stderr line', notRepo.status === 1 && notRepo.stderr.trim().split('\n').length === 1, [notRepo.status, notRepo.stderr]);
    ok('window 0 exits 2', cli(near, ['--window-days', '0']).status === 2);
    ok('unknown flag exits 2', cli(near, ['--bogus']).status === 2);
    const text = cli(near, []);
    ok('text has caveat and exits 0', text.status === 0 && text.stdout.includes(CAVEAT), text.stdout);
    ok('--hot-file-percent 0 exits 2', cli(near, ['--hot-file-percent', '0']).status === 2);
    ok('--hot-file-percent 101 exits 2', cli(near, ['--hot-file-percent', '101']).status === 2);
    ok('text has both rate lines, gate and non-code counts', ['rate: 100.0% (gate fixes excluded)', 'rate with gate fixes: 100.0%', 'gate fixes: 0', 'non-code fixes: 0'].every(l => text.stdout.includes(l)), text.stdout);
    // Acceptance (a)-(c): scratch repos built from [subject, file, daysAgo] rows.
    const seq = rows => makeSeqRepo(tmp, rows);
    const ja = JSON.parse(cli(seq([['add 1', 'a.txt', 40], ['add 2', 'a.txt', 38], ['fix: a', 'a.txt', 35]]), ['--json']).stdout);
    ok('acceptance a: only the last toucher escapes', ja.escapedCommits.length === 1 && ja.escapedCommits[0].subject === 'add 2', ja.escapedCommits);
    const jb = JSON.parse(cli(seq([['add 1', 'a.txt', 40], ['Sonar fixes: a', 'a.txt', 35]]), ['--json']).stdout);
    ok('acceptance b: Sonar fix is a gate fix, rate below rateWithGateFixes', jb.gateFixCommits === 1 && jb.fixCommits === 0 && jb.rate < jb.rateWithGateFixes, jb);
    const jc = JSON.parse(cli(seq([['add 1', 'a.txt', 40], ['Render the help at a fixed width', 'a.txt', 35]]), ['--json']).stdout);
    const jd = JSON.parse(cli(seq([['add 1', 'a.txt', 40], ['fix: a', 'a.txt', 35]]), ['--json']).stdout);
    ok('acceptance c: "fixed" is not a fix by default, "fix: a" is', jc.fixCommits === 0 && jd.fixCommits === 1, [jc.fixCommits, jd.fixCommits]);
    const hotRepo = makeHotRepo(tmp);
    const jh = JSON.parse(cli(hotRepo, ['--json']).stdout);
    ok('scratch repo: VERSION listed under hotFiles', jh.hotFiles.some(h => h.file === 'VERSION'), jh.hotFiles);
    const jf = JSON.parse(cli(hotRepo, ['--json', '--hot-file-percent', '100']).stdout);
    ok('flag overrides config, source flag, nothing hot at 100', jf.sources.hotFilePercent === 'flag' && jf.config.hotFilePercent === 100 && jf.hotFiles.length === 0, jf);
    ok('text has the hot files line', cli(hotRepo, []).stdout.includes('Ignored as hot files (in more than 30% of commits): VERSION (100%)'), cli(hotRepo, []).stdout);
    fs.rmSync(tmp, { recursive: true, force: true });
}

testLibTable();
testSummarisePrs();
testCli();
testCliRevAndPrs();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
