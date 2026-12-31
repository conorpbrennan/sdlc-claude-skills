// Tests for the plugin and marketplace layout: the manifests, the hook wiring
// in hooks/hooks.json against a frozen copy of the expected wiring, the
// retired installer's absence, and the instruction sections under instructions/.
// Drop git's repository-locating variables: inherited from a git hook, they
// would aim every git call here at the outer repository (src/test-suite-isolation.js).
require('./hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PLUGIN_JSON = path.join(ROOT, '.claude-plugin', 'plugin.json');
const MARKETPLACE_JSON = path.join(ROOT, '.claude-plugin', 'marketplace.json');
const PLUGIN_HOOKS = path.join(ROOT, 'hooks', 'hooks.json');
// The one hooks module (mod), relative to hooks/.
const HOOK_MODULE = './auto-handoff.ts';
const LEGACY_HOOKS = path.join(ROOT, 'legacy', 'hooks-config.json');

const PLUGIN_PREFIX = 'node "${CLAUDE_PLUGIN_ROOT}/src/hooks/';
const INSTRUCTIONS_TIMEOUT = 5;  // seconds
// The PreToolUse gates that can run long. Each must set onFailure to "block".
const FAIL_CLOSED_GATES = ['pre-commit-review.js', 'pre-commit-hygiene.js'];
// Seconds the review hook needs after its coverage wait ends (diff-cover, the block message).
const COV_WAIT_MARGIN_SECONDS = 30;
// Seconds the hygiene hook's total deadline must leave under its hook timeout.
const HYGIENE_MARGIN_SECONDS = 30;
const { COV_WAIT_DEFAULT_MS } = require('./hooks/pre-commit-review.js');

// The wiring hooks/hooks.json must carry, frozen here so the check needs no
// other file: event -> blocks of { matcher, hooks: [[type, script, timeout]] },
// in order, since order decides which block wins. A null matcher means the
// block has no matcher key. It is the legacy install's wiring plus the
// instructions hook in its own SessionStart block ahead of the feature hook.
// Every timeout is in seconds (Claude Code's unit; the default is 60). The legacy
// wiring's values were milliseconds, so they were not copied across.
// A fourth entry is the hook's `onFailure`. It is present only on the gates that
// must fail closed: without it a timed-out or crashed PreToolUse hook lets the
// call through.
const EXPECTED_WIRING = {
    SessionStart: [
        { matcher: null, hooks: [['command', 'session-start-instructions.js', INSTRUCTIONS_TIMEOUT]] },
        { matcher: null, hooks: [['command', 'session-start-feature.js', 10]] },
    ],
    UserPromptSubmit: [
        { matcher: '', hooks: [['command', 'enforce-review-implementer.js', 5], ['command', 'orchestrator-mode.js', 5], ['command', 'rule-reminder.js', 5]] },
    ],
    PreToolUse: [
        {
            matcher: 'Bash', hooks: [
                ['command', 'pre-commit-feature.js', 10],
                ['command', 'pre-commit-review.js', 180, 'block'],
                ['command', 'pending-review-gate.js', 10],
                ['command', 'enforce-co-author.js', 5],
                ['command', 'pre-commit-hygiene.js', 300, 'block'],
                ['command', 'pre-pr-verify.js', 10],
                ['command', 'pre-pr-branch-review.js', 15],
            ],
        },
        { matcher: 'Agent', hooks: [['command', 'agent-tier-gate.js', 5], ['command', 'review-guard.js', 5]] },
        { matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [['command', 'orchestrator-mode.js', 5], ['command', 'review-guard.js', 5]] },
    ],
    PostToolUse: [
        {
            matcher: 'Bash', hooks: [
                ['command', 'post-commit-notify.js', 10],
                ['command', 'claude-attribution-note.js', 5],
                ['command', 'post-commit-feature.js', 10],
            ],
        },
        { matcher: 'Read|Bash|Skill|Agent', hooks: [['command', 'orchestrator-mode.js', 5]] },
        { matcher: 'Edit|Write|MultiEdit', hooks: [['command', 'post-edit-complexity.js', 10], ['command', 'post-edit-tdd-note.js', 5]] },
        { matcher: 'Read', hooks: [['command', 'read-trim.js', 10]] },
        { matcher: 'Agent|SendMessage|TaskStop', hooks: [['command', 'agent-ledger.js', 5]] },
        { matcher: 'Agent|TaskStop', hooks: [['command', 'review-guard.js', 5]] },
    ],
    PostToolUseFailure: [
        { matcher: 'Agent', hooks: [['command', 'review-guard.js', 5]] },
    ],
    SubagentStart: [
        { matcher: null, hooks: [['command', 'review-guard.js', 5]] },
    ],
    SubagentStop: [
        { matcher: null, hooks: [['command', 'agent-ledger.js', 5], ['command', 'review-guard.js', 5]] },
    ],
    Stop: [
        { matcher: null, hooks: [['command', 'rule-stop-hook.js', 5]] },
    ],
};
const PLUGIN_COMMAND = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/src\/hooks\/([A-Za-z0-9._-]+\.js)"$/;

let passed = 0;
let failed = 0;

function assert(name, actual, expected) {
    const actualStr = JSON.stringify(actual);
    const expectedStr = JSON.stringify(expected);
    if (actualStr === expectedStr) {
        console.log(`  PASS: ${name}`);
        passed++;
    } else {
        console.log(`  FAIL: ${name}`);
        console.log(`    expected: ${expectedStr}`);
        console.log(`    actual:   ${actualStr}`);
        failed++;
    }
}

// Parse a JSON file, recording a failure (not throwing) when it is missing
// or malformed, so one absent file does not hide the other results.
function readJson(name, file) {
    try {
        const value = JSON.parse(fs.readFileSync(file, 'utf-8'));
        assert(`${name} parses`, true, true);
        return value;
    } catch (e) {
        assert(`${name} parses`, e.message, 'valid JSON');
        return null;
    }
}

// Reduce a hooks map to event -> [{matcher, hooks: [[type, script, timeout]]}],
// keeping block and hook order, since order decides which block wins. A
// missing matcher is kept distinct from "" so the translation stays literal.
// A hook that sets `onFailure` carries it as a fourth entry.
function wiring(hooksByEvent, prefix) {
    const out = {};
    for (const [event, blocks] of Object.entries(hooksByEvent)) {
        out[event] = blocks.map(block => ({
            matcher: 'matcher' in block ? block.matcher : null,
            hooks: block.hooks.map(h => {
                const row = [
                    h.type,
                    h.command.startsWith(prefix)
                        ? h.command.slice(prefix.length).replace(/"$/, '')
                        : `UNPREFIXED: ${h.command}`,
                    h.timeout,
                ];
                if ('onFailure' in h) row.push(h.onFailure);
                return row;
            }),
        }));
    }
    return out;
}

console.log('plugin layout tests');
console.log('===================');

console.log('\nManifests:');
const plugin = readJson('plugin.json', PLUGIN_JSON);
assert('plugin name is sdlc', plugin && plugin.name, 'sdlc');
// The plugin carries a semver version, raised on every commit (CLAUDE.md).
// With a version set, `/plugin update` ignores a commit that leaves it
// unchanged ("is already at the latest version",
// code.claude.com/docs/en/plugins/publish), so tools/plugin-version.js check
// gates each commit through the repo's hygiene config.
assert('plugin has a semver version', plugin && /^\d+\.\d+\.\d+$/.test(plugin.version || ''), true);

const marketplace = readJson('marketplace.json', MARKETPLACE_JSON);
assert('marketplace name is sdlc-claude-skills', marketplace && marketplace.name, 'sdlc-claude-skills');
assert('marketplace lists sdlc from the repo root',
    marketplace && marketplace.plugins, [{ name: 'sdlc', source: './' }]);

console.log('\nHook commands:');
const pluginHooks = readJson('hooks/hooks.json', PLUGIN_HOOKS);
const hooksByEvent = pluginHooks && pluginHooks.hooks;
assert('hooks.json has a top-level hooks object',
    hooksByEvent !== null && typeof hooksByEvent === 'object', true);
let commandCount = 0;
for (const blocks of Object.values(hooksByEvent || {})) {
    for (const block of blocks) {
        for (const h of block.hooks) {
            commandCount++;
            const m = PLUGIN_COMMAND.exec(h.command);
            assert(`command form: ${h.command}`, m !== null, true);
            if (m) {
                assert(`script exists: src/hooks/${m[1]}`,
                    fs.existsSync(path.join(ROOT, 'src', 'hooks', m[1])), true);
            }
        }
    }
}
assert('hooks.json declares at least one command', commandCount > 0, true);
assert('hooks.json names the auto-handoff mod', pluginHooks && pluginHooks.modules, [HOOK_MODULE]);
assert(`module exists: hooks/${HOOK_MODULE}`, fs.existsSync(path.join(ROOT, 'hooks', HOOK_MODULE)), true);

console.log('\nThe wiring matches its frozen copy:');
if (hooksByEvent) {
    const actual = wiring(hooksByEvent, PLUGIN_PREFIX);
    assert('same events in the same order', Object.keys(actual), Object.keys(EXPECTED_WIRING));
    for (const event of Object.keys(EXPECTED_WIRING)) {
        assert(`${event}: matchers, scripts, order and timeouts`, actual[event], EXPECTED_WIRING[event]);
    }
    // Seconds, not milliseconds: a value read as ms would hold a hung gate for hours.
    const timeouts = Object.values(actual).flat().flatMap(b => b.hooks.map(h => h[2]));
    assert('every timeout is a whole number of seconds, 1 to 300', timeouts.every(t => Number.isInteger(t) && t >= 1 && t <= 300), true);

    // A timed-out PreToolUse hook does not block the call unless the hook sets
    // onFailure to "block" (code.claude.com/docs/en/hooks). The two gates that can
    // run long must set it, or a slow run lets an unreviewed commit through.
    const bashGates = (actual.PreToolUse || []).filter(b => b.matcher === 'Bash').flatMap(b => b.hooks);
    const gate = name => bashGates.find(h => h[1] === name) || [];
    for (const name of FAIL_CLOSED_GATES) {
        assert(`${name} fails closed on a timeout or crash`, gate(name)[3], 'block');
    }
    // The review gate waits for the hygiene hook's coverage.xml. Its hook timeout
    // must outlast that wait with room to finish, or the wait is cut off first.
    const covWaitSeconds = COV_WAIT_DEFAULT_MS / 1000;
    assert('the coverage wait default is a whole number of seconds', Number.isInteger(covWaitSeconds) && covWaitSeconds > 0, true);
    assert(`pre-commit-review.js timeout outlasts the ${covWaitSeconds} s coverage wait by ${COV_WAIT_MARGIN_SECONDS} s`,
        gate('pre-commit-review.js')[2] >= covWaitSeconds + COV_WAIT_MARGIN_SECONDS, true);
    // The hygiene hook runs its checks in sequence under one total deadline. It
    // must block by itself before the hook timeout does. The hook reads stdin
    // when required, so the constant is read from its source.
    const hygiene = fs.readFileSync(path.join(ROOT, 'src', 'hooks', 'pre-commit-hygiene.js'), 'utf-8');
    const deadline = /^const HOOK_DEADLINE_MS = (\d+) \* 1000;$/m.exec(hygiene);
    assert(`pre-commit-hygiene.js timeout outlasts its total deadline by ${HYGIENE_MARGIN_SECONDS} s`,
        deadline !== null && gate('pre-commit-hygiene.js')[2] >= Number(deadline[1]) + HYGIENE_MARGIN_SECONDS, true);
} else {
    assert('wiring comparable (hooks.json parsed)', false, true);
}

console.log('\nThe retired installer is gone; its wiring is kept for uninstall.sh:');
for (const rel of ['src/merge-hooks.js', 'src/merge-claude-md.js', 'src/test-merge-hooks.js',
    'src/test-merge-claude-md.js', '.claude/hooks-config.json']) {
    assert(`${rel} is gone`, fs.existsSync(path.join(ROOT, rel)), false);
}
const shellScripts = dir => listDir(path.join(ROOT, dir))
    .filter(e => e.isFile() && e.name.endsWith('.sh')).map(e => e.name).sort();
assert('the only shell script at the root is uninstall.sh', shellScripts('.'), ['uninstall.sh']);
// No installer logic left in src/: a shell script there is a test, never a tool.
assert('the only shell scripts in src/ are test-*.sh files',
    shellScripts('src').filter(n => !n.startsWith('test-')), []);
// The docs name the live wiring, hooks/hooks.json; the old file is mentioned
// only at its legacy/ path.
for (const doc of ['README.md', 'docs/reference.md', 'CLAUDE.md']) {
    let text = '';
    try {
        text = fs.readFileSync(path.join(ROOT, doc), 'utf-8');
    } catch (e) { /* text stays empty; the assertion below still runs */ }
    const stale = text.split('\n').map((line, i) => [i + 1, line])
        .filter(([, line]) => line.replace(/legacy\/hooks-config\.json/g, '').includes('hooks-config.json'))
        .map(([n]) => `${doc}:${n}`);
    assert(`${doc} names hooks-config.json only as legacy/hooks-config.json`, stale, []);
}
// The reference's Update section gives both steps, in order, then the restart. The
// text is normalised to LF first, so a CRLF checkout (Git for Windows) reads
// the same; the CRLF copy below proves it on any platform.
function updateChecks(readme) {
    const update = (/^### Update\n([\s\S]*?)^### /m.exec(readme.replace(/\r\n/g, '\n')) || [])[1] || '';
    const out = {};
    for (const [form, market, plugin] of [
        ['slash', '/plugin marketplace update sdlc-claude-skills', '/plugin update sdlc@sdlc-claude-skills'],
        ['shell', 'claude plugin marketplace update sdlc-claude-skills', 'claude plugin update sdlc@sdlc-claude-skills'],
    ]) {
        const m = update.indexOf(market);
        const p = update.indexOf(plugin);
        out[`Update (${form}): marketplace update, then plugin update`] = m >= 0 && p > m;
    }
    out['Update: says to restart Claude Code'] = /restart Claude Code/i.test(update);
    return out;
}
{
    let readme = '';
    try {
        readme = fs.readFileSync(path.join(ROOT, 'docs/reference.md'), 'utf-8');
    } catch (e) { /* readme stays empty; the assertions below report it */ }
    const lfChecks = updateChecks(readme);
    for (const [name, ok] of Object.entries(lfChecks)) assert(name, ok, true);
    const crlfReadme = readme.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    assert('Update checks read a CRLF reference the same', updateChecks(crlfReadme), lfChecks);
}
// Text files are stored and checked out with LF on every platform, so a
// Windows checkout does not carry \r into the instructions or the docs.
{
    let attrs = '';
    try {
        attrs = fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf-8');
    } catch (e) { /* attrs stays empty; the assertion below reports it */ }
    const rules = attrs.replace(/\r\n/g, '\n').split('\n')
        .map(l => l.trim()).filter(l => l && !l.startsWith('#'))
        .map(l => l.split(/\s+/));
    const lfFor = pattern => rules.some(([p, ...a]) => p === pattern && a.includes('eol=lf'));
    const all = rules.some(([p, ...a]) => p === '*' && a.includes('text=auto') && a.includes('eol=lf'));
    const missing = ['*.md', '*.js', '*.sh', '*.json', '*.py'].filter(p => !lfFor(p));
    assert('.gitattributes sets eol=lf (* text=auto eol=lf, or each of *.md *.js *.sh *.json *.py)',
        all || missing.length === 0, true);
}
const legacy = readJson('legacy/hooks-config.json', LEGACY_HOOKS);
// Every script the legacy wiring names is one the plugin wires too, so the
// session-start legacy check and uninstall.sh look for the right names.
const LEGACY_COMMAND = /^node "\$HOME\/\.claude\/hooks\/([A-Za-z0-9._-]+\.js)"$/;
const legacyScripts = Object.values(legacy || {})
    .flatMap(blocks => blocks.flatMap(b => b.hooks.map(h => (LEGACY_COMMAND.exec(h.command) || [])[1] || h.command)));
const pluginScripts = Object.values(EXPECTED_WIRING).flatMap(blocks => blocks.flatMap(b => b.hooks.map(h => h[1])));
assert('the legacy wiring names scripts', legacyScripts.length > 0, true);
assert('the plugin wires every legacy script', legacyScripts.filter(s => !pluginScripts.includes(s)), []);

// The `name:` value from a markdown file's leading frontmatter block, or null
// when the file has no frontmatter or the block has no name.
function frontmatterName(file) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf-8');
    } catch (e) {
        return null;
    }
    const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
    if (!block) return null;
    const m = /^name:[ \t]*(.+?)[ \t]*$/m.exec(block[1]);
    return m ? m[1].replace(/^["']|["']$/g, '') : null;
}

// A directory's entries. A missing directory is empty; any other read error
// comes back as one sentinel entry naming the error, so the assertion that
// reads it fails visibly instead of seeing an empty directory.
function listDir(dir) {
    try {
        return fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
        if (e.code === 'ENOENT') return [];
        return [{ name: `UNREADABLE (${e.code})`, isDirectory: () => false, isFile: () => false }];
    }
}

// Every file under dir, recursively, as paths relative to ROOT.
function walk(dir) {
    const out = [];
    for (const entry of listDir(dir)) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else out.push(path.relative(ROOT, full));
    }
    return out;
}

const SKILLS_DIR = path.join(ROOT, 'skills');
const AGENTS_DIR = path.join(ROOT, 'agents');

console.log('\nsrc/hooks/ holds only wired hooks:');
// Helpers that are not hooks: CLIs the commands call, and a shared logger.
const NOT_HOOKS = ['auto-handoff-cli.js', 'branch-review-cli.js', 'record-verification.js', 'review-config-cli.js', 'review-snapshot-cli.js', 'steps-cli.js', 'timing-log.js', 'verify-preflight-cli.js'];
const wiredScripts = Object.values(hooksByEvent || {}).flat().flatMap(b => b.hooks.map(h => (PLUGIN_COMMAND.exec(h.command) || [])[1]));
const hookFiles = listDir(path.join(ROOT, 'src', 'hooks'))
    .filter(e => e.isFile() && e.name.endsWith('.js') && !e.name.startsWith('test-') && !NOT_HOOKS.includes(e.name))
    .map(e => e.name).sort();
assert('every hook script in src/hooks/ is wired in hooks.json',
    hookFiles.filter(f => !wiredScripts.includes(f)), []);

console.log('\nSkills at the plugin layout paths:');
const skillDirs = listDir(SKILLS_DIR).filter(e => e.isDirectory()).map(e => e.name).sort();
assert('skills/ holds the six shipped skills', skillDirs,
    ['branch-review-run', 'code-review-implementer', 'code-review-pre-commit', 'english-prose', 'plan-spec', 'sonar-triage']);
for (const dir of skillDirs) {
    assert(`skills/${dir}/SKILL.md name matches its directory`,
        frontmatterName(path.join(SKILLS_DIR, dir, 'SKILL.md')), dir);
    // Claude Code reads user-invocable and argument-hint; the underscore keys are ignored.
    const head = fs.readFileSync(path.join(SKILLS_DIR, dir, 'SKILL.md'), 'utf8').split(/^---\s*$/m)[1] || '';
    assert(`skills/${dir}/SKILL.md frontmatter has no unrecognised user_invocable or arg_spec key`,
        /^(user_invocable|arg_spec):/m.test(head), false);
    assert(`skills/${dir}/SKILL.md frontmatter has an argument-hint`, /^argument-hint:/m.test(head), true);
}

console.log('\nAgents at the plugin layout paths:');
const agentFiles = listDir(AGENTS_DIR)
    .filter(e => e.isFile() && e.name.endsWith('.md')).map(e => e.name).sort();
assert('agents/ holds the implementer, the two review agents, the sonar reader and the verifier', agentFiles,
    ['code-reviewer-deep.md', 'code-reviewer.md', 'implementer.md', 'sonar-reader.md', 'verifier.md']);
for (const file of agentFiles) {
    const name = frontmatterName(path.join(AGENTS_DIR, file));
    assert(`agents/${file} has a name`, typeof name === 'string' && name.length > 0, true);
}

console.log('\n/sdlc:log reads the log through the CLI:');
{
    let command = '';
    try {
        command = fs.readFileSync(path.join(ROOT, 'commands', 'log.md'), 'utf8');
    } catch (e) { /* command stays empty; the assertion below reports it */ }
    assert('commands/log.md has a description and runs the CLI\'s show',
        [/^description: \S/m.test(command), command.includes('src/hooks/auto-handoff-cli.js show')], [true, true]);
}

console.log('\nNothing left at the old paths:');
// Only a missing directory reads as empty; any other read error (here
// ENOTDIR, from a regular file) must surface, or an unreadable old path
// would pass the emptiness checks below.
assert('listDir of a missing path is empty',
    listDir(path.join(ROOT, 'no-such-dir-for-test-plugin-layout')), []);
assert('listDir does not report an unreadable path as empty',
    walk(PLUGIN_JSON).length > 0, true);
assert('nothing remains under .claude/skills/', walk(path.join(ROOT, '.claude', 'skills')), []);
assert('nothing remains under .claude/agents/', walk(path.join(ROOT, '.claude', 'agents')), []);
// A concrete path, not the `.claude/skills/*` glob that check_citations.py and
// its shapes fixture quote as an example of a non-citation. Bytecode caches
// are gitignored build output, not text anyone reads.
const OLD_SKILL_PATH = /\.claude\/skills\/[A-Za-z0-9_.-]/;
const staleRefs = walk(SKILLS_DIR).filter(rel => {
    if (rel.split(path.sep).includes('__pycache__')) return false;
    try {
        return OLD_SKILL_PATH.test(fs.readFileSync(path.join(ROOT, rel), 'utf-8'));
    } catch (e) {
        return true;
    }
});
assert('no text under skills/ names a .claude/skills/ path', staleRefs, []);

// The string literals in JavaScript source, as { line, value } with simple
// escapes decoded. Comments and regex literals are skipped; a template's
// ${...} code is lexed in turn, so a literal inside it is found too. `ok` is
// false when the source ends inside a literal or comment, which means the
// lexer misread the file and its result cannot be trusted.
function jsStringLiterals(src) {
    const out = [];
    let i = 0;
    let line = 1;
    let prev = '';  // last significant code character, for regex detection
    const decode = s => s.replace(/\\(.)/g, (m, c) =>
        ({ n: '\n', t: '\t', r: '\r' }[c] !== undefined ? { n: '\n', t: '\t', r: '\r' }[c] : c));
    const REGEX_AFTER = '(,=:[!&|?{};+-*%<>~^';

    // Lex code until an unmatched `}` (inside a template) or the end.
    function code(inTemplate) {
        let depth = 0;
        while (i < src.length) {
            const c = src[i];
            const n = src[i + 1];
            if (c === '\n') { line++; i++; continue; }
            if (/\s/.test(c)) { i++; continue; }
            if (c === '/' && n === '/') {
                while (i < src.length && src[i] !== '\n') i++;
                continue;
            }
            if (c === '/' && n === '*') {
                const end = src.indexOf('*/', i + 2);
                if (end === -1) return false;
                line += (src.slice(i, end).match(/\n/g) || []).length;
                i = end + 2;
                continue;
            }
            if (c === '\'' || c === '"') {
                const start = line;
                let j = i + 1;
                while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
                if (src[j] !== c) return false;
                out.push({ line: start, value: decode(src.slice(i + 1, j)) });
                i = j + 1;
                prev = c;
                continue;
            }
            if (c === '`') {
                if (!template()) return false;
                prev = '`';
                continue;
            }
            if (c === '/' && (prev === '' || REGEX_AFTER.includes(prev) ||
                /\b(return|typeof|case)$/.test(src.slice(Math.max(0, i - 12), i).trimEnd()))) {
                let j = i + 1;
                let inClass = false;
                while (j < src.length && src[j] !== '\n') {
                    if (src[j] === '\\') { j += 2; continue; }
                    if (src[j] === '[') inClass = true;
                    else if (src[j] === ']') inClass = false;
                    else if (src[j] === '/' && !inClass) break;
                    j++;
                }
                if (src[j] !== '/') return false;
                i = j + 1;
                prev = 'r';
                continue;
            }
            if (inTemplate && c === '{') depth++;
            if (inTemplate && c === '}') {
                if (depth === 0) { i++; return true; }
                depth--;
            }
            prev = c;
            i++;
        }
        return !inTemplate;
    }

    // Lex a template literal starting at its backtick.
    function template() {
        const start = line;
        let value = '';
        i++;
        while (i < src.length) {
            const c = src[i];
            if (c === '\\') { value += src.slice(i, i + 2); i += 2; continue; }
            if (c === '`') { i++; out.push({ line: start, value: decode(value) }); return true; }
            if (c === '$' && src[i + 1] === '{') {
                i += 2;
                if (!code(true)) return false;
                value += '${}';
                continue;
            }
            if (c === '\n') line++;
            value += c;
            i++;
        }
        return false;
    }

    const ok = code(false);
    return { ok, literals: out };
}

console.log('\nThe literal scanner itself:');
{
    const sample = [
        "// a comment's quote: '/feature'",
        "const re = /['\"]/g; const half = a / 2; const b = c / d;",
        "/* block 'x' */ const s = 'one' + \"two\\n\" + `t ${f('inner')} end`;",
    ].join('\n');
    const r = jsStringLiterals(sample);
    assert('scanner lexes the sample to the end', r.ok, true);
    assert('scanner finds literals, not comments or regexes',
        r.literals.map(l => l.value), ['one', 'two\n', 'inner', 't ${} end']);
    assert('scanner reports an unterminated literal', jsStringLiterals("x = 'open").ok, false);
}

console.log('\nOne owner for the plugin name:');
let names = null;
try {
    names = require('./hooks/lib/plugin-names.js');
    assert('src/hooks/lib/plugin-names.js loads', true, true);
} catch (e) {
    assert('src/hooks/lib/plugin-names.js loads', e.message, 'module present');
}
assert('PLUGIN matches plugin.json', names && names.PLUGIN, plugin && plugin.name);
assert('cmd() builds a namespaced slash command', names && names.cmd('feature-new'), '/sdlc:feature-new');
assert('agent() builds a namespaced agent name', names && names.agent('code-reviewer'), 'sdlc:code-reviewer');
assert('skill() builds a namespaced skill name', names && names.skill && names.skill('code-review-implementer'),
    'sdlc:code-review-implementer');

// Hook source: every non-test script, and the libraries it loads.
const HOOKS_DIR = path.join(ROOT, 'src', 'hooks');
const hookSources = [
    ...listDir(HOOKS_DIR).filter(e => e.isFile() && e.name.endsWith('.js') && !e.name.startsWith('test-'))
        .map(e => path.join('src', 'hooks', e.name)),
    ...listDir(path.join(HOOKS_DIR, 'lib')).filter(e => e.isFile() && e.name.endsWith('.js'))
        .map(e => path.join('src', 'hooks', 'lib', e.name)),
].sort();
const hookLiterals = {};
for (const rel of hookSources) {
    const r = jsStringLiterals(fs.readFileSync(path.join(ROOT, rel), 'utf-8'));
    assert(`scanner lexes ${rel} to the end`, r.ok, true);
    hookLiterals[rel] = r.literals;
}
assert('scanner sees the review block message',
    (hookLiterals[path.join('src', 'hooks', 'pre-commit-review.js')] || [])
        .some(l => l.value.includes('PRE_COMMIT_REVIEW')), true);

const spellsPlugin = hookSources
    .filter(rel => rel !== path.join('src', 'hooks', 'lib', 'plugin-names.js'))
    .flatMap(rel => hookLiterals[rel].filter(l => l.value.includes('sdlc:')).map(l => `${rel}:${l.line}`));
assert('no hook literal outside plugin-names.js spells sdlc:', spellsPlugin, []);

console.log('\nEvery name Claude is told to invoke is namespaced:');
// A slash command or skill named bare: `/feature-new`, but not
// `/sdlc:feature-new` or a path such as `skills/plan-spec/`.
const BARE_INVOCATION = /(^|[^:a-z])\/(feature|feature-new|code-review-pre-commit|code-review-implementer|commit-prep|review-timing|plan-spec|verify|branch-review)\b/m;
const SUBAGENT_VALUE = /subagent_type:\s*"([^"]+)"/g;
const SKILL_VALUE = /skill:\s*"([^"]+)"/g;
const BUILT_IN_AGENTS = ['general-purpose'];
// Fixtures quote bare names as input data, tests assert on hook output, and
// check_citations.py names one as an example of a non-citation.
const ALLOWLISTED_PREFIXES = ['skills/plan-spec/fixtures/', 'src/hooks/test-'];
const ALLOWLISTED_LINES = [['skills/plan-spec/check_citations.py', 'slash commands (`/feature-new`)']];

