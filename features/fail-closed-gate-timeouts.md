# Fail Closed Gate Timeouts

**Requirement**: A review or hygiene gate that times out or crashes blocks the commit, and CI runs the tests on every pull request.

**Started**: 2026-12-27
**Last updated**: 2026-12-27
**Branch**: fail-closed-gate-timeouts

## Acceptance

1. In `hooks/hooks.json`, `pre-commit-review.js` and `pre-commit-hygiene.js` both set `"onFailure": "block"`.
2. The `pre-commit-review.js` hook timeout is at least the default coverage wait plus 30 s, and `node src/test-plugin-layout.js` fails when it is not.
3. `bash tools/run-tests.sh` exits 0 on a machine with pytest installed.
4. `.github/workflows/ci.yml` runs `bash tools/run-tests.sh` on every pull request and on every push to `main`.
