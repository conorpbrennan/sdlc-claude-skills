#!/usr/bin/env node
// Sonar triage tool: pulls a PR's unresolved issues grouped by rule, keeps a per-repo
// list of rules judged false positives, and marks one issue false positive or accepted in Sonar (`mark --as accept`).
//
//   node tools/sonar-triage.js fetch --pr <n> [--repo <path>]
//   node tools/sonar-triage.js record-fp <rule> --reason "<text>" [--repo <path>]
//   node tools/sonar-triage.js set-token   (token on stdin; stored in ~/.claude/sonar-token, mode 600)
//   node tools/sonar-triage.js clear-token   (deletes the stored token)
//   node tools/sonar-triage.js mark <issueKey> [--as falsepositive|accept] [--comment "<text>"] --yes [--repo <path>]
//
// Each subcommand prints one JSON line to stdout; errors go to stderr. Sonar's error text is
// never printed (a failure shows the status, method and path only), and the whole fetch result
// is scrubbed as one string, so a token in any issue field or key cannot reach the output.
// Exit 0 ok, 1 Sonar returned an error status or was unreachable, 2 usage, config or
// missing-token error. The token is read only from the environment variable named by
// the `sonar.tokenEnv` config key (default SONAR_TOKEN, then SONAR_API_KEY), else from the one line
// NAME=value of <repo>/.env when that file is not tracked by git, else from the token
// stored by `set-token` (~/.claude/sonar-token, or $SDLC_SONAR_TOKEN_FILE). It is sent only in the
// Authorization header. It is never printed, logged or put in a URL.
// `mark --comment` posts the comment, then the transition, so a failed step is retried with the
// same command. If the comment lands and the transition fails, the retry posts the comment again:
// a duplicate comment is accepted. Re-running a `mark --comment` that already fully worked posts
// the comment again and then exits 1 (Sonar rejects a second transition), so after an exit 1 on a
// re-run, check the issue in Sonar first.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { fpDocProblem, groupIssues, isPlainObject, mergeFalsePositive, parseEnvValue, parseProperties, redact, scrub, snippetAround } = require('./lib/sonar.js');
const { resolveSonar } = require('../src/hooks/lib/review-config.js');

const EXIT_OK = 0;
const EXIT_SONAR = 1;
const EXIT_USAGE = 2;
const CMD_FETCH = 'fetch';
const CMD_RECORD_FP = 'record-fp';
const CMD_MARK = 'mark';
const CMD_SET_TOKEN = 'set-token';
const CMD_CLEAR_TOKEN = 'clear-token';
const FLAG_REPO = '--repo';
const FLAG_PR = '--pr';
const FLAG_REASON = '--reason';
const FLAG_YES = '--yes';
const GIT = 'git';
const HEAD_REF = 'HEAD';
const MAX_GIT_OUTPUT = 64 * 1024 * 1024;
const PAGE_SIZE = 500;
const MAX_PAGES = 20;
const PATH_SEARCH = '/api/issues/search';
const PATH_TRANSITION = '/api/issues/do_transition';
const PATH_COMMENT = '/api/issues/add_comment';
const TRANSITION_FP = 'falsepositive';
const TRANSITION_ACCEPT = 'accept';
const TRANSITIONS = [TRANSITION_FP, TRANSITION_ACCEPT];
const FLAG_AS = '--as';
const FLAG_COMMENT = '--comment';
const ENV_FILE = '.env';
const DEFAULT_TOKEN_ENV = 'SONAR_TOKEN';
const FALLBACK_TOKEN_ENV = 'SONAR_API_KEY';
const TOKEN_FILE_ENV = 'SDLC_SONAR_TOKEN_FILE';
const TOKEN_FILE_PARTS = ['.claude', 'sonar-token'];
const TOKEN_FILE_MODE = 0o600;
const TOKEN_DIR_MODE = 0o700;
const PROPS_FILE = 'sonar-project.properties';
const PROP_URL = 'sonar.host.url';
const PROP_PROJECT = 'sonar.projectKey';
const CFG_URL = 'sonar.url';
const CFG_PROJECT = 'sonar.projectKey';
const FP_FILE_PARTS = ['.claude', 'sonar-false-positives.json'];
const DATE_LENGTH = 10;
const JSON_INDENT = 2;
const QUERY_SEP = '?';
const TOKEN_ENV_NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const TOKEN_PREFIX_RE = /^(squ_|sqp_|sqa_)/i;
const GENERIC_TOKEN_ENV = 'the variable named by sonar.tokenEnv is not set';
const SET_TOKEN_HINT = `To store a token for every project, run: ${CMD_SET_TOKEN} (it reads the token from stdin)`;
const BAD_RESPONSE = 'Sonar returned an unexpected response';
const GIT_LS_FILES = ['ls-files', '--error-unmatch', ENV_FILE];
const ALLOWED_PROTOCOLS = ['http:', 'https:'];