assert('BARE_INVOCATION catches a bare command', BARE_INVOCATION.test('run `/feature-new x`'), true);
assert('BARE_INVOCATION catches a bare /verify', BARE_INVOCATION.test('run `/verify`'), true);
assert('BARE_INVOCATION passes a namespaced command', BARE_INVOCATION.test('run `/sdlc:feature-new x`'), false);
assert('BARE_INVOCATION passes a path', BARE_INVOCATION.test('see skills/plan-spec/SKILL.md'), false);

const invocable = new Set([
    ...listDir(AGENTS_DIR).filter(e => e.isFile() && e.name.endsWith('.md')).map(e => e.name.slice(0, -3)),
    ...listDir(SKILLS_DIR).filter(e => e.isDirectory()).map(e => e.name),
    ...listDir(path.join(ROOT, 'commands')).filter(e => e.isFile() && e.name.endsWith('.md'))
        .map(e => e.name.slice(0, -3)),
]);
const PLUGIN_NAME = (plugin && plugin.name) || 'sdlc';
function dispatchOk(value) {
    if (BUILT_IN_AGENTS.includes(value)) return true;
    const prefix = PLUGIN_NAME + ':';
    return value.startsWith(prefix) && invocable.has(value.slice(prefix.length));
}
const allowlisted = (rel, text) => ALLOWLISTED_PREFIXES.some(p => rel.startsWith(p)) ||
    ALLOWLISTED_LINES.some(([file, needle]) => rel === file && text.includes(needle));

