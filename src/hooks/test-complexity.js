// Tests for lib/complexity.js and lib/complexity-ast.py (cognitive scorer,
// S5778 check, hygiene-repo opt-in reader). Plain node: labelled assertions,
// exit 1 on any failure.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const complexity = require('./lib/complexity.js');

const RUFF_TIMEOUT_MS = 60000;
const NESTED_FN_LIMIT = 15;
const MCCABE_ARGS = ['ruff', 'check', '--no-cache', '--select', 'C901', '--output-format', 'concise'];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'complexity-test-'));
process.on('exit', () => { fs.rmSync(dir, { recursive: true, force: true }); });

function write(name, text) {
    const p = path.join(dir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    return p;
}

// Hand-computed: nesting level n adds n to each structure.
//   for r in rows          +1 (n=0)             = 1
//   for c in r             +1 +1 (n=1)          = 3
//   if c                   +1 +2 (n=2)          = 6
//   for x in c             +1 +3 (n=3)          = 10
//   if x and x > 1         +1 +4 (n=4)          = 15, `and` +1 = 16
//   while x                +1 +5 (n=5)          = 22
const NESTED_LOOPS = [
    'def f(rows):',
    '    for r in rows:',
    '        for c in r:',
    '            if c:',
    '                for x in c:',
    '                    if x and x > 1:',
    '                        while x:',
    '                            x -= 1',
    ''].join('\n');

// Hand-computed, all at nesting 0:
//   if a +1 =1; elif b +1 =2; else +1 =3; for +1 =4; while +1 =5;
//   ternary +1 =6; if +1 =7, `a and b or c` is Or(And) = 2 sequences = 9;
//   except +1 = 10.
const FLAT = [
    'def g(a, b, c):',
    '    if a:',
    '        pass',
    '    elif b:',
    '        pass',
    '    else:',
    '        pass',
    '    for i in c:',
    '        pass',
    '    while b:',
    '        pass',
    '    x = 1 if a else 2',
    '    if a and b or c:',
    '        pass',
    '    try:',
    '        pass',
    '    except ValueError:',
    '        pass',
    '    return x',
    ''].join('\n');

// Hand-computed for outer (inner is a nested function: nesting +1 inside):
//   inner body: for +1+1 =2; if +1+2 =3 (5); while +1+3 =4 (9)
//   for i +1 (10); if i +1+1 (12); if i > 1 +1+2 (15); if items +1 (16).
// inner on its own (nesting 0): 1 + 2 + 3 = 6.
// McCabe (ruff C901) is 9, checked below with ruff.
const NESTED_FN = [
    'def outer(items):',
    '    def inner(x):',
    '        for a in x:',
    '            if a:',
    '                while a:',
    '                    a -= 1',
    '    for i in items:',
    '        if i:',
    '            if i > 1:',
    '                inner(i)',
    '    if items:',
    '        pass',
    ''].join('\n');

// Hand-computed (R1 once per match, cases add nothing, case bodies at N+1):
//   m3: match +1 = 1 (three flat cases add 0).
//   m_if: match +1; if in a case body at nesting 1: +1 +1 = 2; total 3.
//   t: try 0; except ValueError +1 (1); if a in the handler +1 +1 (3);
//      except KeyError +1 = 4.
//   af: async for +1 (1); if x at nesting 1: +1 +1 (3). async def is listed.
const MATCH_FLAT = [
    'def m3(a):',
    '    match a:',
    '        case 1:',
    '            x = 1',
    '        case 2:',
    '            x = 2',
    '        case _:',
    '            x = 3',
    '    return x',
    ''].join('\n');
const MATCH_IF = [
    'def m_if(a, b):',
    '    match a:',
    '        case 1:',
    '            if b:',
    '                pass',
    '        case _:',
    '            pass',
    ''].join('\n');
const TRY_FX = [
    'def t(a):',
    '    try:',
    '        pass',
    '    except ValueError:',
    '        if a:',
    '            pass',
    '    except KeyError:',
    '        pass',
    ''].join('\n');
const ASYNC_FX = [
    'async def af(xs):',
    '    async for x in xs:',
    '        if x:',
    '            pass',
    ''].join('\n');

const PT_TESTS = [
    'import pytest',
    '',
    'def test_chained():',
    '    with pytest.raises(ValueError):',
    '        f(1).g(2)',
    '',
    'def test_nested_arg():',
    '    with pytest.raises(ValueError):',
    '        f(g(1))',
    '',
    'def test_prepared():',
    '    args = g(1)',
    '    with pytest.raises(ValueError):',
    '        f(args)',
    ''].join('\n');

function scoreOf(result, name) {
    const fn = result && result.functions && result.functions.find((f) => f.name === name);
    return fn ? fn.score : null;
}

function ruffAvailable() {
    try {
        execFileSync('uvx', ['--version'], { stdio: 'ignore', timeout: 10000 });
        return true;
    } catch (e) { return false; }
}

function mccabeFlag(file, max) {
    try {
        const out = execFileSync('uvx', [...MCCABE_ARGS, '--config', 'lint.mccabe.max-complexity=' + max, file],
            { encoding: 'utf8', timeout: RUFF_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
        return out;
    } catch (e) { return String(e.stdout || ''); }
}

function nestedFnCheck() {
    const file = write('nested.py', NESTED_FN);
    const r = complexity.scoreFile(file);
    let ok = scoreOf(r, 'outer') === 16 && scoreOf(r, 'inner') === 6 && 16 > NESTED_FN_LIMIT;
    if (!ruffAvailable()) {
        console.log('note: uvx not found, skipping the C901 half of the nested-function check');
        return ok;
    }
    const at9 = mccabeFlag(file, 9);
    const at8 = mccabeFlag(file, 8);
    ok = ok && !/C901/.test(at9) && /C901.*\(9 > 8\)/.test(at8);
    return ok;
}

function s5778Check() {
    const r = complexity.scoreFile(write('test_x.py', PT_TESTS));
    const hits = (r && r.rules && r.rules.s5778) || [];
    const other = complexity.scoreFile(write('x_helper.py', PT_TESTS));
    const suffix = complexity.scoreFile(write('pt_test.py', PT_TESTS));
    return hits.length === 2 && hits[0].line === 4 && hits[0].calls === 2 &&
        hits[1].line === 8 && hits[1].calls === 2 &&
        other.rules.s5778.length === 0 && suffix.rules.s5778.length === 2;
}

function hygieneCheck() {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'complexity-repo-')));
    const unlisted = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'complexity-repo-')));
    try {
        for (const r of [repo, unlisted]) execFileSync('git', ['init', '-q', r]);
        const cfg = write('hygiene.json', JSON.stringify({ repos: { [repo.replace(/\\/g, '/')]: {} } }));
        process.env.HYGIENE_REPOS_CONFIG = cfg;
        const listed = complexity.isHygieneRepo(repo);
        const notListed = complexity.isHygieneRepo(unlisted);
        process.env.HYGIENE_REPOS_CONFIG = write('bad.json', '{not json');
        const bad = complexity.isHygieneRepo(repo);
        process.env.HYGIENE_REPOS_CONFIG = path.join(dir, 'missing.json');
        const missing = complexity.isHygieneRepo(repo);
        const noDir = complexity.isHygieneRepo(path.join(dir, 'no-such-dir'));
        return listed === true && notListed === false && bad === false && missing === false && noDir === false;
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(unlisted, { recursive: true, force: true });
        delete process.env.HYGIENE_REPOS_CONFIG;
    }
}

