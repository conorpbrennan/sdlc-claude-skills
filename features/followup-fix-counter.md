# Followup Fix Counter

**Requirement**: Count how often a commit is followed by a fix commit on the same files within a window, so the owner can measure how often the review gates let a defect through, with every knob set through /sdlc commands.

**Started**: 2026-12-13
**Last updated**: 2026-12-13
**Branch**: followup-fix-counter

## Acceptance

1. In a scratch repo where commit A edits `a.txt` and a later commit `fix: a` edits `a.txt` inside the window, `node tools/followup-fixes.js --repo <scratch>` reports 1 commit with a follow-up fix.
2. A fix commit outside `windowDays`, or on a different file, is not counted against A.
3. `node src/hooks/review-config-cli.js followup-fixes set windowDays 7` writes `followupFixes.windowDays` to the user config and `followup-fixes show` reports 7 with its source.
4. `followup-fixes set windowDays 0` and `followup-fixes set fixPattern "("` exit 2 and write nothing.
5. A repo `.claude/sdlc-review.json` value for a `followupFixes` key wins over the user file, and `show` names the source.
6. `commands/followup-fixes.md` exists and `claude plugin validate .` exits 0.
7. `bash tools/run-tests.sh` exits 0.
8. In a scratch repo of 20 or more commits where one file (a version file) is in more than `hotFilePercent` of them, that file is not counted as overlap and the report names it as ignored; `followup-fixes set hotFilePercent 101` exits 2 and writes nothing.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- CLAUDE.md
- commands/followup-fixes.md
- src/hooks/lib/review-config.js
- src/hooks/review-config-cli.js
- src/hooks/test-followup-fixes-cli.js
- src/hooks/test-review-config.js
- tools/followup-fixes.js
- tools/lib/followup-fixes.js
- tools/test-followup-fixes.js

## History

<!-- populated on commit -->
