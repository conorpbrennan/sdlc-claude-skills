// Resolves which model reviews which round, and the plan-review and
// orchestrator settings, from layered config.
//
// Layers, least to most specific: built-in defaults, the user file
// (~/.claude/sdlc-review.json), the repo file (<repo>/.claude/sdlc-review.json),
// path rules, then a one-off override from the caller. The `rules` arrays of
// both files apply. Among matching rules the strongest model wins
// (opus > sonnet > haiku), whatever layer the rule came from; a rule still
// overrides the layer value when it is weaker, which is how a docs repo gets a
// Sonnet round 2.
//
// Only the model is configurable. The agent per round is fixed: round 1 is
// code-reviewer, later rounds are code-reviewer-deep.
//
// Never throws on bad config: an unreadable or invalid file is ignored, an
// invalid value falls back to the next layer, and each records a warning.
'use strict';

const fs = require('fs');
const path = require('path');
const { matchesAnyGlob } = require('./diff-classifier.js');
const { isSafeExclude } = require('./git-read');

const CONFIG_NAME = 'sdlc-review.json';
const USER_CONFIG_ENV = 'SDLC_REVIEW_CONFIG_USER';
const MODELS = ['haiku', 'sonnet', 'opus'];   // weakest to strongest
const AGENT_ROUND_1 = 'code-reviewer';
const AGENT_LATER_ROUNDS = 'code-reviewer-deep';

const FABLE_ACCESS_KEY = 'fableAccess';
// auto: check Fable reachability per session; on and off force the verdict.
const FABLE_MODES = Object.freeze({ AUTO: 'auto', ON: 'on', OFF: 'off' });

const CONTEXT_THRESHOLD_KEY = 'contextThreshold';
const CONTEXT_AUTOMATION_KEY = 'contextAutomation';
const DEFER_TESTS_ONLY_KEY = 'deferTestsOnlyReview';
const THRESHOLD_MODES = Object.freeze({ PERCENT: 'percent', TOKENS: 'tokens', OFF: 'off' });
const MIN_THRESHOLD_TOKENS = 10000;
const DEFAULT_CONTEXT_THRESHOLD = '20%';
const PERCENT_THRESHOLD_PATTERN = /^(\d+)%$/;
// Groups: whole part, decimal part, unit.
const TOKEN_THRESHOLD_PATTERN = /^(\d+)(?:\.(\d+))?([km])?$/;
const TOKEN_UNITS = Object.freeze({ k: 1000, m: 1000000 });
const MAX_THRESHOLD_PERCENT = 99;

// The default cap on review rounds: pre-commit, branch and plan review alike.
const DEFAULT_MAX_ROUNDS = 3;

const DEFAULTS = {
    contextThreshold: DEFAULT_CONTEXT_THRESHOLD,
    contextAutomation: true,
    deferTestsOnlyReview: true,
    fableAccess: FABLE_MODES.AUTO,
    round1: 'sonnet',
    round2: 'opus',
    maxRounds: DEFAULT_MAX_ROUNDS,
    planReview: { source: 'opus', consistency: 'sonnet', cap: DEFAULT_MAX_ROUNDS },
    orchestrator: { bashNudge: 8 },
    branchReview: { model: 'opus', maxRounds: DEFAULT_MAX_ROUNDS, maxChangedLines: 8000, maxPassLines: 6000, maxPassFiles: 25, excludePaths: [] },
    sonar: { url: '', projectKey: '', tokenEnv: 'SONAR_TOKEN' },
    verify: { ignorePaths: [] },
    followupFixes: { windowDays: 14, lookbackDays: 90, minSharedFiles: 1, fixPattern: '\\b(fix|fixes|hotfix|bugfix|revert)\\b', hotFilePercent: 30, fixExcludePattern: 'sonar|gitar|review|\\bruff\\b|\\blint\\b|fix round|\\bpr ?#?\\d+\\b' },
};

function isModel(v) { return typeof v === 'string' && MODELS.includes(v); }
function isPosInt(v) { return Number.isInteger(v) && v >= 1; }
function isStringArray(v) { return Array.isArray(v) && v.every(x => typeof x === 'string'); }
// A list of excludePaths: strings that are not empty, do not start with "-" or ":",
// and hold no NUL or newline (isSafeExclude in git-read.js).
function isExcludePathList(v) { return Array.isArray(v) && v.every(isSafeExclude); }
function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function userConfigPath() {
    const override = process.env[USER_CONFIG_ENV];
    if (override) return override;
    const home = process.env.USERPROFILE || process.env.HOME || '';
    return path.join(home, '.claude', CONFIG_NAME);
}

