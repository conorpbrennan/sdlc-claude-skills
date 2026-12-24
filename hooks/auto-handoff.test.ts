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
const tick = { tick: true };
const status = value => ({ status: value });
const draft = text => ({ draft: text });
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
    { name: 'a baseline at 80% of the threshold never arms, one notice',
        events: [measure(80), ...turn, tick, measure(150), ...turn, tick, tick, ...turn, tick],
        expected: { ...nothing, notices: ['threshold'] } },
    { name: 'a new id after clear is armed afresh',
        events: [...cross, ...written, measure(20), ...turn, tick, measure(150), ...turn, tick, tick],
        expected: { ...done, commands: [HANDOFF, 'clear', `sdlc:handoff auto ${NEXT_SID}`] } },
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
    if (command === 'check') return { fire: Number(argv[argv.indexOf('--tokens') + 1]) >= THRESHOLD };
    if (command === 'carry') return { moved: 1 };
    world.takes++;
    return world.takePath === null ? null : { path: world.takePath };
}

// Registers the engine beneath the plugin.
//
// Args:
//   on: the test's registrar.
// Returns:
//   The world: what the mocks answer with and what they recorded.
function mockWorld(on) {
    const world = { sid: SID, status: 'idle', draft: '', takePath: HANDOFF_PATH, takes: 0, commands: [], submits: [], notices: [] };
    on('session.start', ($, e) => ({ cwd: e.cwd }));
    on('session.measure', () => ({ changed: [] }));
    on('turn.start', ($, e) => ({ turnId: e.turnId }));
    on('turn.complete', ($, e) => ({ text: e.answer }));
    on('session.id', () => ({ value: world.sid }));
    on('session.info', () => ({ value: { transcriptPath: '', state: { status: world.status } } }));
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
    if ('status' in event) world.status = event.status;
    if ('draft' in event) world.draft = event.draft;
    if ('takes' in event) world.takePath = event.takes;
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
        expected.notices.forEach((part, i) => expect(world.notices[i]).toContain(part));
    });
}
