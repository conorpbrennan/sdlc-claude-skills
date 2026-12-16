# Reviewer Prompt Budget Split

**Requirement**: The branch-review reviewer prompt states the evidence format, a tool-call budget and a write-by line, has reviewers write the report to a file and run check-report themselves, and an over-cap review splits by changed lines with a size per pass instead of by top-level directory.

**Started**: 2026-12-16
**Last updated**: 2026-12-16
**Branch**: reviewer-prompt-budget-split

## Acceptance

1. `node src/hooks/branch-review-cli.js plan` on an over-cap branch returns `groups` where no group exceeds `passLines` changed lines unless it is one file, and every changed file is in exactly one group.
2. `branchReview.maxPassLines` (default 6000) is read by `review-config-cli.js` and shown in the plan as `passLines`.
3. `skills/branch-review-run/reviewer-prompt.md` contains the `path/file.ext:NN` format rule, a tool-call budget, a "start writing by call" line and the instruction to run `check-report` on the report file.
4. `bash tools/run-tests.sh` exits 0.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- README.md
- skills/branch-review-run/SKILL.md
- skills/branch-review-run/reviewer-prompt.md
- src/hooks/branch-review-cli.js
- src/hooks/lib/branch-review.js
- src/hooks/lib/review-config.js
- src/hooks/test-branch-review-cli.js
- src/hooks/test-branch-review.js
- src/hooks/test-review-config.js
- src/test-branch-review-skill.js

## History

- 2026-12-16 `393ffd2` — branch-review: reviewer prompt states evidence format and call budget; over-cap split by lines
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - README.md
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-review.js
  - src/hooks/lib/review-config.js
  - src/hooks/test-branch-review-cli.js
  - src/hooks/test-branch-review.js
  - src/hooks/test-review-config.js
  - src/test-branch-review-skill.js

## Verification — 2026-12-16 @ 4e86797

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `node src/hooks/branch-review-cli.js plan` on an over-cap branch returns `groups` where no group exceeds `passLines` changed lines unless it is one file, and every changed file is in exactly one group. | PASS | `BRANCH_REVIEW_REPOS_CONFIG=<scratch cfg> node src/hooks/branch-review-cli.js plan --repo <scratch>` printed `overCap` true and 139 changed lines. It returned 6 groups with line counts 21, 21, 26, 11, 41 and 19, which sum to 139. Each of the 7 files appears in exactly one group. The only group over 30 lines is `c`, which holds the single file `c/f4.txt` at 41 lines. |
| 2 | `branchReview.maxPassLines` (default 6000) is read by `review-config-cli.js` and shown in the plan as `passLines`. | PASS | `node src/hooks/review-config-cli.js branch-review --repo /tmp` printed `"maxPassLines":6000`, the default. With the scratch repo's config it printed `"maxPassLines":30`. The plan output showed `passLines` 30. |
| 3 | `skills/branch-review-run/reviewer-prompt.md` contains the `path/file.ext:NN` format rule, a tool-call budget, a "start writing by call" line and the instruction to run `check-report` on the report file. | PASS | `grep` on `skills/branch-review-run/reviewer-prompt.md` found the `path/file.ext:NN` evidence rule. It also found "Use at most 40 tool calls", "Start writing the report by call 30" and the instruction to run `branch-review-cli.js check-report <report path>`. |
| 4 | `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 64  failed: 0` and exited 0. |

**Verdict**: PASS
