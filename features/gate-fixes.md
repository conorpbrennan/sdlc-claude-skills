# Gate Fixes

**Requirement**: Gates block on a timeout or crash, say the TDD block at edit time, and run in CI.

**Started**: 2026-12-28
**Last updated**: 2026-12-28
**Branch**: gate-fixes

## Files involved

- .claude-plugin/plugin.json
- .claude/hygiene-repos.json.example
- README.md
- src/hooks/post-edit-tdd-note.js
- src/hooks/pre-commit-hygiene.js
- src/hooks/test-post-edit-tdd-note.js
- src/hooks/test-pre-commit-hygiene.sh
- src/test-plugin-layout.js

## History

- 2026-12-28 `d952ca0` — Fix five review findings on the gate branch
  - .claude-plugin/plugin.json
  - .claude/hygiene-repos.json.example
  - README.md
  - src/hooks/post-edit-tdd-note.js
  - src/hooks/pre-commit-hygiene.js
  - src/hooks/test-post-edit-tdd-note.js
  - src/hooks/test-pre-commit-hygiene.sh
  - src/test-plugin-layout.js
