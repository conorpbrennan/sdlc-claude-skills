# Sdlc Review Loop Fixes

**Requirement**: Fix the sdlc review loop per tmp/PLAN-sdlc-review-loop-fixes-2026-12-16.md: branch-review reports and splits that finish inside the turn budget, declared-refactor TDD trailer, Sonar tool and skill gaps, and a write-time complexity check.

**Started**: 2026-12-16
**Last updated**: 2026-12-18
**Branch**: sdlc-review-loop-fixes

## Acceptance

1. Running `bash tools/run-tests.sh` exits 0.
2. Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0.
3. Running `node src/hooks/branch-review-cli.js plan` prints `passFiles` and `excluded`.

## Files involved

- .claude-plugin/plugin.json
- .claude/hygiene-repos.json.example
- .claude/sdlc-review.json.example
- .claude/tdd-mandate.json.example
- README.md
- agents/sonar-reader.md
- commands/commit-prep.md
- hooks/hooks.json
- instructions/tdd-mandate-snippet.md
- skills/branch-review-run/SKILL.md
- skills/branch-review-run/reviewer-prompt.md
- skills/code-review-pre-commit/SKILL.md
- skills/plan-spec/reference.md
- skills/sonar-triage/SKILL.md
- src/hooks/branch-review-cli.js
- src/hooks/enforce-co-author.js
- src/hooks/lib/branch-report.js
- src/hooks/lib/branch-review.js
- src/hooks/lib/commit-message.js
- src/hooks/lib/complexity-ast.py
- src/hooks/lib/complexity.js
- src/hooks/lib/git-read.js
- src/hooks/lib/lock-drift.js
- src/hooks/lib/review-config.js
- src/hooks/lib/steps.js
- src/hooks/lib/tdd-order.js
- src/hooks/lib/verify-preflight.js
- src/hooks/post-edit-complexity.js
- src/hooks/pre-commit-hygiene.js
- src/hooks/pre-commit-review.js
- src/hooks/pre-pr-branch-review.js
- src/hooks/session-start-instructions.js
- src/hooks/test-branch-report.js
- src/hooks/test-branch-review-cli.js
- src/hooks/test-branch-review.js
- src/hooks/test-commit-message.js
- src/hooks/test-complexity.js
- src/hooks/test-lock-drift.js
- src/hooks/test-pre-commit-hygiene.sh
- src/hooks/test-pre-commit-review.js
- src/hooks/test-pre-pr-branch-review.js
- src/hooks/test-review-config.js
- src/hooks/test-session-start-instructions.js
- src/hooks/test-steps.js
- src/hooks/test-tdd-mandate.js
- src/hooks/test-verify-preflight.js
- src/test-branch-review-skill.js
- src/test-plugin-layout.js
- src/test-sonar-skill.js
- tools/lib/sonar.js
- tools/ruff-staged-lines.js
- tools/sonar-triage.js
- tools/test-ruff-staged-lines.js
- tools/test-sonar-triage.js

## History

- 2026-12-18 `4b2c972` — sdlc-review-loop-fixes: fix the round-3 branch review findings
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - README.md
  - agents/sonar-reader.md
  - commands/commit-prep.md
  - hooks/hooks.json
  - instructions/tdd-mandate-snippet.md
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - skills/code-review-pre-commit/SKILL.md
  - skills/plan-spec/reference.md
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-report.js
  - src/hooks/lib/tdd-order.js
  - src/hooks/lib/verify-preflight.js
  - src/hooks/post-edit-complexity.js
  - src/hooks/pre-commit-review.js
  - src/hooks/session-start-instructions.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-branch-review-cli.js
  - src/hooks/test-complexity.js
  - src/hooks/test-pre-commit-review.js
  - src/hooks/test-session-start-instructions.js
  - src/hooks/test-tdd-mandate.js
  - src/hooks/test-verify-preflight.js
  - src/test-branch-review-skill.js
  - src/test-plugin-layout.js
  - tools/ruff-staged-lines.js
  - tools/sonar-triage.js
  - tools/test-ruff-staged-lines.js

