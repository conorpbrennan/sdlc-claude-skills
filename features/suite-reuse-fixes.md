# Suite Reuse Fixes

**Requirement**: Make a green full-suite run reusable in a normal plan run and `/sdlc:verify`, and not reusable when an overlapping run ends red after it.

**Started**: 2026-12-29
**Last updated**: 2026-12-29
**Branch**: suite-reuse-fixes

## Acceptance

1. After a green `suite-stamp.js run`, writing a plan run report under `run/reports/` or updating the tracker leaves `check` printing `REUSE`.
2. After a green run that wrote a coverage report, deleting or rewriting that report leaves `check` printing `REUSE` and restores the report the run left.
3. When two runs of one command overlap and one of them ends red after the other ended green, `check` exits 1.
4. `node --test tools/test-suite-stamp.js` exits 0.

## Files involved

- .claude-plugin/plugin.json
- README.md
- agents/verifier.md
- commands/verify.md
- skills/plan-spec/reference.md
- tools/suite-stamp.js
- tools/test-suite-stamp.js

## History

- 2026-12-29 `02e2098` — suite-stamp: keep a green run reusable and drop it when an overlapping run ends red
  - .claude-plugin/plugin.json
  - README.md
  - agents/verifier.md
  - commands/verify.md
  - skills/plan-spec/reference.md
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js
