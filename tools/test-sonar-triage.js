// Tests for tools/lib/sonar.js (pure helpers) and tools/sonar-triage.js (CLI) against a fake Sonar.
// Run: node tools/test-sonar-triage.js
'use strict';

require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const sonar = require('./lib/sonar.js');

const CLI = path.join(__dirname, 'sonar-triage.js');
const TOKEN = 'sqp_SECRET_TOKEN_VALUE';
const TOKEN_ENV = 'SONAR_TOKEN';
const PROJECT = 'org_proj';
const GIT_IDENT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const FP_FILE = path.join('.claude', 'sonar-false-positives.json');
let passed = 0;
let failed = 0;

// Records one check.
// Args: name (string), cond (boolean), detail (any value shown on failure).
// Returns: undefined.
function ok(name, cond, detail) {
    if (cond) { passed += 1; console.log('  PASS: ' + name); }
    else { failed += 1; console.log('  FAIL: ' + name + (detail !== undefined ? ' -- ' + JSON.stringify(detail) : '')); }
}

// Builds one Sonar issue as the API returns it.
// Args: key (string), rule (string), file (string), line (number).
// Returns: object.
function issue(key, rule, file, line) {
    return { key, rule, severity: 'MAJOR', component: `${PROJECT}:${file}`, line, message: `msg ${key}` };
}

// Starts a fake Sonar on an ephemeral port.
// Args: handler (function(req, body) -> { status, json }).
// Returns: Promise<{ url, requests: object[], close: function }>.
function startFake(handler) {
    const requests = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', d => { body += d; });
        req.on('end', () => {
            requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
            const out = handler(req, body);
            if (out.raw) { out.raw(res); return; }
            res.writeHead(out.status, { 'content-type': 'application/json', ...out.headers });
            res.end(JSON.stringify(out.json));
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close(),
    })));
}

// Runs the CLI asynchronously (the fake server lives in this process).
// Args: args (string[]), env (object of extra variables), cwd (string), stdin (string, optional).
// Returns: Promise<{ status, stdout, stderr }>.
function runCli(args, env, cwd, stdin) {
    return new Promise(resolve => {
        // A scratch token store keeps the owner's real stored token out of every run.
        const store = path.join(os.tmpdir(), `sonar-store-none-${process.pid}`, 'sonar-token');
        const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { SDLC_SONAR_TOKEN_FILE: store, ...process.env, ...env } });
        child.stdin.end(stdin === undefined ? '' : stdin);
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', d => { stdout += d; });
        child.stderr.on('data', d => { stderr += d; });
        child.on('close', status => resolve({ status, stdout, stderr }));
    });
}

// Makes a scratch git repo with a 20 line file and a sdlc-review.json naming the fake.
// Args: url (string, the fake Sonar), extra (object merged into the sonar section).
// Returns: string, the repo path.
function makeRepo(url, extra) {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-triage-'));
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src', 'a.js'), lines);
    fs.mkdirSync(path.join(repo, '.claude'));
    fs.writeFileSync(path.join(repo, '.claude', 'sdlc-review.json'),
        JSON.stringify({ sonar: { url, projectKey: PROJECT, ...extra } }));
    const env = { ...process.env, ...GIT_IDENT };
    for (const args of [['init', '-q'], ['add', 'src/a.js'], ['commit', '-q', '-m', 'init']]) {
        execFileSync('git', args, { cwd: repo, env });
    }
    return repo;
}

const ISOLATED_ENV = { SDLC_REVIEW_CONFIG_USER: path.join(os.tmpdir(), 'no-such-sdlc-review.json') };

