// State and rules of the auto-handoff step: the per-session agent ledger, the
// pending handoff pointer, handoff validation and the context threshold check.
// Nothing here throws: a broken ledger line is skipped, an unreadable ledger
// and a broken pointer are null.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveContextThreshold, resolveContextAutomation } = require('./review-config.js');
const { stepState } = require('./steps.js');

const STATE_DIR_ENV = 'SDLC_AUTO_HANDOFF_DIR';
const DEFAULT_STATE_DIR_NAME = 'sdlc-auto-handoff';
const LEDGER_SUFFIX = '.agents.jsonl';
const PENDING_SUFFIX = '.pending.json';
const UNSAFE_SID_CHARS = /[^\w.-]/g;
const LEDGER_MODE = 0o600;
const PROMPT_EXCERPT_CHARS = 500;
const STEP_ID = 'auto-handoff';
const AGENT_TEXT_FIELDS = Object.freeze(['name', 'description', 'subagentType', 'prompt', 'outputFile']);
const LINE_KEYS = Object.freeze({ AGENT: 'agentId', STOP: 'stop', MESSAGED: 'messaged', KILLED: 'killed', TO: 'to' });

// The `## ` headings of the template in commands/handoff.md, verbatim.
const IN_FLIGHT_HEADING = '## In flight';
const REQUIRED_SECTIONS = Object.freeze([
    '## Next action',
    '## State',
    IN_FLIGHT_HEADING,
    '## Decisions since the last handoff',
    '## Already verified, do not re-check',
    '## Read only if needed',
]);
const HEADING_PREFIX = '## ';
// An id must not be part of a longer word or hyphenated name.
const TERM_BEFORE = '(?<![\\w-])';
const TERM_AFTER = '(?![\\w-])';
const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

const MODES = Object.freeze({ PERCENT: 'percent', TOKENS: 'tokens', OFF: 'off' });
const CONTEXT_FIGURE = Object.freeze({ [MODES.PERCENT]: 'percent', [MODES.TOKENS]: 'tokens' });
const REASONS = Object.freeze({
    STEP_OFF: 'step off',
    AUTOMATION_OFF: 'automation off',
    THRESHOLD_OFF: 'threshold off',
    FIGURE_MISSING: 'figure missing',
    OVER: 'over threshold',
    UNDER: 'under threshold',
});

// Args:
//   v: any value.
// Returns: true when v is a non-empty string.
function isText(v) { return typeof v === 'string' && v !== ''; }

// Args: none.
// Returns: the directory holding ledgers and pointers.
function stateDir() {
    return process.env[STATE_DIR_ENV] || path.join(os.tmpdir(), DEFAULT_STATE_DIR_NAME);
}

// Args:
//   sid: session id.
//   suffix: LEDGER_SUFFIX or PENDING_SUFFIX.
// Returns: the session's state file path.
function sessionFile(sid, suffix) {
    return path.join(stateDir(), sid.replace(UNSAFE_SID_CHARS, '_') + suffix);
}

// Args:
//   line: one ledger line.
// Returns: the parsed object, or null when the line is not a JSON object.
function parseLine(line) {
    try {
        const v = JSON.parse(line);
        return v !== null && typeof v === 'object' ? v : null;
    } catch {
        return null;
    }
}

// Args:
//   sid: session id.
// Returns: the ledger's readable lines as objects; [] when there is no ledger,
//   null when there is one that cannot be read.
function readLedger(sid) {
    if (!isText(sid)) return [];
    try {
        return fs.readFileSync(sessionFile(sid, LEDGER_SUFFIX), 'utf8').split('\n').map(parseLine).filter(Boolean);
    } catch (error) {
        return error.code === 'ENOENT' ? [] : null;
    }
}

