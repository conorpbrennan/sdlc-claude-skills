#!/usr/bin/env node
// CLI over lib/auto-handoff.js, run by the handoff command and the mod.
//
//   node auto-handoff-cli.js agents --session <sid>
//   node auto-handoff-cli.js ready --session <sid> <handoff path>
//   node auto-handoff-cli.js take --session <sid>
//   node auto-handoff-cli.js carry --from <sid> --to <sid>
//   node auto-handoff-cli.js check --session <sid> --tokens <n> [--percent <p>] [--repo <path>]
//
// Prints one JSON line. Exit 2 on a usage error. ready first removes any earlier
// pointer, and exits 1 when the handoff is refused or the pointer cannot be
// removed or written. ready and agents exit 1 when the ledger cannot be read,
// carry when it cannot be read or written.
// The repo defaults to the cwd.
'use strict';

const fs = require('fs');
const path = require('path');
const { runningAgents, validateHandoff, writePending, clearPending, takePending, carryAgents, check } = require('./lib/auto-handoff.js');

const FLAG_PREFIX = '--';
const TOKENS_PATTERN = /^\d+$/;
const PERCENT_PATTERN = /^\d+(\.\d+)?$/;
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const LEDGER_UNREADABLE = 'could not read the ledger';
const LEDGER_NOT_CARRIED = 'could not carry the ledger';
const USAGE = 'usage: auto-handoff-cli.js agents --session <sid> | ready --session <sid> <path> | take --session <sid> | carry --from <sid> --to <sid> | check --session <sid> --tokens <n> [--percent <p>] [--repo <path>]';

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

// Args:
//   args: parsed args; flags.session and rest[0], the handoff path.
// Returns:
//   The exit code: 0 with the pointer written, else 1.
function readyCmd({ flags, rest }) {
    const file = path.resolve(rest[0]);
    const running = runningAgents(flags.session);
    if (running === null) return reply({ missing: [], error: LEDGER_UNREADABLE }, EXIT_REFUSED);
    const { ok, missing } = validateHandoff(readHandoff(file), running);
    if (!ok) return reply({ missing }, EXIT_REFUSED);
    if (!writePending(flags.session, file)) return reply({ missing, error: 'could not write the pointer' }, EXIT_REFUSED);
    return reply({ path: file });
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
    return moved === null ? reply({ error: LEDGER_NOT_CARRIED }, EXIT_REFUSED) : reply({ moved });
}

// Args:
//   args: parsed args; flags.tokens, and optionally flags.percent and flags.repo.
// Returns:
//   The exit code.
function checkCmd({ flags }) {
    const { tokens, percent, repo } = flags;
    if (!TOKENS_PATTERN.test(tokens) || (percent !== undefined && !PERCENT_PATTERN.test(percent))) {
        console.error(USAGE);
        return EXIT_USAGE;
    }
    return reply(check({
        tokens: Number(tokens),
        percent: percent === undefined ? undefined : Number(percent),
        repoRoot: path.resolve(repo || process.cwd()),
    }));
}

// Each command: the flags it needs, its positional count and what it runs.
const COMMANDS = Object.freeze({
    agents: { needs: ['session'], positionals: 0, run: agentsCmd },
    ready: { needs: ['session'], positionals: 1, run: readyCmd },
    take: {
        needs: ['session'],
        positionals: 0,
        run: ({ flags }) => {
            const file = takePending(flags.session);
            return reply(file === null ? null : { path: file });
        },
    },
    carry: { needs: ['from', 'to'], positionals: 0, run: carryCmd },
    check: { needs: ['session', 'tokens'], positionals: 0, run: checkCmd },
});

// Args:
//   argv: the CLI args.
// Returns:
//   The process exit code.
function main(argv) {
    const args = parseArgs(argv);
    // Before the usage check: a mistyped ready must not leave the old pointer.
    if (args.cmd === 'ready' && args.flags.session && !clearPending(args.flags.session)) {
        return reply({ missing: [], error: 'could not remove the earlier pointer' }, EXIT_REFUSED);
    }
    const command = Object.hasOwn(COMMANDS, String(args.cmd)) ? COMMANDS[args.cmd] : null;
    if (args.error || !command || args.rest.length !== command.positionals || !command.needs.every(f => args.flags[f])) {
        console.error(args.error || USAGE);
        return EXIT_USAGE;
    }
    return command.run(args);
}

process.exit(main(process.argv.slice(2)));
