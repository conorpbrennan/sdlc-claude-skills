# Feature: suite-reuse

## Requirement

Cut the time sdlc spends rerunning test suites, without dropping any check.

## Acceptance

1. `node --test tools/test-suite-stamp.js` passes.
2. `commands/verify.md` checks for a reusable green run before it tells the verifier to run the full suite.
3. `skills/plan-spec/SKILL.md` tells the orchestrator to check the stamp before rerunning the full suite.
4. `skills/plan-spec/reference.md` limits step gates to affected tests only when `affectedTestGates` is true.

## History

- 2026-12-29 `714bd38` — suite-stamp: refuse a command file with more than one line
  - .claude-plugin/plugin.json
  - README.md
  - commands/verify.md
  - skills/plan-spec/reference.md
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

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

## Verification — 2026-12-29 @ 714bd38

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `node --test tools/test-suite-stamp.js` passes. | PASS | `node --test tools/test-suite-stamp.js` printed `# tests 10`, `# pass 10`, `# fail 0`, rc=0 |
| 2 | `commands/verify.md` checks for a reusable green run before it tells the verifier to run the full suite. | PASS | `cat commands/verify.md` showed step 4 "Check for a full-suite run you can reuse" running `suite-stamp check --cmd-file <file>`, before step 5, which tells the verifier to run `suite-stamp run` only when step 4 did not exit 0, and otherwise says the suite "is not to be run again" |
| 3 | `skills/plan-spec/SKILL.md` tells the orchestrator to check the stamp before rerunning the full suite. | PASS | `sed -n '216,230p' skills/plan-spec/SKILL.md` printed "Do not rerun a green suite. Before running the plan's full-suite command yourself, run `node <suite-stamp> check --cmd-file <file>` ... Exit 0 is the result: quote its line and do not run the suite." |
| 4 | `skills/plan-spec/reference.md` limits step gates to affected tests only when `affectedTestGates` is true. | PASS | `sed -n '780,808p' skills/plan-spec/reference.md` printed "In a repo whose `.claude/sdlc-review.json` has `\"affectedTestGates\": true`, a step's GATE names the tests affected by its file set ... Without the key, gates are written as before."; a grep for `affected` in SKILL.md and reference.md matched no other gate-limiting rule |

**Verdict**: PASS