// Args:
//   sid: session id.
//   line: the object to append as one ledger line.
// Returns: true when written.
function appendLine(sid, line) {
    if (!isText(sid)) return false;
    try {
        fs.mkdirSync(stateDir(), { recursive: true });
        fs.appendFileSync(sessionFile(sid, LEDGER_SUFFIX), `${JSON.stringify(line)}\n`, { mode: LEDGER_MODE });
        return true;
    } catch {
        return false;
    }
}

// Records a dispatched agent and removes the session's pending pointer: a
// handoff written before the dispatch does not name it.
//
// Args:
//   sid: session id.
//   entry: { agentId, name, description, subagentType, prompt, outputFile, at }.
//     Only agentId is required; prompt is cut to PROMPT_EXCERPT_CHARS.
// Returns: true when written.
function recordAgent(sid, entry) {
    clearPending(sid);
    if (!entry || !isText(entry.agentId)) return false;
    const line = { [LINE_KEYS.AGENT]: entry.agentId };
    for (const key of AGENT_TEXT_FIELDS) line[key] = isText(entry[key]) ? entry[key] : '';
    line.prompt = line.prompt.slice(0, PROMPT_EXCERPT_CHARS);
    line.at = entry.at || new Date().toISOString();
    return appendLine(sid, line);
}

// Records an agent's stop in its session and in every session it was carried
// to. An unknown id is kept: the stop may arrive before the record.
//
// Args:
//   sid: the session that reported the stop.
//   agentId: the agent that stopped.
// Returns: true when written to sid's own ledger.
function recordStop(sid, agentId) {
    if (!isText(agentId) || !appendLine(sid, { [LINE_KEYS.STOP]: agentId })) return false;
    const seen = new Set([sessionFile(sid, LEDGER_SUFFIX)]);
    const queue = [sid];
    for (let i = 0; i < queue.length; i++) {
        for (const { [LINE_KEYS.TO]: next } of readLedger(queue[i]) || []) {
            if (!isText(next) || seen.has(sessionFile(next, LEDGER_SUFFIX))) continue;
            seen.add(sessionFile(next, LEDGER_SUFFIX));
            appendLine(next, { [LINE_KEYS.STOP]: agentId });
            queue.push(next);
        }
    }
    return true;
}

// Records a message to an agent and removes the session's pending pointer: the
// agent is working again.
//
// Args:
//   sid: session id.
//   target: id or name of the agent a message was sent to.
//   text: the message; cut to PROMPT_EXCERPT_CHARS, '' when not a string.
// Returns: true when written.
function recordMessage(sid, target, text) {
    clearPending(sid);
    if (!isText(target)) return false;
    const excerpt = isText(text) ? text.slice(0, PROMPT_EXCERPT_CHARS) : '';
    return appendLine(sid, { [LINE_KEYS.MESSAGED]: target, text: excerpt });
}

// Args:
//   sid: session id.
//   idOrName: the agent that was stopped by the session.
// Returns: true when written.
function recordKilled(sid, idOrName) {
    return isText(idOrName) && appendLine(sid, { [LINE_KEYS.KILLED]: idOrName });
}

// Args:
//   agent: { entry, messages, killed }, one agent's replayed state.
//   stopped: the ids with a stop line so far.
// Returns: true when not killed, and either not stopped or messaged (a messaged
//   agent reports one stop while still working).
function isListed(agent, stopped) {
    return !agent.killed && (agent.messages.length > 0 || !stopped.has(agent.entry.agentId));
}

// Args:
//   agents: Map of agentId to agent state, in the order first recorded.
//   stopped: the ids with a stop line so far.
//   target: a `messaged` or `killed` value.
// Returns: the agent with that id; else the latest listed agent of that name;
//   undefined when there is neither or target is not a non-empty string.
function targetOf(agents, stopped, target) {
    if (!isText(target)) return undefined;
    return agents.get(target)
        || [...agents.values()].reverse().find(a => a.entry.name === target && isListed(a, stopped));
}

