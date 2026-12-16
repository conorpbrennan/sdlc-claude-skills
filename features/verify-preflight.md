# Verify Preflight

**Requirement**: /sdlc:verify checks the acceptance criteria before it dispatches the verifier: it flags paths a criterion names that do not exist, flags criteria that need a deploy or an upload and offers to defer them, and the recorder's dirty-tree refusal honours an ignore list for untracked files.

**Started**: 2026-12-16
**Last updated**: 2026-12-16
**Branch**: verify-preflight

## Acceptance

1. `node src/hooks/verify-preflight-cli.js check` in a repo whose criterion names a backticked path that is not in HEAD prints a finding of kind `missing-path` naming that criterion number and the path, and exits 1.
2. The same command flags a criterion that mentions deploy, upload, live, production or staging as kind `needs-live`, and a repo with no findings exits 0 with `findings: []`.
3. `node src/hooks/verify-preflight-cli.js defer <n> --reason "<text>"` moves criterion n out of `## Acceptance` into a `## Deferred` section with the reason, leaves the other criteria in order, and `parseAcceptance` then returns one fewer criterion.
4. With `verify.ignorePaths` set to `["*.log"]` in sdlc-review.json, an untracked `daily.log` no longer makes `record-verification.js` refuse; a modified tracked `daily.log` still does.
5. `commands/verify.md` runs the preflight before dispatching the verifier and uses it in place of the bare `git status --porcelain` check.
6. `bash tools/run-tests.sh` exits 0.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- CLAUDE.md
- README.md
- commands/verify.md
- src/hooks/lib/feature-file.js
- src/hooks/lib/feature-record.js
- src/hooks/lib/review-config.js
- src/hooks/lib/verification.js
- src/hooks/lib/verify-preflight.js
- src/hooks/record-verification.js
- src/hooks/test-record-verification.js
- src/hooks/test-review-config.js
- src/hooks/test-verify-preflight.js
- src/hooks/verify-preflight-cli.js
- src/test-plugin-layout.js

## History

- 2026-12-16 `25bf290` — verify: preflight checks paths and live steps, defers criteria, honours an ignore list for untracked files
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - CLAUDE.md
  - README.md
  - commands/verify.md
  - src/hooks/lib/feature-file.js
  - src/hooks/lib/feature-record.js
  - src/hooks/lib/review-config.js
  - src/hooks/lib/verification.js
  - src/hooks/lib/verify-preflight.js
  - src/hooks/record-verification.js
  - src/hooks/test-record-verification.js
  - src/hooks/test-review-config.js
  - src/hooks/test-verify-preflight.js
  - src/hooks/verify-preflight-cli.js
  - src/test-plugin-layout.js
