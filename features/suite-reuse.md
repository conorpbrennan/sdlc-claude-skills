# Feature: suite-reuse

## Requirement

Cut the time sdlc spends rerunning test suites, without dropping any check.

## Acceptance

1. `node --test tools/test-suite-stamp.js` passes.
2. `commands/verify.md` checks for a reusable green run before it tells the verifier to run the full suite.
3. `skills/plan-spec/SKILL.md` tells the orchestrator to check the stamp before rerunning the full suite.
4. `skills/plan-spec/reference.md` limits step gates to affected tests only when `affectedTestGates` is true.

## History

- 2026-12-29 `2cbd568` — Reuse a green full-suite run instead of running it again
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - README.md
  - agents/implementer.md
  - agents/verifier.md
  - commands/verify.md
  - skills/plan-spec/SKILL.md
  - skills/plan-spec/reference.md
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js