const bareHits = [];
const badDispatch = [];
// One unit of scanned text: a hook literal, or a whole markdown/script file.
function scanText(rel, firstLine, text) {
    text.split('\n').forEach((lineText, k) => {
        if (BARE_INVOCATION.test(lineText) && !allowlisted(rel, lineText)) {
            bareHits.push(`${rel}:${firstLine + k}: ${lineText.trim().slice(0, 100)}`);
        }
    });
    for (const re of [SUBAGENT_VALUE, SKILL_VALUE]) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
            const at = firstLine + (text.slice(0, m.index).match(/\n/g) || []).length;
            if (!dispatchOk(m[1]) && !allowlisted(rel, m[0])) badDispatch.push(`${rel}:${at}: ${m[0]}`);
        }
    }
}
for (const rel of hookSources) {
    for (const l of hookLiterals[rel]) scanText(rel, l.line, l.value);
}
const SNIPPETS = listDir(path.join(ROOT, 'instructions'))
    .filter(e => e.isFile() && e.name.endsWith('.md')).map(e => path.join('instructions', e.name));
assert('the snippets are found', SNIPPETS.length > 0, true);
const textFiles = [
    ...walk(SKILLS_DIR), ...walk(path.join(ROOT, 'commands')), ...walk(AGENTS_DIR), ...SNIPPETS,
].filter(rel => !rel.split(path.sep).includes('__pycache__')).sort();
for (const rel of textFiles) {
    scanText(rel.split(path.sep).join('/'), 1, fs.readFileSync(path.join(ROOT, rel), 'utf-8'));
}
assert('no bare slash command or skill name outside the allowlist', bareHits, []);

