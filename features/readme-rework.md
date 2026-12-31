# Readme Rework

**Requirement**: Completely rework the README so it is a short overview of sdlc, including model management and auto-handoff.

**Started**: 2026-12-31
**Last updated**: 2026-12-31
**Branch**: readme-rework

## Acceptance

1. `README.md` is a standalone overview of at most 130 lines that covers how a change flows, what is blocked, model management, auto-handoff and install.
2. Every relative link and section anchor in `README.md` resolves.
3. The former README is kept as `docs/reference.md`, and `node src/test-plugin-layout.js` and `node src/test-english-prose-skill.js` exit 0.

## Files involved

- .claude-plugin/plugin.json
- CLAUDE.md
- README.md
- docs/reference.md
- instructions/tdd-mandate-snippet.md
- src/test-english-prose-skill.js
- src/test-plugin-layout.js

## History

- 2026-12-31 `085ae26` — docs: short README overview; move the reference to docs/reference.md
  - .claude-plugin/plugin.json
  - CLAUDE.md
  - README.md
  - docs/reference.md
  - instructions/tdd-mandate-snippet.md
  - src/test-english-prose-skill.js
  - src/test-plugin-layout.js

## Verification — 2026-12-31 @ 085ae26

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `README.md` is a standalone overview of at most 130 lines that covers how a change flows, what is blocked, model management, auto-handoff and install. | PASS | `wc -l README.md` printed `113`; `cat README.md` showed a self-contained overview with sections "How a change flows", "What it blocks", "Model management", "Auto-handoff" and "Install" |
| 2 | Every relative link and section anchor in `README.md` resolves. | PASS | `python3 -I links.py <repo> README.md` (checks each relative target is tracked and each anchor matches a heading) printed `README.md relative_links 16 broken 0 []` |
| 3 | The former README is kept as `docs/reference.md`, and `node src/test-plugin-layout.js` and `node src/test-english-prose-skill.js` exit 0. | PASS | `diff <(git show 05a4f2e:README.md) docs/reference.md` (run via a temp file) showed only the title and one removed sentence changed; `node src/test-plugin-layout.js` printed `Results: 268 passed, 0 failed` with exit 0; `node src/test-english-prose-skill.js` exited 0 with PASS lines |

**Verdict**: PASS
