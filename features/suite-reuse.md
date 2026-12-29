# Feature: suite-reuse

## Requirement

Cut the time sdlc spends rerunning test suites, without dropping any check.

## Acceptance

1. `node --test tools/test-suite-stamp.js` passes.
2. `commands/verify.md` checks for a reusable green run before it tells the verifier to run the full suite.
3. `skills/plan-spec/SKILL.md` tells the orchestrator to check the stamp before rerunning the full suite.
4. `skills/plan-spec/reference.md` limits step gates to affected tests only when `affectedTestGates` is true.
