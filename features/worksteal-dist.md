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

## Verification — 2026-12-22 @ 74dd729

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `git grep -n loadfile -- . ':!docs/plans' ':!features'` prints nothing. | PASS | `git grep -n loadfile -- . ':!docs/plans' ':!features'` printed nothing, and `echo grep_rc=$?` printed `grep_rc=1`. |
| 2 | `bash src/hooks/test-pre-commit-hygiene.sh` exits 0. | PASS | `bash src/hooks/test-pre-commit-hygiene.sh; echo hygiene_rc=$?` printed `hygiene_rc=0`. |
| 3 | `bash tools/run-tests.sh -j 4` reports `failed: 0`. | PASS | `bash tools/run-tests.sh -j 4` printed `Files: 72  failed: 0  elapsed: 28842 ms (-j 4)`, and `echo rc=${PIPESTATUS[0]}` printed `rc=0`. |

**Verdict**: PASS
