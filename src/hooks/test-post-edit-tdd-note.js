// Tests for post-edit-tdd-note.js: the PostToolUse hook that says, at edit time,
// that an implementation file was edited with no test change in the working tree.
// Spawns the real hook with stdin JSON against scratch repositories.
// Drop git's repository-locating variables (src/test-suite-isolation.js).
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const HOOK = path.join(__dirname, 'post-edit-tdd-note.js');
const { changedPaths, MARKER_NAME, STEP_ID } = require('./post-edit-tdd-note.js');

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdd-note-')));
const GIT_ENV = {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};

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

function git(repo, args) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
}

// Builds a scratch repository with one commit and its own config files, so no
// case reads the owner's real ones.
//
// Args:
//   opts: { steps } the `steps` block of the user sdlc-review.json.
// Returns:
//   { repo, env } the repository path and the environment the hook runs in.
function world(opts) {
    const o = Object.assign({ steps: {} }, opts);
    const root = fs.mkdtempSync(path.join(scratch, 'w-'));
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    git(repo, ['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
    git(repo, ['add', 'README.md']);
    git(repo, ['commit', '-q', '-m', 'init']);
    const userCfg = path.join(root, 'sdlc-review.json');
    fs.writeFileSync(userCfg, JSON.stringify({ steps: o.steps }));
    const env = {
        ...process.env, ...GIT_ENV, HOME: root, SDLC_REVIEW_CONFIG_USER: userCfg,
        CLAUDE_CONFIG_DIR: path.join(root, 'claude'), TDD_MANDATE_CONFIG: path.join(root, 'tdd.json'),
    };
    return { repo, env };
}

// Writes a file in the repository, as an edit tool would have.
function save(w, rel, text) {
    const p = path.join(w.repo, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text === undefined ? 'x = 1\n' : text);
    return p;
}

// Runs the hook as PostToolUse for an edit of `rel`. Returns the note, '' when
// the hook printed nothing, and the exit status.
function edit(w, rel, over) {
    const event = Object.assign({
        session_id: 's1', cwd: w.repo, hook_event_name: 'PostToolUse', tool_name: 'Edit',
        tool_input: { file_path: path.join(w.repo, rel) },
    }, over);
    return runRaw(w, JSON.stringify(event));
}

function runRaw(w, stdin, cwd) {
    const r = spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8', env: w.env, cwd: cwd || w.repo });
    const out = (r.stdout || '').trim();
    const o = out ? JSON.parse(out) : null;
    return {
        status: r.status,
        event: o ? o.hookSpecificOutput.hookEventName : '',
        note: o ? o.hookSpecificOutput.additionalContext : '',
    };
}

console.log('post-edit-tdd-note tests');
console.log('========================');

console.log('\nThe note:');
{
    const w = world();
    save(w, 'src/billing.py');
    const r = edit(w, 'src/billing.py');
    assert('an implementation edit with no test change exits 0', r.status, 0);
    assert('it answers as PostToolUse additionalContext', r.event, 'PostToolUse');
    assert('the note names the file, repo-relative', r.note.includes('src/billing.py was edited'), true);
    assert('the note names both blocks', [/no_tests/.test(r.note), /code_first/.test(r.note)], [true, true]);
    assert('the note gives the way through', /commit it on its own first/.test(r.note), true);
    assert('the note gives the declared-refactor form', /Refactor: <reason>; covered by <test path>/.test(r.note), true);
    assert('the marker is written inside .git', fs.existsSync(path.join(w.repo, '.git', MARKER_NAME)), true);
    assert('nothing shows in git status but the edited file',
        git(w.repo, ['status', '--porcelain']).trim(), '?? src/');

    save(w, 'src/tax.py');
    assert('a second implementation edit before the next commit is silent', edit(w, 'src/tax.py').note, '');
    assert('another session at the same HEAD gets its own note',
        edit(w, 'src/tax.py', { session_id: 's2' }).note.includes('src/tax.py was edited'), true);

    git(w.repo, ['add', '-A']);
    git(w.repo, ['commit', '-q', '-m', 'two files']);
    save(w, 'src/billing.py', 'x = 2\n');
    assert('after a commit the note prints again', edit(w, 'src/billing.py', { session_id: 's2' }).note !== '', true);
}

console.log('\nSilent cases (each row: no note, exit 0):');
{
    // [name, set-up(world) -> path to edit, world options]
    const rows = [
        ['a test file edit', w => { save(w, 'tests/test_billing.py'); return 'tests/test_billing.py'; }],
        ['an untracked test already in the tree', w => { save(w, 'tests/test_billing.py'); save(w, 'src/billing.py'); return 'src/billing.py'; }],
        ['a staged test already in the tree', w => {
            save(w, 'src/test-billing.js'); git(w.repo, ['add', '-A']); save(w, 'src/billing.js'); return 'src/billing.js';
        }],
        ['a docs edit', w => { save(w, 'docs/notes.md'); return 'docs/notes.md'; }],
        ['a config edit', w => { save(w, 'settings.json', '{}\n'); return 'settings.json'; }],
        ['the note step switched off', w => { save(w, 'src/a.py'); return 'src/a.py'; }, { steps: { standalone: { [STEP_ID]: false } } }],
        ['the tdd area switched off', w => { save(w, 'src/a.py'); return 'src/a.py'; }, { steps: { tdd: false } }],
        ['a repo that opted out of the mandate', w => {
            save(w, '.claude/tdd-mandate.disabled', ''); save(w, 'src/a.py'); return 'src/a.py';
        }],
        ['a gitignored file edit', w => {
            save(w, '.git/info/exclude', 'gen/\n'); save(w, 'gen/a.py'); return 'gen/a.py';
        }],
    ];
    for (const [name, setUp, opts] of rows) {
        const w = world(opts);
        const rel = setUp(w);
        const r = edit(w, rel);
        assert(name, [r.note, r.status], ['', 0]);
    }
}

console.log('\nA gitignored edit does not use up the note:');
{
    const w = world();
    save(w, '.git/info/exclude', 'gen/\n');
    save(w, 'gen/a.py');
    edit(w, 'gen/a.py');
    save(w, 'src/a.py');
    assert('a later real edit still gets the note', edit(w, 'src/a.py').note.includes('src/a.py was edited'), true);
}

console.log('\nAn edit through a symlinked checkout:');
{
    const w = world();
    const link = w.repo + '-link';
    fs.symlinkSync(w.repo, link, 'junction');
    save(w, 'src/a.py');
    const r = edit(w, 'src/a.py', { cwd: link, tool_input: { file_path: path.join(link, 'src', 'a.py') } });
    assert('the note names the file, repo-relative', r.note.includes('src/a.py was edited'), true);
}

console.log('\nThe hook leaves the index alone:');
{
    const w = world();
    // A touched but unchanged file makes a plain `git status` rewrite the index.
    const then = new Date('2000-01-01T00:00:00Z');
    fs.utimesSync(path.join(w.repo, 'README.md'), then, then);
    const index = path.join(w.repo, '.git', 'index');
    const before = fs.readFileSync(index);
    save(w, 'src/a.py');
    assert('the note prints', edit(w, 'src/a.py').note !== '', true);
    assert('.git/index is byte-for-byte unchanged', fs.readFileSync(index).equals(before), true);
}

console.log('\nA test that is only deleted does not count as a test change:');
{
    const w = world();
    save(w, 'tests/test_old.py');
    git(w.repo, ['add', '-A']);
    git(w.repo, ['commit', '-q', '-m', 'old test']);
    fs.unlinkSync(path.join(w.repo, 'tests', 'test_old.py'));
    save(w, 'src/a.py');
    assert('the note still prints', edit(w, 'src/a.py').note !== '', true);
}

console.log('\nNever blocks (each row: no output, exit 0):');
{
    const w = world();
    const outside = fs.mkdtempSync(path.join(scratch, 'plain-'));
    fs.writeFileSync(path.join(outside, 'a.py'), 'x = 1\n');
    const rows = [
        ['malformed stdin', 'not json', undefined],
        ['empty stdin', '', undefined],
        ['another tool', JSON.stringify({ tool_name: 'Read', tool_input: { file_path: path.join(w.repo, 'src/a.py') } }), undefined],
        ['no file path', JSON.stringify({ tool_name: 'Edit', tool_input: {} }), undefined],
        ['a file outside any repository',
            JSON.stringify({ tool_name: 'Write', cwd: outside, tool_input: { file_path: path.join(outside, 'a.py') } }), outside],
        ['a file whose directory is gone',
            JSON.stringify({ tool_name: 'Write', cwd: w.repo, tool_input: { file_path: path.join(w.repo, 'gone', 'a.py') } }), undefined],
    ];
    for (const [name, stdin, cwd] of rows) {
        const r = runRaw(w, stdin, cwd);
        assert(name, [r.note, r.status], ['', 0]);
    }
}

console.log('\nchangedPaths reads `git status --porcelain -z`:');
{
    // [name, raw status text, expected paths]
    const rows = [
        ['empty', '', []],
        ['modified, added, untracked', ' M src/a.py\0A  tests/test_a.py\0?? new file.py\0', ['src/a.py', 'tests/test_a.py', 'new file.py']],
        ['a rename keeps the new path and skips the old', 'R  tests/test_b.py\0tests/test_a.py\0 M src/a.py\0', ['tests/test_b.py', 'src/a.py']],
        ['a deletion is left out', ' D tests/test_a.py\0D  src/b.py\0 M src/a.py\0', ['src/a.py']],
    ];
    for (const [name, raw, expected] of rows) assert(name, changedPaths(raw), expected);
}

fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