// A usage, config or missing-token error: exit 2.
class UsageError extends Error {}
// Sonar answered with an error status or could not be reached: exit 1.
class SonarError extends Error {}

// Parses the arguments after the subcommand.
// Args: argv (string[]), valueFlags (string[] flags that take a value), boolFlags (string[]).
// Returns: { positional: string[], flags: object } (boolean flags are true when given).
// Throws UsageError on an unknown flag or a missing value.
function parseFlags(argv, valueFlags, boolFlags) {
    const out = { positional: [], flags: {} };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (boolFlags.includes(a)) { out.flags[a] = true; continue; }
        if (valueFlags.includes(a)) {
            const v = argv[++i];
            if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
            out.flags[a] = v;
            continue;
        }
        if (a.startsWith('--')) throw new UsageError(`unknown argument ${a}`);
        out.positional.push(a);
    }
    return out;
}

// The token of the one run, so every write can redact it. Set by loadSettings.
let activeToken = '';

// Writes one line to stdout or stderr through redact: the only way the tool prints.
// Args: stream (function(string)), text (string). Returns: undefined.
function emit(stream, text) { stream(redact(text, activeToken)); }

// Whether git tracks <root>/.env.
// Args: root (string). Returns: boolean (true when tracked; a failed git call counts as tracked, so it fails closed).
function envIsTracked(root) {
    try {
        execFileSync(GIT, ['-C', root, ...GIT_LS_FILES], { stdio: 'ignore' });
        return true;
    } catch (e) {
        // git exits 1 when .env is untracked; any other failure (no git, no repo) is not proof of that.
        return e.status !== 1;
    }
}

// The token names to try, in order. The default name SONAR_TOKEN is followed by SONAR_API_KEY;
// a name the owner set in the user file is used alone.
// Args: tokenEnv (string, the configured variable name). Returns: string[].
function tokenNames(tokenEnv) {
    return tokenEnv === DEFAULT_TOKEN_ENV ? [tokenEnv, FALLBACK_TOKEN_ENV] : [tokenEnv];
}

// Where the stored token lives: $SDLC_SONAR_TOKEN_FILE, else ~/.claude/sonar-token.
// Returns: string, an absolute path.
function storedTokenPath() {
    return process.env[TOKEN_FILE_ENV] || path.join(os.homedir(), ...TOKEN_FILE_PARTS);
}

// Reads the stored token.
// Returns: string, the trimmed token or '' when the file is absent or unreadable.
function readStoredToken() {
    try { return fs.readFileSync(storedTokenPath(), 'utf8').trim(); } catch (e) { return ''; }
}

// Reads the token, first hit wins: each name's environment variable, then the one line NAME=value
// of <root>/.env, then the token stored by `set-token`.
// Args: root (string, repo root), tokenEnv (string, the configured variable name).
// Returns: string, the trimmed token or '' when no source has it.
// Throws UsageError (names the variable, never a value) when .env would be read but git tracks it
// and no stored token exists.
function readToken(root, tokenEnv) {
    const names = tokenNames(tokenEnv);
    for (const name of names) {
        const fromEnv = (process.env[name] || '').trim();
        if (fromEnv) return fromEnv;
    }
    let trackedError = null;
    if (fs.existsSync(path.join(root, ENV_FILE))) {
        const printable = TOKEN_ENV_NAME_RE.test(tokenEnv) && !TOKEN_PREFIX_RE.test(tokenEnv);
        if (envIsTracked(root)) {
            trackedError = new UsageError(`${ENV_FILE} is tracked by git, so ${printable ? tokenEnv : 'the token'} is not read from it; untrack it or export the variable`);
        } else {
            const text = fs.readFileSync(path.join(root, ENV_FILE), 'utf8');
            for (const name of names) {
                const value = parseEnvValue(text, name).trim();
                if (value) return value;
            }
        }
    }
    const stored = readStoredToken();
    if (stored) return stored;
    if (trackedError) throw trackedError;
    return '';
}

