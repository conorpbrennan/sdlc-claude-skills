#!/usr/bin/env node
// CLI over lib/auto-handoff.js, run by the handoff command and the mod.
//
//   node auto-handoff-cli.js agents --session <sid>
//   node auto-handoff-cli.js ready --session <sid> <handoff path>
//   node auto-handoff-cli.js take --session <sid>
//   node auto-handoff-cli.js carry --from <sid> --to <sid>
//   node auto-handoff-cli.js check --session <sid> --tokens <n> [--percent <p>] [--repo <path>]
//   node auto-handoff-cli.js log --session <sid> --event <e> [--reason <r>] [--tokens <n>] [--percent <p>]
//   node auto-handoff-cli.js show [--session <sid>]
//
// ready, take, carry and check log their outcome to lib/sdlc-log.js; log adds
// the mod's events and show prints the log's last lines.
//
// Prints one JSON line (show prints the log's lines). Exit 2 on a usage error. ready first removes any earlier
// pointer, and exits 1 when the handoff is refused or the pointer cannot be
// removed or written. ready and agents exit 1 when the ledger cannot be read,
// carry when it cannot be read or written.
// The repo defaults to the cwd.
'use strict';

const fs = require('fs');
const path = require('path');
const { runningAgents, validateHandoff, writePending, clearPending, takePending, carryAgents, check } = require('./lib/auto-handoff.js');
const { EVENTS, logEvent, readLog } = require('./lib/sdlc-log.js');
const { resolveContextThreshold } = require('./lib/review-config.js');

const FLAG_PREFIX = '--';
const TOKENS_PATTERN = /^\d+$/;
const PERCENT_PATTERN = /^\d+(\.\d+)?$/;
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const LEDGER_UNREADABLE = 'could not read the ledger';
const LEDGER_NOT_CARRIED = 'could not carry the ledger';
const POINTER_NOT_WRITTEN = 'could not write the pointer';
const POINTER_NOT_REMOVED = 'could not remove the earlier pointer';
// The events whose line also names the threshold in force.
const THRESHOLD_EVENTS = Object.freeze([EVENTS.ARMED, EVENTS.BASELINE_OFF]);
const USAGE = 'usage: auto-handoff-cli.js agents --session <sid> | ready --session <sid> <path> | take --session <sid> | carry --from <sid> --to <sid> | check --session <sid> --tokens <n> [--percent <p>] [--repo <path>] | log --session <sid> --event <e> [--reason <r>] [--tokens <n>] [--percent <p>] | show [--session <sid>]';

// A flag with no value (last on the line, or followed by another flag) is a
// usage error, reported through `error`.
//
// Args:
//   argv: the CLI args, argv[0] being the subcommand.
// Returns:
//   { cmd, flags, rest, error }: rest holds the positional arguments.
function parseArgs(argv) {
    const out = { cmd: argv[0], flags: {}, rest: [], error: null };
    for (let i = 1; i < argv.length; i++) {
        if (!argv[i].startsWith(FLAG_PREFIX)) {
            out.rest.push(argv[i]);
            continue;
        }
        const next = argv[i + 1];
        if (next === undefined || next.startsWith(FLAG_PREFIX)) {
            out.error = argv[i] + ' needs a value';
            continue;
        }
        out.flags[argv[i].slice(FLAG_PREFIX.length)] = next;
        i++;
    }
    return out;
}

// Args:
//   value: the JSON reply.
//   code: the exit code.
// Returns:
//   code, after printing value as one line.
function reply(value, code = EXIT_OK) {
    console.log(JSON.stringify(value));
    return code;
}

// Args:
//   file: path of the handoff file.
// Returns:
//   Its content, or '' when it cannot be read (validation then refuses it).
function readHandoff(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
}

// Logs ready's outcome and replies with it.
//
// Args:
//   sid: the session id.
//   value: the reply: { path } when accepted, else { missing, error? }.
// Returns:
//   The exit code: 0 with a path, else 1.
function readyReply(sid, value) {
    const ok = value.path !== undefined;
    logEvent(EVENTS.READY, { session: sid, ok, missing: value.missing, reason: value.error });
    return reply(value, ok ? EXIT_OK : EXIT_REFUSED);
}

// Args:
//   args: parsed args; flags.session and rest[0], the handoff path.
// Returns:
//   The exit code: 0 with the pointer written, else 1.
function readyCmd({ flags, rest }) {
    const file = path.resolve(rest[0]);
    const running = runningAgents(flags.session);
    if (running === null) return readyReply(flags.session, { missing: [], error: LEDGER_UNREADABLE });
    const { ok, missing } = validateHandoff(readHandoff(file), running);
    if (!ok) return readyReply(flags.session, { missing });
    if (!writePending(flags.session, file)) return readyReply(flags.session, { missing, error: POINTER_NOT_WRITTEN });
    return readyReply(flags.session, { path: file });
}

