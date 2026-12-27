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