function repoConfigPath(repoRoot) {
    return path.join(repoRoot || '.', '.claude', CONFIG_NAME);
}

// Reads one config file. Returns { name, path, data, warnings }. A missing
// file is normal: data is null with no warning. Unreadable, invalid JSON or a
// non-object top level gives data null and a warning naming the path.
function loadFile(name, file) {
    const out = { name, path: file, data: null, warnings: [] };
    let text;
    try {
        text = fs.readFileSync(file, 'utf-8');
    } catch (e) {
        if (e && e.code !== 'ENOENT') out.warnings.push(`${file}: cannot read (${e.code || e.message}); ignored`);
        return out;
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (e) {
        out.warnings.push(`${file}: invalid JSON (${e.message}); ignored`);
        return out;
    }
    if (!isObject(parsed)) {
        out.warnings.push(`${file}: top level must be a JSON object; ignored`);
        return out;
    }
    out.data = parsed;
    return out;
}

// Most specific first: repo, then user.
function loadLayers(repoRoot) {
    return [
        loadFile('repo config', repoConfigPath(repoRoot)),
        loadFile('user config', userConfigPath()),
    ];
}

function layerWarnings(layers) {
    return layers.reduce((acc, l) => acc.concat(l.warnings), []);
}

// First layer (most specific first) whose `pick(data)` passes `valid`. An
// invalid value records a warning and the search moves on to the next layer.
// Returns { value, source }; source is 'default' when no file supplied one.
function pickFromLayers(layers, pick, valid, label, fallback, warnings) {
    for (const l of layers) {
        if (!l.data) continue;
        const v = pick(l.data);
        if (v === undefined) continue;
        if (valid(v)) return { value: v, source: l.name };
        warnings.push(`${l.path}: ${label} ${JSON.stringify(v)} is not valid; ignored`);
    }
    return { value: fallback, source: 'default' };
}

// Strongest matching rule for `roundKey`, across both files (user rules, then
// repo rules; the first of equally strong rules wins). Returns
// { model, source } or null.
function bestRule(layers, roundKey, stagedPaths, warnings) {
    let best = null;
    for (const l of [...layers].reverse()) {
        if (!l.data || l.data.rules === undefined) continue;
        if (!Array.isArray(l.data.rules)) {
            warnings.push(`${l.path}: rules must be an array; ignored`);
            continue;
        }
        l.data.rules.forEach((rule, i) => {
            if (!isObject(rule) || !Array.isArray(rule.paths) || !rule.paths.every(g => typeof g === 'string')) {
                warnings.push(`${l.path}: rules[${i}] needs a paths array of strings; ignored`);
                return;
            }
            if (rule[roundKey] === undefined) return;
            if (!isModel(rule[roundKey])) {
                warnings.push(`${l.path}: rules[${i}].${roundKey} ${JSON.stringify(rule[roundKey])} is not valid; ignored`);
                return;
            }
            const hit = (stagedPaths || []).find(p => matchesAnyGlob(p, rule.paths));
            if (hit === undefined) return;
            if (best && MODELS.indexOf(rule[roundKey]) <= MODELS.indexOf(best.model)) return;
            const glob = rule.paths.find(g => matchesAnyGlob(hit, [g]));
            best = { model: rule[roundKey], source: `rule ${glob} (${l.name})` };
        });
    }
    return best;
}

// Args:
//   repoRoot: Repository root holding .claude/sdlc-review.json.
//   stagedPaths: Repo-relative staged paths, matched against rule globs.
//   round: 1-based review round.
//   override: Optional { model } from the caller; applies to this round only.
// Returns:
//   { round, agent, model, maxRounds, source, warnings } plus overCap: true
//   when round > maxRounds.
function resolveReview({ repoRoot, stagedPaths, round, override } = {}) {
    const r = Number.isInteger(round) && round >= 1 ? round : 1;
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const roundKey = r === 1 ? 'round1' : 'round2';

    let { value: model, source } = pickFromLayers(
        layers, d => d[roundKey], isModel, roundKey, DEFAULTS[roundKey], warnings);
    const rule = bestRule(layers, roundKey, stagedPaths, warnings);
    if (rule) ({ model, source } = rule);
    if (override && override.model !== undefined) {
        if (isModel(override.model)) {
            model = override.model;
            source = 'override';
        } else {
            warnings.push(`override model ${JSON.stringify(override.model)} is not valid; ignored`);
        }
    }

    const maxRounds = pickFromLayers(
        layers, d => d.maxRounds, isPosInt, 'maxRounds', DEFAULTS.maxRounds, warnings).value;

    const result = {
        round: r,
        agent: r === 1 ? AGENT_ROUND_1 : AGENT_LATER_ROUNDS,
        model,
        maxRounds,
        source,
        warnings,
    };
    if (r > maxRounds) result.overCap = true;
    return result;
}

// Picks `section.key` per key across layers, so a repo file that sets only
// `cap` still takes `source` from the user file.
function resolveSection(repoRoot, section, spec) {
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const out = {};
    for (const key of Object.keys(spec)) {
        out[key] = pickFromLayers(
            layers,
            d => (isObject(d[section]) ? d[section][key] : undefined),
            spec[key],
            `${section}.${key}`,
            Array.isArray(DEFAULTS[section][key]) ? DEFAULTS[section][key].slice() : DEFAULTS[section][key],
            warnings).value;
    }
    out.warnings = warnings;
    return out;
}

// Args:
//   repoRoot: Repository root.
// Returns:
//   { source, consistency, cap, warnings }: models for the plan source review
//   and the consistency review, and the review-round cap.
function resolvePlanReview({ repoRoot } = {}) {
    return resolveSection(repoRoot, 'planReview', { source: isModel, consistency: isModel, cap: isPosInt });
}

// Args:
//   repoRoot: Repository root.
// Returns:
//   { model, maxRounds, maxChangedLines, maxPassLines, maxPassFiles, excludePaths, warnings }: the branch
//   review model, its round cap, the changed-line cap and the most changed
//   lines and files one pass holds when an over-cap review is split, and the
//   pathspec patterns left out of the review and the marker hash. Read from the `branchReview`
//   section only; the top-level `maxRounds` is not consulted.
function resolveBranchReview({ repoRoot } = {}) {
    return resolveSection(repoRoot, 'branchReview', { model: isModel, maxRounds: isPosInt, maxChangedLines: isPosInt, maxPassLines: isPosInt, maxPassFiles: isPosInt, excludePaths: isExcludePathList });
}

// Args:
//   repoRoot: Repository root.
// Returns:
//   { bashNudge, warnings }.
function resolveOrchestrator({ repoRoot } = {}) {
    return resolveSection(repoRoot, 'orchestrator', { bashNudge: isPosInt });
}

const SONAR_TOKEN_ENV_KEY = 'tokenEnv';
function isNonEmptyString(v) { return typeof v === 'string' && v.trim() !== ''; }
function isString(v) { return typeof v === 'string'; }

// Args:
//   repoRoot: Repository root.
// Returns:
//   { url, projectKey, tokenEnv, warnings }: the Sonar server, the project key
//   and the name of the environment variable that holds the token. Never the
//   token itself. url and projectKey are '' when unset.
function resolveSonar({ repoRoot } = {}) {
    const out = resolveSection(repoRoot, 'sonar', { url: isString, projectKey: isString });
    const [repo, user] = loadLayers(repoRoot);
    // tokenEnv picks which secret is sent to the configured URL: a cloned repo must not choose it.
    if (repo.data && isObject(repo.data.sonar) && repo.data.sonar[SONAR_TOKEN_ENV_KEY] !== undefined) {
        out.warnings.push(`${repo.path}: sonar.${SONAR_TOKEN_ENV_KEY} is read from the user file only; ignored`);
    }
    const tokenSpec = { value: DEFAULTS.sonar.tokenEnv };
    const v = user.data && isObject(user.data.sonar) ? user.data.sonar[SONAR_TOKEN_ENV_KEY] : undefined;
    if (v !== undefined) {
        if (isNonEmptyString(v)) tokenSpec.value = v;
        else out.warnings.push(`${user.path}: sonar.${SONAR_TOKEN_ENV_KEY} ${JSON.stringify(v)} is not valid; ignored`);
    }
    return { url: out.url, projectKey: out.projectKey, tokenEnv: tokenSpec.value, warnings: out.warnings };
}

// Args:
//   repoRoot: Repository root.
// Returns:
//   { ignorePaths, warnings }: gitignore-lite patterns for untracked files that
//   /sdlc:verify and the recorder do not count as a dirty tree. An invalid
//   value (not an array of strings) falls back with a warning.
function resolveVerify({ repoRoot } = {}) {
    return resolveSection(repoRoot, 'verify', { ignorePaths: isStringArray });
}

const MAIN_MODEL_KEY = 'mainModel';
// Stored in place of a model name: the owner opted out of the shipped default.
const MAIN_MODEL_OFF = 'off';
const SHIPPED_DEFAULTS = path.join(__dirname, '..', '..', '..', 'defaults', CONFIG_NAME);

// The main-session model. Read from the user file only: settings.json `model`
// is global, so a per-repo value would flip it on every session start in a
// different repo.
//
// Args:
//   repoRoot: Repository root; its file is read only to warn that its
//     mainModel is ignored.
// Returns:
//   { mainModel, effective, source, path, warnings }: mainModel is the model
//   name the user file holds, or null (unset, opted out with "off", or invalid).
//   effective is the model the session-start hook will apply: mainModel, else
//   the plugin's shipped default when the user file has no mainModel key (or no
//   file), else null. source says which: "user", "default", "off" or "none".
//   path is the user file.
function resolveMainModel({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const [repo, user] = layers;
    const warnings = layerWarnings(layers);
    if (repo.data && repo.data[MAIN_MODEL_KEY] !== undefined) {
        warnings.push(`${repo.path}: ${MAIN_MODEL_KEY} is read from the user file only; ignored`);
    }
    let mainModel = null;
    const v = user.data ? user.data[MAIN_MODEL_KEY] : undefined;
    if (v !== undefined && v !== MAIN_MODEL_OFF) {
        if (isModel(v)) mainModel = v;
        else warnings.push(`${user.path}: ${MAIN_MODEL_KEY} ${JSON.stringify(v)} is not valid; ignored`);
    }
    // As the hook: a malformed or unreadable file (data null with a warning) gets
    // no default, and so does an invalid value.
    let effective = mainModel;
    let source = mainModel ? 'user' : (v === MAIN_MODEL_OFF ? 'off' : 'none');
    const noFile = user.data === null && user.warnings.length === 0;
    if (v === undefined && (user.data !== null || noFile)) {
        const shipped = shippedMainModel();
        if (shipped) {
            effective = shipped;
            source = 'default';
        }
    }
    return { mainModel, effective, source, path: user.path, warnings };
}

// Args:
//   v: a candidate fableAccess value.
// Returns: true when v is one of FABLE_MODES.
function isFableMode(v) { return typeof v === 'string' && Object.values(FABLE_MODES).includes(v); }

// Whether Fable dispatches are checked, forced on or forced off. Read from the
// user file only: reachability belongs to the account and machine, and a
// committed repo value would force Fable for every gateway clone. Never throws.
//
// Args:
//   repoRoot: Repository root; its file is read only to warn that its
//     fableAccess is ignored.
// Returns:
//   { mode, source, warnings }: mode is one of FABLE_MODES; source is
//   'user config' or 'default' (unset or invalid gives auto from default).
function resolveFableAccess({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const [repo, user] = layers;
    const warnings = layerWarnings(layers);
    if (repo.data && repo.data[FABLE_ACCESS_KEY] !== undefined) {
        warnings.push(`${repo.path}: ${FABLE_ACCESS_KEY} is read from the user file only; ignored`);
    }
    const v = user.data ? user.data[FABLE_ACCESS_KEY] : undefined;
    if (v !== undefined) {
        if (isFableMode(v)) return { mode: v, source: user.name, warnings };
        warnings.push(`${user.path}: ${FABLE_ACCESS_KEY} ${JSON.stringify(v)} is not valid; ignored`);
    }
    return { mode: DEFAULTS.fableAccess, source: 'default', warnings };
}

// Whether a tests-only commit passes the review gate with no review of its own
// (pre-commit-review.js defers it to the review of the commit that follows). On
// by default; false in the user file turns it off. Read from the user file only:
// it moves a guard, and a cloned repo must not move it, as for the guard areas in
// steps.js. A user file that cannot be used, or a value that is not a boolean,
// turns it off (as resolveMainModel gives no default then): a mistyped false must
// not skip a review. Never throws.
//
// Args:
//   repoRoot: Repository root; its file is read only to warn that its
//     deferTestsOnlyReview is ignored.
// Returns:
//   { enabled, source, warnings }: source is 'default' (no user file, or no key
//   in it) or 'user config' (the file set it, or could not be used).
function resolveDeferTestsOnly({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const [repo, user] = layers;
    const warnings = layerWarnings(layers);
    if (repo.data && repo.data[DEFER_TESTS_ONLY_KEY] !== undefined) {
        warnings.push(`${repo.path}: ${DEFER_TESTS_ONLY_KEY} is read from the user file only; ignored`);
    }
    // loadFile: no data with a warning is an unreadable or malformed file.
    if (user.data === null && user.warnings.length > 0) return { enabled: false, source: user.name, warnings };
    const v = user.data ? user.data[DEFER_TESTS_ONLY_KEY] : undefined;
    if (v !== undefined) {
        if (typeof v === 'boolean') return { enabled: v, source: user.name, warnings };
        warnings.push(`${user.path}: ${DEFER_TESTS_ONLY_KEY} ${JSON.stringify(v)} is not true or false; tests-only commits are reviewed`);
        return { enabled: false, source: user.name, warnings };
    }
    return { enabled: DEFAULTS.deferTestsOnlyReview, source: 'default', warnings };
}

// Returns: the mainModel in the plugin's defaults/sdlc-review.json, or null when
// the file is missing, malformed or holds no valid model.
function shippedMainModel() {
    try {
        const d = JSON.parse(fs.readFileSync(SHIPPED_DEFAULTS, 'utf-8'));
        return isObject(d) && isModel(d[MAIN_MODEL_KEY]) ? d[MAIN_MODEL_KEY] : null;
    } catch (e) {
        return null;
    }
}

// Reads the JSON object at `target`, lets `mutate` change it, and writes it back,
// keeping every key `mutate` leaves alone and the file's mode. Creates the file
// (mode 0600) and its directory when missing. Refuses a symlink, an unreadable
// or malformed file, or a non-object top level, writing nothing. The write is a
// temp file plus rename. This is the one JSON writer for sdlc-review.json files.
//
// Args:
//   target: absolute path of the config file.
//   mutate: function(data) that edits the parsed object in place. Returning
//     false declines the edit: nothing is written and ok is false.
// Returns:
//   { ok, path, error }: error is set only when ok is false.
function updateConfigFile(target, mutate) {
    const tmp = `${target}.tmp.${process.pid}`;
    try {
        let data = {};
        let mode = 0o600;
        try {
            if (fs.lstatSync(target).isSymbolicLink()) return { ok: false, path: target, error: 'is a symlink; edit its target by hand' };
            data = JSON.parse(fs.readFileSync(target, 'utf-8'));
            if (!isObject(data)) return { ok: false, path: target, error: 'top level must be a JSON object' };
            mode = fs.statSync(target).mode & 0o777;
        } catch (e) {
            if (!(e && e.code === 'ENOENT')) return { ok: false, path: target, error: `cannot be read as JSON (${e.code || e.message})` };
            fs.mkdirSync(path.dirname(target), { recursive: true });
        }
        if (mutate(data) === false) return { ok: false, path: target, error: 'mutation declined' };
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode });
        fs.renameSync(tmp, target);
        return { ok: true, path: target };
    } catch (e) {
        try {
            fs.rmSync(tmp, { force: true });
        } catch (e2) { /* nothing to clean */ }
        return { ok: false, path: target, error: `write failed (${e.code || e.message})` };
    }
}

// Sets mainModel in the user file, keeping every other key. Creates the file
// when missing. "off" is stored as the owner's opt-out from the plugin's shipped
// default, so removing the key would bring the default back. Writes through
// updateConfigFile, so it refuses what that refuses.
//
// Args:
//   model: A model name, or MAIN_MODEL_OFF.
// Returns:
//   { ok, path, error }: error is set only when ok is false.
function setMainModel(model) {
    const target = userConfigPath();
    if (model !== MAIN_MODEL_OFF && !isModel(model)) return { ok: false, path: target, error: `${JSON.stringify(model)} is not one of ${MODELS.join(', ')}` };
    return updateConfigFile(target, data => { data[MAIN_MODEL_KEY] = model; });
}

// The review round cap that applies in a repo, and which file set it. The repo
// file wins over the user file, as in resolveReview.
//
// Args:
//   repoRoot: absolute path of the repo whose .claude/sdlc-review.json is read.
// Returns:
//   { maxRounds, source, warnings }: source is 'repo config', 'user config'
//   or 'default'.
function resolveMaxRounds({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const { value, source } = pickFromLayers(
        layers, d => d.maxRounds, isPosInt, 'maxRounds', DEFAULTS.maxRounds, warnings);
    return { maxRounds: value, source, warnings };
}

// Sets maxRounds in the user file, keeping every other key. Creates the file
// when missing. Writes through updateConfigFile, so it refuses what that refuses.
//
// Args:
//   n: the new cap, a safe integer >= 1.
// Returns:
//   { ok, path, error }: error is set only when ok is false.
function setMaxRounds(n) {
    const target = userConfigPath();
    if (!isPosInt(n) || !Number.isSafeInteger(n)) return { ok: false, path: target, error: `maxRounds ${JSON.stringify(n)} is not an integer >= 1` };
    return updateConfigFile(target, data => { data.maxRounds = n; });
}

// Args:
//   digits: the digits of a percent threshold.
//   text: the normalised input.
// Returns:
//   { mode, value, text }, or null when outside 1 to MAX_THRESHOLD_PERCENT.
function parsePercentThreshold(digits, text) {
    const value = Number(digits);
    if (value < 1 || value > MAX_THRESHOLD_PERCENT) return null;
    return { mode: THRESHOLD_MODES.PERCENT, value, text };
}

// Args:
//   match: a TOKEN_THRESHOLD_PATTERN match.
//   text: the normalised input.
// Returns:
//   { mode, value, text }, value rounded down to whole tokens; null for a
//   decimal with no unit, an unsafe integer or under MIN_THRESHOLD_TOKENS.
function parseTokenThreshold(match, text) {
    const [, whole, fraction = '', unit] = match;
    if (fraction && !unit) return null;
    const scale = unit ? TOKEN_UNITS[unit] : 1;
    // Whole and decimal parts are scaled apart: 1.001 * 1000000 is not exact in floating point.
    const value = Number(whole) * scale + Math.floor(Number(fraction) * scale / 10 ** fraction.length);
    if (!Number.isSafeInteger(value) || value < MIN_THRESHOLD_TOKENS) return null;
    return { mode: THRESHOLD_MODES.TOKENS, value, text };
}

// Parses a context threshold: a percent ("20%"), a token count ("200000",
// "200k", "1.5m") or "off".
//
// Args:
//   text: the value as text; trimmed and lower-cased before parsing.
// Returns:
//   { mode, value, text }: mode is one of THRESHOLD_MODES; value is the percent
//   or the token count, null for off; text is the normalised input. Null when
//   the input is not a valid threshold.
function parseContextThreshold(text) {
    if (typeof text !== 'string') return null;
    const clean = text.trim().toLowerCase();
    if (clean === THRESHOLD_MODES.OFF) return { mode: THRESHOLD_MODES.OFF, value: null, text: clean };
    const percent = PERCENT_THRESHOLD_PATTERN.exec(clean);
    if (percent) return parsePercentThreshold(percent[1], clean);
    const tokens = TOKEN_THRESHOLD_PATTERN.exec(clean);
    return tokens ? parseTokenThreshold(tokens, clean) : null;
}

// Args:
//   v: any value.
// Returns:
//   true when v parses as a context threshold.
function isContextThreshold(v) { return parseContextThreshold(v) !== null; }

// The context threshold that applies in a repo. The repo file wins over the
// user file; an invalid value warns and falls through to the next layer.
//
// Args:
//   repoRoot: absolute path of the repo whose .claude/sdlc-review.json is read.
// Returns:
//   { mode, value, text, source, warnings }: mode, value and text as
//   parseContextThreshold; source is 'repo config', 'user config' or 'default'.
function resolveContextThreshold({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const { value, source } = pickFromLayers(
        layers, d => d[CONTEXT_THRESHOLD_KEY], isContextThreshold, CONTEXT_THRESHOLD_KEY, DEFAULTS.contextThreshold, warnings);
    return { ...parseContextThreshold(value), source, warnings };
}

// Sets contextThreshold in the user file, keeping every other key. Creates the
// file when missing. Writes through updateConfigFile, so it refuses what that
// refuses.
//
// Args:
//   text: a value parseContextThreshold accepts; stored trimmed and lower-cased.
// Returns:
//   { ok, path, error }: error is set only when ok is false.
function setContextThreshold(text) {
    const target = userConfigPath();
    const parsed = parseContextThreshold(text);
    if (!parsed) return { ok: false, path: target, error: `${CONTEXT_THRESHOLD_KEY} ${JSON.stringify(text)} is not valid` };
    return updateConfigFile(target, data => { data[CONTEXT_THRESHOLD_KEY] = parsed.text; });
}

// Whether the automated handoff and /clear runs. The repo file wins over the
// user file; a value that is not a boolean warns and falls through.
//
// Args:
//   repoRoot: absolute path of the repo whose .claude/sdlc-review.json is read.
// Returns:
//   { enabled, source, warnings }: source is 'repo config', 'user config' or
//   'default'.
function resolveContextAutomation({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const { value, source } = pickFromLayers(
        layers, d => d[CONTEXT_AUTOMATION_KEY], v => typeof v === 'boolean', CONTEXT_AUTOMATION_KEY, DEFAULTS.contextAutomation, warnings);
    return { enabled: value, source, warnings };
}

// Sets contextAutomation in the user file, keeping every other key.
//
// Args:
//   enabled: a boolean.
// Returns:
//   { ok, path, error }: error is set only when ok is false.
function setContextAutomation(enabled) {
    return updateConfigFile(userConfigPath(), data => { data[CONTEXT_AUTOMATION_KEY] = enabled; });
}

const FOLLOWUP_FIXES_SECTION = 'followupFixes';
const FOLLOWUP_FIXES_KEYS = ['windowDays', 'lookbackDays', 'minSharedFiles', 'fixPattern', 'hotFilePercent', 'fixExcludePattern'];
const FOLLOWUP_FIXES_PATTERN_KEY = 'fixPattern';
const FOLLOWUP_FIXES_EXCLUDE_KEY = 'fixExcludePattern';
// Why a setFollowupFixes call failed: the caller's value or key, or the config file.
const SET_KIND_VALUE = 'value';
const SET_KIND_FILE = 'file';
const FOLLOWUP_FIXES_PERCENT_KEY = 'hotFilePercent';
const PERCENT_MAX = 100;
const FOLLOWUP_FIXES_REGEX_FLAGS = 'i';
const DIGITS_ONLY = /^\d+$/;

// Args:
//   v: any value.
// Returns:
//   true when v is a safe integer >= 1.
function isSafePosInt(v) { return isPosInt(v) && Number.isSafeInteger(v); }

// Args:
//   v: any value.
// Returns:
//   true when v is a safe integer from 1 to PERCENT_MAX.
function isPercent(v) { return isSafePosInt(v) && v <= PERCENT_MAX; }

// Args:
//   v: any value.
// Returns:
//   true when v is a non-empty string that compiles as a case-insensitive RegExp.
function isFixPattern(v) { return v !== '' && isExcludePattern(v); }

// Args:
//   v: any value.
// Returns:
//   true when v is a string, empty allowed, that compiles as a case-insensitive
//   RegExp. The empty string means "exclude nothing".
function isExcludePattern(v) {
    if (typeof v !== 'string') return false;
    try {
        new RegExp(v, FOLLOWUP_FIXES_REGEX_FLAGS);
        return true;
    } catch (e) {
        return false;
    }
}

// Validator per followupFixes key.
const FOLLOWUP_FIXES_VALIDATORS = {
    windowDays: isSafePosInt,
    lookbackDays: isSafePosInt,
    minSharedFiles: isSafePosInt,
    [FOLLOWUP_FIXES_PATTERN_KEY]: isFixPattern,
    [FOLLOWUP_FIXES_PERCENT_KEY]: isPercent,
    [FOLLOWUP_FIXES_EXCLUDE_KEY]: isExcludePattern,
};

// The followupFixes settings that apply in a repo, per key, and which file set
// each. The repo file wins over the user file, key by key. An invalid value
// warns and falls through to the next layer.
//
// Args:
//   repoRoot: absolute path of the repo whose .claude/sdlc-review.json is read.
// Returns:
//   { windowDays, lookbackDays, minSharedFiles, fixPattern, hotFilePercent, fixExcludePattern,
//   sources, warnings }:
//   sources maps each key to 'repo config', 'user config' or 'default'.
function resolveFollowupFixes({ repoRoot } = {}) {
    const layers = loadLayers(repoRoot);
    const warnings = layerWarnings(layers);
    const out = { sources: {} };
    for (const key of FOLLOWUP_FIXES_KEYS) {
        const { value, source } = pickFromLayers(
            layers,
            d => (isObject(d[FOLLOWUP_FIXES_SECTION]) ? d[FOLLOWUP_FIXES_SECTION][key] : undefined),
            FOLLOWUP_FIXES_VALIDATORS[key],
            `${FOLLOWUP_FIXES_SECTION}.${key}`,
            DEFAULTS[FOLLOWUP_FIXES_SECTION][key],
            warnings);
        out[key] = value;
        out.sources[key] = source;
    }
    out.warnings = warnings;
    return out;
}

// Sets one followupFixes key in the user file, keeping every other key and every
// other followupFixes key. Creates the file when missing. Writes through
// updateConfigFile, so it refuses what that refuses; it also refuses a user file
// whose followupFixes is not an object.
//
// Args:
//   key: one of FOLLOWUP_FIXES_KEYS.
//   rawValue: the value as text. Integer keys take digits only; fixPattern takes
//     a string that compiles as a RegExp; fixExcludePattern takes the same, and
//     the empty string too.
// Returns:
//   { ok, path, error, kind }: error and kind are set only when ok is false.
//   kind is 'value' for a caller error (unknown key, bad value) and 'file' for
//   a problem with the config file.
function setFollowupFixes(key, rawValue) {
    const target = userConfigPath();
    const refuse = (error, kind) => ({ ok: false, path: target, error, kind });
    if (!FOLLOWUP_FIXES_KEYS.includes(key)) return refuse(`${JSON.stringify(key)} is not one of ${FOLLOWUP_FIXES_KEYS.join(', ')}`, SET_KIND_VALUE);
    const isText = key === FOLLOWUP_FIXES_PATTERN_KEY || key === FOLLOWUP_FIXES_EXCLUDE_KEY;
    const value = isText ? rawValue : (DIGITS_ONLY.test(rawValue || '') ? Number(rawValue) : NaN);
    if (!FOLLOWUP_FIXES_VALIDATORS[key](value)) {
        const rules = {
            [FOLLOWUP_FIXES_PATTERN_KEY]: 'a non-empty regular expression',
            [FOLLOWUP_FIXES_EXCLUDE_KEY]: 'a valid regular expression',
            [FOLLOWUP_FIXES_PERCENT_KEY]: `an integer from 1 to ${PERCENT_MAX}`,
        };
        return refuse(`${key} ${JSON.stringify(rawValue)} is not ${rules[key] || 'an integer >= 1'}`, SET_KIND_VALUE);
    }
    let sectionError = null;
    const res = updateConfigFile(target, data => {
        const section = data[FOLLOWUP_FIXES_SECTION];
        if (section !== undefined && !isObject(section)) {
            sectionError = `${FOLLOWUP_FIXES_SECTION} is not a JSON object; edit it by hand`;
            return false;
        }
        data[FOLLOWUP_FIXES_SECTION] = { ...(section || {}), [key]: value };
        return true;
    });
    if (sectionError) return refuse(sectionError, SET_KIND_FILE);
    return res.ok ? res : { ...res, kind: SET_KIND_FILE };
}

module.exports = { DEFER_TESTS_ONLY_KEY, resolveDeferTestsOnly, CONTEXT_AUTOMATION_KEY, resolveContextAutomation, setContextAutomation, CONTEXT_THRESHOLD_KEY, THRESHOLD_MODES, MIN_THRESHOLD_TOKENS, parseContextThreshold, resolveContextThreshold, setContextThreshold, SET_KIND_VALUE, resolveSonar, resolveVerify, resolveFollowupFixes, setFollowupFixes, FOLLOWUP_FIXES_KEYS, FOLLOWUP_FIXES_SECTION, resolveReview, resolvePlanReview, resolveBranchReview, resolveOrchestrator, resolveMainModel, resolveFableAccess, FABLE_ACCESS_KEY, FABLE_MODES, setMainModel, resolveMaxRounds, setMaxRounds, updateConfigFile, MAIN_MODEL_OFF, MODELS, DEFAULTS, CONFIG_NAME, USER_CONFIG_ENV, loadFile, userConfigPath, repoConfigPath };
