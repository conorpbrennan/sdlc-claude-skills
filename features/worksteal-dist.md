# Worksteal Dist

**Requirement**: The xdist pytest recipe passes `--dist worksteal`, so a repo's own `addopts = "--dist worksteal"` is not overridden by the command line.

**Started**: 2026-12-22
**Last updated**: 2026-12-22
**Branch**: worksteal-dist

## Acceptance

1. `git grep -n loadfile -- . ':!docs/plans'` prints nothing.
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

<!-- populated on commit -->
