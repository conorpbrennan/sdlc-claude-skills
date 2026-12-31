// Tests for the english-prose skill text: modes, label-run rule, code-span
// rule, the Fable example, the self-check lines and the size cap.
// Plain node: labelled assertions, exit 1 on any failure.
require('./hooks/lib/isolate-git-env.js').isolateGitEnv();

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// SKILL_PATH lets a throwaway script point the checks at a mutated copy.
const SKILL_PATH = process.env.SKILL_PATH || path.join(ROOT, 'skills', 'english-prose', 'SKILL.md');
const raw = fs.readFileSync(SKILL_PATH, 'utf8');
const skill = raw.replace(/\s+/g, ' ');
// The skill loads whole on every call, so its size is a per-call cost.
const MAX_CHARS = 7000;

const front = /^---\n([\s\S]*?)\n---/.exec(raw);
const fm = front ? front[1] : '';
const description = (/^description:\s*(.*)$/m.exec(fm) || [])[1] || '';
const modeSection = (/## Pick the mode([\s\S]*?)(?=\n## )/.exec(raw) || [])[1] || '';
const exampleSection = (/\n## Example([\s\S]*?)(?=\n## Self-check)/.exec(raw) || [])[1] || '';

// The blockquote after the second "After:" in the example section.
const fableAfter = (() => {
    const idx = [...exampleSection.matchAll(/^After:\n/gm)][1];
    if (!idx) return '';
    const rest = exampleSection.slice(idx.index + idx[0].length).split('\n');
    const out = [];
    for (const l of rest) { if (!l.startsWith('>')) break; out.push(l.replace(/^>\s?/, '')); }
    return out.join('\n');
})();

// Files a claim in the Fable After must be traceable to.
const SOURCE_FILES = ['docs/reference.md', 'src/hooks/agent-tier-gate.js', 'src/hooks/lib/fable-access.js',
    'src/hooks/lib/review-config.js'];
const sourceText = SOURCE_FILES.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
const codeSpans = (fableAfter.match(/`[^`\n]+`/g) || []).map((x) => x.slice(1, -1));
// Plain-word guard. Covers words outside code spans that are identifier-like
// (a digit, underscore, slash, or an uppercase letter after the first) or
// capitalised away from a sentence start. It does not cover lowercase prose.
const plainWords = (() => {
    const plain = fableAfter.replace(/`[^`\n]+`/g, ' ');
    const out = new Set();
    for (const part of plain.split(/(?<=[.?!:])\s+|\n/)) {
        const words = part.replace(/^[>\s\-]+/, '').split(/\s+/).map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')).filter(Boolean);
        words.forEach((w, i) => {
            if (/[0-9_\/]/.test(w) || /.[A-Z]/.test(w) || (i > 0 && /^[A-Z]/.test(w))) out.add(w);
        });
    }
    return [...out];
})();

// The rule line about runs of "Label: value" openers.
const labelRule = raw.split('\n').find((l) => /^- \[ \] /.test(l) && /Label/.test(l)) || '';

const checks = [
    ['front matter has name and description',
        /^name:\s*english-prose$/m.test(fm) && description.length > 0],
    ['description names README, overview and summary',
        /README/.test(description) && /overview/i.test(description) && /summar/i.test(description)],
    ['Pick the mode section precedes the rules and names both modes',
        raw.indexOf('## Pick the mode') > -1 && raw.indexOf('## Pick the mode') < raw.indexOf('## Rules') &&
        /REWRITE/.test(modeSection) && /SUMMARY/.test(modeSection) && /who reads/i.test(modeSection)],
    ['keep-every-fact is scoped to rewrite mode; a full-fact summary is a manual',
        /every fact[^.]*rewrite mode only|rewrite mode only[^.]*every fact/i.test(skill) &&
        /reference manual/i.test(skill) && /state the mode/i.test(skill)],
    ['no run of Label: value openers; labels belong in tables or reports',
        labelRule.length > 0 && /Label/.test(labelRule) && /run/i.test(labelRule) &&
        /How sure are we\?/.test(labelRule) && /Not confirmed/.test(labelRule) && /middle of a paragraph/i.test(labelRule)],
    ['a sentence carries at most three code spans',
        /at most three code spans/i.test(skill) && /table in disguise/i.test(skill)],
    ['example keeps the nightly load and adds a Fable before and after',
        /nightly load/.test(exampleSection) && /Fable/.test(exampleSection) &&
        (exampleSection.match(/^Before:/gm) || []).length >= 2 && (exampleSection.match(/^After:/gm) || []).length >= 2],
    ['self-check has the read-aloud and summary lines, numbered in order',
        /read this aloud without sounding like a spec sheet/.test(skill) &&
        /In summary mode: did I cut, and does it say where the detail lives\?/.test(skill) &&
        (() => {
            const list = (/## Self-check[^\n]*\n([\s\S]*)$/.exec(raw) || [])[1] || '';
            const nums = (list.match(/^\d+\./gm) || []).map((n) => parseInt(n, 10));
            return nums.length >= 10 && nums.every((n, i) => n === i + 1);
        })()],
    ['a rule says never add a fact and is not scoped to rewrite mode only',
        raw.split('\n').some((l) => /^- \[ \] /.test(l) && /Never add/.test(l) && !/^- \[ \] Rewrite mode only/.test(l))],
    ['the mode text mentions invent',
        /invent/i.test(modeSection)],
    ['Fable After has at most 3 code spans a sentence and no run of 3 Label: value openers',
        (() => {
            const sentences = fableAfter.split(/(?<=[.?!])\s+|\n/).map((x) => x.trim()).filter(Boolean);
            const spans = (x) => (x.match(/`[^`]+`/g) || []).length;
            const isLabel = (x) => /^[A-Z][A-Za-z ]{0,25}:\s+\S/.test(x);
            let run = 0;
            let maxRun = 0;
            for (const x of sentences) { run = isLabel(x) ? run + 1 : 0; maxRun = Math.max(maxRun, run); }
            return sentences.length > 3 && sentences.every((x) => spans(x) <= 3) && maxRun < 3;
        })()],
    ['known-invented phrases are absent from the Fable After',
        fableAfter.length > 0 && !/wastes a turn/i.test(fableAfter) && !/for an account/i.test(fableAfter)],
    ['every code span in the Fable After exists in the reference or the source',
        codeSpans.length > 0 && codeSpans.every((c) => sourceText.includes(c))],
    ['every identifier-like or capitalised mid-sentence word in the Fable After exists in the reference or the source',
        plainWords.length > 0 && plainWords.every((w) => sourceText.includes(w))],
    [`file is under ${MAX_CHARS} characters`, raw.length < MAX_CHARS],
];

let failed = 0;
for (const [label, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
    if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
