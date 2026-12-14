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

- 2026-12-14 `9fb5daa` — verify: sanction one fixture script for dated scratch repos
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - agents/verifier.md
  - commands/verify.md
  - tools/make-history-fixture.js
  - tools/test-make-history-fixture.js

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

## Verification — 2026-12-14 @ 9fb5daa

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | In a scratch repo where commit A edits `a.txt` and a later commit `fix: a` edits `a.txt` inside the window, `node tools/followup-fixes.js --repo <scratch>` reports 1 commit with a follow-up fix. | PASS | `followup-fixes.js --repo r1b --now &lt;Mar 1&gt; --json` (A, then `fix: a` 2 days later) printed `"changeCommits": 1`, `"escaped": 1`. |
| 2 | A fix commit outside `windowDays`, or on a different file, is not counted against A. | PASS | In r2, `fix: other` touches `c.txt` and `fix: a late` lands 61 days after A. `--now &lt;Mar 20&gt; --json` printed `"changeCommits": 1`, `"escaped": 0`. |
| 3 | `node src/hooks/review-config-cli.js followup-fixes set windowDays 7` writes `followupFixes.windowDays` to the user config and `followup-fixes show` reports 7 with its source. | PASS | `set windowDays 7` exited 0, wrote `{"followupFixes":{"windowDays":7}}` to the user file. `show` printed `"windowDays":7` with source `"user config"`. |
| 4 | `followup-fixes set windowDays 0` and `followup-fixes set fixPattern "("` exit 2 and write nothing. | PASS | `set windowDays 0` and `set fixPattern "("` both exited 2 with a validation message. `cmp` showed the user file unchanged. |
| 5 | A repo `.claude/sdlc-review.json` value for a `followupFixes` key wins over the user file, and `show` names the source. | PASS | A repo `.claude/sdlc-review.json` with `windowDays` 3 made `show` print `"windowDays":3` with source `"repo config"`, while the user file held 7. |
| 6 | `commands/followup-fixes.md` exists and `claude plugin validate .` exits 0. | PASS | `ls commands/followup-fixes.md` found the file, and `claude plugin validate .` exited 0. |
| 7 | `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 64  failed: 0` and exited 0. |
| 8 | In a scratch repo of 20 or more commits where one file (a version file) is in more than `hotFilePercent` of them, that file is not counted as overlap and the report names it as ignored; `followup-fixes set hotFilePercent 101` exits 2 and writes nothing. | PASS | A 23-commit repo with `VERSION` in every commit printed `escaped: 0` and `Ignored as hot files (in more than 30% of commits): VERSION (100%)`. `set hotFilePercent 101` exited 2 with `not an integer from 1 to 100`, and the user file was unchanged. |
| 9 | In a scratch repo where commits C1 then C2 both edit `a.txt` and a later `fix: a` edits `a.txt` inside the window, `--json` reports only C2 as escaped, not C1. | PASS | With C1, C2 and a later `fix: a` all on `a.txt`, `--json` listed `escapedCommits` with only the `C2` entry. |
| 10 | In a scratch repo, a fix commit whose subject contains `Sonar` is not counted as an escape; `--json` reports it under `gateFixCommits` and `rateWithGateFixes` includes it while `rate` does not. | PASS | With a `Sonar fixes` commit on `a.txt`, `--json` printed `"escaped": 0`, `"rate": 0`, `"rateWithGateFixes": 1`, `"gateFixCommits": 1`. |
| 11 | `followup-fixes set fixExcludePattern "("` exits 2 and writes nothing; `show` lists `fixExcludePattern` with its source. | PASS | `set fixExcludePattern "("` exited 2 with `not a valid regular expression`, and the file was unchanged. `show` lists `fixExcludePattern` with source `default`. |
| 12 | With default settings a subject containing `a fixed width` is not a fix commit, and a fix commit that touches only `features/*.md` files is not counted as a fix commit. | PASS | In r12, `make a fixed width` and `fix: notes` (touching only `features/x.md`) gave `"fixCommits": 0`, `"escaped": 0`, `"nonCodeFixCommits": 1`. |
| 13 | In a scratch repo with two merge-commit PRs on `main`, one containing a `Sonar fixes` commit and one not, `--json` reports `prs.merged` 2 and `prs.withGateFix` 1; in a repo with no merge commits it reports `prs.merged` 0 and the text output says squash merges are not grouped. | PASS | With two `--no-ff` merges and one `Sonar fixes` commit, `--json` printed `"merged": 2`, `"withGateFix": 1`. The no-merge repo printed `"merged": 0` and `PRs merged: 0 (no merge commits on the first-parent line; squash merges are not grouped)`. |
| 14 | `--rev <ref>` measures that ref instead of HEAD: in a scratch repo whose HEAD is on an old branch and whose `main` holds the recent commits, `--rev main` reports them and `--json` names the rev; an unknown ref exits 1 with a one-line error and `--rev` with no value exits 2. | PASS | With HEAD on `old`, the default run printed `"escaped": 0`, `"rev": "HEAD"`. `--rev main --json` printed `"escaped": 1`, `"rev": "main"`. `--rev nope` printed `followup-fixes: git failed: unknown ref nope` and exited 1. `--rev` with no value printed `--rev needs a value` and exited 2. |
| 15 | `node tools/make-history-fixture.js <dir> <spec.json>` builds a scratch git repo with the dated commits and one `--no-ff` merge the spec lists, and prints one JSON line naming the dir and HEAD; it exits 2 and writes nothing when `<dir>` is outside the system temp directory or is not empty; and `node tools/followup-fixes.js --repo <dir> --now <epoch> --json` on a fixture where commit A and a later `fix: a` edit `a.txt` reports `escaped` 1. | PASS | The fixture script printed `{"dir":"…/new","commits":2,"head":"6108c92…"}` and exited 0. `--repo &lt;dir&gt; --now &lt;Mar 1&gt; --json` printed `"escaped": 1`. A dir outside temp printed `&lt;dir&gt; must be under /tmp` and exited 2, with nothing created. A non-empty dir printed `exists and is not an empty directory` and exited 2. |

**Verdict**: PASS