function invalidCheck() {
    let r;
    try { r = complexity.scoreFile(write('bad.py', 'def f(:\n')); } catch (e) { return false; }
    const missing = complexity.scoreFile(path.join(dir, 'nope.py'));
    return r && r.error === 'syntax' && missing === null;
}

// ---- post-edit-complexity hook (child process, stdin JSON) ----
const HOOK = path.join(__dirname, 'post-edit-complexity.js');
const RUFF_NOT_FOUND = 'ruff not found';
const PT_SRC = [
    'import pytest',
    '',
    'def test_a(x, y):',
    '    assert x and y',
    '',
    'def test_b():',
    '    with pytest.raises(ValueError):',
    '        pass',
    ''].join('\n');
const PT_JSON = JSON.stringify([
    { code: 'PT018', message: 'Assertion should be broken down', location: { row: 4, column: 5 } },
    { code: 'PT011', message: 'pytest.raises(ValueError) is too broad', location: { row: 7, column: 10 } },
]);
const C901_JSON = JSON.stringify([
    { code: 'C901', message: '`f` is too complex (22 > 15)', location: { row: 1, column: 5 } },
]);

// Returns the first PATH hit for an executable name, or null.
function findOnPath(name) {
    for (const d of (process.env.PATH || '').split(path.delimiter)) {
        const p = path.join(d, name);
        try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (e) { /* next */ }
    }
    return null;
}

