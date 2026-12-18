// Tests for tools/ruff-staged-lines.js. Run: node tools/test-ruff-staged-lines.js
'use strict';

require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { parseChangedLines, filterFindings, readStagedLines } = require('./ruff-staged-lines.js');

const FIXTURE = path.join(__dirname, 'make-history-fixture.js');
const OLD_BAD = 'def f(a, b):\n    assert a and b\n';
const NEW_BAD = 'def g(a, b):\n    assert a and b\n';
const BASE_FILES = {
  'sp ace.py': OLD_BAD,
  'é.py': OLD_BAD,
  'old.py': OLD_BAD,
  'gone.py': OLD_BAD,
  'ren.py': OLD_BAD,
  'mixed.py': OLD_BAD,
  'other.py': 'x = 1\n',
  'ihc.py': 'a\nassert a and b\nb\nc\nd\nassert a and b\ne\n',
};

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const at = (row, filename) => ({ code: 'PT018', message: 'm', filename, location: { row, column: 1 } });
const rows = (kept) => kept.map((f) => path.basename(f.filename) + ':' + f.location.row);

// Pure hunk parsing: one file's `git diff -U0` text.
const DIFF = '--- a/a.py\n+++ b/a.py\n@@ -3 +3 @@\n-x\n+y\n@@ -10,0 +11,3 @@\n+a\n+b\n+c\n@@ -20,2 +23,0 @@\n-gone\n';
assert.deepStrictEqual(parseChangedLines(DIFF), [[3, 3], [11, 13]], 'pure deletions add no range');
// A hunk body with context: only the `+` rows count; `\\` lines and `+++`/`---` body lines are handled.
const CTX = '--- a/a.py\n+++ b/a.py\n@@ -2,6 +2,7 @@\n ctx\n+add\n ctx\n-old\n ctx\n+++b\n--- c\n+tail\n\\ No newline at end of file\n@@ -20,0 +30,1 @@\n+z\n';
assert.deepStrictEqual(parseChangedLines(CTX), [[3, 3], [6, 7], [30, 30]], 'context rows are not added rows');
// diff.suppressBlankEmpty: a blank context line is an empty line, not ' '. It still takes a row.
const BLANK = '--- a/a.py\n+++ b/a.py\n@@ -2,3 +2,4 @@\n ctx\n\n+add\n ctx\n';
assert.deepStrictEqual(parseChangedLines(BLANK), [[4, 4]], 'an empty line in a hunk is a context row');

// Scratch repo with a real committed base.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ruff-staged-'));
const repo = path.join(tmp, 'repo');
const spec = path.join(tmp, 'spec.json');
fs.writeFileSync(spec, JSON.stringify([{ op: 'commit', date: '2026-01-01T00:00:00Z', message: 'base', files: BASE_FILES }]));
execFileSync('node', [FIXTURE, repo, spec], { encoding: 'utf8' });
const write = (name, text) => fs.writeFileSync(path.join(repo, name), text);

// Changes: append a new bad assert (old one stays on an unchanged line).
write('sp ace.py', OLD_BAD + NEW_BAD);
write('é.py', OLD_BAD + NEW_BAD);
write('new.py', NEW_BAD);
fs.unlinkSync(path.join(repo, 'gone.py'));
git(repo, 'mv', 'ren.py', 'renamed.py');
write('renamed.py', OLD_BAD + NEW_BAD);
write('mixed.py', OLD_BAD + NEW_BAD);
write('other.py', 'x = 2\n');
write('ihc.py', 'a\nassert a and b\nassert c and d\nb\nc\nd\nassert a and b\nassert e and f\ne\n');
write(':colon.py', NEW_BAD);
write('t[ab].py', NEW_BAD);
git(repo, 'add', '-A');

