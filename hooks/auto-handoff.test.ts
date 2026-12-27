// Table tests of hooks/auto-handoff.ts. The CLI, the session and the prompt are
// mocked beneath the plugin; the clock is moved by the test.
import { expect, mock, test } from 'claude-code/testing';

// The mocked CLI fires at or over this many tokens.
const THRESHOLD = 100;
const TICK_MS = 1000;
const SID = 'sid-1';
const NEXT_SID = 'sid-2';
const HANDOFF_PATH = '/repo/tmp/HANDOFF-x.md';
const HANDOFF_END = `done\nAUTO-HANDOFF READY ${HANDOFF_PATH}`;
const HANDOFF = `sdlc:handoff auto ${SID}`;
const RESUME = `read ${HANDOFF_PATH}`;

// Events. `turn` is a whole main turn, `cross` takes a fresh session to armed.
const measure = tokens => ({ measure: tokens });
const start = { start: true };
const end = (answer = 'ok', extra = {}) => ({ end: answer, extra });
const agentEnd = end('sub', { agentId: 'a1' });
const cut = reason => end('', { reason, isAborted: reason === 'aborted' });
const quiet = { quiet: true };
const sessionEnd = { sessionEnd: true };
const switchTo = sid => ({ sid });
const carryFails = { carryFails: 'ledger locked' };
const logFails = { logFails: true };
const takeFails = { takeFails: true };
const tick = { tick: true };
const status = value => ({ status: value });
const draft = text => ({ draft: text });
// session.info fails, as on a Claude Code build that lacks it.
const noInfo = { noInfo: true };
const infoFails = { infoFails: true };
// check stops firing, as with contextAutomation false, then starts again.
const enabled = value => ({ enabled: value });
const takes = path => ({ takes: path });
const turn = [start, end()];
const cross = [measure(20), ...turn, tick, measure(150), ...turn, tick];
// The handoff prompt is sent, then its turn ends, then take runs and clear follows.
const written = [tick, start, end(HANDOFF_END), tick, tick];

const done = { commands: [HANDOFF, 'clear'], submits: [RESUME], notices: [], takes: 1 };
const nothing = { commands: [], submits: [], notices: [], takes: 0 };
const asked = { commands: [HANDOFF], submits: [], notices: [], takes: 0 };