// Pure helpers.
function testPure() {
    console.log('pure helpers');
    const lines = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join('\n');
    const snip = sonar.snippetAround(lines, 10, 5);
    ok('snippet is 11 lines with numbers', snip.split('\n').length === 11 && snip.startsWith(' 5: l5') && snip.endsWith('15: l15'), snip);
    ok('snippet clamps at file start', sonar.snippetAround(lines, 1, 5).split('\n').length === 6);
    ok('prefix stripped', sonar.stripProjectPrefix('p:src/a.js', 'p') === 'src/a.js');
    ok('properties parsed', JSON.stringify(sonar.parseProperties('# c\nsonar.host.url = http://h\nsonar.projectKey=k\n'))
        === JSON.stringify({ 'sonar.host.url': 'http://h', 'sonar.projectKey': 'k' }));
    const merged = sonar.mergeFalsePositive({ version: 1, rules: [{ rule: 'a', reason: 'x', date: 'd' }] }, 'b', 'why', '2026-01-01');
    ok('merge keeps existing and adds', merged.rules.length === 2 && merged.rules[0].rule === 'a' && merged.rules[1].rule === 'b');
    const updated = sonar.mergeFalsePositive(merged, 'a', 'new', '2026-02-02');
    const FP_BAD = [[], 'x', null, { rules: 'x' }, { rules: [null] }, { rules: [[]] }, { version: 2 }, { rules: [{ reason: 'x' }] }, { rules: [{ rule: '' }] }, { rules: [{ rule: 5 }] }];
    ok('fp validator rejects every wrong shape', FP_BAD.every(d => typeof sonar.fpDocProblem(d) === 'string'), FP_BAD.filter(d => typeof sonar.fpDocProblem(d) !== 'string'));
    ok('fp validator accepts {}, version 1 and rule lists', [{}, { version: 1 }, { rules: [] }, { version: 1, rules: [{ rule: 'a' }] }].every(d => sonar.fpDocProblem(d) === null));
    ok('groupIssues skips a null fp entry', sonar.groupIssues([issue('K1', 'a', 'f', 1)], PROJECT, [null, { rule: 'a', reason: 'r' }], () => ({ snippet: '' }))[0].knownFalsePositive === true);
    const SCRUB = { token: 'TOK123', url: 'http://u:p@h' };
    ok('scrub removes every token occurrence incl. Bearer form', sonar.scrub('Bearer TOK123 and TOK123', SCRUB) === 'Bearer [redacted] and [redacted]', sonar.scrub('Bearer TOK123 and TOK123', SCRUB));
    ok('scrub removes URL userinfo', !sonar.scrub('cannot reach http://user:pw@host:9/x', SCRUB).includes('user:pw'), sonar.scrub('cannot reach http://user:pw@host:9/x', SCRUB));
    const keepDoc = { version: 1, extra: 'k', rules: [{ rule: 'a', reason: 'x', date: 'd', note: 'n' }] };
    const keepMerged = sonar.mergeFalsePositive(keepDoc, 'a', 'new', '2026-02-02');
    ok('merge keeps unknown top-level keys', keepMerged.extra === 'k' && keepMerged.version === 1, keepMerged);
    ok('merge keeps extra fields of a replaced rule', keepMerged.rules[0].note === 'n' && keepMerged.rules[0].reason === 'new' && keepMerged.rules[0].date === '2026-02-02', keepMerged);
    ok('scrub removes userinfo before the token (one-char token cannot corrupt a URL)', sonar.scrub('http://u:p@h/x', { token: 'u' }) === 'http://h/x', sonar.scrub('http://u:p@h/x', { token: 'u' }));
    const QTOK = 'ab"c\\d';
    const qScrubbed = sonar.scrub(JSON.stringify({ m: `x ${QTOK} y` }), { token: QTOK });
    ok('scrub removes the JSON-escaped form of a token with a quote and a backslash', !qScrubbed.includes(QTOK) && !qScrubbed.includes(JSON.stringify(QTOK).slice(1, -1)) && JSON.parse(qScrubbed).m === 'x [redacted] y', qScrubbed);
    ok('merge updates in place', updated.rules.length === 2 && updated.rules.find(r => r.rule === 'a').reason === 'new');
}

