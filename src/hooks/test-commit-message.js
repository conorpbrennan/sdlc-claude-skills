// Tests for lib/commit-message.js: the text a `git commit` command will carry,
// read where git reads it, and the reason it cannot be read reliably.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');

const { readCommitMessages } = require('./lib/commit-message.js');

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

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-message-test-'));
fs.writeFileSync(path.join(sb, 'msg.txt'), 'from file\n');

// A problem is compared by its opening words: the full text is owned by
// enforce-co-author's own tests.
const rows = [
    { name: '-m a -m b', cmd: 'git commit -m a -m b', texts: ['a', 'b'] },
    { name: '-F msg.txt reads the file', cmd: 'git commit -F msg.txt', texts: ['from file\n'] },
    { name: '-F - with one heredoc', cmd: 'git commit -F - <<EOF\nhello\nEOF', texts: ['hello\n'] },
    { name: '--trailer value', cmd: 'git commit -m a --trailer "Co-Authored-By: X <x@y>"', texts: ['a', 'Co-Authored-By: X <x@y>'] },
    { name: 'file the same command writes', cmd: 'printf x > m && git commit -F m', problem: 'The commit message file m is also named elsewhere' },
    { name: 'dynamic file name', cmd: 'git commit -F "$F"', problem: 'The commit message file $F is only known' },
    { name: 'two commits merge their texts', cmd: 'git commit -m a && git commit -m b', texts: ['a', 'b'] },
    { name: 'first commit read, second unreadable', cmd: 'git commit -m a && git commit -F "$F"', texts: ['a'], problem: 'The commit message file $F is only known' },
    { name: 'amend that keeps its message', cmd: 'git commit --amend --no-edit', texts: [] },
    { name: 'non-commit first part', cmd: 'git add x && git commit -m a', texts: ['a'] },
    { name: 'relative path behind cd', cmd: 'cd d && git commit -F m', problem: 'This command runs git from another directory' },
    { name: 'dynamic -m', cmd: 'git commit -m "$(cat <<\'EOF\'\nx\nEOF\n)"', texts: ['$(cat <<\'EOF\'\nx\nEOF\n)'], dynamic: true },
    { name: 'only the second commit is dynamic', cmd: 'git commit -m a && git commit -m "$(date)"', texts: ['a', '$(date)'], dynamic: true },
    { name: '--trailer with = separator', cmd: 'git commit -m a --trailer "Refactor=x"', texts: ['a', 'Refactor: x'] },
    { name: 'unreadable file: names the file and the refactor declaration', cmd: 'git commit -F nope.txt',
        problem: 'The commit message file nope.txt could not be read (ENOENT), so any refactor declaration' },
    { name: 'stdin that is not one heredoc', cmd: 'cat m | git commit -F -', problem: 'The commit message on stdin can only be checked' },
];

console.log('message sources');
for (const row of rows) {
    const got = readCommitMessages(row.cmd, { cwd: sb });
    if (row.problem === undefined) {
        assert(row.name, got, { texts: row.texts, problem: null, dynamic: row.dynamic === true });
    } else {
        assert(row.name, !!got.problem && got.problem.startsWith(row.problem), true);
        // A row that names texts also pins what was read before the problem.
        if (row.texts !== undefined) assert(row.name + ': texts before the problem', got.texts, row.texts);
    }
}

fs.rmSync(sb, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