// Args:
//   agents, stopped, target: as for targetOf, target being a `messaged` value.
// Returns: targetOf's agent; else the latest recorded agent of that name, which
//   the message resumes; undefined when there is none.
function messagedOf(agents, stopped, target) {
    if (!isText(target)) return undefined;
    return targetOf(agents, stopped, target)
        || [...agents.values()].reverse().find(a => a.entry.name === target);
}

// Applies the ledger once, in line order.
//
// Args:
//   lines: parsed ledger lines.
// Returns: the listed agents' { entry, messages, killed } in the order first
//   recorded; messages holds the text of each messaged line applied to it.
function replay(lines) {
    const agents = new Map();
    const stopped = new Set();
    for (const line of lines) {
        const { [LINE_KEYS.AGENT]: id, [LINE_KEYS.STOP]: stop, [LINE_KEYS.MESSAGED]: to, [LINE_KEYS.KILLED]: kill, text } = line;
        if (isText(id)) agents.set(id, { messages: [], killed: false, ...agents.get(id), entry: line });
        if (isText(stop)) stopped.add(stop);
        const messaged = messagedOf(agents, stopped, to);
        if (messaged) messaged.messages.push(text);
        const killed = targetOf(agents, stopped, kill);
        if (killed) killed.killed = true;
    }
    return [...agents.values()].filter(a => isListed(a, stopped));
}

// The agents still listed, by replay.
//
// Args:
//   sid: session id.
// Returns: the agent entries in ledger order, each with messages (the excerpts
//   sent to it, in order; [] when none); a messaged one carries
//   mayHaveFinished: true. null when the ledger cannot be read.
function runningAgents(sid) {
    const lines = readLedger(sid);
    if (lines === null) return null;
    return replay(lines).map(({ entry, messages }) => ({
        ...entry,
        messages: messages.filter(isText),
        ...(messages.length && { mayHaveFinished: true }),
    }));
}

// Moves a session's running agents to the session that replaces it. The `to`
// line is written before the read, so a stop arriving meanwhile reaches `to`.
// Carried messages are addressed by agentId.
//
// Args:
//   from: the old session id.
//   to: the new session id.
// Returns: the number of agents copied; 0 for a missing id or a carry to
//   itself; null when from's ledger cannot be read or a line cannot be written.
function carryAgents(from, to) {
    if (!isText(from) || !isText(to) || sessionFile(from, LEDGER_SUFFIX) === sessionFile(to, LEDGER_SUFFIX)) return 0;
    if (!appendLine(from, { [LINE_KEYS.TO]: to })) return null;
    const lines = readLedger(from);
    if (lines === null) return null;
    const agents = replay(lines);
    for (const { entry, messages } of agents) {
        const copies = [entry, ...messages.map(text => ({ [LINE_KEYS.MESSAGED]: entry.agentId, text }))];
        if (!copies.every(line => appendLine(to, line))) return null;
    }
    return agents.length;
}

// Leaves the pointer the next session takes. Atomic: temp file, then rename.
//
// Args:
//   sid: session id.
//   handoffPath: the handoff file.
// Returns: true when written.
function writePending(sid, handoffPath) {
    if (!isText(sid) || !isText(handoffPath)) return false;
    try {
        const file = sessionFile(sid, PENDING_SUFFIX);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ path: handoffPath, at: new Date().toISOString() }));
        fs.renameSync(tmp, file);
        return true;
    } catch {
        return false;
    }
}

// Removes the session's pointer, if any.
//
// Args:
//   sid: session id.
// Returns: true when no pointer is left.
function clearPending(sid) {
    if (!isText(sid)) return false;
    try {
        fs.rmSync(sessionFile(sid, PENDING_SUFFIX), { force: true });
        return true;
    } catch {
        return false;
    }
}

