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

- 2026-12-18 `ef6e81e` — english-prose: add a summary mode, ban label runs, cap code spans per sentence
  - .claude-plugin/plugin.json
  - skills/english-prose/SKILL.md
  - src/test-english-prose-skill.js

## Verification — 2026-12-18 @ ef6e81e

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Running `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 72  failed: 0` and exited 0. |
| 2 | Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0. | PASS | `claude plugin validate .` printed `Validation passed with warnings` and exited 0. `node tools/plugin-version.js check` exited 0. |
| 3 | Running `node src/test-english-prose-skill.js` exits 0 and prints no FAIL line. | PASS | `node src/test-english-prose-skill.js` exited 0, and `grep -c FAIL` on its output returned 0. |
| 4 | `skills/english-prose/SKILL.md` is at most 7000 characters and has a `## Pick the mode` section that names a REWRITE mode and a SUMMARY mode. | PASS | `wc -m skills/english-prose/SKILL.md` printed 6761, which is under 7000. Line 16 is `## Pick the mode`. `grep -c` found 1 match for REWRITE and 1 for SUMMARY. |
| 5 | Running `SKILL_PATH=<copy with an invented code span added to the Fable After> node src/test-english-prose-skill.js` exits non-zero. | PASS | I copied SKILL.md to a scratch dir and added `invented-thing.js` as a code span in the Fable After. `SKILL_PATH=<copy> node src/test-english-prose-skill.js` printed `FAIL: every code span in the Fable After exists in the README or the source` and exited 1. |

**Verdict**: PASS
