#!/usr/bin/env node
// CLI over lib/review-config.js, run by the review skill.
//
//   node review-config-cli.js review --round <n> [--model <m>] [--repo <path>]
//   node review-config-cli.js plan-review [--repo <path>]
//   node review-config-cli.js branch-review [--repo <path>]
//   node review-config-cli.js main-model show [--repo <path>] | set <haiku|sonnet|opus> | off
//   node review-config-cli.js max-rounds show | set <n> [--repo <path>]
//   node review-config-cli.js context-threshold show | set <value> [--repo <path>]
//       value: a percent (20%), a token count (200000, 200k, 1.5m) or off
//   node review-config-cli.js context-automation show | set <true|false> [--repo <path>]
//   node review-config-cli.js followup-fixes show [--repo <path>] | set <key> <value>
//       key: windowDays, lookbackDays, minSharedFiles (integers >= 1), hotFilePercent (1 to 100),
//       fixPattern (a regex) or fixExcludePattern (a regex; "" excludes nothing)
//
// Prints one JSON line. The repo defaults to the git toplevel of the cwd and
// the staged paths come from `git diff --cached`. A git failure does not stop
// the answer: the staged paths are then empty and a warning says why.
'use strict';

const path = require('path');
const { gitRead, locateRepo, splitNul } = require('./lib/git-read.js');
const { stepState } = require('./lib/steps.js');
const { resolveReview, resolvePlanReview, resolveBranchReview, resolveMainModel, setMainModel, resolveMaxRounds, setMaxRounds, resolveFollowupFixes, setFollowupFixes, FOLLOWUP_FIXES_KEYS, FOLLOWUP_FIXES_SECTION, SET_KIND_VALUE, repoConfigPath, MAIN_MODEL_OFF, resolveContextThreshold, setContextThreshold, parseContextThreshold, CONTEXT_THRESHOLD_KEY, resolveContextAutomation, setContextAutomation, CONTEXT_AUTOMATION_KEY } = require('./lib/review-config.js');

const SHOW = 'show';
const SET = 'set';
const REPO_SOURCE = 'repo config';
const CONTEXT_THRESHOLD_CMD = 'context-threshold';
const CONTEXT_AUTOMATION_CMD = 'context-automation';
const CONTEXT_AUTOMATION_USAGE = 'usage: review-config-cli.js context-automation show | set <true|false>';
const BOOLEANS = Object.freeze({ true: true, false: false });
const CONTEXT_THRESHOLD_USAGE = 'usage: review-config-cli.js context-threshold show | set <value>, value a percent 1% to 99%, a token count of at least 10000 (200000, 200k, 1.5m) or off';

// A flag with no value (last on the line, or followed by another flag) is a
// usage error, reported through `error`.
function parseArgs(argv) {
    const out = { cmd: argv[0], flags: {}, error: null };
    for (let i = 1; i < argv.length; i++) {
        if (!argv[i].startsWith('--')) continue;
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
            out.error = argv[i] + ' needs a value';
            continue;
        }
        out.flags[argv[i].slice(2)] = next;
        i++;
    }
    return out;
}

// main-model show | set <m> | off against the user sdlc-review.json. Exit 2 for
// a usage error or an invalid model, 1 when the file cannot be safely written.
function mainModelCmd(argv, repoRoot) {
    const [, action, value] = argv;
    if (action === 'show') {
        console.log(JSON.stringify(resolveMainModel({ repoRoot })));
        return 0;
    }
    if (action !== 'off' && !(action === 'set' && value && !value.startsWith('--'))) {
        console.error('usage: review-config-cli.js main-model show | set <haiku|sonnet|opus> | off');
        return 2;
    }
    const model = action === 'off' ? MAIN_MODEL_OFF : value;
    const res = setMainModel(model);
    if (res.ok) {
        console.log(JSON.stringify({ mainModel: model, path: res.path }));
        return 0;
    }
    console.error(`${res.path}: ${res.error}`);
    return /is not one of/.test(res.error) ? 2 : 1;
}