// Builds a scratch world: a git repo listed in a hygiene config, a bin dir
// holding python3 (and a stub ruff when asked), and isolated config env.
function hookWorld(opts) {
    const o = Object.assign({ listed: true, ruff: false, ruffOut: '[]', stepOff: false, limit: undefined }, opts);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(dir, 'hw-')));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q', repo]);
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    for (const tool of ['python3', 'git']) fs.symlinkSync(findOnPath(tool), path.join(bin, tool));
    const argsFile = path.join(root, 'ruff-args.txt');
    if (o.ruff) {
        const out = path.join(root, 'ruff-out.json');
        fs.writeFileSync(out, o.ruffOut);
        fs.writeFileSync(path.join(bin, 'ruff'), `#!/bin/sh\necho "$@" >> "${argsFile}"\n${findOnPath('cat')} "${out}"\n`, { mode: 0o755 });
    }
    const entry = o.limit === undefined ? {} : { maxComplexity: o.limit };
    const repos = o.listed ? { [repo]: entry } : {};
    const cfg = path.join(root, 'hygiene.json');
    fs.writeFileSync(cfg, JSON.stringify({ repos }));
    const userCfg = path.join(root, 'sdlc-review.json');
    const stepsBlock = o.stepOff ? { standalone: { 'post-edit-complexity': false } } : {};
    fs.writeFileSync(userCfg, JSON.stringify({ steps: stepsBlock }));
    const tmp = path.join(root, 'tmp');
    fs.mkdirSync(tmp);
    const env = {
        PATH: bin, HOME: root, TMPDIR: tmp, HYGIENE_REPOS_CONFIG: cfg, SDLC_REVIEW_CONFIG_USER: userCfg,
        CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    };
    return { root, repo, env, argsFile };
}

// Runs the hook once. Returns { status, out }.
function runHook(world, event, rawStdin) {
    const r = spawnSync(process.execPath, [HOOK], {
        input: rawStdin !== undefined ? rawStdin : JSON.stringify(event), encoding: 'utf8', env: world.env, cwd: world.repo,
    });
    return { status: r.status, out: r.stdout || '' };
}

// Returns the additionalContext the hook printed, '' when it printed nothing.
function ctxOf(r) {
    if (!r.out) return '';
    const o = JSON.parse(r.out);
    if (o.hookSpecificOutput.hookEventName !== 'PostToolUse') return null;
    return o.hookSpecificOutput.additionalContext;
}

function writeEvent(world, name, text, extra) {
    const file = path.join(world.repo, name);
    fs.writeFileSync(file, text);
    return Object.assign({ tool_name: 'Write', tool_input: { file_path: file, content: text }, cwd: world.repo, session_id: 's1' }, extra);
}

function hookFeedback22() {
    const w = hookWorld({ ruff: true });
    const c = ctxOf(runHook(w, writeEvent(w, 'a.py', NESTED_LOOPS)));
    return c.includes('f: complexity 22, limit 15');
}

function hookSilent10() {
    const w = hookWorld({ ruff: true });
    const r = runHook(w, writeEvent(w, 'a.py', FLAT));
    return r.status === 0 && r.out === '';
}

const OLD_AND_NEW = NESTED_LOOPS + '\ndef small():\n    return 1\n';

function hookUntouchedOld() {
    const w = hookWorld({ ruff: true });
    const ev = writeEvent(w, 'a.py', OLD_AND_NEW);
    ev.tool_name = 'Edit';
    ev.tool_input = { file_path: ev.tool_input.file_path, old_string: 'return 2', new_string: 'def small():\n    return 1' };
    const r = runHook(w, ev);
    return r.status === 0 && r.out === '';
}