// Fetch: grouping, paging, snippet, token placement, known FP.
async function testFetch() {
    console.log('fetch');
    const all = [
        issue('K1', 'js:S1', 'src/a.js', 10), issue('K2', 'js:S2', 'src/a.js', 3),
        issue('K3', 'js:S2', 'src/a.js', 4), issue('K4', 'js:S2', 'src/gone.js', 4),
        issue('K5', 'js:S3', 'src/a.js', 20),
    ];
    const fake = await startFake((req) => {
        const q = new URL(req.url, 'http://x').searchParams;
        const ps = 2;
        const p = Number(q.get('p') || '1');
        return { status: 200, json: { total: all.length, p, ps, issues: all.slice((p - 1) * ps, p * ps) } };
    });
    const repo = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo, FP_FILE), JSON.stringify({ version: 1, rules: [{ rule: 'js:S3', reason: 'generated', date: '2026-01-01' }] }));
    const r = await runCli(['fetch', '--pr', '7', '--repo', repo], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('fetch exits 0', r.status === 0, r);
    const out = JSON.parse(r.stdout.trim());
    ok('one JSON line', r.stdout.trim().split('\n').length === 1);
    ok('ok, pr and total', out.ok === true && out.pr === 7 && out.total === 5, out);
    ok('groups sorted by count desc', out.groups.map(g => g.rule).join() === 'js:S2,js:S1,js:S3', out.groups.map(g => g.rule));
    ok('group counts', out.groups.map(g => g.count).join() === '3,1,1');
    ok('paging made 3 requests', fake.requests.length === 3, fake.requests.map(q => q.url));
    const first = new URL(fake.requests[0].url, 'http://x');
    ok('query has project, PR, resolved, ps', first.searchParams.get('componentKeys') === PROJECT && first.searchParams.get('pullRequest') === '7'
        && first.searchParams.get('resolved') === 'false' && first.searchParams.get('ps') === '500', first.search);
    ok('token only in Authorization header', fake.requests.every(q => q.auth === `Bearer ${TOKEN}` && !q.url.includes(TOKEN) && !q.body.includes(TOKEN)));
    ok('token not in output', !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN));
    const s1 = out.groups.find(g => g.rule === 'js:S1').issues[0];
    ok('file prefix stripped, line kept', s1.file === 'src/a.js' && s1.line === 10 && s1.key === 'K1' && s1.severity === 'MAJOR' && s1.message === 'msg K1');
    ok('snippet 11 lines from HEAD', s1.snippet.split('\n').length === 11 && s1.snippet.includes('10: line 10'), s1.snippet);
    const missing = out.groups.find(g => g.rule === 'js:S2').issues.find(i => i.key === 'K4');
    ok('unreadable file gives empty snippet and snippetError', missing.snippet === '' && typeof missing.snippetError === 'string', missing);
    const fp = out.groups.find(g => g.rule === 'js:S3');
    ok('known FP flagged with reason', fp.knownFalsePositive === true && fp.reason === 'generated', fp);
    ok('other groups not flagged', out.groups.filter(g => g.rule !== 'js:S3').every(g => g.knownFalsePositive === false));
    fake.close();
    const nested = await startFake((req) => {
        const p = Number(new URL(req.url, 'http://x').searchParams.get('p') || '1');
        return { status: 200, json: { paging: { pageSize: 2, total: 5 }, issues: all.slice((p - 1) * 2, p * 2) } };
    });
    const rn = await runCli(['fetch', '--pr', '7', '--repo', makeRepo(nested.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    const on = rn.status === 0 ? JSON.parse(rn.stdout.trim()) : {};
    ok('paging total and page size read from paging{}: all 5 fetched, total 5',
        on.total === 5 && on.groups.reduce((n, g) => n + g.count, 0) === 5 && nested.requests.length === 3, { rn, n: nested.requests.length });
    nested.close();
    const leak = await startFake(() => ({ status: 200, json: { total: 1, ps: 500, issues: [{ ...issue('K1', 'js:S1', 'src/a.js', 1), message: `leaked ${TOKEN} here` }] } }));
    const rl = await runCli(['fetch', '--pr', '7', '--repo', makeRepo(leak.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('issue message holding the token prints as [redacted]', rl.status === 0 && !rl.stdout.includes(TOKEN) && rl.stdout.includes('leaked [redacted] here'), rl);
    leak.close();
}

// Missing token and missing config.
async function testConfigErrors() {
    console.log('config errors');
    const fake = await startFake(() => ({ status: 200, json: { total: 0, issues: [] } }));
    const repo = makeRepo(fake.url, {});
    const r = await runCli(['fetch', '--pr', '1', '--repo', repo], ISOLATED_ENV, os.tmpdir());
    ok('no token: exit 2 naming variable', r.status === 2 && r.stderr.includes(TOKEN_ENV), r);
    ok('no token: zero requests', fake.requests.length === 0);
    const custom = makeRepo(fake.url, {});
    const userFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-user-')), 'user.json');
    fs.writeFileSync(userFile, JSON.stringify({ sonar: { tokenEnv: 'MY_SONAR_PAT' } }));
    const r2 = await runCli(['fetch', '--pr', '1', '--repo', custom], { SDLC_REVIEW_CONFIG_USER: userFile, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('token read only from user-file tokenEnv', r2.status === 2 && r2.stderr.includes('MY_SONAR_PAT') && fake.requests.length === 0, r2);
    const evil = makeRepo(fake.url, { tokenEnv: 'EVIL_TOKEN' });
    const r2b = await runCli(['fetch', '--pr', '1', '--repo', evil], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN, EVIL_TOKEN: 'evil-value' }, os.tmpdir());
    ok('repo tokenEnv ignored: default token sent, warning on stderr',
        r2b.status === 0 && fake.requests.length === 1 && fake.requests[0].auth === `Bearer ${TOKEN}` && /tokenEnv/.test(r2b.stderr) && /user file only/.test(r2b.stderr), r2b);
    fake.requests.length = 0;
    const bare = makeRepo('', { projectKey: '' });
    const r3 = await runCli(['fetch', '--pr', '1', '--repo', bare], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('empty url: exit 2 naming key and both places', r3.status === 2 && r3.stderr.includes('sonar.url') && r3.stderr.includes('sonar.host.url'), r3);
    fs.writeFileSync(path.join(bare, 'sonar-project.properties'), `sonar.host.url=${fake.url}\nsonar.projectKey=fromprops\n`);
    const r4 = await runCli(['fetch', '--pr', '1', '--repo', bare], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('falls back to sonar-project.properties', r4.status === 0 && fake.requests.length === 1, r4);
    ok('properties project key used when config empty',
        new URL(fake.requests[0].url, 'http://x').searchParams.get('componentKeys') === 'fromprops', fake.requests[0]);
    const r5 = await runCli(['fetch', '--repo', repo], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('fetch without --pr: exit 2', r5.status === 2, r5);
    const r6 = await runCli(['bogus'], ISOLATED_ENV, os.tmpdir());
    ok('unknown subcommand: exit 2', r6.status === 2, r6);
    fake.close();
}

// A 401 from Sonar.
async function testSonarError() {
    console.log('sonar error');
    const fake = await startFake(() => ({ status: 401, json: { errors: [{ msg: 'Invalid token' }] } }));
    const repo = makeRepo(fake.url, {});
    const r = await runCli(['fetch', '--pr', '1', '--repo', repo], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('401: exit 1', r.status === 1, r);
    ok('401: status line only, no Sonar text', r.stderr.trim() === `sonar-triage: Sonar returned status 401 for GET /api/issues/search` && !r.stderr.includes('Invalid token'), r.stderr);
    ok('401: no token in output', !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), r);
    fake.close();
    const echo = await startFake(() => ({ status: 401, json: { errors: [{ msg: 'Invalid token Bearer SECRETTOKEN123' }] } }));
    const repo2 = makeRepo(echo.url, {});
    const r2 = await runCli(['fetch', '--pr', '1', '--repo', repo2], { ...ISOLATED_ENV, [TOKEN_ENV]: 'SECRETTOKEN123' }, os.tmpdir());
    ok('Sonar error text echoing the token is never printed, exit 1', r2.status === 1 && !(r2.stdout + r2.stderr).includes('SECRETTOKEN123') && !r2.stderr.includes('Invalid token') && r2.stderr.includes('status 401'), r2);
    echo.close();
    const LONG_TOKEN = 'tK9xQ2mZ' + 'r7Lp4WvB'.repeat(4);
    for (const offset of [180, 190, 199]) {
        const cut = await startFake(() => ({ status: 400, json: { errors: [{ msg: 'x'.repeat(offset) + LONG_TOKEN }] } }));
        const rc = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(cut.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: LONG_TOKEN }, os.tmpdir());
        const seen = rc.stdout + rc.stderr;
        ok(`token at offset ${offset} of the Sonar message: status line only, no 8-char prefix printed, exit 1`, rc.status === 1 && rc.stderr.trim() === 'sonar-triage: Sonar returned status 400 for GET /api/issues/search' && !seen.includes(LONG_TOKEN.slice(0, 8)) && !seen.includes(LONG_TOKEN.slice(0, 2)), rc);
        cut.close();
    }
    for (const status of [200, 500]) {
        const nul = await startFake(() => ({ status, json: null }));
        const rn = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(nul.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
        ok(`body null with status ${status}: no crash`, status === 200 ? rn.status === 0 && JSON.parse(rn.stdout.trim()).total === 0 : rn.status === 1 && rn.stderr.includes('500') && !/at .*\.js:\d+/.test(rn.stderr), rn);
        nul.close();
    }
    const redirect = await startFake(() => ({ status: 302, headers: { location: '/elsewhere' }, json: {} }));
    const repo3 = makeRepo(redirect.url, {});
    const r3 = await runCli(['fetch', '--pr', '1', '--repo', repo3], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('302: exit 1, no second request', r3.status === 1 && redirect.requests.length === 1, { r3, n: redirect.requests.length });
    redirect.close();
}

// The single output choke point, the trimmed token, the tokenEnv name, a dropped body, a bad issues shape.
async function testOutputHardening() {
    console.log('output hardening');
    const LONG = 'tK9xQ2mZ' + 'r7Lp4WvB'.repeat(4);
    const leak = await startFake(() => ({ status: 200, json: { total: 1, ps: 500, [`k_${LONG}`]: 1, issues: [
        { ...issue(`K_${LONG}`, `js:S_${LONG}`, 'src/a.js', 1), message: `m ${LONG} m`, [`x_${LONG}`]: 1 }] } }));
    const lrepo = makeRepo(leak.url, {});
    fs.writeFileSync(path.join(lrepo, 'src', 'a.js'), `${LONG}\n`);
    const gitEnv = { ...process.env, ...GIT_IDENT };
    for (const args of [['add', 'src/a.js'], ['commit', '-q', '-m', 'leak']]) execFileSync('git', args, { cwd: lrepo, env: gitEnv });
    const l = await runCli(['fetch', '--pr', '1', '--repo', lrepo], { ...ISOLATED_ENV, [TOKEN_ENV]: LONG }, os.tmpdir());
    ok('fetch: token in key, message, rule and snippet absent from stdout and stderr, still one JSON line',
        l.status === 0 && !(l.stdout + l.stderr).includes(LONG) && l.stdout.includes('[redacted]') && !!JSON.parse(l.stdout.trim()).groups, l);
    leak.close();
    for (const tail of ['\r', '\n']) {
        const echo = await startFake(req => ({ status: 200, json: { total: 1, ps: 500, issues: [{ ...issue('K1', 'js:S1', 'src/a.js', 1), message: `echo ${req.headers.authorization}` }] } }));
        const e = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(echo.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: LONG + tail }, os.tmpdir());
        ok(`token with trailing ${JSON.stringify(tail)}: trimmed token absent from output and sent trimmed`,
            e.status === 0 && !(e.stdout + e.stderr).includes(LONG) && echo.requests[0].auth === `Bearer ${LONG}`, { e, auth: echo.requests[0] && echo.requests[0].auth });
        echo.close();
    }
    const QLONG = 'tok"en\\x' + 'Hq7Zp3Ls9Wc2Vb5Nm8Kd';
    const qecho = await startFake(req => ({ status: 200, json: { total: 1, ps: 500, issues: [{ ...issue('K1', 'js:S1', 'src/a.js', 1), message: `echo ${req.headers.authorization.slice(7)}` }] } }));
    const q = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(qecho.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: QLONG }, os.tmpdir());
    ok('token with a quote and a backslash: raw, JSON-escaped and 8-char tail prefix absent from stdout; header carries the raw token',
        q.status === 0 && !(q.stdout + q.stderr).includes(QLONG) && !q.stdout.includes(JSON.stringify(QLONG).slice(1, -1)) && !q.stdout.includes(QLONG.slice(-20, -12)) && qecho.requests[0].auth === `Bearer ${QLONG}`, { q, auth: qecho.requests[0] && qecho.requests[0].auth });
    qecho.close();
    const fake = await startFake(() => ({ status: 200, json: { total: 0, issues: [] } }));
    const evilName = 'squ_0123456789abcdef0123456789abcdef01234567';
    const userFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-user-')), 'user.json');
    fs.writeFileSync(userFile, JSON.stringify({ sonar: { tokenEnv: evilName } }));
    const n = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(fake.url, {})], { SDLC_REVIEW_CONFIG_USER: userFile, [evilName]: '' }, os.tmpdir());
    ok('tokenEnv that looks like a token: not printed, generic text, exit 2, no request',
        n.status === 2 && !n.stderr.includes(evilName) && !n.stderr.includes('squ_') && n.stderr.includes('the variable named by sonar.tokenEnv is not set') && fake.requests.length === 0, n);
    fake.close();
    const cut = await startFake(() => ({ raw: res => {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
        res.write('{"total":');
        setTimeout(() => res.socket.destroy(), 20);
    } }));
    const c = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(cut.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
    ok('body dropped mid-stream: exit 1, plain message naming the origin, no stack trace',
        c.status === 1 && c.stderr.includes('cannot read the Sonar response from') && !/at .*\.js:\d+/.test(c.stderr), c);
    cut.close();
    const BAD = { 'issues is an object': { total: 1, issues: {} }, 'issues is a string': { total: 1, issues: 'x' }, 'issues holds null': { total: 1, issues: [null] } };
    for (const [name, json] of Object.entries(BAD)) {
        const bad = await startFake(() => ({ status: 200, json }));
        const b = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(bad.url, {})], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
        ok(`${name}: exit 1, plain line, no stack trace`, b.status === 1 && b.stderr.includes('Sonar returned an unexpected response') && !/at .*\.js:\d+/.test(b.stderr), b);
        bad.close();
    }
}

// A host that refuses the connection.
async function testUnreachable() {
    console.log('unreachable');
    const probe = await startFake(() => ({ status: 200, json: {} }));
    const port = new URL(probe.url).port;
    probe.close();
    await new Promise(r => setTimeout(r, 50));
    const env = { ...ISOLATED_ENV, [TOKEN_ENV]: 'SECRETTOKEN123' };
    const plain = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(`http://127.0.0.1:${port}`, {})], env, os.tmpdir());
    ok('refused port: exit 1 and ECONNREFUSED shown', plain.status === 1 && plain.stderr.includes('ECONNREFUSED'), plain);
    const info = await runCli(['fetch', '--pr', '1', '--repo', makeRepo(`http://user:SECRETTOKEN123@127.0.0.1:${port}/some/path`, {})], env, os.tmpdir());
    const all = info.stdout + info.stderr;
    ok('userinfo URL: exit 1, no userinfo, no path, no bare TypeError, ECONNREFUSED shown',
        info.status === 1 && !all.includes('SECRETTOKEN123') && !all.includes('user:') && !all.includes('/some/path') && !/TypeError/.test(all) && all.includes('ECONNREFUSED'), info);
}

// record-fp.
async function testRecordFp() {
    console.log('record-fp');
    const repo = makeRepo('http://127.0.0.1:1', {});
    const file = path.join(repo, FP_FILE);
    const r = await runCli(['record-fp', 'js:S1', '--reason', 'noise', '--repo', repo], ISOLATED_ENV, os.tmpdir());
    ok('creates file', r.status === 0 && fs.existsSync(file), r);
    await runCli(['record-fp', 'js:S2', '--reason', 'other', '--repo', repo], ISOLATED_ENV, os.tmpdir());
    await runCli(['record-fp', 'js:S1', '--reason', 'better reason', '--repo', repo], ISOLATED_ENV, os.tmpdir());
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    ok('version 1, two rules, existing kept, first updated',
        doc.version === 1 && doc.rules.length === 2 && doc.rules.find(x => x.rule === 'js:S2').reason === 'other'
        && doc.rules.find(x => x.rule === 'js:S1').reason === 'better reason' && /^\d{4}-\d{2}-\d{2}/.test(doc.rules[0].date), doc);
    const empty = await runCli(['record-fp', 'js:S3', '--reason', '  ', '--repo', repo], ISOLATED_ENV, os.tmpdir());
    ok('empty reason rejected with exit 2', empty.status === 2 && JSON.parse(fs.readFileSync(file, 'utf8')).rules.length === 2, empty);
    const before = fs.readFileSync(file, 'utf8');
    for (const blank of ['', '   ']) {
        const e = await runCli(['record-fp', blank, '--reason', 'why', '--repo', repo], ISOLATED_ENV, os.tmpdir());
        ok(`blank rule ${JSON.stringify(blank)} rejected with exit 2, file untouched`, e.status === 2 && fs.readFileSync(file, 'utf8') === before, e);
    }
    const fileRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-triage-'));
    fs.writeFileSync(path.join(fileRepo, '.claude'), 'not a directory');
    const blocked = await runCli(['record-fp', 'js:S1', '--reason', 'why', '--repo', fileRepo], ISOLATED_ENV, os.tmpdir());
    ok('.claude is a file: exit 2, plain message, no stack trace', blocked.status === 2 && /cannot write/.test(blocked.stderr) && !/at .*\.js:\d+/.test(blocked.stderr), blocked);
}

// A wrong-shape false-positive file: exit 2 for fetch and record-fp, file untouched.
async function testFpShape() {
    console.log('fp file shape');
    const fake = await startFake(() => ({ status: 200, json: { total: 1, ps: 500, issues: [issue('K1', 'js:S1', 'src/a.js', 1)] } }));
    const BAD = ['[]', '{"rules":"x"}', '{"rules":[null]}', '{"version":2}', '{"rules":[{"reason":"x"}]}'];
    for (const body of BAD) {
        const repo = makeRepo(fake.url, {});
        const file = path.join(repo, FP_FILE);
        fs.writeFileSync(file, body);
        const env = { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN };
        const f = await runCli(['fetch', '--pr', '1', '--repo', repo], env, os.tmpdir());
        const w = await runCli(['record-fp', 'js:S1', '--reason', 'r', '--repo', repo], env, os.tmpdir());
        ok(`fp ${body}: fetch and record-fp exit 2, file unchanged, error names file`,
            f.status === 2 && w.status === 2 && fs.readFileSync(file, 'utf8') === body && w.stderr.includes('sonar-false-positives.json') && /by hand/.test(w.stderr) && !/at .*\.js:\d+/.test(f.stderr + w.stderr), { f, w });
    }
    for (const body of ['{}', null]) {
        const repo = makeRepo(fake.url, {});
        if (body) fs.writeFileSync(path.join(repo, FP_FILE), body);
        const f = await runCli(['fetch', '--pr', '1', '--repo', repo], { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN }, os.tmpdir());
        ok(`fp ${body === null ? 'missing file' : body} is valid`, f.status === 0, f);
    }
    fake.close();
}

// mark.
async function testMark() {
    console.log('mark');
    const fake = await startFake(() => ({ status: 200, json: { issue: {} } }));
    const repo = makeRepo(fake.url, {});
    const env = { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN };
    const no = await runCli(['mark', 'K1', '--repo', repo], env, os.tmpdir());
    ok('mark without --yes: exit 2, says it writes to Sonar', no.status === 2 && /writes to Sonar/i.test(no.stderr), no);
    ok('mark without --yes: zero requests', fake.requests.length === 0);
    const yes = await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    ok('mark --yes exits 0', yes.status === 0 && JSON.parse(yes.stdout.trim()).ok === true, yes);
    const req = fake.requests[0] || {};
    ok('posts do_transition with form body', req.method === 'POST' && req.url === '/api/issues/do_transition' && req.body === 'issue=K1&transition=falsepositive', req);
    ok('mark token only in header', req.auth === `Bearer ${TOKEN}` && !req.url.includes(TOKEN) && !req.body.includes(TOKEN));
    fake.close();
}

// Token from .env, accept with a comment, and no token in any output.
async function testEnvTokenAndAccept() {
    console.log('env token and accept');
    const fake = await startFake(() => ({ status: 200, json: { issue: {} } }));
    const envName = 'SONAR_TEST_API_KEY';
    const userCfg = path.join(os.tmpdir(), `sonar-user-${process.pid}.json`);
    fs.writeFileSync(userCfg, JSON.stringify({ sonar: { tokenEnv: envName } }));
    const env = { SDLC_REVIEW_CONFIG_USER: userCfg };
    const outputs = [];
    const run = async (args, repo) => { const r = await runCli(args, env, os.tmpdir()); outputs.push(r.stdout + r.stderr); return r; };

    const repo = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo, '.env'), `OTHER_SECRET=other_value_zzz\nexport ${envName}="${TOKEN}"\n`);
    const res = await run(['mark', 'K1', '--yes', '--repo', repo]);
    const req = fake.requests[0] || {};
    ok('token read from .env when the env var is unset; sent only in Authorization',
        res.status === 0 && req.auth === `Bearer ${TOKEN}` && !req.url.includes(TOKEN) && !req.body.includes(TOKEN), { res, req });

    const before = fake.requests.length;
    execFileSync('git', ['add', '-f', '.env'], { cwd: repo });
    const tracked = await run(['mark', 'K1', '--yes', '--repo', repo]);
    ok('tracked .env is refused with exit 2 and no request',
        tracked.status === 2 && fake.requests.length === before && tracked.stderr.includes(envName) && /tracked/.test(tracked.stderr), tracked);

    const repo2 = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo2, '.env'), `${envName}=${TOKEN}\n`);
    const start = fake.requests.length;
    const acc = await run(['mark', 'K2', '--as', 'accept', '--comment', 'ok by design', '--yes', '--repo', repo2]);
    const [r1, r2] = fake.requests.slice(start);
    ok('mark --as accept --comment posts add_comment then do_transition',
        acc.status === 0 && r1 && r2 && r2.url === '/api/issues/do_transition' && r2.body === 'issue=K2&transition=accept'
        && r1.url === '/api/issues/add_comment' && r1.body === 'issue=K2&text=ok+by+design', { acc, r1, r2 });

    const dry = await run(['mark', 'K3', '--as', 'accept', '--repo', repo2]);
    ok('mark without --yes sends no request', dry.status === 2 && fake.requests.length === start + 2, dry);

    ok('no output line contains the token', outputs.every(o => !o.includes(TOKEN)), outputs.length);
    fs.unlinkSync(userCfg);
    fake.close();
}

