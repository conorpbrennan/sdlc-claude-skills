#!/usr/bin/env node
// Builds a scratch git repository with dated commits, for the verifier agent
// (agents/verifier.md), which may not run the commit command itself. All git
// runs inside node with an argument array, only in <dir>, which must sit
// inside the system temp directory (any depth). Nothing here touches the project repo.
//
//   node tools/make-history-fixture.js <dir> <spec.json>
//
// <spec.json> is a JSON array of steps:
//   { "op": "commit", "date": "<ISO 8601>", "message": "<subject>", "files": { "<relative path>": "<text>" } }
//   { "op": "branch", "name": "<branch>" }       create and check out from HEAD
//   { "op": "checkout", "name": "<branch>" }
//   { "op": "merge", "name": "<branch>", "date": "<ISO 8601>", "message": "<subject>" }   --no-ff
//
// Prints one JSON line { dir, commits, head } and exits 0. Exit 2 for a usage
// or spec error (nothing is written), 1 when git fails (one stderr line).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const EXIT_OK = 0;
const EXIT_GIT = 1;
const EXIT_USAGE = 2;
const GIT = 'git';
const MAIN_BRANCH = 'main';
const FIXTURE_IDENTITY = 'fixture';
const FIXTURE_EMAIL = 'fixture@example.invalid';
const NULL_DEVICE = os.devNull;
const GIT_CONFIG_OFF = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + NULL_DEVICE];
const GIT_ENV_PREFIX = 'GIT_';
const NO_SYSTEM_CONFIG = '1';
const OP_COMMIT = 'commit';
const OP_BRANCH = 'branch';
const OP_CHECKOUT = 'checkout';
const OP_MERGE = 'merge';
const FIELD_OP = 'op';
const FIELD_DATE = 'date';
const FIELD_MESSAGE = 'message';
const FIELD_FILES = 'files';
const FIELD_NAME = 'name';
const REQUIRED_FIELDS = {
    [OP_COMMIT]: [FIELD_DATE, FIELD_MESSAGE, FIELD_FILES],
    [OP_BRANCH]: [FIELD_NAME],
    [OP_CHECKOUT]: [FIELD_NAME],
    [OP_MERGE]: [FIELD_NAME, FIELD_DATE, FIELD_MESSAGE],
};
const STRING_FIELDS = [FIELD_NAME, FIELD_DATE, FIELD_MESSAGE];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const PATH_SEPARATORS = /[\\/]/;
const PARENT_DIR = '..';
const GIT_DIR_NAME = '.git';
const ARG_COUNT = 2;
const ERR_PREFIX = 'make-history-fixture: ';
const USAGE = 'usage: node tools/make-history-fixture.js <dir> <spec.json>';

// Raised for a bad argument or spec; main turns it into exit 2.
class UsageError extends Error {}

// Checks that <dir> is an absolute, normalised path whose parent is inside the system temp directory.
// Args: dir (string).
// Returns: undefined; throws UsageError when the path is unsafe.
function checkDirLocation(dir) {
    if (!path.isAbsolute(dir) || path.resolve(dir) !== dir) throw new UsageError('<dir> must be a normalised absolute path: ' + dir);
    let parent;
    let tmpRoot;
    try {
        parent = fs.realpathSync(path.dirname(dir));
        tmpRoot = fs.realpathSync(os.tmpdir());
    } catch (e) {
        throw new UsageError('parent of <dir> does not exist: ' + dir);
    }
    if (parent !== tmpRoot && !parent.startsWith(tmpRoot + path.sep)) throw new UsageError('<dir> must be under ' + tmpRoot + ': ' + dir);
}

// Checks that <dir> does not exist, or is an empty real directory.
// Args: dir (string).
// Returns: undefined; throws UsageError otherwise.
function checkDirEmpty(dir) {
    let st;
    try {
        st = fs.lstatSync(dir);
    } catch (e) {
        return;
    }
    if (!st.isDirectory() || fs.readdirSync(dir).length > 0) throw new UsageError('<dir> exists and is not an empty directory: ' + dir);
}

// Checks one relative file path from a commit step.
// Args: file (string).
// Returns: undefined; throws UsageError for an empty, absolute, parent-escaping or .git path.
function checkFilePath(file) {
    const parts = file.split(PATH_SEPARATORS);
    if (!file || path.isAbsolute(file) || path.win32.isAbsolute(file) || parts.includes(PARENT_DIR) || parts.includes(GIT_DIR_NAME)) {
        throw new UsageError('unsafe file path: ' + JSON.stringify(file));
    }
}

// Checks the files object of a commit step.
// Args: files (any parsed JSON value), where (string, step label for the message).
// Returns: undefined; throws UsageError unless it is a non-empty object of safe paths to strings.
function checkFiles(files, where) {
    if (files === null || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length === 0) throw new UsageError(where + 'files must be a non-empty object');
    for (const [file, text] of Object.entries(files)) {
        checkFilePath(file);
        if (typeof text !== 'string') throw new UsageError(where + 'file text must be a string: ' + file);
    }
}