- 2026-12-18 `730e087` — sdlc-review-loop-fixes: fix the round-2 branch review findings
  - .claude-plugin/plugin.json
  - README.md
  - commands/commit-prep.md
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - skills/sonar-triage/SKILL.md
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-report.js
  - src/hooks/lib/complexity-ast.py
  - src/hooks/post-edit-complexity.js
  - src/hooks/pre-commit-review.js
  - src/hooks/session-start-instructions.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-branch-review-cli.js
  - src/hooks/test-complexity.js
  - src/hooks/test-pre-commit-review.js
  - src/hooks/test-session-start-instructions.js
  - src/test-branch-review-skill.js
  - tools/sonar-triage.js
  - tools/test-ruff-staged-lines.js

- 2026-12-17 `3d0bb38` — sdlc-review-loop-fixes: fix the five IMPORTANT findings of the branch review
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-report.js
  - src/hooks/lib/commit-message.js
  - src/hooks/pre-commit-review.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-branch-review-cli.js
  - src/hooks/test-commit-message.js
  - src/hooks/test-pre-commit-review.js
  - tools/sonar-triage.js
  - tools/test-ruff-staged-lines.js
  - tools/test-sonar-triage.js

- 2026-12-17 `b297504` — sdlc-review-loop-fixes S11a2 follow-up: the complexity hook is silent when an edit is ambiguous
  - .claude-plugin/plugin.json
  - README.md
  - src/hooks/post-edit-complexity.js
  - src/hooks/test-complexity.js

- 2026-12-17 `c6f07aa` — sdlc-review-loop-fixes S11c: a 4-line "Code shape" block at session start in opted-in repos
  - .claude-plugin/plugin.json
  - README.md
  - src/hooks/lib/steps.js
  - src/hooks/session-start-instructions.js
  - src/hooks/test-session-start-instructions.js
  - src/hooks/test-steps.js

- 2026-12-17 `d33abe1` — sdlc-review-loop-fixes S11b: implementer and reviewer prompts carry the complexity and test-writing rules
  - .claude-plugin/plugin.json
  - README.md
  - skills/plan-spec/reference.md
  - src/hooks/test-complexity.js

- 2026-12-17 `e5cee76` — sdlc-review-loop-fixes S11a2: a PostToolUse hook reports over-limit functions on the lines an edit touched
  - .claude-plugin/plugin.json
  - hooks/hooks.json
  - src/hooks/lib/steps.js
  - src/hooks/post-edit-complexity.js
  - src/hooks/test-complexity.js
  - src/hooks/test-steps.js
  - src/test-plugin-layout.js

- 2026-12-17 `6618f1a` — sdlc-review-loop-fixes S11a1: a cognitive-complexity scorer and an S5778 check (library only)
  - .claude-plugin/plugin.json
  - src/hooks/lib/complexity-ast.py
  - src/hooks/lib/complexity.js
  - src/hooks/test-complexity.js

- 2026-12-16 `813c65c` — sdlc-review-loop-fixes S10: the verify preflight flags S3, probe and cluster steps as needing live access
  - .claude-plugin/plugin.json
  - src/hooks/lib/verify-preflight.js
  - src/hooks/test-verify-preflight.js

- 2026-12-16 `d4ae7ed` — sdlc-review-loop-fixes S9: the Sonar reader gives three verdicts with evidence, in batches of 15
  - .claude-plugin/plugin.json
  - agents/sonar-reader.md
  - skills/sonar-triage/SKILL.md
  - src/test-sonar-skill.js

- 2026-12-16 `9bec852` — sdlc-review-loop-fixes S8: the Sonar tool reads the token from .env by name, and can accept and comment
  - .claude-plugin/plugin.json
  - README.md
  - tools/lib/sonar.js
  - tools/sonar-triage.js
  - tools/test-sonar-triage.js

- 2026-12-16 `896c232` — sdlc-review-loop-fixes cleanup: close the small review advisories of S1-S7b
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - .claude/tdd-mandate.json.example
  - README.md
  - instructions/tdd-mandate-snippet.md
  - src/hooks/lib/branch-report.js
  - src/hooks/lib/branch-review.js
  - src/hooks/lib/git-read.js
  - src/hooks/lib/lock-drift.js
  - src/hooks/lib/review-config.js
  - src/hooks/pre-commit-review.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-lock-drift.js
  - src/hooks/test-pre-commit-review.js
  - tools/ruff-staged-lines.js
  - tools/test-ruff-staged-lines.js

