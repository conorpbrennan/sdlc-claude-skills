// Tests for tools/analyze-review-timing.py: the block causes it groups from the
// `detail` and `agent` fields of hook.end, and the span of the log it read.
// Runs the real script against a scratch log.
'use strict';
require('../src/hooks/lib/isolate-git-env.js').isolateGitEnv();
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'analyze-review-timing.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-timing-'));
const log = path.join(tmp, 'timing.jsonl');

const STAGED = '`git add` runs in the same command as `git commit`';
const ALL = '`git commit -a`/`--all` stages every tracked change at commit time';

// One hook.end line of the review hook.
function end(ts, fields) {
    return JSON.stringify({ ts, event: 'hook.end', hook: 'pre-commit-review', total_ms: 10, ...fields });
}

function run(args) {
    const r = spawnSync('python3', [SCRIPT, '--log-path', log, ...args], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout;
}

fs.writeFileSync(log, [
    end('2026-12-20T10:00:00.000Z', { decision: 'block', via: 'command-unreliable', detail: STAGED, agent: 'main' }),
    end('2026-12-21T10:00:00.000Z', { decision: 'block', via: 'command-unreliable', detail: STAGED, agent: 'sdlc:implementer' }),
    end('2026-12-22T10:00:00.000Z', { decision: 'block', via: 'command-unreliable', detail: STAGED, agent: 'main' }),
    end('2026-12-23T10:00:00.000Z', { decision: 'block', via: 'command-unreliable', detail: ALL, agent: 'main' }),
    end('2026-12-24T10:00:00.000Z', { decision: 'block', via: 'tdd-order', detail: 'no_tests', agent: 'main' }),
    // Written before `detail` and `agent` existed: counted, with the cause unknown.
    end('2026-12-25T10:00:00.000Z', { decision: 'block', via: 'tdd-order' }),
    end('2026-12-26T10:00:00.000Z', { decision: 'approve', via: 'marker-match', agent: 'main' }),
    'not json',
].join('\n') + '\n');

const report = JSON.parse(run(['--days', '0', '--json']));

// Causes within a gate, most frequent first, each with who ran the command.
assert.deepStrictEqual(report.block_causes, [
    { via: 'command-unreliable', detail: STAGED, count: 3, by_agent: { main: 2, 'sdlc:implementer': 1 } },
    { via: 'command-unreliable', detail: ALL, count: 1, by_agent: { main: 1 } },
    { via: 'tdd-order', detail: 'no_tests', count: 1, by_agent: { main: 1 } },
    { via: 'tdd-order', detail: 'not recorded', count: 1, by_agent: { 'not recorded': 1 } },
]);
// An approve carries no cause and is left out.
assert.strictEqual(report.block_causes.some(c => c.via === 'marker-match'), false);

// The span the log really covers, so a capped log is not read as a full window.
assert.deepStrictEqual(report.log_span, {
    first_ts: '2026-12-20T10:00:00.000Z', last_ts: '2026-12-26T10:00:00.000Z',
});

const text = run(['--days', '0']);
assert.match(text, /Log covers: 2026-12-20 10:00 to 2026-12-26 10:00 UTC/);
assert.match(text, /Blocks by cause:/);
assert.match(text, /command-unreliable\s+3\s+`git add` runs in the same command as `git commit`\s+main=2, sdlc:implementer=1/);
assert.match(text, /tdd-order\s+1\s+no_tests\s+main=1/);

// A window that starts before the first line says so: the log was capped or is new.
const narrow = run(['--days', '36500']);
assert.match(narrow, /The log starts after the window does/);

// An empty log still reports, with no span and no causes.
fs.writeFileSync(log, '');
const empty = JSON.parse(run(['--days', '0', '--json']));
assert.deepStrictEqual([empty.block_causes, empty.log_span], [[], { first_ts: null, last_ts: null }]);
assert.doesNotMatch(run(['--days', '0']), /Log covers|Blocks by cause/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('analyze-review-timing tests: ok');