console.log('\nNothing the plugin runs assumes the toolchain lives in ~/.claude/:');
// The toolchain ships in the plugin, wherever Claude Code put it. User data
// (the timing log, tdd-mandate.json, review-policy.json, hygiene-repos.json)
// stays in ~/.claude/ and is not matched: only hooks/ and tools/ are.
const TOOLCHAIN_HOME = /(\$HOME|~)\/\.claude\/(hooks|tools)\b/;
assert('TOOLCHAIN_HOME catches a deployed hook path',
    TOOLCHAIN_HOME.test('node "$HOME/.claude/hooks/timing-log.js"'), true);
assert('TOOLCHAIN_HOME catches a deployed tool path',
    TOOLCHAIN_HOME.test('`~/.claude/tools/analyze-review-timing.py`'), true);
assert('TOOLCHAIN_HOME passes user data in ~/.claude/',
    TOOLCHAIN_HOME.test('`~/.claude/code-review-timing.jsonl` and ~/.claude/tdd-mandate.json'), false);
const toolchainHits = [];
for (const rel of [...textFiles, ...hookSources]) {
    fs.readFileSync(path.join(ROOT, rel), 'utf-8').split('\n').forEach((lineText, k) => {
        if (TOOLCHAIN_HOME.test(lineText)) {
            toolchainHits.push(`${rel.split(path.sep).join('/')}:${k + 1}: ${lineText.trim().slice(0, 100)}`);
        }
    });
}
assert('no ~/.claude/hooks or ~/.claude/tools path under skills, commands, agents, instructions or hooks',
    toolchainHits, []);
