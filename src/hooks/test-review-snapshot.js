// review-snapshot-cli.js prints `staged=<hash> reviewed=<hash>`. A reviewer
// runs it first and last: `staged` moves with the index, `reviewed` with the
// working-tree content of the staged paths, and nothing else moves either.
//
//   node src/hooks/test-review-snapshot.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

require('./lib/isolate-git-env.js').isolateGitEnv();

const CLI = path.join(__dirname, 'review-snapshot-cli.js');
const LINE = /^staged=([0-9a-f]{40}) reviewed=([0-9a-f]{40})\n$/;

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

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' });
const write = (dir, file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
};
const remove = (dir, file) => fs.unlinkSync(path.join(dir, file));

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'review-snapshot-'));
let repos = 0;

// A repo with one staged edit (a.txt), one staged deletion (gone.txt), one
// staged feature record, one staged symlink (to the unstaged b.txt) and one
// tracked file with nothing staged (b.txt).
function newRepo() {
    const dir = path.join(sandbox, 'repo-' + (++repos));
    fs.mkdirSync(dir);
    git(dir, 'init', '-q', '.');
    git(dir, 'config', 'user.email', 't@t');
    git(dir, 'config', 'user.name', 't');
    for (const f of ['a.txt', 'b.txt', 'gone.txt']) write(dir, f, 'seed\n');
    // Unique content, so git cannot pair a rename of it with gone.txt.
    write(dir, 'old.txt', 'old\n');
    git(dir, 'add', '.');
    git(dir, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'seed');
    write(dir, 'a.txt', 'first edit\n');
    write(dir, 'features/x.md', 'record\n');
    fs.symlinkSync('b.txt', path.join(dir, 'link'));
    git(dir, 'add', 'a.txt', 'features/x.md', 'link');
    git(dir, 'rm', '-q', 'gone.txt');
    return dir;
}

const run = cwd => spawnSync(process.execPath, [CLI], { cwd, encoding: 'utf-8' });

function snapshot(cwd) {
    const r = run(cwd);
    const m = LINE.exec(r.stdout);
    if (r.status !== 0 || !m) throw new Error(`cli rc=${r.status} out=${r.stdout} err=${r.stderr}`);
    return { staged: m[1], reviewed: m[2] };
}

const SAME = 'same';
const DIFFERS = 'differs';
const moved = (a, b) => (a === b ? SAME : DIFFERS);

// [change between two runs, the change, staged, reviewed (null: not pinned),
//  optional staging before the first run]
const ROWS = [
    ['nothing', () => {}, SAME, SAME],
    ['new untracked file', d => write(d, 'scratch.txt', 'x\n'), SAME, SAME],
    ['edit to an unstaged file', d => write(d, 'b.txt', 'changed\n'), SAME, SAME],
    ['edit to a feature record', d => write(d, 'features/x.md', 'more\n'), SAME, SAME],
    ['second edit to a staged file, not staged', d => write(d, 'a.txt', 'second edit\n'), SAME, DIFFERS],
    ['that edit staged', d => { write(d, 'a.txt', 'second edit\n'); git(d, 'add', 'a.txt'); }, DIFFERS, null],
    ['staged file deleted from the tree', d => remove(d, 'a.txt'), SAME, DIFFERS],
    ['staged deletion, file recreated', d => write(d, 'gone.txt', 'seed\n'), SAME, DIFFERS],
    ['staged rename, old path recreated', d => write(d, 'old.txt', 'old\n'), SAME, DIFFERS, d => git(d, 'mv', 'old.txt', 'new.txt')],
    ['staged symlink retargeted', d => { remove(d, 'link'); fs.symlinkSync('a.txt', path.join(d, 'link')); }, SAME, DIFFERS],
    ['staged file replaced by a directory', d => { remove(d, 'a.txt'); fs.mkdirSync(path.join(d, 'a.txt')); }, SAME, DIFFERS],
];

console.log('review-snapshot tests');
console.log('=====================');

for (const [name, change, staged, reviewed, setUp] of ROWS) {
    const dir = newRepo();
    if (setUp) setUp(dir);
    const before = snapshot(dir);
    change(dir);
    const after = snapshot(dir);
    assert(`${name}: staged ${staged}`, moved(before.staged, after.staged), staged);
    if (reviewed) assert(`${name}: reviewed ${reviewed}`, moved(before.reviewed, after.reviewed), reviewed);
}

// Porcelain holds status letters and paths only. Each row starts from a state
// whose letters the change keeps, so the old check could not see it.
console.log('\nThe old porcelain check misses a content change:');
const PORCELAIN_BLIND = [
    ['second edit to a modified, unstaged file', d => write(d, 'b.txt', 'one\n'), d => write(d, 'b.txt', 'two\n')],
    ['another edit to a staged file already edited', d => write(d, 'a.txt', 'one\n'), d => write(d, 'a.txt', 'two\n')],
    ['restaging new content', () => {}, d => { write(d, 'a.txt', 'two\n'); git(d, 'add', 'a.txt'); }],
];
for (const [name, setUp, change] of PORCELAIN_BLIND) {
    const dir = newRepo();
    setUp(dir);
    const before = git(dir, 'status', '--porcelain', '-z');
    change(dir);
    assert(`${name}: porcelain same`, git(dir, 'status', '--porcelain', '-z'), before);
}

console.log('\nA plan reviewer\'s worktree gives the main tree\'s staged hash:');
{
    const dir = newRepo();
    const tree = path.join(sandbox, 'tree-' + repos);
    git(dir, 'worktree', 'add', '-q', tree, 'HEAD');
    execFileSync('git', ['apply', '--index'], { cwd: tree, input: git(dir, 'diff', '--cached', '--binary') });
    assert('staged hash is equal across the two trees', snapshot(tree).staged, snapshot(dir).staged);
}

console.log('\nA snapshot that cannot be taken prints no hash line:');
const BAD = [
    ['not a repository', () => fs.mkdtempSync(path.join(sandbox, 'plain-'))],
    ['corrupt index', () => { const d = newRepo(); write(d, '.git/index', 'junk'); return d; }],
];
// root reads through mode 000, so the row would not be a read error there.
if (process.getuid && process.getuid() !== 0) {
    BAD.push(['unreadable staged file', () => { const d = newRepo(); fs.chmodSync(path.join(d, 'a.txt'), 0); return d; }]);
}
for (const [name, make] of BAD) {
    const r = run(make());
    assert(`${name}: non-zero exit, empty stdout`, [r.status !== 0, r.stdout], [true, '']);
}

fs.rmSync(sandbox, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