const staged = readStagedLines(repo);
const abs = (n) => path.join(repo, n);
const kept = (name, row) => filterFindings([at(row, abs(name))], staged, repo).length;
const KEPT_ROWS = [
  ['sp ace.py', 4, 1, 'space in name: new finding kept'],
  ['é.py', 4, 1, 'non-ASCII name: new finding kept'],
  ['new.py', 2, 1, 'new file: every line is staged'],
  [':colon.py', 2, 1, 'name starting with a colon is a path, not a pathspec'],
  ['t[ab].py', 2, 1, 'glob characters in a name are literal'],
  ['gone.py', 2, 0, 'deleted file: nothing kept'],
  ['renamed.py', 4, 1, 'renamed file: findings under the new name kept'],
  ['renamed.py', 2, 1, 'renamed file counts as new: old row kept'],
  ['mixed.py', 2, 0, 'old finding in the same file is dropped'],
  ['mixed.py', 4, 1, 'new finding in the same file is kept'],
  ['old.py', 2, 0, 'unstaged file is dropped'],
];
for (const [name, row, expected, label] of KEPT_ROWS) assert.strictEqual(kept(name, row), expected, label);
assert.ok(!staged.has('gone.py') || staged.get('gone.py').length === 0, 'deleted file has no staged lines');
assert.deepStrictEqual(rows(filterFindings([at(1, abs('other.py')), at(2, abs('old.py'))], staged, repo)), ['other.py:1'], 'unrelated change only');

// Diff output must not depend on the user's diff settings.
const keptWith = (name, row) => filterFindings([at(row, abs(name))], readStagedLines(repo), repo).length;
const stub = path.join(tmp, 'ext-diff.sh');
fs.writeFileSync(stub, '#!/bin/sh\necho nothing useful\n', { mode: 0o755 });
const savedExt = process.env.GIT_EXTERNAL_DIFF;
process.env.GIT_EXTERNAL_DIFF = stub;
assert.strictEqual(keptWith('sp ace.py', 4), 1, 'GIT_EXTERNAL_DIFF: finding kept');
if (savedExt === undefined) delete process.env.GIT_EXTERNAL_DIFF; else process.env.GIT_EXTERNAL_DIFF = savedExt;
git(repo, 'config', 'diff.external', stub);
assert.strictEqual(keptWith('sp ace.py', 4), 1, 'diff.external: finding kept');
git(repo, 'config', '--unset', 'diff.external');
write('.gitattributes', '*.py -diff\n');
assert.strictEqual(keptWith('sp ace.py', 4), 1, '-diff attribute: finding kept');
fs.unlinkSync(path.join(repo, '.gitattributes'));
assert.strictEqual(keptWith('sp ace.py', 4), 1, 'settings restored: finding kept');

// Context rows must never count: nearby hunks merged by diff.interHunkContext, or GIT_DIFF_OPTS.
const ihcRows = () => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((r) => keptWith('ihc.py', r)).join(',');
assert.strictEqual(ihcRows(), '3,8', 'baseline: new asserts at 3 and 8');
git(repo, 'config', 'diff.interHunkContext', '5');
assert.strictEqual(ihcRows(), '3,8', 'diff.interHunkContext 5: row 7 (old assert, context) is not kept');
git(repo, 'config', '--unset', 'diff.interHunkContext');
const savedOpts = process.env.GIT_DIFF_OPTS;
process.env.GIT_DIFF_OPTS = '--unified=5';
assert.strictEqual(ihcRows(), '3,8', 'GIT_DIFF_OPTS=--unified=5: context rows are not kept');
if (savedOpts === undefined) delete process.env.GIT_DIFF_OPTS; else process.env.GIT_DIFF_OPTS = savedOpts;
assert.strictEqual(ihcRows(), '3,8', 'settings restored');

// A textconv driver must not hide the staged lines.
const conv = path.join(tmp, 'conv.sh');
fs.writeFileSync(conv, '#!/bin/sh\necho converted\n', { mode: 0o755 });
write('.gitattributes', '*.py diff=conv\n');
git(repo, 'config', 'diff.conv.textconv', conv);
assert.strictEqual(keptWith('sp ace.py', 4), 1, 'textconv driver: finding kept');
git(repo, 'config', '--unset', 'diff.conv.textconv');
fs.unlinkSync(path.join(repo, '.gitattributes'));

