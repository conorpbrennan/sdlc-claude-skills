// The auto-handoff mod: past the context threshold it runs /sdlc:handoff auto,
// has `take` confirm the handoff, clears and resumes from the file.
//
// State is held per session id (module state outlives /clear). Hooks only
// record what happened; a 1 s clock tick does the work, so /clear never runs
// inside a hook a turn waits on.
import type { EngineInterface, Register, SessionContextUsage } from 'claude-code';

const TICK_MS = 1000;
// A session whose first figure is over this share of the threshold never arms.
const BASELINE_MARGIN = 0.75;

const NODE = 'node';
const CLI_PATH = 'src/hooks/auto-handoff-cli.js';
const HANDOFF_COMMAND = 'sdlc:handoff';
const HANDOFF_ARGS = 'auto';
const CLEAR_COMMAND = 'clear';
const RESUME_PREFIX = 'read ';
const QUESTION_MARK = '?';
const WAITING = 'waiting';
const ANSWERED = 'answer';
const BY_HAND = 'Run /sdlc:handoff and /clear by hand.';

const PHASE = { IDLE: 'idle', ARMED: 'armed', WRITING: 'writing', CLEARING: 'clearing' } as const;

const NOTICE = {
    BASELINE: 'Auto-handoff is off for this session: it started too close to the context threshold. Raise the threshold with /sdlc:context-threshold.',
    NO_HANDOFF: `Auto-handoff stopped: no valid handoff was written. ${BY_HAND}`,
    FAILED: `Auto-handoff failed. ${BY_HAND}`,
    NEW_TURN: (path: string) => `Auto-handoff did not clear: a new turn started after the handoff. To resume by hand, /clear, then: ${RESUME_PREFIX}${path}`,
    NOT_CARRIED: (reason: string) => `Auto-handoff: the agent ledger was not carried to this session (${reason}).`,
    NOT_RESUMED: (path: string) => `Auto-handoff could not resume after /clear. Type: ${RESUME_PREFIX}${path}`,
};

type Phase = typeof PHASE[keyof typeof PHASE];

type Session = {
    phase: Phase;
    fired: boolean;
    turnRunning: boolean;
    // Main turns started, and the count when the handoff turn ended.
    turns: number;
    handoffTurns?: number;
    // A main turn ended and the tick has not looked at it yet.
    due: boolean;
    answer: string;
    reason: string;
    baseline?: SessionContextUsage;
    baselineChecked: boolean;
    context?: SessionContextUsage;
    path: string;
};

// Args:
//   sessions: the state per session id.
//   id: the session id.
// Returns:
//   The state of that id, created on first use.
function stateFor(sessions: Map<string, Session>, id: string): Session {
    let state = sessions.get(id);
    if (!state) {
        state = { phase: PHASE.IDLE, fired: false, turnRunning: false, turns: 0, due: false, answer: '', reason: '', baselineChecked: false, path: '' };
        sessions.set(id, state);
    }
    return state;
}

// Ends the attempt for this id: one notice, no clear, no second fire.
//
// Args:
//   $: the engine.
//   s: the session's state.
//   notice: the line shown to the owner.
// Returns:
//   Nothing.
function stop($: EngineInterface, s: Session, notice: string): void {
    s.phase = PHASE.IDLE;
    s.fired = true;
    s.due = false;
    $.ui.log(notice);
}

// Runs the CLI. A refusal (`{error}` with a non-zero exit) is returned, not thrown.
//
// Args:
//   $: the engine.
//   args: the subcommand and its arguments.
// Returns:
//   The parsed JSON line. Throws when the CLI prints none or fails unexplained.
async function runCli($: EngineInterface, args: string[]): Promise<any> {
    const child = $.process.spawn({ argv: [NODE, `${$.plugin.root}/${CLI_PATH}`, ...args] });
    let out = '';
    for await (const { stream, text } of child) {
        if (stream === 'stdout') out += text;
    }
    const { code } = await child.result;
    const reply = JSON.parse(out);
    if (code !== 0 && !reply?.error) throw new Error(`${args[0]} exited ${code}`);
    return reply;
}

// Args:
//   $: the engine.
//   sid: the session id.
//   context: a figure with tokens.
//   margin: divides the figures, 1 for the figure as measured.
// Returns:
//   Whether `check` says to fire.
async function fires($: EngineInterface, sid: string, context: SessionContextUsage, margin: number): Promise<boolean> {
    const args = ['check', '--session', sid, '--tokens', String(Math.round(context.tokens! / margin))];
    if (context.percent !== undefined) args.push('--percent', String(context.percent / margin));
    return (await runCli($, args)).fire === true;
}

// After a main turn, idle and not fired: arms the session past the threshold.
//
// Args:
//   $: the engine.
//   sid: the session id.
//   s: its state.
// Returns:
//   Nothing.
async function evaluate($: EngineInterface, sid: string, s: Session): Promise<void> {
    if (!s.due || s.fired) return;
    s.due = false;
    if (s.reason !== ANSWERED || !s.baseline || s.context?.tokens === undefined) return;
    if (!s.baselineChecked) {
        s.baselineChecked = true;
        if (await fires($, sid, s.baseline, BASELINE_MARGIN)) return stop($, s, NOTICE.BASELINE);
    }
    if (await fires($, sid, s.context, 1)) s.phase = PHASE.ARMED;
}