// max-rounds show | set <n> against the user sdlc-review.json. Exit 2 for a
// usage error or an invalid number, 1 when the file cannot be safely written.
// A repo file that sets maxRounds wins over the user file, so set warns when
// one does.
function maxRoundsCmd(argv, repoRoot) {
    const [, action, value] = argv;
    if (action === 'show') {
        console.log(JSON.stringify(resolveMaxRounds({ repoRoot })));
        return 0;
    }
    const n = /^\d+$/.test(value || '') ? Number(value) : NaN;
    if (action !== 'set' || !Number.isSafeInteger(n) || n < 1) {
        console.error('usage: review-config-cli.js max-rounds show | set <n>, n an integer >= 1');
        return 2;
    }
    const res = setMaxRounds(n);
    if (!res.ok) {
        console.error(`${res.path}: ${res.error}`);
        return 1;
    }
    const now = resolveMaxRounds({ repoRoot });
    const warnings = now.source === 'repo config'
        ? [`${repoConfigPath(repoRoot)} sets maxRounds ${now.maxRounds}, which wins in this repo`]
        : [];
    console.log(JSON.stringify({ maxRounds: n, path: res.path, warnings }));
    return 0;
}

// context-threshold show | set <value> against the user sdlc-review.json. Exit
// 2 for a usage error or an invalid value, 1 when the file cannot be safely
// written. A repo file that sets contextThreshold wins over the user file, so
// set warns when one does.
//
// Args:
//   argv: the CLI args, argv[0] being the subcommand.
//   repoRoot: absolute path of the repo whose config is read.
// Returns:
//   The process exit code.
function contextThresholdCmd(argv, repoRoot) {
    const [, action, value] = argv;
    if (action === SHOW) {
        console.log(JSON.stringify(resolveContextThreshold({ repoRoot })));
        return 0;
    }
    const parsed = parseContextThreshold(value);
    if (action !== SET || !parsed) {
        console.error(CONTEXT_THRESHOLD_USAGE);
        return 2;
    }
    const res = setContextThreshold(value);
    if (!res.ok) {
        console.error(`${res.path}: ${res.error}`);
        return 1;
    }
    const now = resolveContextThreshold({ repoRoot });
    const warnings = now.source === REPO_SOURCE
        ? [`${repoConfigPath(repoRoot)} sets ${CONTEXT_THRESHOLD_KEY} ${now.text}, which wins in this repo`]
        : [];
    console.log(JSON.stringify({ [CONTEXT_THRESHOLD_KEY]: parsed.text, path: res.path, warnings }));
    return 0;
}

// context-automation show | set <true|false> against the user sdlc-review.json.
// Exit codes and the repo-file warning are as for context-threshold.
//
// Args:
//   argv: the CLI args, argv[0] being the subcommand.
//   repoRoot: absolute path of the repo whose config is read.
// Returns:
//   The process exit code.
function contextAutomationCmd(argv, repoRoot) {
    const [, action, value] = argv;
    if (action === SHOW) {
        console.log(JSON.stringify(resolveContextAutomation({ repoRoot })));
        return 0;
    }
    const enabled = BOOLEANS[String(value).toLowerCase()];
    if (action !== SET || typeof enabled !== 'boolean') {
        console.error(CONTEXT_AUTOMATION_USAGE);
        return 2;
    }
    const res = setContextAutomation(enabled);
    if (!res.ok) {
        console.error(`${res.path}: ${res.error}`);
        return 1;
    }
    const now = resolveContextAutomation({ repoRoot });
    const warnings = now.source === REPO_SOURCE
        ? [`${repoConfigPath(repoRoot)} sets ${CONTEXT_AUTOMATION_KEY} ${now.enabled}, which wins in this repo`]
        : [];
    console.log(JSON.stringify({ [CONTEXT_AUTOMATION_KEY]: enabled, path: res.path, warnings }));
    return 0;
}

