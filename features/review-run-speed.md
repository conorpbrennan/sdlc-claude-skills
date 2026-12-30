# Review Run Speed

**Requirement**: Stop wasted review rounds and slow test runs.

**Started**: 2026-12-30
**Last updated**: 2026-12-30
**Branch**: review-run-speed

## Acceptance

1. `node src/hooks/test-commit-command.js` exits 0, and the block message for a run-time-computed program name says to write it out literally.
2. `agents/implementer.md`, `skills/plan-spec/reference.md` and `commands/orchestrate.md` each hold the three implementer brief rules.
3. A reviewer snapshot is unchanged by a new untracked file and differs after a second unstaged edit to a staged file (`node src/hooks/test-review-snapshot.js` exits 0).
4. An edit to a tracked file in a tree under review is denied, and allowed after the reviewer stops (`node src/hooks/test-review-guard.js` exits 0).
5. Two `suite-stamp.js run` calls at once do not overlap (`node --test tools/test-suite-stamp.js` exits 0).

## Files involved

- .claude-plugin/plugin.json
- CLAUDE.md
- README.md
- agents/code-reviewer-deep.md
- agents/code-reviewer.md
- agents/implementer.md
- agents/verifier.md
- commands/orchestrate.md
- commands/verify.md
- hooks/hooks.json
- instructions/claude-md-snippet.md
- skills/branch-review-run/reviewer-prompt.md
- skills/code-review-pre-commit/SKILL.md
- skills/plan-spec/SKILL.md
- skills/plan-spec/reference.md
- src/hooks/lib/branch-report.js
- src/hooks/lib/commit-command.js
- src/hooks/lib/review-markers.js
- src/hooks/lib/steps.js
- src/hooks/lib/suite-lock.js
- src/hooks/pre-commit-review.js
- src/hooks/review-guard.js
- src/hooks/review-snapshot-cli.js
- src/hooks/test-branch-report.js
- src/hooks/test-commit-command.js
- src/hooks/test-pre-commit-review.js
- src/hooks/test-review-guard.js
- src/hooks/test-review-snapshot.js
- src/hooks/test-steps.js
- src/test-branch-review-skill.js
- src/test-implementer-brief-rules.js
- src/test-plugin-layout.js
- tools/suite-stamp.js
- tools/test-suite-stamp.js

## History

- 2026-12-30 `2053dce` — review: keep foreign files in a lock dir and leave no stuck guard
  - .claude-plugin/plugin.json
  - README.md
  - commands/orchestrate.md
  - src/hooks/lib/suite-lock.js
  - src/hooks/review-guard.js
  - src/hooks/test-review-guard.js
  - tools/test-suite-stamp.js

- 2026-12-30 `9bc4113` — suite-stamp: keep the live split index and read names byte for byte
  - .claude-plugin/plugin.json
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

- 2026-12-30 `70e0abd` — review: fix round 2 branch review findings
  - .claude-plugin/plugin.json
  - README.md
  - agents/implementer.md
  - agents/verifier.md
  - commands/verify.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - src/test-plugin-layout.js
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

- 2026-12-30 `f8ed33c` — review: add the staged-hash compare to the session instructions
  - .claude-plugin/plugin.json
  - README.md
  - agents/implementer.md
  - instructions/claude-md-snippet.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - src/test-plugin-layout.js

- 2026-12-30 `aa6d222` — review: bring README and run instructions up to date
  - .claude-plugin/plugin.json
  - README.md
  - agents/implementer.md
  - agents/verifier.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - src/hooks/pre-commit-review.js
  - src/hooks/test-pre-commit-review.js
  - src/test-plugin-layout.js
  - tools/suite-stamp.js

- 2026-12-30 `d84ab3b` — review: fix seven branch review findings
  - .claude-plugin/plugin.json
  - README.md
  - agents/implementer.md
  - agents/verifier.md
  - commands/verify.md
  - skills/branch-review-run/reviewer-prompt.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - src/hooks/lib/branch-report.js
  - src/hooks/review-guard.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-review-guard.js
  - src/hooks/test-review-snapshot.js
  - src/test-branch-review-skill.js
  - src/test-plugin-layout.js

