// Library for the complexity checks: runs the ast helper and reads the
// hygiene-repos opt-in. Neither function throws.
//
// Cognitive-complexity rules live at the top of complexity-ast.py (the scorer
// is there); this file only calls it.
//
// No shared reader of ~/.claude/hygiene-repos.json exists as an importable
// function (pre-commit-hygiene.js and pre-commit-review.js read it inline), so
// isHygieneRepo mirrors them: env override HYGIENE_REPOS_CONFIG, key = git
// toplevel with forward slashes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { locateRepo } = require('./git-read.js');

const HELPER = path.join(__dirname, 'complexity-ast.py');
const PYTHON = 'python3';
const PYTHON_ISOLATED = '-I';
const HELPER_TIMEOUT_MS = 5000;
const HELPER_MAX_BUFFER = 8 * 1024 * 1024;
const ENV_REPOS_CONFIG = 'HYGIENE_REPOS_CONFIG';
const REPOS_DIR = '.claude';
const REPOS_FILE = 'hygiene-repos.json';
const KEY_REPOS = 'repos';

/**
 * Scores the functions of a Python file and runs the S5778 check.
 *
 * @param {string} file - Path of the Python file.
 * @returns {?object} Parsed helper output ({functions, rules} or {error}), or
 *     null on any failure (no python3, timeout, unreadable file, bad output).
 */
function scoreFile(file) {
    try {
        const out = execFileSync(PYTHON, [PYTHON_ISOLATED, HELPER, file], {
            encoding: 'utf8', timeout: HELPER_TIMEOUT_MS, maxBuffer: HELPER_MAX_BUFFER,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        const parsed = JSON.parse(out);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
        return null;
    }
}

/**
 * Tells whether the repo around a directory is listed in hygiene-repos.json.
 *
 * @param {string} cwd - Directory inside the repo.
 * @returns {boolean} True only when the git toplevel is a key of `repos` in
 *     the config file. False on any error.
 */
function isHygieneRepo(cwd) {
    try {
        const repo = locateRepo(cwd);
        if (!repo || !repo.toplevel) return false;
        const cfgPath = process.env[ENV_REPOS_CONFIG] || path.join(os.homedir(), REPOS_DIR, REPOS_FILE);
        const repos = (JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {})[KEY_REPOS] || {};
        return Object.prototype.hasOwnProperty.call(repos, repo.toplevel);
    } catch (e) {
        return false;
    }
}

module.exports = { scoreFile, isHygieneRepo };