const ROWS = [
    { name: 'crosses then fires once',
        events: [...cross, ...written, ...[tick, tick]], expected: done },
    { name: 'a subagent end while writing does not call take',
        events: [...cross, tick, agentEnd, tick, tick], expected: asked },
    { name: 'a subagent end leaves turnRunning',
        events: [...cross, start, agentEnd, tick, tick], expected: nothing },
    { name: 'a main turn after take blocks the clear',
        events: [...cross, tick, start, end(HANDOFF_END), draft('x'), tick, ...turn, draft(''), tick, tick],
        expected: { ...asked, takes: 1, notices: [HANDOFF_PATH] } },
    { name: 'a second crossing in one id does not fire',
        events: [takes(null), ...cross, ...written, measure(500), ...turn, tick, tick],
        expected: { ...asked, takes: 1, notices: ['/sdlc:handoff'] } },
    { name: 'an invalid handoff never clears',
        events: [takes(null), ...cross, ...written, tick, tick],
        expected: { ...asked, takes: 1, notices: ['/sdlc:handoff'] } },
    { name: 'waiting status blocks',
        events: [status('waiting'), ...cross, tick, tick], expected: nothing },
    { name: 'an answer ending in ? blocks',
        events: [...cross, start, end('which one?  '), tick, tick], expected: nothing },
    { name: 'a draft blocks',
        events: [draft('half typed'), ...cross, tick, tick], expected: nothing },
    { name: 'a blocked fire goes once the draft is gone',
        events: [draft('x'), ...cross, tick, draft(''), tick], expected: asked },
    { name: 'switched off while armed never hands off',
        events: [draft('x'), ...cross, enabled(false), draft(''), tick, tick], expected: nothing },
    { name: 'switched back on, the next turn arms again',
        events: [draft('x'), ...cross, enabled(false), draft(''), tick, enabled(true), ...turn, tick, tick], expected: asked },
    { name: 'switched off while the handoff is written never clears',
        events: [...cross, tick, start, enabled(false), end(HANDOFF_END), tick, tick, tick],
        expected: { ...asked, takes: 1, notices: [HANDOFF_PATH] } },
    { name: 'switched off while the clear is held never clears',
        events: [...cross, tick, start, end(HANDOFF_END), draft('x'), tick, tick, enabled(false), draft(''), tick, tick],
        expected: { ...asked, takes: 1, notices: [HANDOFF_PATH] } },
    { name: 'a measure with no token figure keeps the session armed',
        events: [draft('x'), ...cross, measure(undefined), draft(''), tick, tick], expected: nothing },
    { name: 'a build with no session.info still hands off',
        events: [noInfo, ...cross, ...written], expected: done },
    { name: 'a build with no session.info is still held by a draft',
        events: [noInfo, draft('x'), ...cross, tick, tick], expected: nothing },
    { name: 'any other session.info error stops the attempt, one notice',
        events: [infoFails, ...cross, tick, tick], expected: { ...nothing, notices: ['failed'] } },
    { name: 'a figure left from before the clear, ahead of the first turn, is not the baseline',
        events: [measure(150), start, measure(20), end(), tick, measure(150), ...turn, tick, tick], expected: asked },
    { name: 'a figure left from before the clear, inside the first turn, is not the baseline',
        events: [start, measure(150), measure(20), end(), tick, measure(150), ...turn, tick, tick], expected: asked },
    { name: 'a baseline at 80% of the threshold never arms, one notice',
        events: [measure(80), ...turn, tick, measure(150), ...turn, tick, tick, ...turn, tick],
        expected: { ...nothing, notices: ['threshold'] } },
    { name: 'a new id after clear is armed afresh',
        events: [...cross, ...written, measure(20), ...turn, tick, measure(150), ...turn, tick, tick],
        expected: { ...done, commands: [HANDOFF, 'clear', `sdlc:handoff auto ${NEXT_SID}`] } },
    { name: 'an aborted turn while armed waits for an answered one',
        events: [...cross, start, cut('aborted'), tick, tick, quiet, ...turn, tick], expected: asked },
    { name: 'an error turn while armed waits for an answered one',
        events: [...cross, start, cut('error'), tick, tick, quiet, ...turn, tick], expected: asked },
    { name: 'an aborted handoff turn never takes or clears, one notice',
        events: [...cross, tick, start, cut('aborted'), tick, tick, ...turn, tick],
        expected: { ...asked, notices: ['/sdlc:handoff'] } },
    { name: 'a failed carry still resumes, one notice',
        events: [carryFails, ...cross, ...written],
        expected: { ...done, notices: ['ledger locked'] } },
    { name: 'an ended session keeps no state to clear from',
        events: [...cross, tick, start, end(HANDOFF_END), draft('x'), tick, tick, sessionEnd,
            switchTo(NEXT_SID), tick, switchTo(SID), draft(''), tick, tick],
        expected: { ...asked, takes: 1 } },
    { name: 'the log gets the figures and each action',
        events: [...cross, ...written],
        expected: { ...done, logs: [
            'armed --tokens 150 --percent 1', 'handoff_started', 'cleared', 'resumed'] } },
    { name: 'a waiting guard is logged when its reason changes',
        events: [draft('x'), ...cross, tick, tick, status('waiting'), tick, tick, status('idle'), draft(''), tick],
        expected: { ...asked, logs: [
            'armed --tokens 150 --percent 1', 'waiting --reason draft', 'waiting --reason status_waiting', 'handoff_started'] } },
    { name: 'a refused baseline and a stop are logged with figures and id',
        events: [measure(80), ...turn, tick],
        expected: { ...nothing, notices: ['threshold'], logs: ['baseline_off --tokens 80 --percent 1', 'stopped --reason baseline'] } },
    { name: 'a caught error is logged with its message',
        events: [takeFails, ...cross, ...written],
        expected: { ...asked, takes: 1, notices: ['failed'], logs: [
            'armed --tokens 150 --percent 1', 'handoff_started', 'error --reason ', 'stopped --reason failed'] } },
    { name: 'a log that fails changes nothing',
        events: [logFails, ...cross, ...written], expected: done },
];

// Answers the mocked CLI: check fires at THRESHOLD, take returns the row's path.
//
// Args:
//   argv: the spawned command.
//   world: the row's mocked state.
// Returns:
//   The reply the CLI would print.
function cliReply(argv, world) {
    const [, , command] = argv;
    if (command === 'check') {
        const tokens = Number(argv[argv.indexOf('--tokens') + 1]);
        if (Number.isNaN(tokens)) throw new Error('usage');
        return { fire: world.enabled && tokens >= THRESHOLD };
    }
    if (command === 'log') {
        if (world.logError) throw new Error('log failed');
        world.logs.push(argv.slice(argv.indexOf('--event') + 1).join(' '));
        return { logged: true };
    }
    if (command === 'carry') return world.carryError ? { error: world.carryError } : { moved: 1 };
    world.takes++;
    if (world.takeError) throw new Error('take failed');
    return world.takePath === null ? null : { path: world.takePath };
}

