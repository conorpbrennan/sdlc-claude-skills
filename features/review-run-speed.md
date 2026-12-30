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
- commands/orchestrate.md
- commands/verify.md
- hooks/hooks.json
- skills/code-review-pre-commit/SKILL.md
- skills/plan-spec/reference.md
- src/hooks/lib/commit-command.js
- src/hooks/lib/review-markers.js
- src/hooks/lib/steps.js
- src/hooks/lib/suite-lock.js
- src/hooks/review-guard.js
- src/hooks/review-snapshot-cli.js
- src/hooks/test-commit-command.js
- src/hooks/test-review-guard.js
- src/hooks/test-review-snapshot.js
- src/hooks/test-steps.js
- src/test-implementer-brief-rules.js
- src/test-plugin-layout.js
- tools/suite-stamp.js
- tools/test-suite-stamp.js

## History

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