assert('every subagent_type and skill value is namespaced or built in', badDispatch, []);

console.log('\nThe instruction sections ship in instructions/:');
assert('instructions/ holds the four snippets',
    SNIPPETS.map(rel => path.basename(rel)).sort(),
    ['claude-md-snippet.md', 'feature-workflow-snippet.md', 'hygiene-snippet.md', 'tdd-mandate-snippet.md']);
assert('no snippet remains under .claude/',
    listDir(path.join(ROOT, '.claude')).filter(e => e.name.endsWith('snippet.md')).map(e => e.name), []);

console.log('\nGap-patching writes no marker:');
// The gap-patcher's tests land in the working tree, not the index, so a marker
// written by it hashes an index without them and approves a commit that leaves
// them out. The hook re-measures once they are staged; nothing else approves.
const PRE_COMMIT_SKILL = fs.readFileSync(
    path.join(SKILLS_DIR, 'code-review-pre-commit', 'SKILL.md'), 'utf-8');
// The tags on lines of their own: the skill also names the section in prose.
const gapMode = (PRE_COMMIT_SKILL.match(/^<gap-patching-mode>$([\s\S]*?)^<\/gap-patching-mode>$/m) || [])[1] || '';
assert('the skill has a gap-patching-mode section', gapMode.length > 0, true);
assert('the gap-patching prompt never runs a marker command',
    /run[^\n]*marker command/i.test(gapMode), false);