// followup-fixes show | set <key> <value> against the user sdlc-review.json.
// Exit 2 for a usage error, an unknown key or an invalid value, 1 when the file
// cannot be safely written. A repo file that sets the same key wins over the
// user file, so set warns on stderr when one does.
//
// Args:
//   argv: the CLI args, argv[0] being the subcommand.
//   repoRoot: absolute path of the repo whose config is read.
// Returns:
//   The process exit code.
function followupFixesCmd(argv, repoRoot) {
    const [, action, key, value] = argv;
    if (action === SHOW) {
        console.log(JSON.stringify(resolveFollowupFixes({ repoRoot })));
        return 0;
    }
    if (action !== SET || !key || value === undefined || key.startsWith('--')) {
        console.error(`usage: review-config-cli.js followup-fixes show | set <${FOLLOWUP_FIXES_KEYS.join('|')}> <value>`);
        return 2;
    }
    const res = setFollowupFixes(key, value);
    if (!res.ok) {
        console.error(`${res.path}: ${res.error}`);
        return res.kind === SET_KIND_VALUE ? 2 : 1;
    }
    const now = resolveFollowupFixes({ repoRoot });
    if (now.sources[key] === REPO_SOURCE) {
        console.error(`${repoConfigPath(repoRoot)} sets ${FOLLOWUP_FIXES_SECTION}.${key} ${JSON.stringify(now[key])}, which wins in this repo`);
    }
    console.log(JSON.stringify({ key, value, path: res.path }));
    return 0;
}

function main(argv) {
    const { cmd, flags, error } = parseArgs(argv);
    if (error) {
        console.error(error);
        return 2;
    }
    const warnings = [];
    let repoRoot = flags.repo ? path.resolve(flags.repo) : null;
    if (!repoRoot) {
        const loc = locateRepo(process.cwd());
        if (loc.toplevel) repoRoot = loc.toplevel;
        else {
            repoRoot = process.cwd();
            warnings.push('not inside a git repository: ' + (loc.error || 'no repo config or staged paths'));
        }
    }

    if (cmd === 'main-model') return mainModelCmd(argv, repoRoot);
    if (cmd === 'max-rounds') return maxRoundsCmd(argv, repoRoot);
    if (cmd === 'followup-fixes') return followupFixesCmd(argv, repoRoot);
    if (cmd === CONTEXT_THRESHOLD_CMD) return contextThresholdCmd(argv, repoRoot);
    if (cmd === CONTEXT_AUTOMATION_CMD) return contextAutomationCmd(argv, repoRoot);
    if (cmd === 'plan-review') {
        const res = resolvePlanReview({ repoRoot });
        const step = stepState('plan-review', { repoRoot });
        res.enabled = step.on;
        res.enabledSource = step.source;
        res.warnings = warnings.concat(res.warnings, step.warnings);
        console.log(JSON.stringify(res));
        return 0;
    }
    if (cmd === 'branch-review') {
        const res = resolveBranchReview({ repoRoot });
        res.warnings = warnings.concat(res.warnings);
        console.log(JSON.stringify(res));
        return 0;
    }
    if (cmd === 'review') {
        const round = /^\d+$/.test(flags.round || '') ? parseInt(flags.round, 10) : 0;
        if (round < 1) {
            console.error('review needs --round <n>, n >= 1');
            return 2;
        }
        const staged = gitRead(['diff', '--cached', '--name-only', '-z'], { cwd: repoRoot });
        let stagedPaths = [];
        if (staged.out === null) warnings.push('could not read staged paths: ' + staged.error);
        else stagedPaths = splitNul(staged.out);
        const res = resolveReview({
            repoRoot,
            stagedPaths,
            round,
            override: flags.model ? { model: flags.model } : undefined,
        });
        res.warnings = warnings.concat(res.warnings);
        console.log(JSON.stringify(res));
        return 0;
    }
    console.error('usage: review-config-cli.js review --round <n> [--model <m>] [--repo <path>] | plan-review [--repo <path>] | branch-review [--repo <path>] | main-model show | set <m> | off | max-rounds show | set <n> | followup-fixes show | set <key> <value> | context-threshold show | set <value> | context-automation show | set <true|false>');
    return 2;
}

process.exit(main(process.argv.slice(2)));
