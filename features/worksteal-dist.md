# Worksteal Dist

**Requirement**: The xdist pytest recipe passes `--dist worksteal`, so a repo's own `addopts = "--dist worksteal"` is not overridden by the command line.

**Started**: 2026-12-22
**Last updated**: 2026-12-22
**Branch**: worksteal-dist

## Acceptance

1. `git grep -n loadfile -- . ':!docs/plans' ':!features'` prints nothing.
2. `bash src/hooks/test-pre-commit-hygiene.sh` exits 0.
3. `bash tools/run-tests.sh -j 4` reports `failed: 0`.

## Files involved

- .claude-plugin/plugin.json
- .claude/hygiene-repos.json.example
- README.md
- commands/commit-prep.md
- commands/verify.md
- instructions/hygiene-snippet.md
- skills/code-review-pre-commit/SKILL.md
- src/hooks/test-pre-commit-hygiene.sh

## History

- 2026-12-22 `80925a3` — xdist recipe: pass --dist worksteal, not loadfile, so a repo's own addopts is not overridden
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - README.md
  - commands/commit-prep.md
  - commands/verify.md
  - instructions/hygiene-snippet.md
  - skills/code-review-pre-commit/SKILL.md
  - src/hooks/test-pre-commit-hygiene.sh

## Verification — 2026-12-22 @ 80925a3

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `git grep -n loadfile -- . ':!docs/plans'` prints nothing. | FAIL | `git grep -n loadfile -- . ':!docs/plans'` printed `features/worksteal-dist.md:11:1. ...loadfile...` and `features/worksteal-dist.md:28:- 2026-12-22 80925a3 — ... not loadfile ...`, with exit 0 (matches found), so the output is not empty |
| 2 | `bash src/hooks/test-pre-commit-hygiene.sh` exits 0. | PASS | `bash src/hooks/test-pre-commit-hygiene.sh >/dev/null 2>&1; echo rc=$?` printed `rc=0` |
| 3 | `bash tools/run-tests.sh -j 4` reports `failed: 0`. | PASS | `bash tools/run-tests.sh -j 4` printed `Files: 72  failed: 0  elapsed: 52834 ms (-j 4)`, exit 0 |

**Verdict**: FAIL
- The verifier ended the report with VERIFY_GATE: FAIL.
- Row 1 is FAIL.
