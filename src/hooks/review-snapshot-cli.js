#!/usr/bin/env node
// What a reviewer compares at the start and end of a review.
//
//   node review-snapshot-cli.js          (run inside the tree under review)
//
// Prints one line, `staged=<hash> reviewed=<hash>`, and nothing else:
//   staged    the staged-diff hash the review marker uses (lib/git-read.js)
//   reviewed  a hash over every staged path and its working-tree content
// Feature records are left out of both. Unstaged and untracked files move
// neither. Any git or read error exits 1 with no hash line.
//
// A submodule, or a staged file replaced by a directory, is recorded as a
// directory only: what changes inside it is not seen.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const { gitRead, locateRepo, stagedDiffHash, HASH_EXCLUDE_PATHSPECS } = require('./lib/git-read.js');

// --no-renames lists both sides of a rename, so recreating the old path shows.
const STAGED_NAMES_ARGS = ['diff', '--cached', '--name-only', '-z', '--no-renames', '--'];

const sha1 = data => crypto.createHash('sha1').update(data).digest('hex');

// Args: out - `-z` output as a Buffer. Returns: one Buffer per path. Bytes, not
// strings: a name that is not UTF-8 would decode to a path that does not exist
// and read as "absent" on both runs.
function splitNulBytes(out) {
    const names = [];
    let start = 0;
    for (let end = out.indexOf(0); end !== -1; end = out.indexOf(0, start)) {
        names.push(out.subarray(start, end));
        start = end + 1;
    }
    return names;
}

// Args: file - absolute path as a Buffer. Returns: a string naming what is at
// the path now. A symlink is hashed by its target and never followed; only a
// regular file is opened, so a FIFO cannot hang the read. Throws on any other
// read error.
function workingEntry(file) {
    let stat;
    try {
        stat = fs.lstatSync(file);
    } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return 'absent';
        throw e;
    }
    if (stat.isSymbolicLink()) return 'link:' + sha1(fs.readlinkSync(file, { encoding: 'buffer' }));
    if (stat.isFile()) return 'file:' + sha1(fs.readFileSync(file));
    return stat.isDirectory() ? 'dir' : 'other';
}

// Args: toplevel - repository root. Returns: the sha1 over every staged path
// and its working-tree entry. Throws when git or a read fails.
function reviewedHash(toplevel) {
    const r = gitRead([...STAGED_NAMES_ARGS, ...HASH_EXCLUDE_PATHSPECS], { cwd: toplevel, raw: true });
    if (r.out === null) throw new Error('cannot list staged files: ' + r.error);
    const hash = crypto.createHash('sha1');
    for (const name of splitNulBytes(r.out)) {
        const entry = workingEntry(Buffer.concat([Buffer.from(toplevel + '/'), name]));
        hash.update(name).update('\0' + entry + '\0');
    }
    return hash.digest('hex');
}

// Returns: the output line. Throws when either hash cannot be taken.
function snapshotLine() {
    // The environment form of --no-optional-locks: it also covers the git that
    // stagedDiffHash runs.
    process.env.GIT_OPTIONAL_LOCKS = '0';
    const repo = locateRepo(process.cwd());
    if (!repo.toplevel) throw new Error('cannot locate a repository: ' + repo.error);
    const staged = stagedDiffHash(repo.toplevel);
    if (staged === null) throw new Error('cannot read the staged diff');
    return 'staged=' + staged + ' reviewed=' + reviewedHash(repo.toplevel);
}

try {
    console.log(snapshotLine());
} catch (e) {
    console.error('review-snapshot: ' + e.message);
    process.exitCode = 1;
}
