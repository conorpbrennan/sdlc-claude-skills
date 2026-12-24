#!/usr/bin/env node
// PostToolUse (Agent, SendMessage, TaskStop) and SubagentStop hook: keeps the
// per-session ledger of background agents in lib/auto-handoff.js.
//
// Input (stdin): the hook event as JSON. Output: none, ever; exit 0 always. A
// broken input or a failed write is ignored. Step id: auto-handoff (area
// orchestration); off means nothing is recorded.
'use strict';

const { recordAgent, recordStop, recordMessage, recordKilled } = require('./lib/auto-handoff.js');
const { stepState } = require('./lib/steps.js');

const STEP_ID = 'auto-handoff';
const EVENTS = Object.freeze({ POST_TOOL: 'PostToolUse', SUBAGENT_STOP: 'SubagentStop' });

// Args:
//   input: a PostToolUse event of the Agent tool.
// Returns: nothing; records the dispatch under the id SubagentStop will carry.
function onDispatch({ session_id: sid, tool_input: call = {}, tool_response: result = {} }) {
    recordAgent(sid, {
        agentId: result.agentId,
        name: call.name,
        description: call.description,
        subagentType: call.subagent_type,
        prompt: call.prompt,
        outputFile: result.outputFile,
    });
}

// Each recorded tool: what its PostToolUse event writes.
const TOOLS = Object.freeze({
    Agent: onDispatch,
    SendMessage: ({ session_id: sid, tool_input: call = {} }) => recordMessage(sid, call.to, call.message),
    TaskStop: ({ session_id: sid, tool_input: call = {} }) => recordKilled(sid, call.task_id),
});

// Args:
//   input: the parsed stdin value.
// Returns: the function that records this event, or null when it is not one
//   the ledger keeps.
function handlerOf(input) {
    if (!input || typeof input !== 'object') return null;
    if (input.hook_event_name === EVENTS.SUBAGENT_STOP) return () => recordStop(input.session_id, input.agent_id);
    if (input.hook_event_name !== EVENTS.POST_TOOL || !Object.hasOwn(TOOLS, String(input.tool_name))) return null;
    return () => TOOLS[input.tool_name](input);
}

// Args:
//   raw: the whole of stdin.
// Returns: nothing.
function handle(raw) {
    try {
        const input = JSON.parse(raw);
        const record = handlerOf(input);
        if (record && stepState(STEP_ID, { cwd: input.cwd || process.cwd() }).on) record();
    } catch {
        // Silent by contract: the ledger must never disturb a tool call.
    }
}

// Args: none.
// Returns: nothing; reads stdin and handles it.
function main() {
    let raw = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', chunk => { raw += chunk; });
    process.stdin.on('end', () => handle(raw));
}

main();