function hookEditTouches() {
    const w = hookWorld({ ruff: true });
    const ev = writeEvent(w, 'a.py', OLD_AND_NEW);
    ev.tool_name = 'Edit';
    ev.tool_input = { file_path: ev.tool_input.file_path, old_string: 'x -= 2', new_string: '                            x -= 1' };
    const c = ctxOf(runHook(w, ev));
    return c.includes('f: complexity 22, limit 15') && !c.includes('small');
}

// Builds a MultiEdit event on a.py holding OLD_AND_NEW; returns the world and the event.
function multiEditEvent(edits) {
    const w = hookWorld({ ruff: true });
    const ev = writeEvent(w, 'a.py', OLD_AND_NEW);
    ev.tool_name = 'MultiEdit';
    ev.tool_input = { file_path: ev.tool_input.file_path, edits };
    return { w, ev };
}

// A MultiEdit with one edit in the over-limit function and one elsewhere reports f.
function hookMultiEditTouches() {
    const { w, ev } = multiEditEvent([
        { old_string: 'return 2', new_string: 'def small():\n    return 1' },
        { old_string: 'x -= 2', new_string: '                            x -= 1' },
    ]);
    const c = ctxOf(runHook(w, ev));
    return c.includes('f: complexity 22, limit 15') && !c.includes('small');
}

// A MultiEdit whose edits are all ambiguous (repeated new_string, replace_all) is silent.
function hookMultiEditAmbiguous() {
    const { w, ev } = multiEditEvent([
        { old_string: 'zz', new_string: 'x -= 1' },
        { old_string: 'zz', new_string: 'x -= 1', replace_all: true },
    ]);
    ev.tool_input.edits[0].new_string = 'return';
    const r = runHook(w, ev);
    return r.status === 0 && r.out === '';
}

// Cross-checks ruffTimeout against the hook's total budget at several elapsed times.
function ruffTimeoutRows() {
    const { ruffTimeout } = require('./post-edit-complexity.js');
    return [[0, 9000], [4000, 5000], [8500, 1000], [20000, 1000]].every(([e, want]) => ruffTimeout(e) === want);
}

// Windows lookup tries ruff.exe first; elsewhere only ruff.
function windowsNames() {
    const m = require('./post-edit-complexity.js');
    return m.executableNames('ruff', 'win32').join() === 'ruff.exe,ruff'
        && m.executableNames('ruff', 'linux').join() === 'ruff';
}

const EDGE_CASES = {
    trailingLf: { text: 'X = 1\n' + NESTED_LOOPS, piece: 'X = 1\n' },
    trailingCrlf: { text: 'X = 1\r\n' + NESTED_LOOPS, piece: 'X = 1\r\n' },
    onlyNewlines: { text: 'X = 1\n\n\n' + NESTED_LOOPS, piece: '\n\n' },
    leadingLf: { text: NESTED_LOOPS.trimEnd() + '\nY = 2\n', piece: '\nY = 2' },
    // The piece is in f (over limit) and again in h; the first match is f, the real edit may be h.
    repeatedPiece: { text: NESTED_LOOPS + 'def h(x):\n    x -= 1\n', piece: 'x -= 1' },
    replaceAll: { text: NESTED_LOOPS, piece: 'x -= 1', replaceAll: true },
};

// Args:
//   name: key of EDGE_CASES.
// Returns:
//   true when an Edit with that new_string leaves the hook silent.
function edgeSilent(name) {
    const c = EDGE_CASES[name];
    const w = hookWorld({ ruff: true });
    const ev = writeEvent(w, 'a.py', c.text);
    ev.tool_name = 'Edit';
    ev.tool_input = { file_path: ev.tool_input.file_path, old_string: 'zz', new_string: c.piece, replace_all: c.replaceAll === true };
    const r = runHook(w, ev);
    return r.status === 0 && r.out === '';
}

function hookInvalidPython() {
    const w = hookWorld({ ruff: true });
    const r = runHook(w, writeEvent(w, 'a.py', 'def f(:\n'));
    return r.status === 0 && r.out === '';
}

