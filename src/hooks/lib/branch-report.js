// Parses a branch-review report and settles its verdict. The reviewer writes
// the report; this parser, not the reviewer's trailer, decides PASS. Modelled
// on parseReport in lib/verification.js, which it does not import.
//
// Report shape: seven sections `## Q1` to `## Q7`, each holding either a
// file:line token or a "None found, checked: a, b" line; findings as
// `### F<n> CONFIRMED|PLAUSIBLE CRITICAL|IMPORTANT|ADVISORY`; and a last line
// `BRANCH_GATE: PASS` or `BRANCH_GATE: FAIL`.
//
// `## Not read` must be present. It holds `None` (any form, including "None
// found...") or one bullet per unread file; a bullet makes the verdict FAIL.
// With opts.group, a `## Seams` section must also be present and hold at least
// one seam line `path:NN -> path:NN` or a line `None found, checked: A, B`
// naming two things; an empty or prose-only Seams section is a problem.

const PASS = 'PASS';
const FAIL = 'FAIL';
const KIND_EVIDENCE = 'evidence';
const KIND_NONE_FOUND = 'none-found';
const KIND_BAD = 'bad';
const CONFIRMED = 'CONFIRMED';
const PLAUSIBLE = 'PLAUSIBLE';
const CRITICAL = 'CRITICAL';
const MODE_FINDING = 'finding';
const MODE_NOT_READ = 'not-read';
const SECTION_COUNT = 7;
const MIN_CHECKED_ITEMS = 2;
const MIN_ITEM_LENGTH = 3;

