// Tests for review-guard.js: the hook is run as the harness runs it, one event
// on stdin, the decision on stdout. Event shapes are those captured from Claude
// Code 2.1.358.
// Run: node src/hooks/test-review-guard.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { isolateGitEnv } = require('./lib/isolate-git-env.js');

isolateGitEnv();

const HOOK = path.join(__dirname, 'review-guard.js');
const REVIEWER = 'sdlc:code-reviewer';
const RECORDS = '.claude-reviews-running';

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-guard-')));
process.env.HOME = path.join(sandbox, 'home');
process.env.USERPROFILE = process.env.HOME;
delete process.env.CLAUDE_CONFIG_DIR;
const USER_CONFIG = path.join(process.env.HOME, '.claude', 'sdlc-review.json');
process.env.SDLC_REVIEW_CONFIG_USER = USER_CONFIG;
fs.mkdirSync(path.join(process.env.HOME, '.claude'), { recursive: true });

let passed = 0;
let failed = 0;
function assert(name, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) passed++; else failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${name}`);
    if (!ok) console.log(`    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`);
}

// Returns: { main, work, state }: a fresh repo, a linked worktree of it, and the
// hook's state dir.
function scratch() {
    const root = fs.mkdtempSync(path.join(sandbox, 'case-'));
    const main = path.join(root, 'main');
    const work = path.join(root, 'work');
    fs.mkdirSync(path.join(main, 'src'), { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd: main, stdio: 'pipe' });
    git('init', '-q');
    fs.writeFileSync(path.join(main, '.gitignore'), '*.log\n');
    fs.writeFileSync(path.join(main, 'src', 'a.js'), 'a\n');
    git('add', '.');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'init');
    git('worktree', 'add', '-q', '--detach', work);
    return { main, work, state: path.join(root, 'state') };
}

function run(s, event) {
    const input = typeof event === 'string' ? event : JSON.stringify({ session_id: 's1', cwd: s.main, ...event });
    const res = spawnSync('node', [HOOK], {
        input, cwd: s.main, encoding: 'utf-8', env: { ...process.env, SDLC_REVIEW_GUARD_STATE_DIR: s.state },
    });
    const out = res.stdout.trim() ? JSON.parse(res.stdout) : null;
    return { status: res.status, out, err: res.stderr };
}

const call = (type, prompt) => ({ tool_name: 'Agent', tool_input: { subagent_type: type, prompt } });
const dispatch = (id, type = REVIEWER, prompt = 'Review it.') => () => ({ hook_event_name: 'PreToolUse', tool_use_id: id, ...call(type, prompt) });
const inWork = id => s => dispatch(id, REVIEWER, `Intro.\nWork in the worktree at ${s.work}: it is HEAD with the diff.\n`)();
const returned = (id, response) => () => ({ hook_event_name: 'PostToolUse', tool_use_id: id, ...call(REVIEWER, 'Review it.'), tool_response: response });
const launched = (id, agentId) => returned(id, { isAsync: true, status: 'async_launched', agentId });
const finished = (id, agentId) => returned(id, { status: 'completed', agentId });
const failedCall = id => () => ({ hook_event_name: 'PostToolUseFailure', tool_use_id: id, ...call(REVIEWER, 'Review it.'), error: 'boom', is_interrupt: true });
const workLine = line => s => dispatch('t1', REVIEWER, `Intro.\n${line(s.work)}\n`)();
const subStart = (agentId, type = REVIEWER) => () => ({ hook_event_name: 'SubagentStart', agent_id: agentId, agent_type: type });
const subStop = agentId => () => ({ hook_event_name: 'SubagentStop', agent_id: agentId, agent_type: REVIEWER });
const taskStop = agentId => () => ({ hook_event_name: 'PostToolUse', tool_name: 'TaskStop', tool_input: { task_id: agentId }, tool_response: { task_id: agentId, task_type: 'local_agent' } });
const edit = (file, tree = 'main', extra = {}) => s => ({
    hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(s[tree], file) }, ...extra,
});

// A stale index entry: listed, but gone when it is read.
function dangling(s) {
    fs.symlinkSync(path.join(s.state, 'gone'), path.join(s.state, 's1', 'zz'));
    return null;
}

function strayFile(s) {
    fs.writeFileSync(path.join(s.state, 'stray'), '');
    return null;
}

function age(s, minutes) {
    const dir = path.join(s.main, '.git', RECORDS);
    for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.json'))) {
        const file = path.join(dir, name);
        const record = JSON.parse(fs.readFileSync(file, 'utf-8'));
        fs.writeFileSync(file, JSON.stringify({ ...record, at: record.at - minutes * 60000 }));
    }
    return null;
}

// name, events before, the edit, denied
const CASES = [
    ['no reviewer', [], edit('src/a.js'), false],
    ['tracked file', [dispatch('t1')], edit('src/a.js'), true],
    ['new file in a new dir', [dispatch('t1')], edit('new/dir/b.js'), true],
    ['edit from a sub-agent', [dispatch('t1')], edit('src/a.js', 'main', { agent_id: 'x', agent_type: 'sdlc:implementer' }), true],
    ['notebook', [dispatch('t1')], s => ({ hook_event_name: 'PreToolUse', tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(s.main, 'n.ipynb') } }), true],
    ['deep reviewer', [dispatch('t1', 'sdlc:code-reviewer-deep')], edit('src/a.js'), true],
    ['ignored file', [dispatch('t1')], edit('x.log'), false],
    ['feature record', [dispatch('t1')], edit('features/x.md'), false],
    ['tracker', [dispatch('t1')], edit('run/tracker.md'), false],
    ['report', [dispatch('t1')], edit('run/reports/r.md'), false],
    ['handoff file, tmp not ignored', [dispatch('t1')], edit('tmp/HANDOFF-x-2026.md'), false],
    ['handoff name outside tmp is reviewed', [dispatch('t1')], edit('commands/handoff.md'), true],
    ['source file in tmp named handoff', [dispatch('t1')], edit('tmp/handoff.js'), true],
    ['outside any repository', [dispatch('t1')], edit('../loose.txt'), false],
    ['worktree review, edit in main', [inWork('t1')], edit('src/a.js'), false],
    ['worktree review, edit in worktree', [inWork('t1')], edit('src/a.js', 'work'), true],
    ['non-reviewer agent', [dispatch('t1', 'sdlc:implementer')], edit('src/a.js'), false],
    ['named worktree is missing', [dispatch('t1', REVIEWER, 'Work in the worktree at /no/such/tree: x')], edit('src/a.js'), false],
    ['background launch keeps the record', [dispatch('t1'), subStart('ag1'), launched('t1', 'ag1'), s => age(s, 3)], edit('src/a.js'), true],
    ['launch alone makes the record live', [dispatch('t1'), launched('t1', 'ag1'), s => age(s, 3)], edit('src/a.js'), true],
    ['SubagentStop clears', [dispatch('t1'), subStart('ag1'), launched('t1', 'ag1'), subStop('ag1')], edit('src/a.js'), false],
    ['TaskStop clears', [dispatch('t1'), subStart('ag1'), launched('t1', 'ag1'), taskStop('ag1')], edit('src/a.js'), false],
    ['foreground return clears', [dispatch('t1'), subStart('ag1'), subStop('ag1'), finished('t1', 'ag1')], edit('src/a.js'), false],
    ['another agent stopping does not clear', [dispatch('t1'), subStart('ag1'), launched('t1', 'ag1'), subStop('other')], edit('src/a.js'), true],
    ['denied then retried, background', [dispatch('t1', 'sdlc:code-reviewer-deep'), dispatch('t2'), subStart('ag2'), launched('t2', 'ag2'), subStop('ag2')], edit('src/a.js'), false],
    ['denied then retried, foreground', [dispatch('t1'), dispatch('t2'), subStart('ag2'), subStop('ag2'), finished('t2', 'ag2')], edit('src/a.js'), false],
    ['no start, within the grace period', [dispatch('t1'), s => age(s, 1)], edit('src/a.js'), true],
    ['no start, past the grace period', [dispatch('t1'), s => age(s, 3)], edit('src/a.js'), false],
    ['late start locks again', [dispatch('t1'), s => age(s, 3), subStart('ag1')], edit('src/a.js'), true],
    ['non-reviewer start does not count', [dispatch('t1'), subStart('x', 'sdlc:implementer'), s => age(s, 3)], edit('src/a.js'), false],
    ['two started, one stops', [dispatch('t1'), dispatch('t2'), subStart('ag1'), subStart('ag2'), subStop('ag1')], edit('src/a.js'), true],
    ['two started, the other stops', [dispatch('t1'), dispatch('t2'), subStart('ag1'), subStart('ag2'), subStop('ag2')], edit('src/a.js'), true],
    ['two started, one returns', [dispatch('t1'), dispatch('t2'), subStart('ag1'), subStart('ag2'), subStop('ag1'), finished('t1', 'ag1')], edit('src/a.js'), true],
    ['two started, both stop', [dispatch('t1'), dispatch('t2'), subStart('ag1'), subStart('ag2'), subStop('ag1'), subStop('ag2')], edit('src/a.js'), false],
    ['second starts after the first stopped', [dispatch('t1'), inWork('t2'), subStart('ag2'), subStop('ag2'), subStart('ag1')], edit('src/a.js'), true],
    ['two trees, one unmatched stop keeps both', [dispatch('t1'), inWork('t2'), subStart('ag1'), subStart('ag2'), subStop('ag1')], edit('src/a.js'), true],
    ['two trees, launched: only the stopped one opens', [dispatch('t1'), inWork('t2'), subStart('ag1'), launched('t1', 'ag1'), subStart('ag2'), launched('t2', 'ag2'), subStop('ag1')], edit('src/a.js'), false],
    ['two trees, launched: the other stays shut', [dispatch('t1'), inWork('t2'), subStart('ag1'), subStart('ag2'), launched('t1', 'ag1'), launched('t2', 'ag2'), subStop('ag1')], edit('src/a.js', 'work'), true],
    ['19 minutes old, started', [dispatch('t1'), subStart('ag1'), s => age(s, 19)], edit('src/a.js'), true],
    ['21 minutes old, started', [dispatch('t1'), subStart('ag1'), s => age(s, 21)], edit('src/a.js'), false],
    ['a vanished index entry does not stop the release', [dispatch('t1'), subStart('ag1'), dangling, subStop('ag1')], edit('src/a.js'), false],
    ['a stray file in the state dir does not stop the release', [dispatch('t1'), subStart('ag1'), strayFile, subStop('ag1')], edit('src/a.js'), false],
    ['stop under another session id releases', [dispatch('t1'), subStart('ag1'), launched('t1', 'ag1'), s => ({ ...subStop('ag1')(s), session_id: 's2' })], edit('src/a.js'), false],
    ['failed or interrupted reviewer releases', [dispatch('t1'), subStart('ag1'), failedCall('t1')], edit('src/a.js'), false],
    ['another dispatch failing does not release', [dispatch('t1'), failedCall('t2')], edit('src/a.js'), true],
    ...[
        ['a period and more text', w => `Work in the worktree at ${w}. It is HEAD`],
        ['a parenthesis', w => `Work in the worktree at ${w} (detached HEAD): x`],
        ['a comma and more text', w => `Work in the worktree at ${w}, which is HEAD.`],
        ['backticks', w => `Work in the worktree at \`${w}\`. It is HEAD`],
    ].map(([name, line]) => [`worktree line with ${name}`, [workLine(line)], edit('src/a.js', 'work'), true]),
];