// set-token stores the token for every project; fetch and mark read it last.
async function testStoredToken() {
    console.log('stored token');
    const fake = await startFake(() => ({ status: 200, json: { issue: {} } }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-store-'));
    const store = path.join(dir, 'sub', 'sonar-token');
    const userCfg = path.join(dir, 'user.json');
    fs.writeFileSync(userCfg, '{}');
    const env = { SDLC_REVIEW_CONFIG_USER: userCfg, SDLC_SONAR_TOKEN_FILE: store, SONAR_TOKEN: '', SONAR_API_KEY: '' };
    const repo = makeRepo(fake.url, {});
    const none = await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    ok('no token anywhere: exit 2, says how to set one, no request',
        none.status === 2 && none.stderr.includes('set-token') && fake.requests.length === 0, none);
    const empty = await runCli(['set-token'], env, os.tmpdir(), '  \n');
    ok('set-token with empty stdin exits 2 and writes nothing', empty.status === 2 && !fs.existsSync(store), empty);
    const multi = await runCli(['set-token'], env, os.tmpdir(), 'a\nb\n');
    ok('set-token with two lines exits 2 and writes nothing', multi.status === 2 && !fs.existsSync(store), multi);
    const set = await runCli(['set-token'], env, os.tmpdir(), `${TOKEN}\n`);
    ok('set-token writes the store (mode 600) and never prints the token',
        set.status === 0 && fs.readFileSync(store, 'utf8').trim() === TOKEN
        && (fs.statSync(store).mode & 0o777) === 0o600 && !(set.stdout + set.stderr).includes(TOKEN), set);
    const res = await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    ok('stored token is used in a project with no .env', res.status === 0 && (fake.requests[0] || {}).auth === `Bearer ${TOKEN}`, res);
    fs.writeFileSync(path.join(repo, '.env'), 'SONAR_API_KEY=env_file_token_value\n');
    await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    ok('a project .env wins over the stored token', (fake.requests[1] || {}).auth === 'Bearer env_file_token_value', fake.requests[1]);
    const repo4 = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo4, '.env'), 'SONAR_API_KEY=tracked_env_token_value\n');
    execFileSync('git', ['add', '-f', '.env'], { cwd: repo4 });
    const before = fake.requests.length;
    const trackedStored = await runCli(['mark', 'K1', '--yes', '--repo', repo4], env, os.tmpdir());
    const sent = fake.requests[before] || {};
    ok('a tracked .env is never sent; the stored token is used instead',
        trackedStored.status === 0 && fake.requests.length === before + 1 && sent.auth === `Bearer ${TOKEN}`, trackedStored);

    const cleared = await runCli(['clear-token'], env, os.tmpdir());
    ok('clear-token deletes the stored file and never prints the token',
        cleared.status === 0 && !fs.existsSync(store) && !(cleared.stdout + cleared.stderr).includes(TOKEN), cleared);
    const again = await runCli(['clear-token'], env, os.tmpdir());
    ok('clear-token with nothing stored exits 0 and says so', again.status === 0 && /"cleared":false/.test(again.stdout), again);
    const extra = await runCli(['clear-token', 'x'], env, os.tmpdir());
    ok('clear-token takes no arguments', extra.status === 2, extra);
    fake.close();
}