// Checks one step of the spec.
// Args: step (any parsed JSON value), index (number, position in the spec).
// Returns: undefined; throws UsageError for an unknown op, a missing or mistyped field, a bad date or file path.
function checkStep(step, index) {
    const where = 'step ' + index + ': ';
    if (step === null || typeof step !== 'object' || Array.isArray(step)) throw new UsageError(where + 'not an object');
    if (!Object.prototype.hasOwnProperty.call(REQUIRED_FIELDS, step[FIELD_OP])) throw new UsageError(where + 'unknown op ' + JSON.stringify(step[FIELD_OP]));
    for (const field of REQUIRED_FIELDS[step[FIELD_OP]]) {
        if (step[field] === undefined) throw new UsageError(where + 'missing field ' + field);
    }
    for (const field of STRING_FIELDS) {
        if (step[field] !== undefined && (typeof step[field] !== 'string' || step[field] === '')) throw new UsageError(where + field + ' must be a non-empty string');
    }
    if (step[FIELD_NAME] !== undefined && step[FIELD_NAME].startsWith('-')) throw new UsageError(where + 'name must not start with "-"');
    if (step[FIELD_DATE] !== undefined && (!ISO_DATE.test(step[FIELD_DATE]) || Number.isNaN(Date.parse(step[FIELD_DATE])))) throw new UsageError(where + 'unparsable date ' + JSON.stringify(step[FIELD_DATE]));
    if (step[FIELD_FILES] !== undefined) checkFiles(step[FIELD_FILES], where);
}

// Validates the whole spec before anything is created.
// Args: spec (any parsed JSON value).
// Returns: undefined; throws UsageError when it is not an array of valid steps.
function validateSpec(spec) {
    if (!Array.isArray(spec)) throw new UsageError('spec must be a JSON array');
    spec.forEach(checkStep);
}

// Builds the environment for every git call: no inherited GIT_* variables, fixed identity, no user or system config.
// Args: date (string or undefined, ISO 8601 used as author and committer date).
// Returns: object of environment variables.
function gitEnv(date) {
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (!key.startsWith(GIT_ENV_PREFIX)) env[key] = value;
    }
    Object.assign(env, {
        GIT_AUTHOR_NAME: FIXTURE_IDENTITY, GIT_AUTHOR_EMAIL: FIXTURE_EMAIL,
        GIT_COMMITTER_NAME: FIXTURE_IDENTITY, GIT_COMMITTER_EMAIL: FIXTURE_EMAIL,
        GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: NO_SYSTEM_CONFIG,
    });
    if (date !== undefined) Object.assign(env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    return env;
}

// Runs git in the fixture directory, never anywhere else.
// Args: dir (string, the fixture repo), args (string[], git arguments), date (string or undefined).
// Returns: trimmed stdout (string); throws when git fails.
function git(dir, args, date) {
    return execFileSync(GIT, [...GIT_CONFIG_OFF, ...args], { cwd: dir, env: gitEnv(date), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// Writes the files of a commit step; an existing file gets the text appended on a new line.
// Args: dir (string, the fixture repo), files (object mapping relative path to text).
// Returns: the written relative paths (string[]).
function writeFiles(dir, files) {
    const written = [];
    for (const [file, text] of Object.entries(files)) {
        const target = path.join(dir, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        let body = text + '\n';
        if (fs.existsSync(target)) {
            const old = fs.readFileSync(target, 'utf8');
            body = old + (old.endsWith('\n') ? '' : '\n') + body;
        }
        fs.writeFileSync(target, body);
        written.push(file);
    }
    return written;
}

// Runs one validated step.
// Args: dir (string, the fixture repo), step (object, one spec step).
// Returns: true when the step made a commit (commit or merge), else false.
function runStep(dir, step) {
    switch (step[FIELD_OP]) {
    case OP_COMMIT:
        git(dir, ['add', '--', ...writeFiles(dir, step[FIELD_FILES])], step[FIELD_DATE]);
        git(dir, ['commit', '-q', '-m', step[FIELD_MESSAGE]], step[FIELD_DATE]);
        return true;
    case OP_BRANCH:
        git(dir, ['checkout', '-q', '-b', step[FIELD_NAME]]);
        return false;
    case OP_CHECKOUT:
        git(dir, ['checkout', '-q', step[FIELD_NAME]]);
        return false;
    default:
        git(dir, ['merge', '--no-ff', '-q', '-m', step[FIELD_MESSAGE], step[FIELD_NAME]], step[FIELD_DATE]);
        return true;
    }
}

// Reads and validates the arguments and the spec; creates nothing.
// Args: argv (string[], the arguments after the script name).
// Returns: { dir: string, spec: object[] } the checked fixture path and the validated steps.
function readInputs(argv) {
    if (argv.length !== ARG_COUNT) throw new UsageError(USAGE);
    const [dir, specPath] = argv;
    checkDirLocation(dir);
    checkDirEmpty(dir);
    let spec;
    try {
        spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
    } catch (e) {
        throw new UsageError('cannot read spec ' + specPath + ': ' + e.message.split('\n')[0]);
    }
    validateSpec(spec);
    return { dir, spec };
}

// Entry point.
// Args: argv (string[], the arguments after the script name).
// Returns: the exit code (number).
function main(argv) {
    let inputs;
    try {
        inputs = readInputs(argv);
    } catch (e) {
        if (!(e instanceof UsageError)) throw e;
        console.error(ERR_PREFIX + e.message);
        return EXIT_USAGE;
    }
    const { dir, spec } = inputs;
    try {
        fs.mkdirSync(dir, { recursive: true });
        git(dir, ['init', '-q', '-b', MAIN_BRANCH]);
        let commits = 0;
        for (const step of spec) {
            if (runStep(dir, step)) commits += 1;
        }
        console.log(JSON.stringify({ dir, commits, head: git(dir, ['rev-parse', 'HEAD']) }));
        return EXIT_OK;
    } catch (e) {
        const detail = String(e.stderr || e.message).trim().split('\n')[0];
        console.error(ERR_PREFIX + 'git failed: ' + detail);
        return EXIT_GIT;
    }
}

process.exit(main(process.argv.slice(2)));
