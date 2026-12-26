#!/usr/bin/env node
// Tests for lib/sdlc-log.js: the line shape, the trim, silence on a path that
// cannot be written, no content fields, and the read `/sdlc:log` uses.
'use strict';

require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-log-'));
process.env.SDLC_LOG_PATH = path.join(sb, 'sdlc.log');

const sdlcLog = require('./lib/sdlc-log.js');
const { logEvent, readLog, EVENTS } = sdlcLog;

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

const file = process.env.SDLC_LOG_PATH;
const records = () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

console.log('\nsdlc-log:');
logEvent(EVENTS.READY, { session: 'A', ok: false, missing: ['a1'] });
const [first] = records();
assert('line shape', [Object.keys(first), first.event, first.missing, new Date(first.ts).toISOString() === first.ts],
    [['ts', 'event', 'session', 'ok', 'missing'], 'ready', ['a1'], true]);
assert('mode 0600', fs.statSync(file).mode & 0o777, 0o600);

const FIELD_CASES = [
    // name, fields given, fields kept
    ['content fields are dropped', { session: 'B', prompt: 'p', text: 't', message: 'm', answer: 'a', path: '/x' }, { session: 'B' }],
    ['an object value is dropped', { session: 'B', reason: { prompt: 'p' } }, { session: 'B' }],
    ['a long value is cut', { reason: 'x'.repeat(5000) }, { reason: 'x'.repeat(sdlcLog.MAX_VALUE_CHARS) }],
    ['no fields', undefined, {}],
];
for (const [name, given, kept] of FIELD_CASES) {
    logEvent(EVENTS.ERROR, given);
    const { ts, event, ...rest } = records().pop();
    assert(name, rest, kept);
}

fs.writeFileSync(file, '');
logEvent(EVENTS.CLEARED, { session: 'C' });
logEvent(EVENTS.CARRIED, { session: 'D', from: 'C' });
for (let i = 0; i < sdlcLog.SHOWN_LINES + 5; i++) logEvent(EVENTS.CHECK, { session: 'E', tokens: i });
const shown = sid => readLog(sid).map(l => JSON.parse(l));
assert('read: the last 50 lines, filtered by session or the one carried from',
    [shown().length, shown('E')[0].tokens, shown('C').map(r => r.event), shown('nobody')],
    [sdlcLog.SHOWN_LINES, 5, ['cleared', 'carried'], []]);

fs.writeFileSync(file, `${JSON.stringify({ event: 'check', pad: 'p'.repeat(100) })}\n`.repeat(sdlcLog.MAX_LINES + 200));
logEvent(EVENTS.CLEARED, { session: 'F' });
assert('rotate trims to the newest lines',
    [records().length, records().pop().session], [sdlcLog.MAX_LINES, 'F']);

// Under a regular file nothing can be created: a child, so output is seen too.
const script = `const l = require(${JSON.stringify(path.join(__dirname, 'lib', 'sdlc-log.js'))});`
    + 'l.logEvent(l.EVENTS.CLEARED, { session: "G" }); l.logEvent(l.EVENTS.ERROR, 7); process.stdout.write(String(l.readLog().length));';
const res = spawnSync('node', ['-e', script], { encoding: 'utf-8', env: { ...process.env, SDLC_LOG_PATH: path.join(file, 'no') } });
assert('an unwritable path is silent', [res.status, res.stdout, res.stderr], [0, '0', '']);

fs.rmSync(sb, { recursive: true, force: true });
console.log('\n====================');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
