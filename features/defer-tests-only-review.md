# Defer Tests Only Review

**Requirement**: Say why each review was asked for, and let a tests-only commit wait for the review of the implementation commit that follows it.

**Started**: 2026-12-29
**Last updated**: 2026-12-29
**Branch**: defer-tests-only-review

## Acceptance

1. A review-required block writes a `hook.end` timing line whose `detail` names the marker state: `no-marker` on a first ask, `pass-other-diff` when the diff changed after a PASS, `pass-expired` when a PASS aged out.
2. `python3 tools/analyze-review-timing.py --days 0` prints a `Review asks` section that counts first asks, asks for a changed diff and repeats for the same diff, and the PASS markers voided by a changed diff.
3. Unless the user `sdlc-review.json` sets `"deferTestsOnlyReview": false`, a commit whose staged code is only test files that add test code is approved with `via` `tests-only-deferred`.
4. With the key false or malformed, or the user file unreadable or corrupt, the same commit is blocked as `review-required`. A repo file that sets the key is ignored.
5. With the key on, the review-required message for the commit after a tests-only commit names that commit's sha and tells the reviewer to read it with `git show`.

## History

- 2026-12-29 `e1694e5` — review-timing: call the voided PASS count an estimate
  - .claude-plugin/plugin.json
  - README.md
  - tools/analyze-review-timing.py
  - tools/test-analyze-review-timing.js

- 2026-12-29 `3fead0a` — tests-only deferral: review renames, exempt source and amends; show config warnings
  - .claude-plugin/plugin.json
  - README.md
  - skills/code-review-pre-commit/SKILL.md
  - src/hooks/pre-commit-review.js
  - src/hooks/test-defer-tests-only.js

- 2026-12-29 `6a78b1e` — deferTestsOnlyReview: on by default
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - CLAUDE.md
  - README.md
  - src/hooks/lib/review-config.js
  - src/hooks/pre-commit-review.js
  - src/hooks/test-defer-tests-only.js