// Resolves url, project key and token for a repo.
// Args: repo (string, repo root), needProject (boolean, whether projectKey is required).
// Returns: { url, origin, projectKey, token } (origin is the URL without userinfo or path; url without a trailing slash).
// Throws UsageError naming the missing key or variable.
function loadSettings(repo, needProject) {
    const cfg = resolveSonar({ repoRoot: repo });
    let props = {};
    // The properties file is optional: absent or unreadable means "no fallback values", not an error.
    try { props = parseProperties(fs.readFileSync(path.join(repo, PROPS_FILE), 'utf8')); } catch (e) { props = {}; }
    for (const w of cfg.warnings) emit(console.error, `sonar-triage: warning: ${w}`);
    let url = cfg.url || props[PROP_URL] || '';
    const projectKey = cfg.projectKey || props[PROP_PROJECT] || '';
    const missing = [];
    if (!url) missing.push(`${CFG_URL} (or ${PROP_URL} in ${PROPS_FILE})`);
    if (needProject && !projectKey) missing.push(`${CFG_PROJECT} (or ${PROP_PROJECT} in ${PROPS_FILE})`);
    if (missing.length) {
        throw new UsageError(`missing ${missing.join(' and ')}. Set it in <repo>/.claude/sdlc-review.json under "sonar" or in ${PROPS_FILE}.`);
    }
    let origin;
    try {
        const parsed = new URL(url);
        if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) throw new Error('protocol');
        origin = parsed.origin;
        // fetch refuses a URL with credentials, and the token travels in the header: drop the userinfo.
        parsed.username = '';
        parsed.password = '';
        url = parsed.href;
    } catch (e) {
        throw new UsageError(`${CFG_URL} is not a valid http or https URL`);
    }
    // A stray CR or LF from a secrets file would be an invalid header value and would defeat the scrub.
    const token = readToken(repo, cfg.tokenEnv);
    activeToken = token;
    if (!token) {
        // The name comes from the user file and could itself be a pasted token: print it only when it looks like a name.
        const printable = TOKEN_ENV_NAME_RE.test(cfg.tokenEnv) && !TOKEN_PREFIX_RE.test(cfg.tokenEnv);
        throw new UsageError(printable ? `environment variable ${cfg.tokenEnv} is not set (and not in ${ENV_FILE} or the stored token); it must hold the Sonar token. ${SET_TOKEN_HINT}` : `${GENERIC_TOKEN_ENV}. ${SET_TOKEN_HINT}`);
    }
    return { url: url.replace(/\/+$/, ''), origin, projectKey, token };
}

// Names why a fetch failed: the system code (ECONNREFUSED...), including the first one inside
// an AggregateError (Node 22 tries each address), else the cause message, else the error name.
// Args: e (Error from fetch). Returns: string.
function errorCode(e) {
    const cause = e.cause;
    if (cause && cause.code) return cause.code;
    if (cause && Array.isArray(cause.errors) && cause.errors[0] && cause.errors[0].code) return cause.errors[0].code;
    return (cause && cause.message) || e.name;
}