// Run from a subdirectory (a `setup` entry may `cd`): paths resolve against the repo toplevel.
fs.mkdirSync(path.join(repo, 'subd'));
const sub = spawnSync('node', [path.join(__dirname, 'ruff-staged-lines.js')], {
  cwd: path.join(repo, 'subd'), encoding: 'utf8', input: JSON.stringify([at(4, abs('sp ace.py')), at(2, abs('old.py'))]),
});
assert.strictEqual(sub.status, 1, `subdirectory run keeps the staged finding (${sub.stdout} ${sub.stderr})`);
assert.strictEqual(sub.stdout.trim(), 'sp ace.py:4:1: PT018 m', 'subdirectory run: only the staged finding, path from the toplevel');
fs.rmdirSync(path.join(repo, 'subd'));

// The example hygiene commands must pass odd staged names to ruff intact.
// A fake ruff records one argument per line; STAGED_PY is newline-joined, as the hook sets it.
const example = JSON.parse(fs.readFileSync(process.env.HYGIENE_EXAMPLE || path.join(__dirname, '..', '.claude', 'hygiene-repos.json.example'), 'utf8'));
const exChecks = Object.values(example.repos)[0].checks;
const binDir = path.join(tmp, 'bin');
fs.mkdirSync(binDir);
const argLog = path.join(tmp, 'ruff-args.log');
fs.writeFileSync(path.join(binDir, 'ruff'), '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a" >> "$ARG_LOG"; done\nprintf "[]"\n', { mode: 0o755 });
const ODD = ['sp ace.py', "it's.py"];
for (const name of ['ruff-sonar-class', 'ruff-check', 'ruff-format']) {
  fs.rmSync(argLog, { force: true });
  const command = exChecks.find((c) => c.name === name).command.replace('/path/to/sdlc-claude-skills/tools', __dirname);
  const res = spawnSync('bash', ['-c', 'set -euo pipefail; ' + command], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, PATH: binDir + path.delimiter + process.env.PATH, STAGED_PY: ODD.join('\n'), ARG_LOG: argLog },
  });
  const seen = fs.existsSync(argLog) ? fs.readFileSync(argLog, 'utf8').split('\n') : [];
  assert.ok(ODD.every((n) => seen.includes(n)), `${name}: odd names reach ruff intact (status ${res.status}, saw ${JSON.stringify(seen)}, ${res.stderr})`);
  assert.strictEqual(res.status, 0, `${name}: exits 0 (${res.stderr})`);
}

// /sdlc:commit-prep exports STAGED_PY too. It must have the hook's shape: one path per line.
// Build it from the two lines in commit-prep.md and run the example ruff-check with the fake ruff.
const prepPath = process.env.COMMIT_PREP_MD || path.join(__dirname, '..', 'commands', 'commit-prep.md');
const prepLines = fs.readFileSync(prepPath, 'utf8').split('\n').filter((l) => /^STAGED_PY(_PKGS)?=/.test(l));
assert.strictEqual(prepLines.length, 2, 'commit-prep.md holds the STAGED_PY and STAGED_PY_PKGS lines');
assert.ok(!prepLines[0].includes("tr '\\n' ' '"), 'commit-prep STAGED_PY is not space-joined');
const prepRepo = path.join(tmp, 'prep');
fs.mkdirSync(prepRepo);
git(prepRepo, 'init', '-q');
const PREP_NAMES = ['sp ace.py', 'plain.py', 'café.py', 'sub dir/m.py'];
fs.mkdirSync(path.join(prepRepo, 'sub dir'));
for (const n of PREP_NAMES) fs.writeFileSync(path.join(prepRepo, n), 'x = 1\n');
git(prepRepo, 'add', '.');
git(prepRepo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'com' + 'mit', '-q', '-m', 'base');
for (const n of PREP_NAMES) fs.writeFileSync(path.join(prepRepo, n), 'x = 2\n');
fs.rmSync(argLog, { force: true });
const prepCheck = exChecks.find((c) => c.name === 'ruff-check').command.replace('/path/to/sdlc-claude-skills/tools', __dirname);
const prepRes = spawnSync('bash', ['-c', 'set -euo pipefail; ' + prepLines.join('\n') + '\n' + prepCheck], {
  cwd: prepRepo, encoding: 'utf8', env: { ...process.env, PATH: binDir + path.delimiter + process.env.PATH, ARG_LOG: argLog },
});
const prepSeen = fs.existsSync(argLog) ? fs.readFileSync(argLog, 'utf8').split('\n') : [];
assert.ok(PREP_NAMES.every((n) => prepSeen.includes(path.join(prepRepo, n))),
  `commit-prep STAGED_PY: each path reaches ruff whole (status ${prepRes.status}, saw ${JSON.stringify(prepSeen)}, ${prepRes.stderr})`);

