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

- 2026-12-29 `8bf13b9` — suite-stamp: restore only a coverage.xml the run wrote
  - .claude-plugin/plugin.json
  - README.md
  - commands/verify.md
  - skills/plan-spec/reference.md
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

- 2026-12-29 `02e2098` — suite-stamp: keep a green run reusable and drop it when an overlapping run ends red
  - .claude-plugin/plugin.json
  - README.md
  - agents/verifier.md
  - commands/verify.md
  - skills/plan-spec/reference.md
  - tools/suite-stamp.js
  - tools/test-suite-stamp.js

## Verification — 2026-12-29 @ 8bf13b9

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | After a green `suite-stamp.js run`, writing a plan run report under `run/reports/` or updating the tracker leaves `check` printing `REUSE`. | PASS | `node suite-stamp.js run --cmd-file green`, then wrote, appended to and deleted `run/tracker.md` and `run/reports/1-implementer-1.md`, running `check` after the writes and after the delete; each printed `REUSE: green 0 min ago on tree 87e87bd70d4a`, rc=0 (an added `other.txt` in the first scratch repo printed `RUN:`) |
| 2 | After a green run that wrote a coverage report, deleting or rewriting that report leaves `check` printing `REUSE` and restores the report the run left. | PASS | `run` of a command writing `coverage.xml`, then `rm coverage.xml` and separately `echo "<other/>" > coverage.xml`, then `check`; both printed `REUSE`, rc=0, and `coverage.xml` was back to `<cov run=1/>` with sha1 84e6fe58 as the run left it |
| 3 | When two runs of one command overlap and one of them ends red after the other ended green, `check` exits 1. | PASS | Two concurrent `run`s of one command, green ended first and red second, in both start orders; `check` printed `REUSE` rc=0 after the green end, then `RUN: no green run of this command is recorded` rc=1 after the red end |
| 4 | `node --test tools/test-suite-stamp.js` exits 0. | PASS | `node --test tools/test-suite-stamp.js; echo rc=$?` printed `rc=0`, with `# tests 8`, `# pass 8`, `# fail 0` |

**Verdict**: PASS
