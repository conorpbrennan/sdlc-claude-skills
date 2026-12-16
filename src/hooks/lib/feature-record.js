// Finds the feature record of the branch checked out in a repository. Shared by
// record-verification.js and verify-preflight-cli.js.
'use strict';

const fs = require('fs');
const path = require('path');

const { gitRead, locateRepo } = require('./git-read');
const { isFeatureBranch } = require(path.join(__dirname, 'feature-file'));

const RECORD_DIR = 'features/';
const RECORD_EXT = '.md';

// Raised when the record cannot be resolved; the message is the whole explanation.
class RecordError extends Error {}

// Args:
//   cwd: string, a directory inside the repository.
// Returns:
//   { root: string, branch: string, recordRel: string, recordFile: string,
//   recordText: string }: the repository toplevel, the current branch, the
//   record's path relative to the root and absolute, and its text.
//   Throws RecordError when cwd is not in a repository, the branch is not a
//   feature branch, or the record file is missing.
function resolveRecord(cwd) {
    const repo = locateRepo(cwd);
    if (repo.notARepo) throw new RecordError('not inside a git repository');
    if (!repo.gitDir) throw new RecordError('could not locate the repository: ' + repo.error);
    const root = repo.toplevel;

    const head = gitRead(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root });
    if (head.out === null) throw new RecordError('git rev-parse --abbrev-ref HEAD failed: ' + head.error);
    const branch = head.out.trim();
    if (!isFeatureBranch(branch)) throw new RecordError('branch "' + branch + '" is not a feature branch');
    const recordRel = RECORD_DIR + branch + RECORD_EXT;
    const recordFile = path.join(root, recordRel);
    if (!fs.existsSync(recordFile)) throw new RecordError('no feature record at ' + recordRel);
    return { root, branch, recordRel, recordFile, recordText: fs.readFileSync(recordFile, 'utf-8') };
}

module.exports = { resolveRecord, RecordError };
