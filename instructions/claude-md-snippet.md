## Auto Code Review Triggers

The pre-commit hook decides whether to dispatch a review and, if so, which
shape. Claude only acts when the hook blocks; fast-path approvals happen
silently inside the hook.

**Stage and commit in separate Bash commands.** The pre-commit hooks read
the index before the command runs, so `git add x && git commit`,
`git commit -a`, `git commit -m msg <path>`, `git checkout b && git commit`,
`cd elsewhere && git commit`, or a commit inside `bash -c "..."` is blocked
outright (`PRE_COMMIT_GATE`). `--amend` is gated too. Never commit through a
script, Makefile target or package script: the gates cannot see inside those.

When the hook does block, the block reason carries one of two shapes:

- **Gap-patching** (thresholds failed, `coverage.xml` present): dispatch ONE
  sub-agent using the `<gap-patching-mode>` prompt in
  `sdlc:code-review-pre-commit`, with the thresholds and uncovered lines
  from the message. No scope review alongside, and no marker: on PASS the
  new tests are not staged yet, so the user stages them (`git add`, its own
  command) and retries. Its report ends `GAP_PATCH: PASS` or
  `GAP_PATCH: FAIL`: it is not a review, so it never licenses the marker.
- **Scope review** (everything else): run `/sdlc:code-review-pre-commit --fresh`.
  ONE `sdlc:code-reviewer` sub-agent on the staged diff, on the model the
  block message names (default Sonnet; see `sdlc-review.json`). Never `--deep`
  on round 1: it selects `sdlc:code-reviewer-deep` (default Opus) for reruns.

The scope review ends with `TDD_GATE: PASS` or `TDD_GATE: FAIL` on the
last line. Only that trailer, from that review, licenses the marker.

On a scope review's **PASS**, first run `review-snapshot-cli.js` (path in the
block message) and compare its `staged` hash with the report's
`REVIEWED_STAGED` line. If they differ, the report has no such line, or the
command fails, do not write the marker: show both values and rerun the review.
If equal, run the block message's `printf` command verbatim, replacing
`code-reviewer:round1` with the bare agent name (no `sdlc:` prefix) and the
round used. Do not compose a marker command by hand.

On **FAIL**, do NOT write the marker. Surface the failing items and fix
with user permission. Rerun on `sdlc:code-reviewer-deep`. The hook refuses a
round-1 marker from `code-reviewer-deep`. After `maxRounds` FAILs stop
and ask the user to fix-and-rerun or to accept with the gap named in the commit message.

**Stop after the marker is written.** Completing a review does not grant
permission to commit -- wait for the user.
