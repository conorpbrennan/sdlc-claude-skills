# Defer Tests Only Review

**Requirement**: Say why each review was asked for, and let a tests-only commit wait for the review of the implementation commit that follows it.

**Started**: 2026-12-29
**Last updated**: 2026-12-29
**Branch**: defer-tests-only-review

## Acceptance

1. A review-required block writes a `hook.end` timing line whose `detail` names the marker state: `no-marker` on a first ask, `pass-other-diff` when the diff changed after a PASS, `pass-expired` when a PASS aged out.
2. `python3 tools/analyze-review-timing.py --days 0` prints a `Review asks` section that counts first asks, asks for a changed diff and repeats for the same diff, and the PASS markers voided by a changed diff.
3. With `"deferTestsOnlyReview": true` in the user `sdlc-review.json`, a commit whose staged code is only test files that add test code is approved with `via` `tests-only-deferred`.
4. With the key absent, false, malformed, or set only in the repo file, the same commit is blocked as `review-required`.
5. With the key on, the review-required message for the commit after a tests-only commit names that commit's sha and tells the reviewer to read it with `git show`.
