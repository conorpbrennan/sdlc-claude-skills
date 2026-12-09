# Branch Review Skill Name Clash

**Requirement**: Make `/sdlc:branch-review` run the branch review instead of looping, by giving the skill a name that differs from the command.

**Started**: 2026-12-09
**Last updated**: 2026-12-09
**Branch**: branch-review-skill-name-clash

## Acceptance

1. Running `node src/test-branch-review-skill.js` exits 0, including the check that the skill name differs from the command name.
2. Running `node src/test-plugin-layout.js` exits 0 with `branch-review-run` in the shipped skill list.
3. `claude plugin validate .` exits 0 and lists the skill `sdlc:branch-review-run` and the command `sdlc:branch-review`.

## Files involved

- .claude-plugin/plugin.json
- CLAUDE.md
- commands/branch-review.md
- skills/branch-review-run/SKILL.md
- skills/branch-review-run/reviewer-prompt.md
- src/test-branch-review-skill.js
- src/test-plugin-layout.js

## History

<!-- populated on commit -->
