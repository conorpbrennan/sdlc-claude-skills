# Max Rounds 3

**Requirement**: Make the default number of code reviews 3, held in one constant.

**Started**: 2026-12-27
**Last updated**: 2026-12-27
**Branch**: max-rounds-3

## Acceptance

1. With no config file, pre-commit, branch and plan review all cap at 3 rounds.
2. The default cap is defined by one constant, DEFAULT_MAX_ROUNDS.
3. A config file value still overrides the default.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- CLAUDE.md
- README.md
- commands/max-rounds.md
- instructions/claude-md-snippet.md
- skills/branch-review-run/SKILL.md
- skills/code-review-pre-commit/SKILL.md
- skills/plan-spec/SKILL.md
- skills/plan-spec/reference.md
- src/hooks/lib/review-config.js
- src/hooks/test-pre-commit-review.js
- src/hooks/test-review-config.js
- src/test-branch-review-skill.js

## History

- 2026-12-27 `f4988c7` — Raise the default review round cap to 3, from one constant
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - CLAUDE.md
  - README.md
  - commands/max-rounds.md
  - instructions/claude-md-snippet.md
  - skills/branch-review-run/SKILL.md
  - skills/code-review-pre-commit/SKILL.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - src/hooks/lib/review-config.js
  - src/hooks/test-pre-commit-review.js
  - src/hooks/test-review-config.js
  - src/test-branch-review-skill.js

## Verification — 2026-12-27 @ b73220a

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | With no config file, pre-commit, branch and plan review all cap at 3 rounds. | PASS | `node probe.js <repo> default` (no config): hook said `Cap: 3 rounds`, approved a round3 marker, blocked round4 with `exceeds the cap of 3 (the default)`; `plan-review cap 3`; `branch-review maxRounds 3`; `branch-review-cli.js plan` gave maxRounds 3 |
| 2 | The default cap is defined by one constant, DEFAULT_MAX_ROUNDS. | PASS | In a copy of `src`, changed only `DEFAULT_MAX_ROUNDS = 3` to 7, then `node probe.js <copy> mutated-constant-7 '{}' 7,8`: hook, plan-review, branch-review and branch plan all gave 7, round7 approved, round8 blocked; `git grep` for numeric cap assignments in `src tools hooks` (tests excluded) matched only `review-config.js:46` |
| 3 | A config file value still overrides the default. | PASS | `node probe.js <repo>` with user config 5: all three gave 5, hook approved round5 and blocked round6; with repo config 1 over user 5: all three gave 1, hook blocked round2 with `exceeds the cap of 1` (the round1 probe used the deep agent, which is blocked in round 1, so it does not test the cap) |

**Verdict**: PASS