- 2026-12-16 `380dc8e` — sdlc-review-loop-fixes S7b: declared refactor docs, and the S7a gaps
  - .claude-plugin/plugin.json
  - .claude/tdd-mandate.json.example
  - README.md
  - instructions/tdd-mandate-snippet.md
  - skills/code-review-pre-commit/SKILL.md
  - src/hooks/pre-commit-review.js
  - src/hooks/test-pre-commit-review.js
  - src/test-plugin-layout.js

- 2026-12-16 `5e5f7e1` — sdlc-review-loop-fixes S7a: the TDD gate accepts a declared refactor
  - .claude-plugin/plugin.json
  - src/hooks/lib/tdd-order.js
  - src/hooks/pre-commit-review.js
  - src/hooks/test-pre-commit-review.js
  - src/hooks/test-tdd-mandate.js

- 2026-12-16 `4acf472` — sdlc-review-loop-fixes S6b: readCommitMessages reports dynamic
  - .claude-plugin/plugin.json
  - src/hooks/lib/commit-message.js
  - src/hooks/test-commit-message.js

- 2026-12-16 `8285031` — sdlc-review-loop-fixes S6: one shared reader returns a commit's message text
  - .claude-plugin/plugin.json
  - src/hooks/enforce-co-author.js
  - src/hooks/lib/commit-message.js
  - src/hooks/test-commit-message.js

- 2026-12-16 `ea395ec` — sdlc-review-loop-fixes S5: hygiene hook warns when a venv drifts from uv.lock
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - README.md
  - src/hooks/lib/lock-drift.js
  - src/hooks/pre-commit-hygiene.js
  - src/hooks/test-lock-drift.js
  - src/hooks/test-pre-commit-hygiene.sh

- 2026-12-16 `2806031` — sdlc-review-loop-fixes S4: ruff-sonar-class example check, scoped to staged lines
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - README.md
  - src/hooks/test-pre-commit-hygiene.sh
  - tools/ruff-staged-lines.js
  - tools/test-ruff-staged-lines.js

- 2026-12-16 `36f4af7` — sdlc-review-loop-fixes S3c: one table fills every reviewer placeholder
  - .claude-plugin/plugin.json
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - src/test-branch-review-skill.js

- 2026-12-16 `9191b80` — sdlc-review-loop-fixes S3b: close the round-2 gaps in the branch-review skill
  - .claude-plugin/plugin.json
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - src/test-branch-review-skill.js

- 2026-12-16 `c15e96a` — sdlc-review-loop-fixes S3: branch-review skill runs group passes in parallel
  - .claude-plugin/plugin.json
  - skills/branch-review-run/SKILL.md
  - skills/branch-review-run/reviewer-prompt.md
  - src/test-branch-review-skill.js

- 2026-12-16 `742e48a` — sdlc-review-loop-fixes S2: over-cap groups respect a file limit; excludePaths
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - README.md
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-review.js
  - src/hooks/lib/review-config.js
  - src/hooks/pre-pr-branch-review.js
  - src/hooks/test-branch-review-cli.js
  - src/hooks/test-branch-review.js
  - src/hooks/test-pre-pr-branch-review.js
  - src/hooks/test-review-config.js

- 2026-12-16 `1d2dbec` — sdlc-review-loop-fixes S1: check-report lists findings and files not read
  - .claude-plugin/plugin.json
  - src/hooks/branch-review-cli.js
  - src/hooks/lib/branch-report.js
  - src/hooks/test-branch-report.js
  - src/hooks/test-branch-review-cli.js

## Verification — 2026-12-17 @ b297504

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Running `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 71  failed: 0` and exited with `RC=0`. |
| 2 | Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0. | PASS | `claude plugin validate .` printed `Validation passed with warnings` and exited 0. `node tools/plugin-version.js check` exited 0. |
| 3 | Running `node src/hooks/branch-review-cli.js plan` prints `passFiles` and `excluded`. | PASS | `node src/hooks/branch-review-cli.js plan` exited 0. Its JSON output contained `"passFiles":25` and `"excluded":[]`. |

**Verdict**: PASS