// The guards every action needs. The turn check comes last, after the awaits.
//
// Args:
//   $: the engine.
//   s: the session's state.
// Returns:
//   Whether the session is quiet enough to act on.
async function isQuiet($: EngineInterface, s: Session): Promise<boolean> {
    // An aborted or failed turn means the owner or the API cut in: wait.
    if (s.reason !== ANSWERED || s.answer.trim().endsWith(QUESTION_MARK)) return false;
    const info = await $.session.info();
    if (info.state?.status === WAITING) return false;
    const box = await $.prompt.read();
    return box.text === '' && !s.turnRunning;
}

// Sends the handoff command once.
//
// Args:
//   $: the engine.
//   sid: the session id.
//   s: its state.
// Returns:
//   Nothing.
async function fire($: EngineInterface, sid: string, s: Session): Promise<void> {
    if (!await isQuiet($, s)) return;
    s.fired = true;
    s.due = false;
    s.phase = PHASE.WRITING;
    await $.command.run({ command: HANDOFF_COMMAND, args: `${HANDOFF_ARGS} ${sid}` });
}

// Once the handoff turn has ended: asks `take` for the validated path.
//
// Args:
//   $: the engine.
//   sid: the session id.
//   s: its state.
// Returns:
//   Nothing.
async function collect($: EngineInterface, sid: string, s: Session): Promise<void> {
    if (!s.due) return;
    s.due = false;
    const taken = await runCli($, ['take', '--session', sid]);
    if (!taken?.path) return stop($, s, NOTICE.NO_HANDOFF);
    s.path = taken.path;
    s.phase = PHASE.CLEARING;
}

// Carries the ledger to the new id and submits the resume prompt. A failed
// carry is told to the owner; the handoff is still valid, so it still resumes.
//
// Args:
//   $: the engine.
//   from: the cleared session id.
//   path: the handoff file.
// Returns:
//   Nothing.
async function resume($: EngineInterface, from: string, path: string): Promise<void> {
    try {
        const to = await $.session.id();
        if (to === from) throw new Error('the session id did not change');
        const carried = await runCli($, ['carry', '--from', from, '--to', to])
            .catch((err: unknown) => ({ error: String(err) }));
        if (carried.error) $.ui.log(NOTICE.NOT_CARRIED(carried.error));
        await $.prompt.submit({ text: `${RESUME_PREFIX}${path}` });
    } catch {
        $.ui.log(NOTICE.NOT_RESUMED(path));
    }
}

// Clears and resumes, unless a main turn has started since the handoff turn.
//
// Args:
//   $: the engine.
//   sid: the session id.
//   s: its state.
// Returns:
//   Nothing.
async function clear($: EngineInterface, sid: string, s: Session): Promise<void> {
    if (s.turns !== s.handoffTurns) return stop($, s, NOTICE.NEW_TURN(s.path));
    if (!await isQuiet($, s) || s.turns !== s.handoffTurns) return;
    s.phase = PHASE.IDLE;
    await $.command.run({ command: CLEAR_COMMAND });
    await resume($, sid, s.path);
}

// One tick: the next action of the current session id.
//
// Args:
//   $: the engine.
//   sessions: the state per session id.
// Returns:
//   Nothing. A failed action stops the attempt for that id.
async function step($: EngineInterface, sessions: Map<string, Session>): Promise<void> {
    const sid = await $.session.id();
    const s = stateFor(sessions, sid);
    try {
        if (s.phase === PHASE.IDLE) await evaluate($, sid, s);
        else if (s.phase === PHASE.ARMED) await fire($, sid, s);
        else if (s.phase === PHASE.WRITING) await collect($, sid, s);
        else await clear($, sid, s);
    } catch {
        stop($, s, NOTICE.FAILED);
    }
}

// Records the end of a main turn for the tick to act on.
//
// Args:
//   s: the session's state.
//   answer: the turn's answer.
//   reason: why it ended.
// Returns:
//   Whether the handoff turn ended without an answer.
function endTurn(s: Session, answer: string, reason: string): boolean {
    s.turnRunning = false;
    s.answer = answer;
    s.reason = reason;
    s.due = true;
    if (s.phase !== PHASE.WRITING) return false;
    s.handoffTurns ??= s.turns;
    return reason !== ANSWERED;
}

// Wires the hooks: each records into its session id's state, the tick acts.
//
// Args:
//   on: the engine's hook registrar.
// Returns:
//   Nothing.
export const register: Register = (on) => {
    const sessions = new Map<string, Session>();
    let busy = false;

    on('session.start', ($, e, next) => {
        $.clock.every(TICK_MS, () => {
            if (busy) return;
            busy = true;
            void step($, sessions).finally(() => { busy = false; });
        });
        return next(e);
    });
    on('session.measure', async ($, e, next) => {
        const s = stateFor(sessions, await $.session.id());
        s.context = e.context;
        if (e.context.tokens !== undefined) s.baseline ??= e.context;
        return next(e);
    });
    // Also raised by /clear: an ended session must not act if it is resumed.
    on('session.end', ($, e, next) => {
        sessions.delete(e.sessionId);
        return next(e);
    });
    on('turn.start', async ($, e, next) => {
        if (!e.agentId) {
            const s = stateFor(sessions, await $.session.id());
            s.turnRunning = true;
            s.turns++;
        }
        return next(e);
    });
    on('turn.complete', async ($, e, next) => {
        if (!e.agentId) {
            const s = stateFor(sessions, await $.session.id());
            if (endTurn(s, e.answer, e.reason)) stop($, s, NOTICE.NO_HANDOFF);
        }
        return next(e);
    });
};
