#!/usr/bin/env node
// Tests for agent-ledger.js: the hook is run as the harness runs it, one event
// on stdin per call, and the ledger is read back through lib/auto-handoff.js.
'use strict';

require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ah = require('./lib/auto-handoff.js');

let passed = 0;
let failed = 0;

// Args:
//   name: the row's label.
//   actual, expected: compared as JSON.
// Returns: nothing; counts and prints the result.
function assert(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}`);
        console.log(`    expected: ${e}`);
        console.log(`    actual:   ${a}`);
        failed++;
    }
}

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ledger-'));
const userFile = path.join(sb, 'user-sdlc-review.json');
process.env.SDLC_REVIEW_CONFIG_USER = userFile;
process.env.CLAUDE_CONFIG_DIR = path.join(sb, 'claude-config');
process.env.TDD_MANDATE_CONFIG = path.join(sb, 'no-tdd-mandate.json');
process.env[ah.STATE_DIR_ENV] = path.join(sb, 'state');
process.env.SDLC_LOG_PATH = path.join(sb, 'sdlc.log');

const post = (tool, input, response) => ({ hook_event_name: 'PostToolUse', tool_name: tool, tool_input: input, tool_response: response });
const dispatch = id => post('Agent',
    { name: `n-${id}`, description: `task ${id}`, subagent_type: 'sdlc:implementer', prompt: 'p' },
    { agentId: id, outputFile: `/out/${id}` });
const stop = id => ({ hook_event_name: 'SubagentStop', agent_id: id });
const message = to => post('SendMessage', { to, message: 'also X' }, {});
const taskStop = id => post('TaskStop', { task_id: id }, {});

// Args:
//   stdin: the raw text given to the hook.
// Returns: [exit status, stdout, stderr] of one hook run.
function run(stdin) {
    const res = spawnSync('node', [path.join(__dirname, 'agent-ledger.js')], { input: stdin, cwd: sb, encoding: 'utf-8', env: process.env });
    return [res.status, res.stdout, res.stderr];
}

const SILENT = [0, '', ''];
const OFF_STEP = { steps: { orchestration: { 'auto-handoff': false } } };
const CASES = [
    // name, user config, events (an object, or raw stdin), ledger after
    ['dispatch running', {}, [dispatch('a1')], ['a1']],
    ['stop before dispatch not running', {}, [stop('b1'), dispatch('b1')], []],
    ['stop removes', {}, [dispatch('c1'), dispatch('c2'), stop('c1')], ['c2']],
    ['unknown stop adds nothing running', {}, [stop('zz')], []],
    ['messaged then stop stays listed', {}, [dispatch('d1'), message('d1'), stop('d1')], ['d1?']],
    ['TaskStop removes', {}, [dispatch('e1'), dispatch('e2'), taskStop('e1')], ['e2']],
    ['step off records nothing', OFF_STEP, [dispatch('f1'), message('f1'), taskStop('f1'), stop('f1')], null],
    ['non-JSON stdin silent', {}, ['not json', '', 'null'], null],
];

console.log('\nagent-ledger:');
CASES.forEach(([name, config, events, after], i) => {
    const sid = `s${i}`;
    fs.writeFileSync(userFile, JSON.stringify(config));
    const runs = events.map(e => run(typeof e === 'string' ? e : JSON.stringify({ session_id: sid, cwd: sb, ...e })));
    const written = fs.existsSync(path.join(process.env[ah.STATE_DIR_ENV], `${sid}.agents.jsonl`));
    const listed = written ? ah.runningAgents(sid).map(a => a.agentId + (a.mayHaveFinished ? '?' : '')) : null;
    assert(name, [runs, listed], [events.map(() => SILENT), after]);
});

const entry = ah.runningAgents('s0')[0] || {};
assert('dispatch keeps the fields of the call',
    [entry.name, entry.description, entry.subagentType, entry.prompt, entry.outputFile],
    ['n-a1', 'task a1', 'sdlc:implementer', 'p', '/out/a1']);

// Sessions by row: s2 dispatches and stops, s4 messages, s5 kills, s6 is off.
const logged = sid => fs.readFileSync(process.env.SDLC_LOG_PATH, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    .filter(r => r.session === sid).map(r => `${r.event} ${r.action} ${r.agent}`);
assert('ledger events are logged with the agent id, none when off', ['s2', 's4', 's5', 's6'].map(logged), [
    ['ledger dispatch c1', 'ledger dispatch c2', 'ledger stop c1'],
    ['ledger dispatch d1', 'ledger message d1', 'ledger stop d1'],
    ['ledger dispatch e1', 'ledger dispatch e2', 'ledger kill e1'],
    [],
]);

fs.rmSync(sb, { recursive: true, force: true });
console.log('\n====================');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
