// Pure helpers for tools/sonar-triage.js: grouping issues, snippets, properties
// parsing and the false-positive list. No network, no git, no fs.
'use strict';

const SNIPPET_RADIUS = 5;
const NUMBER_WIDTH = 2;
const LINE_SEP = '\n';
const COMMENT_PREFIXES = ['#', '!'];
const PROP_SEP = '=';
const FP_VERSION = 1;
const PREFIX_SEP = ':';
const REDACTED = '[redacted]';
const EXPORT_PREFIX_RE = /^export\s+/;
const QUOTE_CHARS = ['"', "'"];
const USERINFO_RE = /([a-z][a-z0-9+.-]*:\/\/)[^/\s@"]*@/gi;

// Whether v is a non-null, non-array object.
// Args: v (any). Returns: boolean.
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

// Strips the `<projectKey>:` prefix Sonar puts on a component path.
// Args: component (string), projectKey (string).
// Returns: string, the repo-relative path.
function stripProjectPrefix(component, projectKey) {
    const prefix = projectKey + PREFIX_SEP;
    return component.startsWith(prefix) ? component.slice(prefix.length) : component;
}

// Cuts the lines around one line of a file, each with its line number.
// Args: text (string, file content), line (number, 1-based), radius (number, lines either side).
// Returns: string, at most 2 * radius + 1 lines, joined by newlines; '' when line is outside the file.
function snippetAround(text, line, radius = SNIPPET_RADIUS) {
    const lines = text.split(LINE_SEP);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return '';
    const from = Math.max(1, line - radius);
    const to = Math.min(lines.length, line + radius);
    const out = [];
    for (let n = from; n <= to; n++) out.push(`${String(n).padStart(NUMBER_WIDTH)}: ${lines[n - 1]}`);
    return out.join(LINE_SEP);
}

// Parses a Java .properties file (key=value lines, # and ! comments).
// Args: text (string).
// Returns: object of key -> trimmed value.
function parseProperties(text) {
    const out = {};
    for (const raw of text.split(LINE_SEP)) {
        const line = raw.trim();
        if (!line || COMMENT_PREFIXES.some(p => line.startsWith(p))) continue;
        const at = line.indexOf(PROP_SEP);
        if (at < 1) continue;
        out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return out;
}

// Checks the shape of the false-positive document.
// Args: doc (any parsed JSON value).
// Returns: null when valid, else a string saying what is wrong. Valid: a plain object whose
//   `version` is absent or 1 and whose `rules` is absent or an array of plain objects, each
//   with a non-empty string `rule`.
function fpDocProblem(doc) {
    if (!isPlainObject(doc)) return 'the top level must be a JSON object';
    if (doc.version !== undefined && doc.version !== FP_VERSION) return `version must be ${FP_VERSION}`;
    if (doc.rules === undefined) return null;
    if (!Array.isArray(doc.rules)) return '"rules" must be an array';
    const bad = doc.rules.findIndex(r => !isPlainObject(r) || typeof r.rule !== 'string' || r.rule === '');
    return bad === -1 ? null : `rules[${bad}] must be an object with a non-empty string "rule"`;
}

// Removes secrets from text before it is printed; also run over a whole JSON line, so userinfo stops at a quote.
// Args: text (string), settings ({ token }): the token is removed everywhere it appears, in its raw form and
//   in its JSON-escaped form (a token with " or \ is escaped inside a serialised JSON line).
// Returns: string with the token replaced by [redacted] and URL userinfo (user:pass@) removed.
function scrub(text, settings) {
    // Userinfo first: a short token removed first could leave a URL half-matched.
    let out = String(text).replace(USERINFO_RE, '$1');
    if (settings && settings.token) {
        // Escaped form first: it can contain the raw form's characters but not the reverse.
        const escaped = JSON.stringify(settings.token).slice(1, -1);
        if (escaped !== settings.token) out = out.split(escaped).join(REDACTED);
        out = out.split(settings.token).join(REDACTED);
    }
    return out;
}

// Reads one named variable from the text of a .env file. Only the line NAME=value is read
// (optional `export `, optional matching quotes); no other key is looked at.
// Args: text (string, .env content), name (string, the variable name).
// Returns: string, the trimmed value, or '' when the name is absent. The last matching line wins.
function parseEnvValue(text, name) {
    let value = '';
    for (const raw of text.split(LINE_SEP)) {
        const line = raw.trim().replace(EXPORT_PREFIX_RE, '');
        const at = line.indexOf(PROP_SEP);
        if (at < 1 || line.slice(0, at).trim() !== name) continue;
        value = line.slice(at + 1).trim();
        const q = value[0];
        if (value.length >= 2 && QUOTE_CHARS.includes(q) && value.endsWith(q)) value = value.slice(1, -1);
    }
    return value;
}

// The one gate for every stdout and stderr write of the tool.
// Args: text (string), token (string or undefined).
// Returns: string with the token (raw and JSON-escaped) and URL userinfo removed.
function redact(text, token) { return scrub(text, { token }); }

// Groups Sonar issues by rule, flags known false positives and sorts by count.
// Args: issues (object[] as the Sonar API returns them), projectKey (string),
//   fpRules (object[] of { rule, reason }), snippetFor (function(file, line) ->
//   { snippet, snippetError? }).
// Returns: [{ rule, count, knownFalsePositive, reason?, issues: [{ key, severity, file, line, message, snippet, snippetError? }] }],
//   largest group first, ties in first-seen order.
function groupIssues(issues, projectKey, fpRules, snippetFor) {
    const known = new Map(fpRules.filter(r => r && typeof r === 'object').map(r => [r.rule, r.reason]));
    const groups = new Map();
    for (const i of issues) {
        const file = stripProjectPrefix(i.component, projectKey);
        if (!groups.has(i.rule)) {
            const g = { rule: i.rule, count: 0, knownFalsePositive: known.has(i.rule), issues: [] };
            if (g.knownFalsePositive) g.reason = known.get(i.rule);
            groups.set(i.rule, g);
        }
        const g = groups.get(i.rule);
        g.count += 1;
        g.issues.push({ key: i.key, severity: i.severity, file, line: i.line, message: i.message, ...snippetFor(file, i.line) });
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
}

// Adds or updates a rule in the false-positive document, keeping the others.
// Args: doc ({ version, rules } or null), rule (string), reason (string), date (string).
// Returns: a new object: the other top-level keys of doc, then version and rules; a replaced
//   rule keeps its extra fields.
function mergeFalsePositive(doc, rule, reason, date) {
    const rules = doc && Array.isArray(doc.rules) ? doc.rules : [];
    const at = rules.findIndex(r => r.rule === rule);
    const next = rules.slice();
    if (at === -1) next.push({ rule, reason, date }); else next[at] = { ...rules[at], rule, reason, date };
    return { ...(isPlainObject(doc) ? doc : {}), version: FP_VERSION, rules: next };
}

module.exports = { snippetAround, stripProjectPrefix, parseProperties, groupIssues, mergeFalsePositive, fpDocProblem, scrub, redact, parseEnvValue, isPlainObject, FP_VERSION, SNIPPET_RADIUS };