// STAGED_PY_PKGS has the hook's shape: '.' for a root file, no trailing comma.
const prepEnv = { ...process.env, PATH: binDir + path.delimiter + process.env.PATH, ARG_LOG: argLog };
const prepVars = (cwd) => spawnSync('bash', ['-c', 'set -euo pipefail; ' + prepLines.join('\n') + '\nprintf "%s|%s" "$STAGED_PY" "$STAGED_PY_PKGS"'], { cwd, encoding: 'utf8', env: prepEnv });
const pv = prepVars(prepRepo);
assert.strictEqual(pv.stdout.split('|')[1], '.,sub dir', `commit-prep STAGED_PY_PKGS matches the hook (${JSON.stringify(pv.stdout)} ${pv.stderr})`);
// No .py change: the lines must not fail under set -e -o pipefail.
const noPyRepo = path.join(tmp, 'nopy');
fs.mkdirSync(noPyRepo);
git(noPyRepo, 'init', '-q');
fs.writeFileSync(path.join(noPyRepo, 'a.txt'), '1\n');
git(noPyRepo, 'add', '.');
git(noPyRepo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'com' + 'mit', '-q', '-m', 'base');
fs.writeFileSync(path.join(noPyRepo, 'a.txt'), '2\n');
const npv = prepVars(noPyRepo);
assert.strictEqual(npv.status, 0, `commit-prep lines exit 0 with no .py change (${npv.stderr})`);
assert.strictEqual(npv.stdout, '|', 'no .py change: both variables empty');

// The pytest-cov example must pass names with a space or a quote to pytest intact.
const pyRepo = path.join(tmp, 'pyrepo');
const PY_DIRS = ['my dir', "q'uote"];
for (const d of PY_DIRS) {
  fs.mkdirSync(path.join(pyRepo, d), { recursive: true });
  for (const f of ['m.py', 'test_m.py']) fs.writeFileSync(path.join(pyRepo, d, f), 'x = 1\n');
}
fs.writeFileSync(path.join(binDir, 'pytest'), '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a" >> "$ARG_LOG"; done\n', { mode: 0o755 });
fs.rmSync(argLog, { force: true });
const covCmd = exChecks.find((c) => c.name === 'pytest-cov').command;
const covRes = spawnSync('bash', ['-c', 'set -euo pipefail; ' + covCmd], {
  cwd: pyRepo, encoding: 'utf8',
  env: { ...process.env, PATH: binDir + path.delimiter + process.env.PATH, ARG_LOG: argLog,
    STAGED_PY: PY_DIRS.map((d) => path.join(pyRepo, d, 'm.py')).join('\n'), STAGED_PY_PKGS: PY_DIRS.join(',') },
});
const covSeen = fs.existsSync(argLog) ? fs.readFileSync(argLog, 'utf8').split('\n') : [];
const covWant = [...PY_DIRS.map((d) => path.join(pyRepo, d, 'test_m.py')), ...PY_DIRS.map((d) => '--cov=' + d)];
assert.ok(covWant.every((a) => covSeen.includes(a)), `pytest-cov: odd names reach pytest intact (status ${covRes.status}, saw ${JSON.stringify(covSeen)}, ${covRes.stderr})`);
assert.strictEqual(covRes.status, 0, `pytest-cov: exits 0 (${covRes.stderr})`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('PASS: ruff-staged-lines keeps findings on staged lines for any file name');
