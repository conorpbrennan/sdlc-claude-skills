// The /sdlc:verify preflight: checks the feature record's acceptance criteria
// and the working tree before the verifier is dispatched.
//
// Usage:
//   node verify-preflight-cli.js check [--repo <path>]
//   node verify-preflight-cli.js defer <n>... --reason "<text>" [--repo <path>]
//
// check prints one JSON line { ok, feature, findings, dirty } and exits 0 when
// findings and dirty are both empty, 1 otherwise. defer moves the numbered
// criteria into the record's `## Deferred` section and prints one JSON line
// { ok, feature, deferred, remaining }, exit 0. Exit 2 on a usage error, an
// unresolvable record or any read or write failure. check only reads; defer
// writes the feature record and nothing else. Neither stages nor commits.
'use strict';

const fs = require('fs');
const path = require('path');

const { resolveRecord, RecordError } = require('./lib/feature-record');
const { parseAcceptance } = require('./lib/feature-file');
const { resolveVerify } = require('./lib/review-config');
const pre = require('./lib/verify-preflight');

const EXIT_OK = 0;
const EXIT_FINDINGS = 1;
const EXIT_ERROR = 2;
const CMD_CHECK = 'check';
const CMD_DEFER = 'defer';
const REPO_FLAG = '--repo';
const REASON_FLAG = '--reason';
const USAGE = 'usage: node verify-preflight-cli.js check [--repo <path>] | defer <n>... --reason "<text>" [--repo <path>]';

// Raised for a refusal whose message is the whole explanation.
class UsageError extends Error {}

// Args:
//   argv: string[], the arguments after the command.
//   flag: string, a flag that takes a value.
// Returns:
//   { value: string | null, rest: string[] }: the value after the flag (null
//   when absent) and the arguments with the flag and its value removed.
//   Throws UsageError when the flag has no value.
function takeFlag(argv, flag) {
    const i = argv.indexOf(flag);
    if (i === -1) return { value: null, rest: argv };
    if (i + 1 >= argv.length) throw new UsageError(flag + ' needs a value\n' + USAGE);
    return { value: argv[i + 1], rest: argv.slice(0, i).concat(argv.slice(i + 2)) };
}

// Args:
//   rec: object, from resolveRecord.
// Returns:
//   number: the exit code for `check`, after printing its JSON line.
function check(rec) {
    const criteria = parseAcceptance(rec.recordText);
    if (criteria.length === 0) throw new UsageError('no ## Acceptance criteria in ' + rec.recordRel);
    const { ignorePaths } = resolveVerify({ repoRoot: rec.root });
    const { findings } = pre.preflight({ root: rec.root, criteria });
    const dirty = pre.dirtyAfterIgnore(rec.root, ignorePaths);
    if (dirty === null) throw new UsageError('could not read the working tree status');
    const ok = findings.length === 0 && dirty.length === 0;
    process.stdout.write(JSON.stringify({ ok, feature: rec.recordRel, findings, dirty }) + '\n');
    return ok ? EXIT_OK : EXIT_FINDINGS;
}

// Args:
//   rec: object, from resolveRecord.
//   numbers: string[], the criterion numbers as typed.
//   reason: string | null, why they are deferred.
// Returns:
//   number: EXIT_OK, after rewriting the record and printing its JSON line.
function defer(rec, numbers, reason) {
    if (reason === null) throw new UsageError(REASON_FLAG + ' is required\n' + USAGE);
    const nums = numbers.map(Number);
    const text = pre.deferCriteria(rec.recordText, nums, reason);
    fs.writeFileSync(rec.recordFile, text);
    process.stdout.write(JSON.stringify({
        ok: true, feature: rec.recordRel, deferred: nums, remaining: parseAcceptance(text).length,
    }) + '\n');
    return EXIT_OK;
}

// Args:
//   argv: string[], the arguments after the script name.
//   cwd: string, the directory the CLI was run from.
// Returns:
//   number: the exit code. Throws on any error.
function main(argv, cwd) {
    const [command, ...args] = argv;
    if (command !== CMD_CHECK && command !== CMD_DEFER) throw new UsageError(USAGE);
    const repoFlag = takeFlag(args, REPO_FLAG);
    const rec = resolveRecord(repoFlag.value ? path.resolve(cwd, repoFlag.value) : cwd);
    if (command === CMD_CHECK) {
        if (repoFlag.rest.length > 0) throw new UsageError(USAGE);
        return check(rec);
    }
    const reasonFlag = takeFlag(repoFlag.rest, REASON_FLAG);
    return defer(rec, reasonFlag.rest, reasonFlag.value);
}

if (require.main === module) {
    try {
        process.exitCode = main(process.argv.slice(2), process.cwd());
    } catch (e) {
        const known = e instanceof UsageError || e instanceof RecordError;
        process.stderr.write((known ? e.message : 'verify-preflight: ' + (e && e.message || e)) + '\n');
        process.exitCode = EXIT_ERROR;
    }
}

module.exports = { main };