const TRAILER = /^BRANCH_GATE: (PASS|FAIL)$/;
// The pre-commit trailer's staged hash. A branch report may carry it; it says nothing here.
const STAGED_LINE = /^REVIEWED_STAGED: \S+$/;
const SECTION_HEADING = /^##\s+Q([1-7])\b/;
const SECTION_END = /^(## |### F)/;
const FINDING_ANY = /^###\s+F\d+/;
const FINDING_HEADING = /^###\s+F\d+\s+(CONFIRMED|PLAUSIBLE)\s+(CRITICAL|IMPORTANT|ADVISORY)\b/;
const FILE_LINE = /[\w./\\-]+\.\w+:\d+/;
// A URL such as http://example.com:8080/x has the host.tld:digits shape; cut it out before FILE_LINE is tried.
const URL_TOKEN = /\b[a-z][a-z0-9+.-]*:\/\/\S*/gi;
const NONE_FOUND = /^\s*(?:[-*+]\s+)?none found, checked:(.*)$/i;
const ITEM_SPLIT = /[,;]/;
const NOT_READ_HEADING = /^##\s+Not read\b/i;
// None in any form the prompt or a reviewer writes: None, None., `None`, **None**, - None, None (every file read whole).
const NONE_BODY = /^(?:[-*+]\s+)?[`*_]*none[`*_]*\.?(?:\s*\(.*\))?\.?$/i;
// "None found, checked: ..." or any text starting "none found" is also empty.
const NONE_FOUND_START = /^(?:[-*+]\s+)?[`*_]*none found\b/i;
const SEAM_LINE = /[\w./\\-]+\.\w+:\d+(?:-\d+)?\s*(?:->|\u2192)\s*[\w./\\-]+\.\w+:\d+/;
const SEAMS_HEADING = /^##\s+Seams\b(?!\s+deferred)/i;
const FINDING_FULL = /^###\s+(F\d+)\s+(CONFIRMED|PLAUSIBLE)\s+(CRITICAL|IMPORTANT|ADVISORY)\b\s*(.*)$/;
const BULLET = /^\s*[-*+]\s+/;
const NEAR_MISS = /\b[\w./-]+:\d+\b|\(\d+\)|\blines? \d+(?:-\d+)?\b/g;
const MAX_NEAR_MISSES = 2;
const MAX_NOT_READ_LISTED = 5;

// Args:
//   line: string, one report line.
// Returns:
//   number: the count of checked items on a "None found, checked: ..." line; 0 for any other line.
function noneFoundItems(line) {
    const m = NONE_FOUND.exec(line);
    if (!m) return 0;
    return m[1].split(ITEM_SPLIT).map(s => s.trim()).filter(s => s.length >= MIN_ITEM_LENGTH).length;
}

// Args:
//   body: string[], the lines of one section, heading excluded.
// Returns:
//   string: KIND_EVIDENCE, KIND_NONE_FOUND or KIND_BAD.
function sectionKind(body) {
    if (body.some(l => FILE_LINE.test(l.replace(URL_TOKEN, ' ')))) return KIND_EVIDENCE;
    for (const line of body) {
        if (noneFoundItems(line) >= MIN_CHECKED_ITEMS) return KIND_NONE_FOUND;
    }
    return KIND_BAD;
}

// Args:
//   body: string[], the lines of one section, heading excluded.
// Returns:
//   string[]: up to two tokens that look like evidence but fail FILE_LINE, for the problem line.
function nearMisses(body) {
    const found = [];
    for (const line of body) {
        for (const tok of line.replace(URL_TOKEN, ' ').match(NEAR_MISS) || []) {
            if (!found.includes(tok)) found.push(tok);
        }
    }
    return found.slice(0, MAX_NEAR_MISSES);
}

// Args:
//   body: string[], the lines of one section, heading excluded.
//   n: number, the question number.
// Returns:
//   string: the problem line for a section with neither evidence nor a none-found line.
function badSectionProblem(body, n) {
    const tail = 'no "None found, checked:" line with two or more items.';
    const saw = nearMisses(body);
    if (saw.length === 0) return 'Q' + n + ' has no file:line evidence and ' + tail;
    return 'Q' + n + ' has no evidence in the form path/file.ext:NN (saw ' + saw.map(t => '"' + t + '"').join(', ') + ') and ' + tail;
}

// Args:
//   lines: string[], the whole report.
// Returns:
//   { findings: Array<{ id, status, severity, title, evidence }>, notRead: string[] }.
//   A finding's body runs from its heading to the next `### F` or `## ` heading;
//   `evidence` is the first path:NN in that body or null. Malformed finding
//   headings are not listed (parseReport reports them).
function scanFindingsAndNotRead(lines) {
    const findings = [];
    const notRead = [];
    let notReadProse = false;
    let notReadSeen = false;
    let notReadContent = false;
    let mode = null;
    let bodyLines = [];
    const closeFinding = () => {
        if (mode !== MODE_FINDING) return;
        const hit = FILE_LINE.exec(bodyLines.join('\n').replace(URL_TOKEN, ' '));
        findings[findings.length - 1].evidence = hit ? hit[0] : null;
    };
    for (const line of lines) {
        if (STAGED_LINE.test(line.trim())) continue;
        if (SECTION_END.test(line)) {
            closeFinding();
            bodyLines = [];
            const f = FINDING_FULL.exec(line);
            if (f) {
                findings.push({ id: f[1], status: f[2], severity: f[3], title: f[4].trim(), evidence: null });
                mode = MODE_FINDING;
            } else {
                mode = NOT_READ_HEADING.test(line) ? MODE_NOT_READ : null;
                if (mode === MODE_NOT_READ) notReadSeen = true;
            }
        } else if (mode === MODE_FINDING) {
            bodyLines.push(line);
        } else if (mode === MODE_NOT_READ && line.trim() && !TRAILER.test(line.trim()) && (NONE_BODY.test(line.trim()) || NONE_FOUND_START.test(line.trim()))) {
            notReadContent = true;
        } else if (mode === MODE_NOT_READ && BULLET.test(line)) {
            notReadContent = true;
            notRead.push(line.replace(BULLET, '').trim().replace(/^`|`$/g, ''));
        } else if (mode === MODE_NOT_READ && line.trim() && !TRAILER.test(line.trim())) {
            notReadContent = true;
            notReadProse = true;
        }
    }
    closeFinding();
    return { findings, notRead, notReadSeen, notReadContent, notReadUnparsed: notReadProse && notRead.length === 0 };
}

// Args:
//   lines: string[], the whole report.
// Returns:
//   string[] | null: the lines of the first `## Seams` section, heading excluded; null when there is none.
function seamsBody(lines) {
    const start = lines.findIndex(l => SEAMS_HEADING.test(l));
    if (start < 0) return null;
    const body = [];
    for (let i = start + 1; i < lines.length && !SECTION_END.test(lines[i]); i++) body.push(lines[i]);
    return body;
}

// Args:
//   body: string[], the lines of a Seams section.
// Returns:
//   boolean: true when a seam line or a valid none-found line is present.
function seamsHasContent(body) {
    return body.some(l => SEAM_LINE.test(l.replace(URL_TOKEN, ' ')) || noneFoundItems(l) >= MIN_CHECKED_ITEMS);
}

// Args:
//   text: any; a non-string is read as empty.
//   opts: { group: boolean }, optional; group is true for a group pass, which must have a `## Seams` section.
// Returns:
//   { verdict: string, sections: Array<{ n: number, ok: boolean, kind: string }>,
//     confirmed: number, plausible: number, blocking: number, problems: string[],
//     findings: Array<{ id, status, severity, title, evidence }>, notRead: string[] }
//   Never throws. `sections` always has seven entries, n 1 to 7.
function parseReport(text, opts) {
    const lines = (typeof text === 'string' ? text : '').split(/\r?\n/);
    const problems = [];

    const nonBlank = lines.filter(l => l.trim() !== '');
    const trailerMatch = nonBlank.length ? TRAILER.exec(nonBlank[nonBlank.length - 1].trim()) : null;
    if (!trailerMatch) {
        problems.push('The report has no valid trailer: the last non-blank line is not BRANCH_GATE: PASS or BRANCH_GATE: FAIL.');
    } else if (trailerMatch[1] === FAIL) {
        problems.push('The reviewer ended the report with BRANCH_GATE: FAIL.');
    }

    const bodies = {};
    const seen = {};
    let current = null;
    let confirmed = 0;
    let plausible = 0;
    let blocking = 0;
    for (const line of lines) {
        const q = SECTION_HEADING.exec(line);
        if (q) {
            const n = Number(q[1]);
            seen[n] = (seen[n] || 0) + 1;
            current = seen[n] === 1 ? n : null;
            if (current !== null) bodies[n] = [];
            continue;
        }
        if (SECTION_END.test(line)) current = null;
        if (FINDING_ANY.test(line)) {
            const f = FINDING_HEADING.exec(line);
            if (!f) {
                problems.push('Finding heading is malformed, read as FAIL: "' + line.trim() + '".');
            } else if (f[1] === CONFIRMED) {
                confirmed++;
                if (f[2] === CRITICAL) blocking++;
            } else if (f[1] === PLAUSIBLE) {
                plausible++;
            }
            continue;
        }
        if (current !== null) bodies[current].push(line);
    }

    const sections = [];
    for (let n = 1; n <= SECTION_COUNT; n++) {
        if (!seen[n]) {
            sections.push({ n, ok: false, kind: KIND_BAD });
            problems.push('Q' + n + ' is missing.');
        } else if (seen[n] > 1) {
            sections.push({ n, ok: false, kind: KIND_BAD });
            problems.push('Q' + n + ' appears ' + seen[n] + ' times; it must appear once.');
        } else {
            const kind = sectionKind(bodies[n]);
            sections.push({ n, ok: kind !== KIND_BAD, kind });
            if (kind === KIND_BAD) {
                problems.push(badSectionProblem(bodies[n], n));
            }
        }
    }

    if (blocking > 0) {
        problems.push(blocking + ' CONFIRMED CRITICAL finding(s) block the branch.');
    }

    const { findings, notRead, notReadSeen, notReadContent, notReadUnparsed } = scanFindingsAndNotRead(lines);
    if (!notReadSeen) problems.push('The report has no ## Not read section; write "None" when every assigned file was read.');
    else if (!notReadContent) problems.push('The ## Not read section is empty; write "None" or a bullet list of files.');
    if (opts && opts.group) {
        const seams = seamsBody(lines);
        if (seams === null) problems.push('A group-pass report has no ## Seams section.');
        else if (!seamsHasContent(seams)) {
            problems.push('The ## Seams section has no "path:NN -> path:NN" line and no "None found, checked: A, B" line.');
        }
    }
    if (notReadUnparsed) problems.push('the Not read section is neither None nor a bullet list of files');
    if (notRead.length > 0) {
        problems.push(notRead.length + (notRead.length === 1 ? ' changed file was' : ' changed files were') + ' not read: ' + notRead.slice(0, MAX_NOT_READ_LISTED).join(', '));
    }

    return { verdict: problems.length === 0 ? PASS : FAIL, sections, confirmed, plausible, blocking, problems, findings, notRead };
}

module.exports = { parseReport };