// Default token name SONAR_TOKEN falls back to SONAR_API_KEY, from the environment or <repo>/.env.
async function testApiKeyFallback() {
    console.log('SONAR_API_KEY fallback');
    const fake = await startFake(() => ({ status: 200, json: { issue: {} } }));
    const userCfg = path.join(os.tmpdir(), `sonar-user-fallback-${process.pid}.json`);
    fs.writeFileSync(userCfg, '{}');
    const env = { SDLC_REVIEW_CONFIG_USER: userCfg, SONAR_TOKEN: '', SONAR_API_KEY: '' };
    const repo = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo, '.env'), `SONAR_API_KEY=${TOKEN}\n`);
    const res = await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    const req = fake.requests[0] || {};
    ok('default name falls back to SONAR_API_KEY in .env', res.status === 0 && req.auth === `Bearer ${TOKEN}`, { res, req });

    const repo2 = makeRepo(fake.url, {});
    const viaEnv = await runCli(['mark', 'K1', '--yes', '--repo', repo2], { ...env, SONAR_API_KEY: TOKEN }, os.tmpdir());
    ok('default name falls back to SONAR_API_KEY in the environment', viaEnv.status === 0 && (fake.requests[1] || {}).auth === `Bearer ${TOKEN}`, viaEnv);

    const repo3 = makeRepo(fake.url, {});
    fs.writeFileSync(path.join(repo3, '.env'), `SONAR_API_KEY=other_key_value\nSONAR_TOKEN=${TOKEN}\n`);
    const pref = await runCli(['mark', 'K1', '--yes', '--repo', repo3], env, os.tmpdir());
    ok('SONAR_TOKEN wins over SONAR_API_KEY', pref.status === 0 && (fake.requests[2] || {}).auth === `Bearer ${TOKEN}`, pref);

    fs.writeFileSync(userCfg, JSON.stringify({ sonar: { tokenEnv: 'MY_SONAR_PAT' } }));
    const before = fake.requests.length;
    const custom = await runCli(['mark', 'K1', '--yes', '--repo', repo], env, os.tmpdir());
    ok('a custom tokenEnv gets no fallback', custom.status === 2 && fake.requests.length === before, custom);
    fs.unlinkSync(userCfg);
    fake.close();
}

