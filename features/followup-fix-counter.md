# Followup Fix Counter

**Requirement**: Count how often a commit is followed by a fix commit on the same files within a window, so the owner can measure how often the review gates let a defect through, with every knob set through /sdlc commands.

**Started**: 2026-12-13
**Last updated**: 2026-12-14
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
13. In a scratch repo with two merge-commit PRs on `main`, one containing a `Sonar fixes` commit and one not, `--json` reports `prs.merged` 2 and `prs.withGateFix` 1; in a repo with no merge commits it reports `prs.merged` 0 and the text output says squash merges are not grouped.
14. `--rev <ref>` measures that ref instead of HEAD: in a scratch repo whose HEAD is on an old branch and whose `main` holds the recent commits, `--rev main` reports them and `--json` names the rev; an unknown ref exits 1 with a one-line error and `--rev` with no value exits 2.
15. `node tools/make-history-fixture.js <dir> <spec.json>` builds a scratch git repo with the dated commits and one `--no-ff` merge the spec lists, and prints one JSON line naming the dir and HEAD; it exits 2 and writes nothing when `<dir>` is outside the system temp directory or is not empty; and `node tools/followup-fixes.js --repo <dir> --now <epoch> --json` on a fixture where commit A and a later `fix: a` edit `a.txt` reports `escaped` 1.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- CLAUDE.md
- agents/verifier.md
- commands/followup-fixes.md
- commands/verify.md
- src/hooks/lib/review-config.js
- src/hooks/review-config-cli.js
- src/hooks/test-followup-fixes-cli.js
- src/hooks/test-review-config.js
- tools/followup-fixes.js
- tools/lib/followup-fixes.js
- tools/make-history-fixture.js
- tools/test-followup-fixes.js
- tools/test-make-history-fixture.js

## History

- 2026-12-14 `80b28e0` — followup-fixes: --rev to measure another branch; per-PR view of gate rounds from merge commits
  - .claude-plugin/plugin.json
  - commands/followup-fixes.md
  - tools/followup-fixes.js
  - tools/lib/followup-fixes.js
  - tools/test-followup-fixes.js

- 2026-12-13 `1fa9d17` — followup-fixes: link a fix to the last commit that touched each file; split out Sonar, Gitar and review fixes
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - commands/followup-fixes.md
  - src/hooks/lib/review-config.js
  - src/hooks/review-config-cli.js
  - src/hooks/test-followup-fixes-cli.js
  - src/hooks/test-review-config.js
  - tools/followup-fixes.js
  - tools/lib/followup-fixes.js
  - tools/test-followup-fixes.js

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

## Verification — 2026-12-13 @ 1fa9d17

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | In a scratch repo where commit A edits `a.txt` and a later commit `fix: a` edits `a.txt` inside the window, `node tools/followup-fixes.js --repo <scratch>` reports 1 commit with a follow-up fix. | UNVERIFIED | Could not create the scratch repo with dated commits. PRE_COMMIT_GATE blocked the `git add` plus `git commit` setup command. |
| 2 | A fix commit outside `windowDays`, or on a different file, is not counted against A. | UNVERIFIED | Same hook block on building the scratch repo, so the window and different-file cases were not run. |
| 3 | `node src/hooks/review-config-cli.js followup-fixes set windowDays 7` writes `followupFixes.windowDays` to the user config and `followup-fixes show` reports 7 with its source. | PASS | `SDLC_REVIEW_CONFIG_USER=&lt;tmp&gt;/user.json node src/hooks/review-config-cli.js followup-fixes set windowDays 7` exited 0 and the file held `{"followupFixes":{"windowDays":7}}`. `show` printed `"windowDays":7` with `"sources":{"windowDays":"user config"...}`. |
| 4 | `followup-fixes set windowDays 0` and `followup-fixes set fixPattern "("` exit 2 and write nothing. | PASS | `set windowDays 0` exited 2 with `not an integer &gt;= 1`. `set fixPattern "("` exited 2 with `not a non-empty regular expression`. After both, `ls` showed the scratch config dir empty, so nothing was written. |
| 5 | A repo `.claude/sdlc-review.json` value for a `followupFixes` key wins over the user file, and `show` names the source. | PASS | The user config had windowDays 7. A repo `.claude/sdlc-review.json` set `followupFixes.windowDays` to 3. `show` run from that repo printed `"windowDays":3` and `"windowDays":"repo config"`. |
| 6 | `commands/followup-fixes.md` exists and `claude plugin validate .` exits 0. | PASS | `ls commands/followup-fixes.md` found the file. `claude plugin validate .` printed "Validation passed with warnings" and exited 0. |
| 7 | `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed "Files: 63  failed: 0" and exited 0, including `tools/test-followup-fixes.js`. |
| 8 | In a scratch repo of 20 or more commits where one file (a version file) is in more than `hotFilePercent` of them, that file is not counted as overlap and the report names it as ignored; `followup-fixes set hotFilePercent 101` exits 2 and writes nothing. | UNVERIFIED | The hot-file scratch repo could not be built because of the hook block. The `hotFilePercent 101` half did run: it exited 2 with `not an integer from 1 to 100`, and nothing was written. |
| 9 | In a scratch repo where commits C1 then C2 both edit `a.txt` and a later `fix: a` edits `a.txt` inside the window, `--json` reports only C2 as escaped, not C1. | UNVERIFIED | The C1/C2 scratch repo could not be built because of the hook block. |
| 10 | In a scratch repo, a fix commit whose subject contains `Sonar` is not counted as an escape; `--json` reports it under `gateFixCommits` and `rateWithGateFixes` includes it while `rate` does not. | UNVERIFIED | The Sonar fix scratch repo could not be built because of the hook block, so `gateFixCommits` and `rateWithGateFixes` were not checked. |
| 11 | `followup-fixes set fixExcludePattern "("` exits 2 and writes nothing; `show` lists `fixExcludePattern` with its source. | PASS | `set fixExcludePattern "("` exited 2 with `not a valid regular expression` and wrote nothing. `show` listed `fixExcludePattern` with `"fixExcludePattern":"default"` as its source. |
| 12 | With default settings a subject containing `a fixed width` is not a fix commit, and a fix commit that touches only `features/*.md` files is not counted as a fix commit. | UNVERIFIED | The scratch repo for the `a fixed width` subject and the `features/*.md` fix could not be built because of the hook block. |

**Verdict**: FAIL
- The verifier ended the report with VERIFY_GATE: FAIL.
- Row 1 is UNVERIFIED.
- Row 2 is UNVERIFIED.
- Row 8 is UNVERIFIED.
- Row 9 is UNVERIFIED.
- Row 10 is UNVERIFIED.
- Row 12 is UNVERIFIED.