assert('the gap-patching prompt forbids writing the marker',
    /Do NOT[^\n]*write the review marker/.test(gapMode), true);
assert('the gap-patching mode has the new tests staged before the retry',
    gapMode.includes('git add'), true);
// Every "write the marker" instruction keys on a report ending TDD_GATE: PASS.
// The gap-patcher's report is not a review, so it must not end that way.
assert('the gap-patcher\'s report ends in its own trailer',
    /GAP_PATCH: PASS/.test(gapMode) && /GAP_PATCH: FAIL/.test(gapMode), true);
assert('the gap-patching mode never prints the review trailer',
    /TDD_GATE: (PASS|FAIL)/.test(gapMode), false);
// A test written to a gitignored path counts toward coverage but cannot be
// staged plainly, and inside an ignored directory the hook cannot see it.
assert('the gap-patcher checks every test it writes with git check-ignore',
    /git check-ignore/.test(gapMode), true);
const CLAUDE_MD_SNIPPET = fs.readFileSync(path.join(ROOT, 'instructions', 'claude-md-snippet.md'), 'utf-8');
const gapBullet = (CLAUDE_MD_SNIPPET.match(/- \*\*Gap-patching\*\*[\s\S]*?(?=\n- \*\*)/) || [''])[0];
assert('the instructions snippet has a gap-patching bullet', gapBullet.length > 0, true);
assert('the snippet\'s gap-patching bullet hands over no marker command',
    /marker command|printf/.test(gapBullet), false);
