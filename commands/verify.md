---
description: Verify the feature's acceptance criteria against HEAD with the read-only verifier, and record the result in the feature record
---

# Verify the Feature

Run the `sdlc:verifier` sub-agent on the current feature's acceptance
criteria and record the outcome. Run it after the pre-commit review and
before the PR.

## Arguments: $ARGUMENTS

None.

## Instructions

1. Resolve the feature record from the branch: `features/<branch>.md`
   under `git rev-parse --show-toplevel`. If the file is missing, or it
   has no `## Acceptance` section with numbered criteria, say so, point at
   `/sdlc:feature-new`, and stop.
2. Resolve the recorder path, first match wins:
   - `./src/hooks/record-verification.js` if `$PWD` is inside the
     `sdlc-claude-skills` source repo;
   - else the newest match of
     `~/.claude/plugins/cache/*/sdlc/*/src/hooks/record-verification.js`,
     e.g.
     `ls -t ~/.claude/plugins/cache/*/sdlc/*/src/hooks/record-verification.js | head -1`;
   - otherwise tell the user to install the `sdlc` plugin from the
     `sdlc-claude-skills` marketplace, and stop.

   Resolve the fixture script `make-history-fixture.js` the same way,
   first match wins:
   - `./tools/make-history-fixture.js` if `$PWD` is inside the
     `sdlc-claude-skills` source repo;
   - else `${CLAUDE_PLUGIN_ROOT}/tools/make-history-fixture.js` if
     `CLAUDE_PLUGIN_ROOT` is set and the file is present;
   - else the newest match of
     `~/.claude/plugins/cache/*/sdlc/*/tools/make-history-fixture.js`.

   If it is not found, the run continues and the verifier's prompt says no
   fixture script is available.
3. Run the preflight. Resolve `verify-preflight-cli.js` the same way as
   the recorder (the `src/hooks/` copy in the source repo, else the newest
   plugin-cache match), then run `node <preflight> check`. It prints one JSON
   line `{ ok, feature, findings, dirty }` and replaces a bare
   `git status --porcelain` check. `dirty` already leaves out feature
   records and untracked files matched by `verify.ignorePaths`.
   - `dirty` not empty: list the paths and stop. Verification is of HEAD, and
     the recorder is not run.
   - A `missing-path` finding: show the criterion number and the path and
     stop, so the owner fixes the record. The verifier is not dispatched.
   - A `needs-live` finding: list the criteria. Ask the owner which of them
     to defer and why. For each answer run
     `node <preflight> defer <n>... --reason "<text>"` (numbers are positions
     in the current Acceptance list), then re-run `check` and continue with
     the remaining criteria. Criteria the owner keeps are verified as they
     are. Deferred criteria are listed in the final message, with their
     reasons, never hidden.
   - Exit 2: show the stderr text and stop.
4. Check for a full-suite run you can reuse. Resolve `suite-stamp.js` the
   same way as the fixture script (under `tools/`). Write the full test
   command, with coverage, to a file in the session scratchpad: the repo's
   own full command (for a Python repo
   `XD=$(python -c 'import xdist' 2>/dev/null && printf -- '-n auto --dist worksteal' || echo 'WARNING: pytest-xdist missing; serial run' >&2); pytest $XD --cov --cov-branch --cov-report=xml -q`).
   If a plan names a full-suite command, use it character for character.
   Keep it on one line and join suites with `&&` only: nothing after the list, no suite in the background.
   Then run `node <suite-stamp> check --cmd-file <file>`. Exit 0 means that
   command already passed on this exact tree. `check` can write `coverage.xml`
   in the working tree: if that run wrote the file and it was changed or
   deleted since, it is put back. Exit 1 means it has to run. Exit 2: show the stderr text and stop.
5. Dispatch ONE `sdlc:verifier` sub-agent (`subagent_type:
   "sdlc:verifier"`). Its prompt carries the feature record path, the
   requirement, the acceptance criteria copied verbatim from the record
   with their numbers, and the HEAD sha (`git rev-parse HEAD`). Add
   nothing that rewords, summarises or reorders the criteria. The one
   addition is a precondition line, after the criteria and outside the
   numbering. When step 4 exited 0, quote its `REUSE:` line and say the full
   suite is already green on this tree and is not to be run again. Otherwise
   say: run `node <suite-stamp> run --cmd-file <file>` first, as a background
   command (it waits while another run on the host holds the lock, and wait plus
   run can pass the 10 minute foreground limit), run the full suite no other
   way, wait for it to finish before ending the turn, and report a failing
   suite as `VERIFY_GATE: FAIL`. Exit 2 with a `suite-stamp:` line that says the
   suite was not run means it did not run: report that reason in SUMMARY and end with `VERIFY_GATE: FAIL`. If it prints `SLOW:`, say so in
   SUMMARY; it does not fail the run. The per-commit hygiene gate runs only the
   tests that match the staged modules (hygiene pytest cost 436 min/week on
   19 Oct 2026, 22 min per commit in one large worktree), so this is where
   the whole suite is proven before the PR. The second permitted
   addition, after the precondition line and also outside the numbering,
   is one line giving the resolved fixture script path and saying that
   scratch repositories with dated commits may only be built with it (or
   that no fixture script is available).
6. Write the sub-agent's report verbatim, with the Write tool, to a file in
   the session scratchpad. Do not edit it.
7. Run `node <recorder> --report <file>` and show its output.
8. On FAIL (exit 1), list the FAIL and UNVERIFIED rows and stop. If there
   are none, show the report's SUMMARY.
   On a refusal (exit 2), show the reason and stop.
9. On PASS, say the feature record changed. To ship the evidence with the
   PR, the user stages the record and commits it as two separate
   commands. Committing it keeps the verification marker fresh, because the
   marker ignores feature records.
10. Never commit, never push and never open the PR on the user's behalf.

## Constraints

- Read-only except for the recorder, which writes the feature record and
  the marker, the preflight `defer`, which moves criteria to
  `## Deferred` in the feature record, and `suite-stamp.js check`, which can
  write `coverage.xml`.
- The criteria go to the verifier exactly as the record holds them: no
  rewording, summarising or reordering.
- Do not retry a FAIL or an UNVERIFIED row to coax a PASS.
