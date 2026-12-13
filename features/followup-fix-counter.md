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
9. In a scratch repo where commits C1 then C2 both edit `a.txt` and a later `fix: a` edits `a.txt` inside the window, `--json` reports only C2 as escaped, not C1.
10. In a scratch repo, a fix commit whose subject contains `Sonar` is not counted as an escape; `--json` reports it under `gateFixCommits` and `rateWithGateFixes` includes it while `rate` does not.
11. `followup-fixes set fixExcludePattern "("` exits 2 and writes nothing; `show` lists `fixExcludePattern` with its source.
12. With default settings a subject containing `a fixed width` is not a fix commit, and a fix commit that touches only `features/*.md` files is not counted as a fix commit.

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

- 2026-12-13 `3bba485` — followup-fixes: count commits followed by a fix on the same files, configurable via /sdlc:followup-fixes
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

## Verification — 2026-12-13 @ 3bba485

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | In a scratch repo where commit A edits `a.txt` and a later commit `fix: a` edits `a.txt` inside the window, `node tools/followup-fixes.js --repo <scratch>` reports 1 commit with a follow-up fix. | PASS | `node tools/followup-fixes.js --repo r1 --now 2026-02-01` printed `change commits: 1`, `escaped: 1` and `a4589ec add a &lt;- ee980cd` (fix: a). |
| 2 | A fix commit outside `windowDays`, or on a different file, is not counted against A. | PASS | In r2 (`fix: b` on b.txt, `fix: c` 76 days after `add c`) `--now 2026-04-01` printed `escaped: 0` with `"escapedCommits": []`. |
| 3 | `node src/hooks/review-config-cli.js followup-fixes set windowDays 7` writes `followupFixes.windowDays` to the user config and `followup-fixes show` reports 7 with its source. | PASS | `followup-fixes set windowDays 7` printed rc=0. The user.json file held `{"followupFixes":{"windowDays":7}}`. `show` printed `"windowDays":7` with the source `"user config"`. |
| 4 | `followup-fixes set windowDays 0` and `followup-fixes set fixPattern "("` exit 2 and write nothing. | PASS | `set windowDays 0` and `set fixPattern "("` each printed an error and rc=2. After both, `ls user.json` reported the file does not exist. |
| 5 | A repo `.claude/sdlc-review.json` value for a `followupFixes` key wins over the user file, and `show` names the source. | PASS | With user windowDays=7 and the repo `.claude/sdlc-review.json` set to 3, `show` printed `"windowDays":3` with the source `"repo config"`. |
| 6 | `commands/followup-fixes.md` exists and `claude plugin validate .` exits 0. | PASS | `ls commands/followup-fixes.md` found the file. `claude plugin validate .` printed `Validation passed with warnings` and rc=0, and listed `commands: sdlc:followup-fixes`. |
| 7 | `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 63 failed: 0` and rc=0. |
| 8 | In a scratch repo of 20 or more commits where one file (a version file) is in more than `hotFilePercent` of them, that file is not counted as overlap and the report names it as ignored; `followup-fixes set hotFilePercent 101` exits 2 and writes nothing. | PASS | In a 22-commit repo where every commit touched VERSION, the report printed `Ignored as hot files (in more than 30% of commits): VERSION (100%)`. `set hotFilePercent 101` printed `not an integer from 1 to 100` and rc=2, and no user.json was written. |

**Verdict**: PASS
