# Earlier Commit Feedback

**Requirement**: Tell Claude at edit time that the TDD gate will block the commit, and record why each command-shape and TDD block fired.

**Started**: 2026-12-28
**Last updated**: 2026-12-28
**Branch**: earlier-commit-feedback

## Acceptance

1. After an Edit of an implementation file in a repo with no uncommitted test change, `post-edit-tdd-note.js` prints one PostToolUse note that names the file, `no_tests` and `code_first`. A second such edit before the next commit prints nothing.
2. The hook prints nothing and exits 0 for a test file, a docs file, a tree that already holds a test change, the `tdd-edit-note` step off, the `tdd` area off, and malformed stdin.
3. A `git add x && git commit -m x` block writes a `hook.end` timing line with `via` `command-unreliable`, a `detail` that names the cause and an `agent`.
4. `python3 tools/analyze-review-timing.py --days 0` prints a `Blocks by cause:` section and a `Log covers:` line for a log that holds such lines.
5. `post-commit-feature.js` writes no timing line for a Bash command that is not a commit.