// Registers the engine beneath the plugin.
//
// Args:
//   on: the test's registrar.
// Returns:
//   The world: what the mocks answer with and what they recorded.
function mockWorld(on) {
    const world = { sid: SID, enabled: true, status: 'idle', draft: '', takePath: HANDOFF_PATH, takes: 0, carryError: '', logError: false, takeError: false, logs: [], commands: [], submits: [], notices: [] };
    on('session.start', ($, e) => ({ cwd: e.cwd }));
    on('session.measure', () => ({ changed: [] }));
    on('session.end', ($, e) => ({ sessionId: e.sessionId }));
    on('turn.start', ($, e) => ({ turnId: e.turnId }));
    on('turn.complete', ($, e) => ({ text: e.answer }));
    on('session.id', () => ({ value: world.sid }));
    on('session.info', () => {
        if (world.noInfo) throw new TypeError('$.session.info is not a function');
        // A reply with no body: reading it throws an error of another kind.
        if (world.infoFails) return { value: null };
        return { value: { transcriptPath: '', state: { status: world.status } } };
    });
    on('prompt.read', () => ({ value: { text: world.draft, cursor: 0 } }));
    on('prompt.submit', ($, e) => {
        world.submits.push(e.text);
        return { text: e.text };
    });
    on('command.run', ($, e) => {
        world.commands.push(e.args ? `${e.command} ${e.args}` : e.command);
        if (e.command === 'clear') world.sid = NEXT_SID;
        return { text: '' };
    });
    on('ui.log', ($, e) => {
        world.notices.push(e.text);
        return { value: undefined };
    });
    on('process.spawn', async function* ($, e) {
        yield { stream: 'stdout', text: JSON.stringify(cliReply(e.argv, world)) };
        return { value: { code: 0, signal: null } };
    });
    return world;
}

// Plays one event of a row.
//
// Args:
//   $: the test's engine.
//   world: the row's mocked state.
//   clock: the mocked clock.
//   event: the event.
// Returns:
//   Nothing to read.
async function play($, world, clock, event) {
    if ('measure' in event) return $.session.measure({ context: { tokens: event.measure, window: 1000, percent: 1 }, rateLimits: [], changed: ['context'] });
    if ('start' in event) return $.turn.start({ text: 'go', turnId: 't' });
    if ('end' in event) return $.turn.complete({ answer: event.end, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...event.extra });
    if ('tick' in event) return clock.advance(TICK_MS);
    if ('sessionEnd' in event) return $.session.end({ reason: 'clear', sessionId: world.sid, resume: { id: world.sid } });
    if ('quiet' in event) expect(world.commands).toEqual([]);
    if ('sid' in event) world.sid = event.sid;
    if ('carryFails' in event) world.carryError = event.carryFails;
    if ('logFails' in event) world.logError = true;
    if ('takeFails' in event) world.takeError = true;
    if ('status' in event) world.status = event.status;
    if ('draft' in event) world.draft = event.draft;
    if ('takes' in event) world.takePath = event.takes;
    if ('noInfo' in event) world.noInfo = true;
    if ('infoFails' in event) world.infoFails = true;
    if ('enabled' in event) world.enabled = event.enabled;
}

for (const { name, events, expected } of ROWS) {
    test(name, async ($, on) => {
        const clock = mock.clock(on);
        const world = mockWorld(on);
        await $.session.start({ cwd: '/repo', surface: null, isInteractive: true });
        for (const event of events) await play($, world, clock, event);
        expect(world.commands).toEqual(expected.commands);
        expect(world.submits).toEqual(expected.submits);
        expect(world.takes).toBe(expected.takes);
        expect(world.notices.length).toBe(expected.notices.length);
        // An error's message is the engine's wording: only its presence is pinned.
        if (expected.logs) expect(world.logs.map(l => l.replace(/^(error --reason ).+/, '$1'))).toEqual(expected.logs);
        expected.notices.forEach((part, i) => expect(world.notices[i]).toContain(part));
    });
}
