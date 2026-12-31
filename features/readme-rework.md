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

## Verification — 2026-12-31 @ 239c3cc

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `README.md` is a standalone overview of at most 130 lines that covers how a change flows, what is blocked, model management, auto-handoff and install. | PASS | `wc -l README.md` printed `113`; `cat README.md` showed a self-contained overview with sections "How a change flows", "What it blocks", "Model management", "Auto-handoff" and "Install" |
| 2 | Every relative link and section anchor in `README.md` resolves. | PASS | A Python probe under `mktemp -d` resolved each README link's file path and heading slug, and printed `relative 16 bad 0` with every link `OK` |
| 3 | The former README is kept as `docs/reference.md`, and `node src/test-plugin-layout.js` and `node src/test-english-prose-skill.js` exit 0. | PASS | `git show 085ae26^:README.md` piped to `diff - docs/reference.md` showed only the title and one intro sentence changed; `node src/test-plugin-layout.js` and `node src/test-english-prose-skill.js` printed `layout=0` and `prose=0` |

**Verdict**: PASS
