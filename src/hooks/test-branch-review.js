// Tests for lib/branch-review.js: base resolution, the branch diff hash and the
// branch-review marker verdict. Real git in scratch repos with an `origin` remote;
// nothing is mocked.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const br = require('./lib/branch-review.js');
const { markerPaths } = require('./lib/review-markers.js');

let passed = 0;
let failed = 0;

function assert(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}`);
        console.log(`    expected: ${e}`);
        console.log(`    actual:   ${a}`);
        failed++;
    }
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
const write = (dir, rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
};
const commit = (dir, msg) => {
    git(['add', '-A'], dir);
    git(['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', msg], dir);
};

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-review-'));
let counter = 0;

// A clone of a bare `origin` holding `main` (origin/HEAD set unless told not to),
// checked out on branch `feat`. The clone's path holds a space and a quote.
function newRepo(opts) {
    const n = ++counter;
    const bare = path.join(sb, `origin-${n}.git`);
    const dir = path.join(sb, `work ${n}'s repo`);
    git(['init', '-q', '--bare', '-b', 'main', bare], sb);
    fs.mkdirSync(dir);
    git(['init', '-q', '-b', 'main', '.'], dir);
    git(['config', 'user.email', 't@t'], dir);
    git(['config', 'user.name', 't'], dir);
    git(['remote', 'add', 'origin', bare], dir);
    write(dir, 'seed.txt', 'seed\n');
    commit(dir, 'seed');
    git(['push', '-q', 'origin', 'main'], dir);
    git(['fetch', '-q', 'origin'], dir);
    // Since git 2.48 a fetch creates origin/HEAD when it is missing, so "unset"
    // has to be made, not assumed. The delete is a no-op on an older git.
    if (opts && opts.noOriginHead) git(['update-ref', '--no-deref', '-d', 'refs/remotes/origin/HEAD'], dir);
    else git(['remote', 'set-head', 'origin', 'main'], dir);
    git(['checkout', '-q', '-b', 'feat'], dir);
    return dir;
}

console.log('branch-review tests');
console.log('===================');

console.log('\nresolveBase:');
const baseRows = [
    { name: 'origin/HEAD set', setup: () => newRepo(), cfg: undefined, want: { source: 'origin-head', refNull: false } },
    { name: 'configBase valid', setup: () => newRepo({ noOriginHead: true }), cfg: 'main', want: { source: 'config', refNull: false } },
    { name: 'configBase names a missing ref', setup: () => newRepo(), cfg: 'nope', want: { source: 'config', refNull: true } },
    { name: 'origin/HEAD unset, no configBase', setup: () => newRepo({ noOriginHead: true }), cfg: undefined, want: { source: null, refNull: true } },
    { name: 'configBase starts with a dash', setup: () => newRepo(), cfg: '-x', want: { source: 'config', refNull: true } },
];
for (const row of baseRows) {
    const r = br.resolveBase(row.setup(), row.cfg);
    assert(row.name, { source: r.source, refNull: r.ref === null }, row.want);
    if (row.want.refNull) assert(`${row.name}: error says what to set`, /base|set-head/.test(r.error), true);
}
const okRepo = newRepo();
assert('origin/HEAD resolves to origin/main', br.resolveBase(okRepo, undefined).ref, 'origin/main');
assert('readBranch names the branch', br.readBranch(okRepo), { name: 'feat', detached: false, error: null });
git(['checkout', '-q', '--detach'], okRepo);
assert('readBranch flags a detached HEAD', br.readBranch(okRepo).detached, true);

