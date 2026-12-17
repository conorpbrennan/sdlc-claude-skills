// Tests for lib/complexity.js and lib/complexity-ast.py (cognitive scorer,
// S5778 check, hygiene-repo opt-in reader). Plain node: labelled assertions,
// exit 1 on any failure.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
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

const checks = [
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
];

let failed = 0;
for (const [label, fn] of checks) {
    let ok = false;
    try { ok = !!fn(); } catch (e) { console.log('  error: ' + e.message); }
    console.log((ok ? 'PASS ' : 'FAIL ') + label);
    if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