// mark --comment: a failed step can be retried with the same command.
async function testMarkRetry() {
    console.log('mark retry');
    const state = { commentFails: true, transitionFails: false };
    const fake = await startFake(req => {
        if (req.url === '/api/issues/add_comment' && state.commentFails) return { status: 500, json: {} };
        if (req.url === '/api/issues/do_transition' && state.transitionFails) return { status: 500, json: {} };
        return { status: 200, json: { issue: {} } };
    });
    const repo = makeRepo(fake.url, {});
    const env = { ...ISOLATED_ENV, [TOKEN_ENV]: TOKEN };
    const args = ['mark', 'K1', '--comment', 'why', '--yes', '--repo', repo];
    const urls = () => fake.requests.map(r => r.url);
    const first = await runCli(args, env, os.tmpdir());
    ok('comment 500: exit 1, transition not sent',
        first.status === 1 && !urls().includes('/api/issues/do_transition'), { first, urls: urls() });
    state.commentFails = false;
    state.transitionFails = true;
    const second = await runCli(args, env, os.tmpdir());
    ok('comment ok, transition 500: exit 1', second.status === 1, second);
    state.transitionFails = false;
    const third = await runCli(args, env, os.tmpdir());
    ok('retry with the same command succeeds and sets the transition',
        third.status === 0 && urls().filter(u => u === '/api/issues/do_transition').length === 2, { third, urls: urls() });
    fake.close();
}

(async () => {
    testPure();
    await testFetch();
    await testConfigErrors();
    await testSonarError();
    await testOutputHardening();
    await testUnreachable();
    await testFpShape();
    await testRecordFp();
    await testMark();
    await testEnvTokenAndAccept();
    await testApiKeyFallback();
    await testStoredToken();
    await testMarkRetry();
    console.log(`\nResults: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
