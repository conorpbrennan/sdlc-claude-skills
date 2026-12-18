// Keep only the ruff findings that sit on staged (added or changed) lines.
// Usage: ruff check --output-format json ... | node tools/ruff-staged-lines.js
// Run from the repo root. Prints "file:row:col: CODE message" per kept finding.
// Exits 1 on any kept finding, and on input that is not ruff's JSON array.
'use strict';

const path = require('path');
const { execFileSync } = require('child_process');

const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;
const GIT_MAX_BUFFER = 1 << 28;

/**
 * Run git in the repo root and return its stdout.
 * @param {string} root Repo root.
 * @param {string[]} args git arguments (no shell is involved).
 * @returns {string} stdout.
 */
function git(root, args) {
  return execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    env: { ...process.env, GIT_DIFF_OPTS: '' },
  });
}

/**
 * Add one row to the range list, extending the last range when the row follows it.
 * @param {Array<[number, number]>} ranges Ranges so far, ascending.
 * @param {number} row Added row.
 * @returns {void}
 */
function addRow(ranges, row) {
  const last = ranges[ranges.length - 1];
  if (last && last[1] === row - 1) last[1] = row;
  else ranges.push([row, row]);
}

/**
 * Parse one file's unified diff into the rows of its added lines. The hunk
 * header range is never trusted (it can span context lines); the hunk body is
 * walked instead: `+` is an added row, a space is context, `-` and `\` move
 * nothing. Only lines before the first `@@` are file headers.
 * File names are never read from the diff text: git quotes or pads them.
 * @param {string} diff Output of `git diff --cached -- <file>`, one file.
 * @returns {Array<[number, number]>} [first, last] added rows, ascending.
 */
function parseChangedLines(diff) {
  const ranges = [];
  let row = null; // next new-file row inside a hunk; null before the first hunk
  for (const line of diff.split('\n')) {
    const m = HUNK.exec(line);
    if (m) row = Number(m[1]);
    else if (row === null) continue;
    else if (line.startsWith('+')) addRow(ranges, row++);
    else if (line === '' || line.startsWith(' ')) row++; // '' is a blank context line under diff.suppressBlankEmpty
  }
  return ranges;
}

/**
 * Read the staged line ranges of every staged file.
 * @param {string} root Repo root.
 * @returns {Map<string, Array<[number, number]>>} Repo-relative path (from `--name-only -z`) to ranges.
 */
function readStagedLines(root) {
  const names = git(root, ['diff', '--cached', '--name-only', '-z', '--no-renames']).split('\0').filter(Boolean);
  const changed = new Map();
  for (const name of names) {
    const diff = git(root, ['diff', '--cached', '-U0', '--inter-hunk-context=0', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', '--text', '--', name]);
    changed.set(name, parseChangedLines(diff));
  }
  return changed;
}

/**
 * Keep the findings whose line is inside a changed range.
 * @param {Array<object>} findings ruff JSON findings (absolute filename, location.row).
 * @param {Map<string, Array<[number, number]>>} changed From readStagedLines.
 * @param {string} root Repo root the paths are relative to.
 * @returns {Array<object>} The findings on changed lines.
 */
function filterFindings(findings, changed, root) {
  const byAbs = new Map([...changed].map(([rel, r]) => [path.resolve(root, rel), r]));
  return findings.filter((f) => {
    const row = f.location.row;
    return (byAbs.get(path.resolve(f.filename)) || []).some(([a, b]) => row >= a && row <= b);
  });
}

/**
 * Read stdin, filter it against the staged diff, print and set the exit code.
 * @returns {void}
 */
function main() {
  let findings;
  try {
    findings = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    if (!Array.isArray(findings)) throw new Error('not an array');
  } catch (e) {
    console.error(`ruff-staged-lines: stdin is not ruff JSON output (${e.message})`);
    process.exit(1);
  }
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const kept = filterFindings(findings, readStagedLines(root), root);
  for (const f of kept) {
    console.log(`${path.relative(root, f.filename)}:${f.location.row}:${f.location.column}: ${f.code} ${f.message}`);
  }
  process.exit(kept.length ? 1 : 0);
}

if (require.main === module) main();

module.exports = { parseChangedLines, readStagedLines, filterFindings };