- 2026-12-30 `b16db3b` — suite-stamp: run one full suite at a time on a machine
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - README.md
  - agents/implementer.md
  - commands/verify.md
  - skills/plan-spec/reference.md
  - src/hooks/lib/suite-lock.js
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

- 2026-12-30 `9943445` — review-guard: deny edits to a tree while it is under review
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - README.md
  - commands/orchestrate.md
  - hooks/hooks.json
  - skills/code-review-pre-commit/SKILL.md
  - src/hooks/lib/review-markers.js
  - src/hooks/lib/steps.js
  - src/hooks/review-guard.js
  - src/hooks/test-review-guard.js
  - src/hooks/test-steps.js
  - src/test-plugin-layout.js

- 2026-12-30 `fa2cdb4` — review: compare a staged-diff snapshot instead of the porcelain status
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - README.md
  - agents/code-reviewer-deep.md
  - agents/code-reviewer.md
  - skills/code-review-pre-commit/SKILL.md
  - src/hooks/review-snapshot-cli.js
  - src/hooks/test-review-snapshot.js
  - src/test-plugin-layout.js

- 2026-12-30 `2613753` — implementer briefs: three rules for round-one faults
  - .claude-plugin/plugin.json
  - agents/implementer.md
  - commands/orchestrate.md
  - skills/plan-spec/reference.md
  - src/test-implementer-brief-rules.js

- 2026-12-30 `4d13209` — commit gate: say to write a computed program name literally
  - .claude-plugin/plugin.json
  - src/hooks/lib/commit-command.js
  - src/hooks/test-commit-command.js

## Verification — 2026-12-30 @ b16db3b

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `node src/hooks/test-commit-command.js` exits 0, and the block message for a run-time-computed program name says to write it out literally. | PASS | `node src/hooks/test-commit-command.js` gave rc=0, "309 passed, 0 failed"; `$GIT commit -m x` fed to `pre-commit-review.js` returned deny with "a command name is computed at run time ... Write the program name and git subcommand out literally" |
| 2 | `agents/implementer.md`, `skills/plan-spec/reference.md` and `commands/orchestrate.md` each hold the three implementer brief rules. | PASS | `node src/test-implementer-brief-rules.js` gave rc=0 with 10 PASS lines; `grep -n` showed all three rules in `agents/implementer.md` (31-37), `skills/plan-spec/reference.md` (1312-1318) and `commands/orchestrate.md` (52-58) |
| 3 | A reviewer snapshot is unchanged by a new untracked file and differs after a second unstaged edit to a staged file (`node src/hooks/test-review-snapshot.js` exits 0). | PASS | `node src/hooks/test-review-snapshot.js` gave rc=0, "27 passed, 0 failed", including "new untracked file: reviewed same" and "second edit to a staged file, not staged: reviewed differs"; `review-snapshot-cli.js` run before and after adding `new.txt` in a scratch repo printed identical lines |
| 4 | An edit to a tracked file in a tree under review is denied, and allowed after the reviewer stops (`node src/hooks/test-review-guard.js` exits 0). | PASS | `node src/hooks/test-review-guard.js` gave rc=0, "50 passed, 0 failed"; in a scratch repo, `review-guard.js` fed an Edit of tracked `a.txt` printed nothing before dispatch, "A review is running on this tree" after dispatch and SubagentStart, and nothing after SubagentStop |
| 5 | Two `suite-stamp.js run` calls at once do not overlap (`node --test tools/test-suite-stamp.js` exits 0). | PASS | `node --test tools/test-suite-stamp.js` gave rc=0, "pass 8, fail 0"; two concurrent `suite-stamp.js run` calls (SDLC_SUITE_LOCK_DIR in temp) printed "WAITING for .../lock", both rc=0, A ended at ...351.11 and B started at ...351.20 |

**Verdict**: PASS