// Sends one request to Sonar. The token goes only in the Authorization header.
// Args: settings ({ url, token }), method (string), pathAndQuery (string), body (string or undefined).
// Returns: Promise<object>, the parsed JSON body ({} when empty).
// Throws SonarError with the status, method and path only: Sonar's own error text is never used.
async function request(settings, method, pathAndQuery, body) {
    const headers = { Authorization: `Bearer ${settings.token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    let res;
    try {
        // redirect: 'error' so the Authorization header is never replayed to another host.
        res = await fetch(settings.url + pathAndQuery, { method, headers, body, redirect: 'error' });
    } catch (e) {
        throw new SonarError(scrub(`cannot reach Sonar at ${settings.origin}: ${errorCode(e)}`, settings));
    }
    let text;
    try {
        text = await res.text();
    } catch (e) {
        throw new SonarError(scrub(`cannot read the Sonar response from ${settings.origin}: ${errorCode(e)}`, settings));
    }
    if (!res.ok) throw new SonarError(scrub(`Sonar returned status ${res.status} for ${method} ${pathAndQuery.split(QUERY_SEP)[0]}`, settings));
    let json = {};
    // A non-JSON body is treated as empty, as is valid JSON that is not an object (null, a number).
    try { json = text ? JSON.parse(text) : {}; } catch (e) { json = {}; }
    if (!isPlainObject(json)) json = {};
    return json;
}

// Reads one file as of HEAD and cuts the snippet around a line.
// Args: repo (string), file (string, repo-relative), line (number or undefined).
// Returns: { snippet: string } or { snippet: '', snippetError: string }; never throws.
function snippetFor(repo, file, line) {
    if (!Number.isInteger(line)) return { snippet: '', snippetError: 'issue has no line' };
    try {
        const text = execFileSync(GIT, ['-C', repo, 'show', `${HEAD_REF}:${file}`],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_GIT_OUTPUT });
        const snippet = snippetAround(text, line);
        return snippet ? { snippet } : { snippet: '', snippetError: `line ${line} is outside ${file} at HEAD` };
    } catch (e) {
        return { snippet: '', snippetError: `cannot read ${file} at HEAD` };
    }
}

// Reads the false-positive file.
// Args: repo (string).
// Returns: { version, rules } or null when absent. Throws UsageError when it is not valid JSON
//   or fails fpDocProblem, so a wrong-shape file is never read further or overwritten.
function readFpFile(repo) {
    const file = path.join(repo, ...FP_FILE_PARTS);
    if (!fs.existsSync(file)) return null;
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
        throw new UsageError(`${file} is not valid JSON; fix it by hand`);
    }
    const problem = fpDocProblem(doc);
    if (problem) throw new UsageError(`${file} has the wrong shape (${problem}); fix it by hand`);
    return doc;
}

// fetch subcommand.
// Args: argv (string[]).
// Returns: Promise<string>, the result line (already scrubbed JSON).
async function cmdFetch(argv) {
    const { flags } = parseFlags(argv, [FLAG_PR, FLAG_REPO], []);
    const pr = Number(flags[FLAG_PR]);
    if (!Number.isInteger(pr) || pr < 1) throw new UsageError(`${FLAG_PR} <number> is required`);
    const repo = flags[FLAG_REPO] || process.cwd();
    const settings = loadSettings(repo, true);
    const issues = [];
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
        const query = new URLSearchParams({ componentKeys: settings.projectKey, pullRequest: String(pr), resolved: 'false', ps: String(PAGE_SIZE), p: String(page) });
        const json = await request(settings, 'GET', `${PATH_SEARCH}?${query}`);
        const got = json.issues === undefined ? [] : json.issues;
        if (!Array.isArray(got) || !got.every(i => isPlainObject(i) && typeof i.rule === 'string' && typeof i.component === 'string')) throw new SonarError(BAD_RESPONSE);
        total = json.total ?? (json.paging && json.paging.total) ?? 0;
        issues.push(...got);
        const pageSize = json.ps ?? (json.paging && json.paging.pageSize) ?? PAGE_SIZE;
        if (!got.length || page * pageSize >= total) break;
    }
    const fp = readFpFile(repo);
    const groups = groupIssues(issues, settings.projectKey, fp && Array.isArray(fp.rules) ? fp.rules : [], (file, line) => snippetFor(repo, file, line));
    // The one choke point: scrub the serialised result as a single string and return that string.
    return scrub(JSON.stringify({ ok: true, pr, total, groups }), settings);
}

// record-fp subcommand.
// Args: argv (string[]).
// Returns: Promise<object>, the result line.
async function cmdRecordFp(argv) {
    const { positional, flags } = parseFlags(argv, [FLAG_REASON, FLAG_REPO], []);
    if (positional.length !== 1) throw new UsageError('record-fp needs exactly one <rule>');
    const rule = positional[0].trim();
    if (!rule) throw new UsageError('<rule> must not be empty');
    const reason = (flags[FLAG_REASON] || '').trim();
    if (!reason) throw new UsageError(`${FLAG_REASON} "<text>" is required and must not be empty`);
    const repo = flags[FLAG_REPO] || process.cwd();
    const doc = mergeFalsePositive(readFpFile(repo), rule, reason, new Date().toISOString().slice(0, DATE_LENGTH));
    const file = path.join(repo, ...FP_FILE_PARTS);
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(doc, null, JSON_INDENT) + '\n');
    } catch (e) {
        throw new UsageError(`cannot write ${file}: ${e.code || e.message}`);
    }
    return { ok: true, rule, rules: doc.rules.length, file: path.join(...FP_FILE_PARTS) };
}

// mark subcommand: writes to Sonar, so it needs --yes.
// Args: argv (string[]).
// Returns: Promise<object>, the result line.
async function cmdMark(argv) {
    const { positional, flags } = parseFlags(argv, [FLAG_REPO, FLAG_AS, FLAG_COMMENT], [FLAG_YES]);
    if (positional.length !== 1) throw new UsageError('mark needs exactly one <issueKey>');
    const transition = flags[FLAG_AS] || TRANSITION_FP;
    if (!TRANSITIONS.includes(transition)) throw new UsageError(`${FLAG_AS} must be one of ${TRANSITIONS.join(', ')}`);
    const comment = (flags[FLAG_COMMENT] || '').trim();
    if (FLAG_COMMENT in flags && !comment) throw new UsageError(`${FLAG_COMMENT} must not be empty`);
    if (!flags[FLAG_YES]) {
        const plan = (comment ? `POST ${PATH_COMMENT} issue=${positional[0]} text=<${comment.length} chars>; ` : '') + `POST ${PATH_TRANSITION} issue=${positional[0]} transition=${transition}`;
        throw new UsageError(`mark writes to Sonar; it would send: ${plan}. Pass ${FLAG_YES} once the owner has agreed`);
    }
    const settings = loadSettings(flags[FLAG_REPO] || process.cwd(), false);
    const body = new URLSearchParams({ issue: positional[0], transition }).toString();
    // Comment first: once the transition lands, Sonar rejects a second one, so a failed comment could never be retried.
    if (comment) await request(settings, 'POST', PATH_COMMENT, new URLSearchParams({ issue: positional[0], text: comment }).toString());
    await request(settings, 'POST', PATH_TRANSITION, body);
    return { ok: true, issue: positional[0], transition, commented: Boolean(comment) };
}

// set-token subcommand: stores the token from stdin for every project.
// The token comes from stdin only, so it never reaches a command line or shell history.
// Args: argv (string[], no arguments allowed).
// Returns: Promise<{ ok, file }>. Throws UsageError on extra arguments, empty stdin or more than one line.
async function cmdSetToken(argv) {
    if (parseFlags(argv, [], []).positional.length) throw new UsageError('this command takes no arguments');
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const token = Buffer.concat(chunks).toString('utf8').trim();
    // Set before any check so a later error message is scrubbed of this token.
    activeToken = token;
    if (!token) throw new UsageError(`${CMD_SET_TOKEN} reads the token from stdin and got nothing`);
    if (/\s/.test(token)) throw new UsageError(`${CMD_SET_TOKEN} wants one token on one line; stdin held whitespace inside it`);
    const file = storedTokenPath();
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: TOKEN_DIR_MODE });
        fs.writeFileSync(file, `${token}\n`, { mode: TOKEN_FILE_MODE });
        fs.chmodSync(file, TOKEN_FILE_MODE);
    } catch (e) {
        throw new UsageError(`cannot write ${file}: ${e.code || e.message}`);
    }
    return { ok: true, file };
}

// clear-token subcommand: deletes the stored token.
// Args: argv (string[], no arguments allowed).
// Returns: Promise<{ ok, cleared, file }> (cleared is false when nothing was stored). Throws UsageError on extra arguments or a failed delete.
async function cmdClearToken(argv) {
    if (parseFlags(argv, [], []).positional.length) throw new UsageError('this command takes no arguments');
    const file = storedTokenPath();
    try {
        fs.unlinkSync(file);
    } catch (e) {
        if (e.code === 'ENOENT') return { ok: true, cleared: false, file };
        throw new UsageError(`cannot delete ${file}: ${e.code || e.message}`);
    }
    return { ok: true, cleared: true, file };
}

const COMMANDS = { [CMD_FETCH]: cmdFetch, [CMD_RECORD_FP]: cmdRecordFp, [CMD_MARK]: cmdMark, [CMD_SET_TOKEN]: cmdSetToken, [CMD_CLEAR_TOKEN]: cmdClearToken };

// Entry point.
// Args: argv (string[], without node and script).
// Returns: Promise<number>, the exit code.
async function main(argv) {
    const handler = COMMANDS[argv[0]];
    try {
        if (!handler) throw new UsageError(`usage: sonar-triage.js <${Object.keys(COMMANDS).join('|')}> ...`);
        const out = await handler(argv.slice(1));
        emit(console.log, typeof out === 'string' ? out : JSON.stringify(out));
        return EXIT_OK;
    } catch (e) {
        if (!(e instanceof UsageError) && !(e instanceof SonarError)) throw e;
        emit(console.error, `sonar-triage: ${e.message}`);
        return e instanceof SonarError ? EXIT_SONAR : EXIT_USAGE;
    }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; });