// Args:
//   args: parsed args; flags.session.
// Returns:
//   The exit code: 1 when the ledger cannot be read.
function agentsCmd({ flags }) {
    const running = runningAgents(flags.session);
    return running === null ? reply({ error: LEDGER_UNREADABLE }, EXIT_REFUSED) : reply(running);
}

// Args:
//   args: parsed args; flags.from and flags.to.
// Returns:
//   The exit code: 1 when the ledger cannot be carried.
function carryCmd({ flags }) {
    const moved = carryAgents(flags.from, flags.to);
    const ok = moved !== null;
    logEvent(EVENTS.CARRIED, { session: flags.to, from: flags.from, ok, count: ok ? moved : undefined });
    return ok ? reply({ moved }) : reply({ error: LEDGER_NOT_CARRIED }, EXIT_REFUSED);
}

// Args:
//   args: parsed args; flags.session.
// Returns:
//   The exit code.
function takeCmd({ flags }) {
    const file = takePending(flags.session);
    logEvent(EVENTS.TAKE, { session: flags.session, found: file !== null });
    return reply(file === null ? null : { path: file });
}

// Args:
//   args: parsed args; flags.tokens, and optionally flags.percent and flags.repo.
// Returns:
//   The exit code.
function checkCmd({ flags }) {
    const { session, tokens, percent, repo } = flags;
    if (!TOKENS_PATTERN.test(tokens) || (percent !== undefined && !PERCENT_PATTERN.test(percent))) {
        console.error(USAGE);
        return EXIT_USAGE;
    }
    const figures = { tokens: Number(tokens), percent: figure(percent) };
    const result = check({ ...figures, repoRoot: path.resolve(repo || process.cwd()) });
    logEvent(EVENTS.CHECK, { session, reason: result.reason, ...figures, fire: result.fire });
    return reply(result);
}

// Args:
//   value: a flag's text, or undefined.
// Returns:
//   Its number, or undefined when the flag is absent.
function figure(value) {
    return value === undefined ? undefined : Number(value);
}

// Args:
//   args: parsed args; flags.session and flags.event, and optionally
//     flags.reason, flags.tokens, flags.percent and flags.repo.
// Returns:
//   The exit code: 2 for an event outside EVENTS.
function logCmd({ flags }) {
    const { session, event, reason, tokens, percent, repo } = flags;
    if (!Object.values(EVENTS).includes(event)) {
        console.error(USAGE);
        return EXIT_USAGE;
    }
    const threshold = THRESHOLD_EVENTS.includes(event)
        ? resolveContextThreshold({ repoRoot: path.resolve(repo || process.cwd()) }).text
        : undefined;
    logEvent(event, { session, reason, tokens: figure(tokens), percent: figure(percent), threshold });
    return reply({ logged: true });
}

// Args:
//   args: parsed args; optionally flags.session.
// Returns:
//   The exit code, after printing the log's last lines.
function showCmd({ flags }) {
    for (const line of readLog(flags.session)) console.log(line);
    return EXIT_OK;
}

// Each command: the flags it needs, its positional count and what it runs.
const COMMANDS = Object.freeze({
    agents: { needs: ['session'], positionals: 0, run: agentsCmd },
    ready: { needs: ['session'], positionals: 1, run: readyCmd },
    take: { needs: ['session'], positionals: 0, run: takeCmd },
    carry: { needs: ['from', 'to'], positionals: 0, run: carryCmd },
    check: { needs: ['session', 'tokens'], positionals: 0, run: checkCmd },
    log: { needs: ['session', 'event'], positionals: 0, run: logCmd },
    show: { needs: [], positionals: 0, run: showCmd },
});

// Args:
//   argv: the CLI args.
// Returns:
//   The process exit code.
function main(argv) {
    const args = parseArgs(argv);
    // Before the usage check: a mistyped ready must not leave the old pointer.
    if (args.cmd === 'ready' && args.flags.session && !clearPending(args.flags.session)) {
        return readyReply(args.flags.session, { missing: [], error: POINTER_NOT_REMOVED });
    }
    const command = Object.hasOwn(COMMANDS, String(args.cmd)) ? COMMANDS[args.cmd] : null;
    if (args.error || !command || args.rest.length !== command.positionals || !command.needs.every(f => args.flags[f])) {
        console.error(args.error || USAGE);
        return EXIT_USAGE;
    }
    return command.run(args);
}

process.exit(main(process.argv.slice(2)));
