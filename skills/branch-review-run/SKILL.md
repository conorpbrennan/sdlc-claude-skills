---
name: branch-review-run
description: Review the whole branch against its base before the pull request, with a fresh reviewer that reads changed files whole and looks for defects that only show across files. Records the review marker that the gh pr create gate checks. Use before opening a PR on a repo where the branch-review gate is on.
argument-hint: "[no arguments]"
---

# Branch review

Run one cross-file review of the branch before the PR. It is report-only and
it never commits, pushes or opens the PR.

`<plugin>` is the grandparent of this skill's base directory (the directory
that holds `skills/`). The reviewer prompt is `reviewer-prompt.md` beside this
file. The reviewer criteria file is `<plugin>/agents/code-reviewer.md`.

## Run order

1. Plan. Run `node <plugin>/src/hooks/branch-review-cli.js plan` and read its
   JSON. On `ok: false`, stop and relay the `error`. Show `warnings` to the
   user, and show it if `dirty` is true (the review reads HEAD, so
   uncommitted edits are not reviewed).
2. Dispatch. Fill `reviewer-prompt.md` with the table below. Every cell has a
   value; "none" is a value. Each pass is a fresh sub-agent
   (`sdlc:code-reviewer-deep`, `model` from the plan, the filled prompt, and the
   absolute path of `<plugin>/agents/code-reviewer.md`). A round is the whole
   set of passes.

   | Placeholder | Group pass | Single pass (whole branch) | Cross-file pass | Follow-up (Not read) pass |
   |---|---|---|---|---|
   | `<repo>` | `toplevel` | `toplevel` | `toplevel` | `toplevel` |
   | `<base>` | `base` | `base` | `base` | `base` |
   | `<head>` | `head` | `head` | `head` | `head` |
   | `<plugin>` | the plugin path | the plugin path | the plugin path | the plugin path |
   | `<pass scope>` | files in <label> only (pass the group's `files` list) | all files | only the files named in the seams, interactions across directories only | only the files the original pass listed under Not read |
   | `<report path>` | a new temp file | a new temp file | a new temp file | a new temp file |
   | `<known findings>` | see the bullet below | see the bullet below | see the bullet below | see the bullet below |
   | `<pass files>` | none | none | the kept seam files | none |
   | `<pass file cap>` | none | none | the number `passFiles` from the plan | none |
   | `<deferred files>` | none | none | the seam files cut by the cap, or none when no seam file was cut | none |

   - Not over the cap (`overCap` false): dispatch ONE single pass.
   - Over the cap: one group pass per entry of `groups`. Each group holds at
     most `passLines` changed lines, unless it is one file. The group passes are
     read-only and may run in parallel, at most 4 at once. Each writes a
     `## Seams` section.
     The cross-file pass runs last, after every group pass has finished. Its
     file list is bounded: read the `## Seams` lines of every group report and
     list the files they name. The items after `None found, checked:` are not
     seam files. Keep at most `passFiles` (from the plan) of them, taking the
     seams that cross the most directories first. The reviewer does not read
     the cut files. If no group report has a seam line, the cross-file pass has
     no files and is skipped.
   - `<known findings>`: in the first round it is "none". In a later round run
     `node <plugin>/src/hooks/branch-review-cli.js known <every report of the
     last round>` and paste its output. It lists open CONFIRMED CRITICAL findings last, under `Open CRITICAL findings to re-check:`, so the reviewer re-checks them and re-reports any still open. It prints `none` first when no other finding is listed. Never fill it in the first round.
3. Check. The reviewer wrote its report to `<report path>` and already ran
   `check-report` on it. You rerun it as the verdict. Run
   `node <plugin>/src/hooks/branch-review-cli.js check-report <report path>`; add
   `--group` for a group pass, so a report with no `## Seams` section fails. Every
   report needs a `## Not read` section ("None" when empty). The
   verdict is that command's exit code, not the report's own trailer. A report
   with no valid trailer is FAIL. A FAIL whose `notRead` list is not empty
   (the `## Not read` section, files the reviewer was assigned and did not
   read) dispatches one follow-up pass over those files only, in the same
   round, with its own `<report path>`. The follow-up covers at most
   `passFiles` files. There is at most one follow-up per original pass, and it
   belongs to the pass that listed the files. If the follow-up report itself
   lists Not read files, the round is FAIL and goes to the owner; no third
   pass. Files under `## Seams deferred` are not Not read and need no
   follow-up. The follow-up is checked too.
4. PASS on every pass: run the `recipe` from the plan verbatim, with `round<n>`
   replaced by the round number. Never compose the marker yourself. Then
   record the round:
   `node "<plugin>/src/hooks/timing-log.js" review.completed agent=code-reviewer-deep round=<n> scope=branch pass=<label> verdict=PASS`
   with one line for each pass; `<label>` is the group label, `cross-file`,
   or `single` for a pass over the whole branch. A pass that failed only on
   `notRead` counts as PASS for the round when its follow-up pass PASSes;
   otherwise the round is FAIL. The follow-up's label is `<label>+notread`.
   Then stop. Do not commit, push or open the PR.
5. FAIL: show the findings to the user. Fix only with the user's permission
   (or a standing authorisation), through a fresh fix agent, never the
   reviewer. Then rerun on a fresh reviewer, up to `maxRounds` rounds. This is
   the two-round stop: after `maxRounds` FAILs, stop and ask the owner to choose
   between fixing and opening the PR with the gap named.

## Threat model

The gate guards honest mistakes, not adversarial shell. A finding about a
shape Claude would not write is ADVISORY, named as a gap and not chased.