console.log('\ncheckFresh:');
const recipeFor = (dir, base) => br.markerRecipe({
    toplevel: markerPaths(dir).toplevel, markerPath: markerPaths(dir).branch, base, tag: br.RECIPE_TAG,
});
const review = (dir) => execFileSync('bash', ['-c', recipeFor(dir, 'origin/main')], { cwd: dir });
const freshRows = [
    { name: 'fresh', want: 'fresh', setup: (d) => { write(d, 'src/a.js', 'a\n'); commit(d, 'a'); review(d); } },
    { name: 'no marker', want: 'missing', setup: (d) => { write(d, 'src/a.js', 'a\n'); commit(d, 'a'); } },
    { name: 'non-feature commit after the marker', want: 'stale', setup: (d) => {
        write(d, 'src/a.js', 'a\n'); commit(d, 'a'); review(d);
        write(d, 'src/b.js', 'b\n'); commit(d, 'b'); } },
    { name: 'features-only commit after the marker', want: 'fresh', setup: (d) => {
        write(d, 'src/a.js', 'a\n'); commit(d, 'a'); review(d);
        write(d, 'features/x.md', 'x\n'); commit(d, 'f'); } },
    { name: 'no commit ahead of base', want: 'empty', setup: () => {} },
    { name: 'marker with line 3 blank', want: 'missing', setup: (d) => {
        write(d, 'src/a.js', 'a\n'); commit(d, 'a');
        fs.writeFileSync(markerPaths(d).branch, 'PASS\nabc123\n\ntag'); } },
    { name: 'git dir unreadable', want: 'error', setup: (d) => {
        write(d, 'src/a.js', 'a\n'); commit(d, 'a'); review(d); fs.renameSync(path.join(d, '.git'), path.join(d, '.git-moved')); } },
];
for (const row of freshRows) {
    const d = newRepo();
    const markerFile = markerPaths(d).branch;
    row.setup(d);
    const r = br.checkFresh({ cwd: d, base: 'origin/main', markerFile });
    assert(row.name, r.state, row.want);
}

console.log('\nRecipe round trip (path with a space and a quote, run from a subdirectory):');
{
    const d = newRepo();
    write(d, 'sub/deep/f.txt', 'f\n');
    commit(d, 'f');
    execFileSync('bash', ['-c', recipeFor(d, 'origin/main')], { cwd: path.join(d, 'sub', 'deep') });
    const m = br.readMarker(markerPaths(d).branch);
    assert('marker head is the current HEAD', m.head, git(['rev-parse', 'HEAD'], d));
    assert('marker tag is the recipe tag', m.tag, br.RECIPE_TAG);
    assert('checkFresh is fresh', br.checkFresh({ cwd: d, base: 'origin/main', markerFile: markerPaths(d).branch }).state, 'fresh');
}

console.log('\ndiffHash equals the recipe pipeline (rename, binary file, features change):');
{
    const d = newRepo();
    write(d, 'old name.txt', 'line one\nline two\nline three\nline four\n');
    commit(d, 'base file');
    git(['push', '-q', 'origin', 'feat:main'], d);
    git(['fetch', '-q', 'origin'], d);
    git(['mv', 'old name.txt', 'new.txt'], d);
    fs.writeFileSync(path.join(d, 'bin.dat'), Buffer.from([0, 1, 2, 255, 0, 7]));
    write(d, 'features/x.md', 'feature\n');
    commit(d, 'rename, binary, feature');
    write(d, 'src/y.js', 'y\n');
    commit(d, 'y');
    const marker = path.join(sb, 'pipeline-marker');
    execFileSync('bash', ['-c', br.markerRecipe({ toplevel: markerPaths(d).toplevel, markerPath: marker, base: 'origin/main', tag: 't' })], { cwd: d });
    const written = fs.readFileSync(marker, 'utf-8').split('\n');
    assert('diffHash equals the pipeline hash', br.diffHash(d, 'origin/main'), written[2]);
    assert('the hash is 40 hex characters', /^[0-9a-f]{40}$/.test(written[2]), true);
    assert('diffHash is null on a bad base', br.diffHash(d, 'no-such-ref'), null);
}

console.log('\nnumstat:');
{
    const d = newRepo();
    write(d, 'root.txt', 'a\nb\n');
    write(d, 'src/one.js', '1\n2\n3\n');
    write(d, 'docs/two.md', 'x\n');
    write(d, 'src/sub/three.js', 'q\n');
    write(d, 'features/skip.md', 'skipped\n');
    fs.writeFileSync(path.join(d, 'src', 'pic.bin'), Buffer.from([0, 1, 0, 2]));
    commit(d, 'files');
    const rows = br.numstat(d, 'origin/main');
    const byPath = Object.fromEntries(rows.map(r => [r.path, r.added + r.removed]));
    assert('numstat rows, binary counts 0, features left out', byPath, {
        'docs/two.md': 1, 'root.txt': 2, 'src/one.js': 3, 'src/pic.bin': 0, 'src/sub/three.js': 1,
    });
    assert('numstat is null on a bad base', br.numstat(d, 'no-such-ref'), null);
}

