# English Prose Modes

**Requirement**: Give the english-prose skill a summary mode next to the rewrite mode, ban runs of Label: value openers and cap code spans per sentence, so a README can be written as a human-readable summary.

**Started**: 2026-12-18
**Last updated**: 2026-12-18
**Branch**: english-prose-modes

## Acceptance

1. Running `bash tools/run-tests.sh` exits 0.
2. Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0.
3. Running `node src/test-english-prose-skill.js` exits 0 and prints no FAIL line.
4. `skills/english-prose/SKILL.md` is at most 7000 characters and has a `## Pick the mode` section that names a REWRITE mode and a SUMMARY mode.
5. Running `SKILL_PATH=<copy with an invented code span added to the Fable After> node src/test-english-prose-skill.js` exits non-zero.

## Files involved

- .claude-plugin/plugin.json
- skills/english-prose/SKILL.md
- src/test-english-prose-skill.js

## History

<!-- populated on commit -->