console.log('\nreview-guard decisions:');
for (const [name, before, last, denied] of CASES) {
    const s = scratch();
    for (const step of before) {
        const event = step(s);
        if (event) run(s, event);
    }
    const r = run(s, last(s));
    assert(name, [r.status, r.out ? r.out.hookSpecificOutput.permissionDecision : null], [0, denied ? 'deny' : null]);
}

console.log('\nstate dir:');
{
    // A file where the state dir should be: no index can be written, for any user.
    const s = scratch();
    fs.writeFileSync(s.state, '');
    const sent = run(s, dispatch('t1')());
    for (const step of [subStart('ag1'), launched('t1', 'ag1'), subStop('ag1')]) run(s, step());
    const after = run(s, edit('src/a.js')(s));
    assert('unwritable state dir: warns, leaves no lock', [/review-guard:/.test(sent.err), after.out, fs.readdirSync(path.join(s.main, '.git', RECORDS))], [true, null, []]);

    const own = scratch();
    const temp = path.dirname(own.state);
    const env = { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp };
    delete env.SDLC_REVIEW_GUARD_STATE_DIR;
    spawnSync('node', [HOOK], { input: JSON.stringify({ session_id: 's1', cwd: own.main, ...dispatch('t1')() }), cwd: own.main, env });
    const name = process.getuid ? `sdlc-review-guard-${process.getuid()}` : 'sdlc-review-guard';
    assert('default state dir is per user', fs.existsSync(path.join(temp, name, 's1', 't1')), true);
}

console.log('\nmessage, bad state, step switch:');
{
    const s = scratch();
    run(s, dispatch('t1')());
    assert('deny message', run(s, edit('src/a.js')(s)).out.reason, 'A review is running on this tree. Wait for its report, then edit.');

    fs.writeFileSync(path.join(s.main, '.git', RECORDS, 't1.json'), 'not json');
    const bad = run(s, edit('src/a.js')(s));
    assert('unreadable record: allowed, warns', [bad.status, bad.out, /review-guard:/.test(bad.err)], [0, null, true]);

    const junk = run(s, 'not json');
    assert('unreadable stdin: allowed, warns', [junk.status, junk.out, /review-guard:/.test(junk.err)], [0, null, true]);

    fs.writeFileSync(USER_CONFIG, JSON.stringify({ steps: { review: { 'review-guard': false } } }));
    const off = scratch();
    run(off, dispatch('t1')());
    assert('step off: no record, no deny', [fs.existsSync(path.join(off.main, '.git', RECORDS)), run(off, edit('src/a.js')(off)).out], [false, null]);
}

fs.rmSync(sandbox, { recursive: true, force: true });
console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