// Reads the pointer once. The file is renamed away before it is read, so an
// interrupted or concurrent take can never read it a second time.
//
// Args:
//   sid: session id.
// Returns: the handoff path, or null when there is no readable pointer.
function takePending(sid) {
    if (!isText(sid)) return null;
    try {
        const file = sessionFile(sid, PENDING_SUFFIX);
        const claimed = `${file}.${process.pid}.taken`;
        fs.renameSync(file, claimed);
        const raw = fs.readFileSync(claimed, 'utf8');
        fs.unlinkSync(claimed);
        const pointer = JSON.parse(raw);
        return isText(pointer.path) ? pointer.path : null;
    } catch {
        return null;
    }
}

// Args:
//   lines: the handoff's lines, right-trimmed.
// Returns: the text of the In flight section, '' when there is none.
function inFlightSection(lines) {
    const start = lines.indexOf(IN_FLIGHT_HEADING);
    if (start === -1) return '';
    const rest = lines.slice(start + 1);
    const end = rest.findIndex(l => l.startsWith(HEADING_PREFIX));
    return rest.slice(0, end === -1 ? rest.length : end).join('\n');
}

// Args:
//   text: the section to search.
//   term: an agent id.
// Returns: true when term appears in text as a whole term.
function mentions(text, term) {
    return isText(term) && new RegExp(TERM_BEFORE + term.replace(REGEX_SPECIALS, '\\$&') + TERM_AFTER).test(text);
}

// Args:
//   text: the handoff file's content.
//   running: the agent entries the handoff must name in its In flight section.
// Returns: { ok, missing }: missing holds each absent heading and the agentId of
//   each agent whose id is not in that section.
function validateHandoff(text, running) {
    const lines = String(text || '').split('\n').map(l => l.trimEnd());
    const section = inFlightSection(lines);
    const missing = REQUIRED_SECTIONS.filter(h => !lines.includes(h));
    for (const agent of (Array.isArray(running) ? running : []).filter(Boolean)) {
        if (!mentions(section, agent.agentId)) missing.push(agent.agentId);
    }
    return { ok: missing.length === 0, missing };
}

// Args:
//   threshold: { mode, value } as resolveContextThreshold returns.
//   context: { tokens?, percent? }, the session's context use.
// Returns: true at or over the threshold; false when the mode is off or the
//   figure the mode needs is absent.
function overThreshold(threshold, context) {
    const key = CONTEXT_FIGURE[threshold && threshold.mode];
    const figure = key && context ? context[key] : undefined;
    return Number.isFinite(figure) && figure >= threshold.value;
}

// Says whether a session should hand off now. Holds no per-session state.
//
// Args:
//   opts: { tokens?, percent?, repoRoot }; null is read as {}.
// Returns: { fire, mode, value, reason }, reason being one of REASONS.
function check(opts) {
    const { tokens, percent, repoRoot } = opts || {};
    const threshold = resolveContextThreshold({ repoRoot });
    const { mode, value } = threshold;
    const reply = (fire, reason) => ({ fire, mode, value, reason });
    if (!stepState(STEP_ID, { cwd: repoRoot, repoRoot }).on) return reply(false, REASONS.STEP_OFF);
    if (!resolveContextAutomation({ repoRoot }).enabled) return reply(false, REASONS.AUTOMATION_OFF);
    if (mode === MODES.OFF) return reply(false, REASONS.THRESHOLD_OFF);
    const context = { tokens, percent };
    if (!Number.isFinite(context[CONTEXT_FIGURE[mode]])) return reply(false, REASONS.FIGURE_MISSING);
    return overThreshold(threshold, context) ? reply(true, REASONS.OVER) : reply(false, REASONS.UNDER);
}

module.exports = {
    STATE_DIR_ENV,
    PROMPT_EXCERPT_CHARS,
    REQUIRED_SECTIONS,
    recordAgent,
    recordStop,
    recordMessage,
    recordKilled,
    runningAgents,
    carryAgents,
    writePending,
    clearPending,
    takePending,
    validateHandoff,
    overThreshold,
    check,
};