assert('the instructions snippet tells the two trailers apart',
    gapBullet.includes('GAP_PATCH:'), true);

console.log('\nA declared refactor reaches the reviewer:');
assert('the skill passes the declared-refactor line on verbatim and tells the reviewer to run the refs',
    /This commit declares a refactor[\s\S]{0,300}verbatim|verbatim[\s\S]{0,300}This commit declares a refactor/.test(PRE_COMMIT_SKILL) &&
    /TDD_GATE: FAIL` if any/.test(PRE_COMMIT_SKILL), true);

console.log('\nThe deep reviewer reaches the base criteria from any repository:');
// An agent gets no plugin base directory, and its cwd is the repository under
// review, so a repo-relative `agents/code-reviewer.md` resolves only inside this
// one. The skill hands over the absolute path; the agent fails closed without it.
const DEEP_AGENT = fs.readFileSync(path.join(AGENTS_DIR, 'code-reviewer-deep.md'), 'utf-8');
const modeSelection = (PRE_COMMIT_SKILL.match(/<mode-selection>([\s\S]*?)<\/mode-selection>/) || [])[1] || '';
assert('the skill passes the absolute path of code-reviewer.md to the deep reviewer',
    /absolute path[^.]*code-reviewer\.md/.test(modeSelection.replace(/\s+/g, ' ')), true);
assert('the deep reviewer reads the path it was handed',
    /absolute path/.test(DEEP_AGENT), true);
assert('the deep reviewer fails closed when the base criteria cannot be read',
    /cannot be read[\s\S]{0,300}TDD_GATE: FAIL/.test(DEEP_AGENT), true);

console.log('\nA plan run holds its marker and its verify result to the same rules:');
const flat = rel => fs.readFileSync(path.join(ROOT, rel), 'utf-8').replace(/\s+/g, ' ');
const REFERENCE = 'skills/plan-spec/reference.md';
// name, file, what its text must match
const RUN_RULES = [
    ['the plan run compares the staged hash before the marker', 'skills/plan-spec/SKILL.md',
        /On PASS:\*\* first run [^.]*review-snapshot-cli\.js[\s\S]{0,400}REVIEWED_STAGED[\s\S]{0,300}do not write the marker/],
    ['the plan reviewer prompt gives the snapshot CLI path', REFERENCE, /### 21\.2 The reviewer.*SNAPSHOT CLI: <absolute path of review-snapshot-cli\.js.*### 21\.3/],
    ['the plan reviewer runs a full suite through suite-stamp', REFERENCE,
        /### 21\.2 The reviewer.*only as `node <suite-stamp> run --cmd-file <file>`.*### 21\.3/],
    ...[['implementer prompt', REFERENCE, /### 21\.1 .*NOT_RUN.*### 21\.2/], ['plan reviewer', REFERENCE, /### 21\.2 The reviewer.*NOT_RUN.*### 21\.3/],
        ['orchestrator', 'skills/plan-spec/SKILL.md', /NOT_RUN/], ['implementer', 'agents/implementer.md', /NOT_RUN/],
        ['verifier', 'agents/verifier.md', /NOT_RUN/], ['verify command', 'commands/verify.md', /NOT_RUN/]].map(([who, rel, around]) =>
        [`the ${who} reads a not-run exit as not run`, rel, new RegExp(around.source.replace('NOT_RUN',
            'Exit 2 (from `run` )?with a `suite-stamp:` line that says the suite was not run'))]),
    ...[['implementer', 'agents/implementer.md'], ['verifier', 'agents/verifier.md'], ['plan reviewer', REFERENCE]].map(([who, rel]) =>
        [`the ${who} wait marker starts its own line`, rel, /`; printf '\\nsuite-rc=%s\\n' "\$\?"`/]),
    ['the implementer reports a suite still running after its waits', 'agents/implementer.md', /still running after 6[^.]*did not finish/],
    ['the plan reviewer reports a suite still running after its waits', REFERENCE, /### 21\.2 The reviewer.*still running after 6[^.]*did not finish.*### 21\.3/],
    ['the plan reviewer budget leaves out the lock wait and the suite', REFERENCE,
        /### 21\.2 The reviewer.*[Ww]aiting for the suite lock and running the full suite count toward neither your minutes nor your probe commands.*### 21\.3/],
    ['the fix export marks new files and checks the list', REFERENCE,
        /git add -N[^#]*git diff --binary --name-only[^#]*FILES[^#]*git diff --binary`[^#]*git apply --cached/],
    ['the verifier reports a suite still running after its waits', 'agents/verifier.md',
        /still running after 6[^.]*did not finish[^#]*may still be running and holding the host lock[^#]*`VERIFY_GATE: FAIL`/],
    ['the implementer prompt names the exception to waiting', REFERENCE,
        /### 21\.1 .*still running after 6[^.]*did not finish[^#]*may still be running and holding the host lock.*### 21\.2/],
    ['the reference names the handoff exemption of the guard', 'docs/reference.md', /`run\/reports\/\*\.md` and handoff `\.md` files in `tmp\/`/],
    ['the reviewer prompt gets the suite paths too', REFERENCE, /in every implementer and reviewer prompt/],
    ['the plan run applies the staged diff with --binary', 'skills/plan-spec/SKILL.md', /git diff --cached --binary`[^.]*`git apply --index`/],
    ['the overlap recipe applies the staged diff with --binary', REFERENCE, /git diff --cached --binary`[^.]*`git apply --index`/],
    ['the verifier budget leaves out the lock wait and the suite', 'agents/verifier.md',
        /time spent waiting for the suite lock and running the full suite does not count/i],
    ['the verifier fails a suite that did not run', 'agents/verifier.md', /the suite was not run[^.]*did not run[^.]*`VERIFY_GATE: FAIL`/],
    ['verify fails a suite that did not run', 'commands/verify.md', /the suite was not run[^.]*did not run[^.]*`VERIFY_GATE: FAIL`/],
    ['the implementer does not end its turn on a running suite', 'agents/implementer.md',
        /Do not end your turn while it runs.*grep -q '\^suite-rc=' <output file>/],
    ['the verifier does not end its turn on a running suite', 'agents/verifier.md',
        /Do not end your turn while it runs.*grep -q '\^suite-rc=' <output file>/],
    ['the always-on snippet compares the staged hash before the marker', 'instructions/claude-md-snippet.md',
        /\*\*PASS\*\*, first run [^.]*review-snapshot-cli\.js` \(path in the block message\)[^.]*`staged` hash with the report's `REVIEWED_STAGED` line\. If they differ, the report has no such line, or the command fails, do not write the marker: show [^.]*both values and rerun the review\./],
    ['the plan marker rule compares the staged hash first', REFERENCE,
        /Use the marker command the hook's block message prints[^#]*only after the staged-hash compare of SKILL\.md section 2, step 5/],
    ['the implementer names the one exception to waiting', 'agents/implementer.md',
        /did not finish[^#]*one exception to "do not end your turn while it runs"[^.]*may still be running and holding the host lock/i],
    ['the plan reviewer names the one exception to waiting', REFERENCE,
        /### 21\.2 The reviewer.*one exception to "do not end your turn while it runs"[^.]*may still be running and holding the host lock.*### 21\.3/i],
    ['a review failed only on an unrun suite counts as a round', 'skills/plan-spec/SKILL.md',
        /dispatch the review again\. The failed review still counts toward `maxRounds`/],
    ['the reference names the suite-lock limits as an overlap case', 'docs/reference.md',
        /Runs that do not share the lock can overlap \([^)]*limits in `src\/hooks\/lib\/suite-lock\.js`/],
];
for (const [name, rel, needle] of RUN_RULES) assert(name, needle.test(flat(rel)), true);

console.log('\nThe reviewers carry a maxTurns safety net:');
// Evidence (Sep-Oct runs): code-reviewer max 57 turns, deep max 39. The caps cut runaways only.
const REVIEWER_TURN_CAPS = { 'code-reviewer.md': 75, 'code-reviewer-deep.md': 60 };
for (const [file, cap] of Object.entries(REVIEWER_TURN_CAPS)) {
    const text = fs.readFileSync(path.join(AGENTS_DIR, file), 'utf-8');
    const front = (text.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
    const m = front.match(/^maxTurns:\s*(\d+)\s*$/m);
    assert(file + ' frontmatter has maxTurns: ' + cap, m ? Number(m[1]) : null, cap);
}

console.log(`\n===================`);
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