console.log('\ngroupByLines:');
{
    const row = (p, n) => ({ path: p, added: n, removed: 0 });
    const mixed = 'mixed files';
    const table = [
        ['one dir under the cap is one group', [row('src/a.js', 10), row('src/b.js', 20)], 100,
            [['src', ['src/a.js', 'src/b.js'], 30]]],
        ['a full group starts a new one, split dir gets part suffixes', [row('src/a.js', 60), row('src/b.js', 50), row('src/c.js', 10)], 100,
            [['src (part 1/2)', ['src/a.js'], 60], ['src (part 2/2)', ['src/b.js', 'src/c.js'], 60]]],
        ['a file over the cap is its own group', [row('src/a.js', 10), row('src/big.js', 500), row('src/z.js', 5)], 100,
            [['src (part 1/3)', ['src/a.js'], 10], ['src (part 2/3)', ['src/big.js'], 500], ['src (part 3/3)', ['src/z.js'], 5]]],
        ['two dirs sharing a group are mixed files', [row('docs/a.md', 10), row('src/b.js', 10)], 100,
            [[mixed, ['docs/a.md', 'src/b.js'], 20]]],
        ['a root file has no dir so it is mixed files', [row('a.js', 2)], 100, [[mixed, ['a.js'], 2]]],
        ['lines count added plus removed', [{ path: 'x/a', added: 3, removed: 4 }], 100, [['x', ['x/a'], 7]]],
    ];
    for (const [name, rows, cap, want] of table) {
        assert(name, br.groupByLines(rows, cap).map(g => [g.label, g.files, g.lines]), want);
    }
    const files = Array.from({ length: 156 }, (_, i) => row('big/f' + String(i).padStart(3, '0') + '.js', 100));
    const groups = br.groupByLines(files, 6000);
    assert('15,600 lines in one dir: every group is within 6000', groups.every(g => g.lines <= 6000), true);
    assert('15,600 lines in one dir: three groups, part labels', groups.map(g => g.label),
        ['big (part 1/3)', 'big (part 2/3)', 'big (part 3/3)']);
    assert('every file lands in exactly one group, in path order', groups.flatMap(g => g.files), files.map(f => f.path));
}

console.log('\ngroupByLines limits:');
{
    const row = (p, n) => ({ path: p, added: n, removed: 0 });
    const many = Array.from({ length: 30 }, (_, i) => row('d/f' + String(i).padStart(2, '0'), 1));
    const table = [
        ['30 one-line files, file limit 25', many, 6000, 25, [25, 5]],
        ['one 9000-line file stays one group', [row('d/big', 9000)], 6000, 25, [1]],
        ['3 small files', [row('d/a', 1), row('d/b', 1), row('d/c', 1)], 6000, 25, [3]],
    ];
    for (const [name, rows, lines, files, want] of table) {
        assert('groupByLines limits: ' + name, br.groupByLines(rows, lines, files).map(g => g.files.length), want);
    }
}

console.log('\nexcludePaths:');
{
    const d = newRepo();
    write(d, 'src/a.js', 'a\n');
    write(d, 'run/r1.md', 'one\n');
    commit(d, 'first');
    const ex = ['run/**'];
    const before = br.diffHash(d, 'origin/main', ex);
    write(d, 'run/r2.md', 'two\nthree\n');
    commit(d, 'report');
    assert('excludePaths drop run/** from numstat and from diffHash',
        [br.numstat(d, 'origin/main', ex).map(r => r.path), br.diffHash(d, 'origin/main', ex) === before,
            br.diffHash(d, 'origin/main') === before],
        [['src/a.js'], true, false]);
    const safe = br.diffHash(d, 'origin/main');
    assert('excludePaths entries starting with - or : never reach git',
        [br.diffHash(d, 'origin/main', ['--output=x', ':(top)src', '']) === safe, fs.existsSync(path.join(d, 'x'))], [true, false]);
    const marker = path.join(sb, 'ex-marker');
    execFileSync('bash', ['-c', br.markerRecipe({ toplevel: markerPaths(d).toplevel, markerPath: marker, base: 'origin/main', tag: 't', excludes: ex })], { cwd: d });
    assert('markerRecipe with excludes writes the diffHash with the same excludes',
        fs.readFileSync(marker, 'utf-8').split('\n')[2], br.diffHash(d, 'origin/main', ex));
    assert('checkFresh with the same excludes is fresh, without them stale',
        [br.checkFresh({ cwd: d, base: 'origin/main', markerFile: marker, excludes: ex }).state,
            br.checkFresh({ cwd: d, base: 'origin/main', markerFile: marker }).state], ['fresh', 'stale']);
}

fs.rmSync(sb, { recursive: true, force: true });

console.log('\n===================');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