function hookFallbackC901() {
    const w = hookWorld({ ruff: true, ruffOut: C901_JSON });
    // A directory named d.py: the helper cannot read it, so scoreFile returns null.
    const d = path.join(w.repo, 'd.py');
    fs.mkdirSync(d);
    const ev = { tool_name: 'Write', tool_input: { file_path: d, content: '' }, cwd: w.repo, session_id: 's1' };
    const c = ctxOf(runHook(w, ev));
    const args = fs.readFileSync(w.argsFile, 'utf8');
    return c.includes('C901') && c.includes('22 > 15') && args.includes('C901') && args.includes('lint.mccabe.max-complexity=15');
}

function hookPtTouchedOnly() {
    const w = hookWorld({ ruff: true, ruffOut: PT_JSON });
    const all = ctxOf(runHook(w, writeEvent(w, 'test_a.py', PT_SRC)));
    const ev = writeEvent(w, 'test_b.py', PT_SRC);
    ev.tool_name = 'Edit';
    ev.tool_input = { file_path: ev.tool_input.file_path, old_string: 'pass', new_string: '    with pytest.raises(ValueError):' };
    const one = ctxOf(runHook(w, ev));
    const args = fs.readFileSync(w.argsFile, 'utf8');
    return all.includes('PT018') && all.includes('PT011') && one.includes('PT011') && !one.includes('PT018')
        && args.includes('PT018,PT011') && args.includes('--no-fix') && args.includes('json');
}

function hookUnlisted() {
    const w = hookWorld({ ruff: true, listed: false });
    const r = runHook(w, writeEvent(w, 'a.py', NESTED_LOOPS));
    return r.status === 0 && r.out === '';
}

function hookStepOff() {
    const w = hookWorld({ ruff: true, stepOff: true });
    const r = runHook(w, writeEvent(w, 'a.py', NESTED_LOOPS));
    return r.status === 0 && r.out === '';
}

function hookRuffOnce() {
    const w = hookWorld({ ruff: false });
    const first = ctxOf(runHook(w, writeEvent(w, 'a.py', FLAT)));
    const second = runHook(w, writeEvent(w, 'a.py', FLAT));
    const otherSession = ctxOf(runHook(w, writeEvent(w, 'a.py', FLAT, { session_id: 's2' })));
    return first.includes(RUFF_NOT_FOUND) && second.out === '' && otherSession.includes(RUFF_NOT_FOUND);
}

function hookGarbage() {
    const w = hookWorld({ ruff: true });
    const empty = runHook(w, null, '');
    const junk = runHook(w, null, '{not json');
    const nonPy = runHook(w, writeEvent(w, 'a.txt', NESTED_LOOPS));
    return [empty, junk, nonPy].every((r) => r.status === 0 && r.out === '');
}

const REFERENCE = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'plan-spec', 'reference.md'), 'utf8')
    .replace(/\s+/g, ' ');

// Slices the collapsed reference between two headings.
function refSection(from, to) {
    const a = REFERENCE.indexOf(from);
    const b = REFERENCE.indexOf(to, a);
    return a < 0 || b < 0 ? '' : REFERENCE.slice(a, b);
}

const SIX_TEST_LINES = [
    'one call inside `pytest.raises`',
    'always `match=`',
    'one condition per `assert`',
    '`tmp_path` in function-scoped tests',
    'fixtures passed as parameters',
    '`pytest_plugins` only in `conftest.py`',
];

function promptRules() {
    const impl = refSection('### 21.1 The implementer', '### 21.2 The reviewer');
    const flat = impl.replace(/\s+/g, ' ');
    return flat.includes('Every function stays at most 15 complexity. Split by named intent, not by line count.') &&
        /12 or more/.test(flat) && /write a pinning test for the function and run it green on the unchanged function/.test(flat) &&
        /Then extract a helper with no behaviour change/.test(flat) && /without a commit/.test(flat) &&
        /stop and report/.test(flat);
}

function sixLines() {
    const impl = refSection('### 21.1 The implementer', '### 21.2 The reviewer');
    const rev = refSection('### 21.2 The reviewer', '### 21.3 The fix');
    return SIX_TEST_LINES.every((l) => impl.includes(l) && rev.includes(l));
}

