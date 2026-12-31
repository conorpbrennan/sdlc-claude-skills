## TDD Mandate

**Write the test first.** The `pre-commit-review` hook enforces this in every
repository by default -- it is not advisory, and there is no per-commit override.

The gate reads the session transcript to see which file you edited first, and
blocks two shapes:

- **`code_first`** -- an implementation file was edited before its test. Blocked.
- **`no_tests`** -- implementation files are staged with no test file in the diff
  at all. Blocked.

When edit order is unknown the order check is skipped, but a test must still be present.

So the working order for any code change is: write the failing test, then the
implementation, then stage both together. Splitting them across two commits also
works: commit the test alone first (it must add test code), then the
implementation as the very next commit. That is also the way out of a
`code_first` block.

**Declared refactor** (covered by tests): put this line in its own paragraph, last or before the
`Co-Authored-By:`/`Signed-off-by:` trailers:
`Refactor: pull a constant out; covered by tests/test_app.py::test_add`.
Each ref: a test file in HEAD, unchanged in the commit; `::name` must be in HEAD's copy. With review on, the full review runs the refs and FAILs a behaviour change. Works with `-m` and `-F file`, not `-m "$(cat <<EOF`.
Off: `"declared_refactor": false` in `~/.claude/tdd-mandate.json`.

**What is exempt.** Anything the review gate would not call code. The rule is
inverted rather than a second list: if a path is not in `SOURCE_EXTENSIONS`
(`src/hooks/lib/source-files.js`), no test is required. That covers docs, data,
markup, config, lockfiles, dotfiles and extensionless files.

Everything that IS code needs a test, shell scripts included.

To exempt a path, add it to `exempt_paths` in `~/.claude/tdd-mandate.json`
(a trailing slash makes it a directory prefix).

What counts as a test: the TDD mandate section of the sdlc plugin's `docs/reference.md`.

A new row in an existing test table satisfies the mandate (any added non-comment line counts).

If a commit is blocked and you believe the gate is wrong, say so rather than
working around it. To exempt a repository deliberately:
`touch .claude/tdd-mandate.disabled`, or add its path to `exempt_repos` in
`~/.claude/tdd-mandate.json`.
