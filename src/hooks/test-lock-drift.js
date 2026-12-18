// Tests for lib/lock-drift.js: uv.lock against the installed dist-info folders.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { driftReport } = require('./lib/lock-drift.js');

let passed = 0;
let failed = 0;

function assert(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}\n    expected ${e}\n    actual   ${a}`);
        failed++;
    }
}

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-drift-'));

function lockText(pairs) {
    return pairs.map(([n, v]) => `[[package]]\nname = "${n}"\nversion = "${v}"\nsource = { registry = "x" }\n`).join('\n');
}

// Builds one scratch repo root; returns it. Venv is `.venv`, lock is `uv.lock`.
function build(id, lock, layout, dirs) {
    const root = path.join(sb, id);
    fs.mkdirSync(root, { recursive: true });
    if (lock !== null) fs.writeFileSync(path.join(root, 'uv.lock'), lock);
    const site = layout === 'win' ? '.venv/Lib/site-packages' : '.venv/lib/python3.12/site-packages';
    fs.mkdirSync(path.join(root, site), { recursive: true });
    for (const d of dirs) fs.mkdirSync(path.join(root, site, d));
    return root;
}

const QD = lockText([['qdspy', '0.2.68']]);
// Columns: id, lock text, layout, dist-info dirs, packages, expected lines.
const drift = [
    ['match', QD, 'posix', ['qdspy-0.2.68.dist-info'], ['qdspy'], []],
    ['mismatch', QD, 'posix', ['qdspy-0.2.57.dist-info'], ['qdspy'],
        ['qdspy: installed 0.2.57, uv.lock 0.2.68 (.venv)']],
    ['absent', QD, 'posix', ['other-1.0.dist-info'], ['qdspy'],
        ['qdspy: not installed, uv.lock 0.2.68 (.venv)']],
    ['name normalised', lockText([['Foo.Bar', '1.0']]), 'posix', ['foo_bar-1.0.dist-info'], ['Foo.Bar'], []],
    ['windows layout', QD, 'win', ['qdspy-0.2.68.dist-info'], ['qdspy'], []],
    ['several versions', QD, 'posix', ['qdspy-0.2.57.dist-info', 'qdspy-0.2.68.dist-info'], ['qdspy'],
        ['qdspy: installed 0.2.57 and 0.2.68, uv.lock 0.2.68 (.venv)']],
    ['only listed packages', lockText([['qdspy', '0.2.68'], ['other', '2.0']]), 'posix',
        ['qdspy-0.2.68.dist-info', 'other-1.0.dist-info'], ['qdspy'], []],
    ['unreadable lock', null, 'posix', ['qdspy-0.2.68.dist-info'], ['qdspy'],
        ['uv.lock unreadable (uv.lock)']],
];

console.log('drift');
for (const [id, lock, layout, dirs, packages, expected] of drift) {
    const root = build(id.replace(/ /g, '-'), lock, layout, dirs);
    assert(id, driftReport({ lock: 'uv.lock', venv: '.venv', packages }, root), expected);
}

const noVenv = path.join(sb, 'novenv');
fs.mkdirSync(noVenv);
fs.writeFileSync(path.join(noVenv, 'uv.lock'), QD);
assert('unreadable venv', driftReport({ lock: 'uv.lock', venv: '.venv', packages: ['qdspy'] }, noVenv),
    ['venv unreadable (.venv)']);
for (const [id, entry] of [['packages missing', { lock: 'uv.lock', venv: '.venv' }],
    ['packages not an array', { lock: 'uv.lock', venv: '.venv', packages: 'qdspy' }]]) {
    assert(id, driftReport(entry, noVenv), ['lockDrift entry needs a packages list']);
}

fs.rmSync(sb, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