// Runs the scorer with ast.Match deleted, as on Python older than 3.10.
function scorerWithoutMatch() {
    const code = 'import ast, runpy, sys; del ast.Match; sys.argv = ["x", sys.argv[1]]; '
        + 'runpy.run_path(' + JSON.stringify(path.join(__dirname, 'lib', 'complexity-ast.py')) + ', run_name="__main__")';
    const f = write('nomatch.py', 'def f(a):\n    if a:\n        return 1\n    return 0\n');
    const r = spawnSync('python3', ['-c', code, f], { encoding: 'utf8' });
    const o = JSON.parse(r.stdout);
    return !o.error && scoreOf(o, 'f') === 1;
}

const checks = [
    ['scorer still scores when ast.Match is absent (Python before 3.10)', scorerWithoutMatch],
    ['scorer gives 22 for the nested-loop fixture',
        () => scoreOf(complexity.scoreFile(write('loops.py', NESTED_LOOPS)), 'f') === 22],
    ['scorer gives 10 for the flat fixture',
        () => scoreOf(complexity.scoreFile(write('flat.py', FLAT)), 'g') === 10],
    ['scorer counts a match once, not per case',
        () => scoreOf(complexity.scoreFile(write('m3.py', MATCH_FLAT)), 'm3') === 1],
    ['scorer scores a structure inside a case at one level deeper',
        () => scoreOf(complexity.scoreFile(write('mif.py', MATCH_IF)), 'm_if') === 3],
    ['scorer scores try/except',
        () => scoreOf(complexity.scoreFile(write('try.py', TRY_FX)), 't') === 4],
    ['scorer scores async for and async def like their sync forms',
        () => scoreOf(complexity.scoreFile(write('async.py', ASYNC_FX)), 'af') === 3],
    ['scorer flags a nested function that C901 passes', nestedFnCheck],
    ['invalid Python returns an error object, not a throw', invalidCheck],
    ['S5778 check reports two calls inside pytest.raises', s5778Check],
    ['isHygieneRepo true for a listed repo, false for an unlisted one, false for a bad file', hygieneCheck],
    ['hook returns feedback for a 22-score function', hookFeedback22],
    ['hook is silent for a 10-score function', hookSilent10],
    ['hook is silent for an untouched old over-limit function', hookUntouchedOld],
    ['Edit that touches the over-limit function reports it', hookEditTouches],
    ['Edit with a trailing newline does not report the next function', () => edgeSilent('trailingLf')],
    ['Edit with a CRLF trailing newline does not report the next function', () => edgeSilent('trailingCrlf')],
    ['Edit that is only newlines is silent', () => edgeSilent('onlyNewlines')],
    ['Edit that starts with a newline does not report the function above', () => edgeSilent('leadingLf')],
    ['Edit whose new_string also occurs earlier in the file is silent', () => edgeSilent('repeatedPiece')],
    ['Edit with replace_all is silent', () => edgeSilent('replaceAll')],
    ['MultiEdit reports the over-limit function an edit touched', hookMultiEditTouches],
    ['MultiEdit with only ambiguous edits is silent', hookMultiEditAmbiguous],
    ['ruff timeout is the budget left, never under 1000 ms', ruffTimeoutRows],
    ['Windows lookup tries ruff.exe; other platforms only ruff', windowsNames],
    // Guard: hookEditTouches uses a unique new_string, so a unique match still reports.
    ['Edit with a unique new_string still reports the over-limit function', hookEditTouches],
    ['hook fails open when the file is not valid Python', hookInvalidPython],
    ['hook falls back to C901 when the scorer is missing', hookFallbackC901],
    ['hook reports PT018 and PT011 on touched lines only', hookPtTouchedOnly],
    ['hook is silent for a repo not in hygiene-repos.json', hookUnlisted],
    ['hook is silent when the step is off', hookStepOff],
    ['ruff not found line prints once per session', hookRuffOnce],
    ['hook exits 0 on empty and on garbage stdin', hookGarbage],
    ['implementer prompt carries the 15 rule and the pin-then-extract rule', promptRules],
    ['implementer prompt and code-reviewer test brief carry the six test-writing lines', sixLines],
];

let failed = 0;
for (const [label, fn] of checks) {
    let ok = false;
    try { ok = !!fn(); } catch (e) { console.log('  error: ' + e.message); }
    console.log((ok ? 'PASS ' : 'FAIL ') + label);
    if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
