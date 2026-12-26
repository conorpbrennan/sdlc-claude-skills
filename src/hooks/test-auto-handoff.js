// Tests for lib/auto-handoff.js and auto-handoff-cli.js: the agent ledger, the
// pending pointer, handoff validation and the context threshold check.
require('./lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ah = require('./lib/auto-handoff.js');

let passed = 0;
let failed = 0;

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

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-handoff-'));
const stateDir = path.join(sb, 'state');
const userFile = path.join(sb, 'user-sdlc-review.json');
process.env.SDLC_REVIEW_CONFIG_USER = userFile;
process.env.CLAUDE_CONFIG_DIR = path.join(sb, 'claude-config');
process.env.TDD_MANDATE_CONFIG = path.join(sb, 'no-tdd-mandate.json');
process.env[ah.STATE_DIR_ENV] = stateDir;
const logFile = path.join(sb, 'sdlc.log');
process.env.SDLC_LOG_PATH = logFile;

const ledger = sid => path.join(stateDir, `${sid}.agents.jsonl`);
const ids = sid => ah.runningAgents(sid).map(a => a.agentId + (a.mayHaveFinished ? '?' : ''));
const agent = (agentId, name) => ({ agentId, name, description: `task ${agentId}`, subagentType: 'sdlc:implementer', prompt: 'p', outputFile: `/out/${agentId}` });
const doc = (inFlight, drop) => ah.REQUIRED_SECTIONS.filter(h => h !== drop)
    .map(h => `${h}\n${h === '## In flight' ? inFlight : 'none'}\n`).join('\n');
const cli = (...args) => {
    const res = spawnSync('node', [path.join(__dirname, 'auto-handoff-cli.js'), ...args], { cwd: sb, encoding: 'utf-8', env: process.env });
    return [res.status, res.stdout ? JSON.parse(res.stdout) : null];
};

console.log('\nvalidateHandoff:');
const A1 = { agentId: 'a1f', name: 's1' };
const VALIDATE_CASES = [
    // name, text, running, ok, missing
    ['complete', doc('- s1 (a1f): build'), [A1], true, []],
    ['matched by id alone', doc('- a1f.'), [A1], true, []],
    ['a name alone is not enough', doc('- `s1`: build'), [A1], false, ['a1f']],
    ['a missing heading', doc('none', '## State'), [], false, ['## State']],
    ['an agent absent from In flight', doc('- other') + '\ns1 a1f\n', [A1], false, ['a1f']],
    ['id only inside a longer word', doc('- a1fx and a1f-2'), [A1], false, ['a1f']],
    ['two agents sharing a name need both ids', doc('- twin (t1)'), [{ agentId: 't1', name: 'twin' }, { agentId: 't2', name: 'twin' }], false, ['t2']],
    ['In flight none with an agent running', doc('none'), [A1], false, ['a1f']],
    ['In flight none with none running', doc('none'), [], true, []],
    ['not text', undefined, [], false, ah.REQUIRED_SECTIONS],
];
for (const [name, text, running, ok, missing] of VALIDATE_CASES) {
    assert(name, ah.validateHandoff(text, running), { ok, missing });
}

const template = fs.readFileSync(path.join(__dirname, '..', '..', 'commands', 'handoff.md'), 'utf8')
    .split('```markdown')[1].split('```')[0];
assert('REQUIRED_SECTIONS matches the template in commands/handoff.md',
    ah.REQUIRED_SECTIONS, template.split('\n').filter(l => l.startsWith('## ')));

console.log('\nledger:');
assert('unknown session lists nothing', ids('nobody'), []);
ah.recordAgent('A', { ...agent('a1', 'one'), prompt: 'x'.repeat(900) });
ah.recordAgent('A', agent('a2', 'two'));
const first = ah.runningAgents('A')[0];
assert('record two', ids('A'), ['a1', 'a2']);
assert('entry keeps what was asked, prompt cut',
    [first.description, first.prompt.length, ah.PROMPT_EXCERPT_CHARS, first.outputFile, typeof first.at],
    ['task a1', 500, 500, '/out/a1', 'string']);
assert('ledger is mode 0600', fs.statSync(ledger('A')).mode & 0o777, 0o600);
ah.recordStop('A', 'a1');
assert('stop one', ids('A'), ['a2']);
assert('carry moves the running ones', [ah.carryAgents('A', 'B'), ids('B')], [1, ['a2']]);
ah.recordStop('A', 'a2');
assert('stop by old id reaches the new session', [ids('A'), ids('B')], [[], []]);
ah.recordStop('A', 'a3');
ah.recordAgent('A', agent('a3', 'three'));
assert('stop before record', ids('A'), []);
ah.carryAgents('B', 'C');
ah.recordAgent('A', agent('a4', 'four'));
ah.recordStop('A', 'a4');
assert('stop from a resumed old session is kept down the whole chain',
    ['B', 'C'].map(s => fs.readFileSync(ledger(s), 'utf8').includes('{"stop":"a4"}')), [true, true]);
ah.recordAgent('D', agent('d1', 'late'));
fs.appendFileSync(ledger('D'), '{"to":"E"}\n');
ah.recordStop('D', 'd1');
ah.recordAgent('E', agent('d1', 'late'));
assert('stop between the to line and the copy', ids('E'), []);
ah.recordAgent('F', agent('f1', 'chatty'));
ah.recordAgent('F', agent('f2', 'doomed'));
ah.recordMessage('F', 'chatty', 'also check X');
ah.recordStop('F', 'f1');
assert('messaged then stop stays listed', ids('F'), ['f1?', 'f2']);
ah.carryAgents('F', 'G');
assert('carry copies the messaged lines', ids('G'), ['f1?', 'f2']);
const said = sid => ah.runningAgents(sid).map(a => a.messages);
ah.recordAgent('M', agent('m1', 'twin'));
ah.recordAgent('M', agent('m2', 'twin'));
ah.recordMessage('M', 'twin', 'first');
ah.recordMessage('M', 'm1', 'y'.repeat(900));
ah.recordMessage('M', 'twin', 'last');
const expected = [['y'.repeat(500)], ['first', 'last']];
assert('messages are listed in order, cut, [] when none', [said('M'), said('F')], [expected, [['also check X'], []]]);
ah.carryAgents('M', 'N');
assert('carry keeps the messages, once each', said('N'), expected);
assert('carried messages are addressed by id', fs.readFileSync(ledger('N'), 'utf8').includes('"messaged":"twin"'), false);
ah.recordKilled('G', 'f1');
ah.recordKilled('G', 'doomed');
assert('killed removes, by id and by name', ids('G'), []);
assert('carry to itself moves nothing', ah.carryAgents('F', 'F'), 0);
fs.appendFileSync(ledger('H'), 'not json\nnull\n5\n{"agentId":7}\n{"to":3}\n');
ah.recordAgent('H', agent('h1', ''));
ah.recordStop('H', 'zz');
assert('broken lines are skipped', ids('H'), ['h1']);
fs.mkdirSync(ledger('dir'));
assert('unreadable ledger and bad input do not throw',
    [ah.runningAgents('dir'), ah.recordStop('dir', 'x'), ah.recordAgent('A', null), ah.recordStop('', 'x'), ids(undefined), ah.carryAgents('dir', 'A')],
    [null, false, false, false, [], null]);

const AFTER_READY = [
    // name, what happens after ready
    ['an agent dispatched after ready drops the pointer', sid => ah.recordAgent(sid, agent('p1', 'late'))],
    ['an agent messaged after ready drops the pointer', sid => ah.recordMessage(sid, 'p1', 'more')],
];
AFTER_READY.forEach(([name, event], i) => {
    ah.writePending(`W${i}`, '/h/w.md');
    event(`W${i}`);
    assert(name, ah.takePending(`W${i}`), null);
});

ah.recordAgent('X', agent('x1', 'one'));
assert('carry to an unwritable ledger is null', ah.carryAgents('X', 'dir'), null);
const readFile = fs.readFileSync;
fs.readFileSync = () => { throw new Error('unreadable'); };
const unread = ah.carryAgents('X', 'Y');
fs.readFileSync = readFile;
assert('carry from an unreadable ledger is null', unread, null);

const RECORD = { agent: ah.recordAgent, stop: ah.recordStop, message: ah.recordMessage, kill: ah.recordKilled };
const REPLAY_CASES = [
    // name, events in ledger order, listed
    ['a kill by name spares a later agent of that name',
        [['agent', agent('k1', 'fix')], ['kill', 'fix'], ['agent', agent('k2', 'fix')]], ['k2']],
    ['a message by name goes to the latest listed one only',
        [['agent', agent('b1', 'fix')], ['stop', 'b1'], ['agent', agent('b2', 'fix')], ['message', 'fix']], ['b2?']],
    ['a message by name skips a finished later one',
        [['agent', agent('c1', 'fix')], ['agent', agent('c2', 'fix')], ['stop', 'c2'], ['message', 'fix']], ['c1?']],
    ['a message by name with none listed resumes the latest recorded one',
        [['agent', agent('d1', 'fix')], ['stop', 'd1'], ['agent', agent('d2', 'fix')], ['stop', 'd2'], ['message', 'fix']], ['d2?']],
    ['a target that is a known id beats a name',
        [['agent', agent('e1', 'x')], ['agent', agent('e2', 'e1')], ['kill', 'e1']], ['e2']],
    ['a kill before the record removes nothing', [['kill', 'g1'], ['agent', agent('g1', 'g')]], ['g1']],
];
REPLAY_CASES.forEach(([name, events, listed], i) => {
    for (const [kind, arg] of events) RECORD[kind](`R${i}`, arg);
    assert(name, ids(`R${i}`), listed);
});

console.log('\npending pointer:');
assert('ready writes', ah.writePending('P', '/h/HANDOFF-p.md'), true);
assert('two session ids do not see each other', ah.takePending('Q'), null);
assert('take twice gives path then null', [ah.takePending('P'), ah.takePending('P')], ['/h/HANDOFF-p.md', null]);
ah.writePending('P', '/h/x.md');
const realRead = fs.readFileSync;
fs.readFileSync = () => { throw new Error('interrupted'); };
const interrupted = ah.takePending('P');
fs.readFileSync = realRead;
assert('an interrupted take leaves nothing to read again', [interrupted, ah.takePending('P')], [null, null]);
fs.writeFileSync(path.join(stateDir, 'P.pending.json'), '{broken');
assert('broken pointer is null', ah.takePending('P'), null);

console.log('\ncheck:');
const OFF_STEP = { steps: { orchestration: { 'auto-handoff': false } } };
const CHECK_CASES = [
    // name, user config, figures, fire, mode, value, reason
    ['percent over', {}, { percent: 20 }, true, 'percent', 20, 'over threshold'],
    ['percent under', {}, { percent: 19.9 }, false, 'percent', 20, 'under threshold'],
    ['tokens over', { contextThreshold: '60k' }, { tokens: 60000 }, true, 'tokens', 60000, 'over threshold'],
    ['tokens under', { contextThreshold: '60k' }, { tokens: 59999 }, false, 'tokens', 60000, 'under threshold'],
    ['off', { contextThreshold: 'off' }, { tokens: 9e9, percent: 99 }, false, 'off', null, 'threshold off'],
    ['automation off', { contextAutomation: false }, { percent: 99 }, false, 'percent', 20, 'automation off'],
    ['step off', OFF_STEP, { percent: 99 }, false, 'percent', 20, 'step off'],
    ['percent missing', {}, { tokens: 9e9 }, false, 'percent', 20, 'figure missing'],
];
for (const [name, config, figures, fire, mode, value, reason] of CHECK_CASES) {
    fs.writeFileSync(userFile, JSON.stringify(config));
    assert(name, ah.check({ ...figures, repoRoot: sb }), { fire, mode, value, reason });
}
fs.rmSync(userFile);
assert('overThreshold without a threshold or context', [ah.overThreshold(null, { percent: 99 }), ah.overThreshold({ mode: 'percent', value: 1 })], [false, false]);

assert('check(null) does not fire or throw', ah.check(null).fire, false);

console.log('\nCLI:');
ah.recordAgent('S', agent('s9', 'worker'));
assert('agents', cli('agents', '--session', 'S')[1].map(a => a.agentId), ['s9']);
fs.writeFileSync(path.join(sb, 'bad.md'), doc('none'));
fs.writeFileSync(path.join(sb, 'good.md'), doc('- worker (s9)'));
assert('ready refuses a handoff without the running agent', cli('ready', '--session', 'S', 'bad.md'), [1, { missing: ['s9'] }]);
assert('ready refuses a missing file', cli('ready', '--session', 'S', 'nope.md')[0], 1);
assert('a refused ready writes no pointer', cli('take', '--session', 'S'), [0, null]);
assert('ready accepts', cli('ready', '--session', 'S', 'good.md')[0], 0);
assert('take then null', [cli('take', '--session', 'S'), cli('take', '--session', 'S')],
    [[0, { path: path.join(fs.realpathSync(sb), 'good.md') }], [0, null]]);
assert('carry', cli('carry', '--from', 'S', '--to', 'T'), [0, { moved: 1 }]);
ah.recordAgent('V', agent('v1', 'worker'));
fs.writeFileSync(path.join(sb, 'v.md'), doc('- v1'));
const passedFirst = cli('ready', '--session', 'V', 'v.md')[0];
assert('a refused ready removes the earlier pointer',
    [passedFirst, cli('ready', '--session', 'V', 'nope.md')[0], cli('take', '--session', 'V')], [0, 1, [0, null]]);
assert('a failed carry exits 1', cli('carry', '--from', 'dir', '--to', 'T2'), [1, { error: 'could not carry the ledger' }]);
ah.writePending('dir', '/h/old.md');
const NO_LEDGER = { error: 'could not read the ledger' };
assert('an unreadable ledger makes ready and agents refuse',
    [cli('ready', '--session', 'dir', 'good.md'), cli('agents', '--session', 'dir'), cli('take', '--session', 'dir')],
    [[1, { missing: [], ...NO_LEDGER }], [1, NO_LEDGER], [0, null]]);
assert('check', cli('check', '--session', 'T', '--tokens', '5', '--percent', '25'),
    [0, { fire: true, mode: 'percent', value: 20, reason: 'over threshold' }]);
const USAGE_CASES = [
    [], ['nope'], ['agents'], ['agents', '--session'], ['ready', '--session', 'S'], ['take'],
    ['carry', '--from', 'S'], ['check', '--session', 'S'], ['check', '--session', 'S', '--tokens', 'many'],
    ['check', '--session', 'S', '--tokens', '5', '--percent', 'x'],
];
assert('usage errors exit 2', USAGE_CASES.map(args => cli(...args)[0]), USAGE_CASES.map(() => 2));

// Each CLI run, then the line it must leave in the log (ts left out).
const LOG_CASES = [
    [['ready', '--session', 'T', 'bad.md'], { event: 'ready', session: 'T', ok: false, missing: ['s9'] }],
    [['ready', '--session', 'T', 'good.md'], { event: 'ready', session: 'T', ok: true }],
    [['take', '--session', 'T'], { event: 'take', session: 'T', found: true }],
    [['take', '--session', 'T'], { event: 'take', session: 'T', found: false }],
    [['carry', '--from', 'T', '--to', 'U'], { event: 'carried', session: 'U', from: 'T', ok: true, count: 1 }],
    [['check', '--session', 'U', '--tokens', '5', '--percent', '25'],
        { event: 'check', session: 'U', reason: 'over threshold', tokens: 5, percent: 25, fire: true }],
    [['log', '--session', 'U', '--event', 'armed', '--tokens', '5', '--percent', '25'],
        { event: 'armed', session: 'U', tokens: 5, percent: 25, threshold: '20%' }],
    [['log', '--session', 'U', '--event', 'waiting', '--reason', 'draft'], { event: 'waiting', session: 'U', reason: 'draft' }],
];
const lastLogged = args => {
    cli(...args);
    const { ts, ...line } = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
    return line;
};
assert('each command logs its outcome', LOG_CASES.map(([args]) => lastLogged(args)), LOG_CASES.map(([, line]) => line));
const shownBy = spawnSync('node', [path.join(__dirname, 'auto-handoff-cli.js'), 'show', '--session', 'U'], { cwd: sb, encoding: 'utf-8', env: process.env });
assert('show prints the session\'s lines', shownBy.stdout.trim().split('\n').map(l => JSON.parse(l).event),
    ['carried', 'check', 'armed', 'waiting']);
assert('log refuses an unknown event', cli('log', '--session', 'U', '--event', 'nope')[0], 2);

fs.rmSync(sb, { recursive: true, force: true });
console.log('\n====================');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
