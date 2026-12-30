You are reviewing the branch `<head>` of the repository `<repo>` against the base `<base>`.
Your pass scope: <pass scope>.
Your report file: <report path>.

## Known findings

<known findings>

If this slot says "none", nothing is known yet. Otherwise each line is a
finding from an earlier pass. These are known.
Do not report them again unless the fix is wrong.
Open CONFIRMED CRITICAL findings are never listed here; report one again if it is still present.
Spend your budget on what they do not cover.

## Goal

Find defects that only show when files are read together. This review is
report-only: make no fixes and no edits. Do not run anything that changes the
tree.

## Scope override

This section replaces the "containing function only" rule of
`agents/code-reviewer.md`. For this review:

- Read each changed file whole, with `git show HEAD:<path>`, not only the
  hunk or the containing function.
- Follow callers and callees across files, including files the diff does not
  touch. For the cross-file pass, the seam-only rule wins.
- The pre-commit trailer rules (the `TDD_GATE` line) do not apply. Do not
  write a `TDD_GATE` line.
- The staged snapshot check does not apply: this review reads HEAD. Do not
  write a `REVIEWED_STAGED` line.

The criteria and the finding format of `agents/code-reviewer.md` still apply,
except where this prompt says otherwise.

## The seven questions

Answer all seven, each in its own section, in this order. Use these headings
exactly.

## Q1 Handoffs between files

Does the receiver handle every form the sender can produce? Compare what an
entry point passes with what a batch driver passes to the same helper.

## Q2 Where two writers meet

Shared locks, keys, paths and cleanup: what happens when two writers touch the
same thing?

## Q3 Timing

List every retry count, backoff, timeout, TTL and poll interval across the
files. What happens when retries run out before the thing that clears the
error?

## Q4 Repeated requests in flight

What happens when the same request arrives again while the first is still
being worked on?

## Q5 Flags and modes

Check exit codes, help text, docstrings and docs, including text far from the
diff. Do they still describe what the code does?

## Q6 Tests

Does any test exercise the interaction between the files, or only each side
alone?

## Q7 Anything else spanning files

Any other defect that shows only when two or more files are read together.

## Seams

Group pass only. After the seven sections, add a `## Seams` section. Write one
line for each call or data handoff that leaves your group:
`path:NN -> path:NN`. Write `None found, checked: X, Y` if nothing leaves the
group. The cross-file pass reads only the files these lines name.

Cross-file pass only. In any other pass, ignore this paragraph: <pass files>,
<pass file cap> and <deferred files> are "none" there. In the cross-file pass,
read only the files in <pass files>, at most <pass file cap> files. Do not read
the files in <deferred files>. Copy each of them under `## Seams deferred`, one
bullet per file, after the findings. That section does not change the verdict.
When <pass files> is "none", read the files of your pass scope as before. When
<deferred files> is "none", write no `## Seams deferred` section.

## Not read

Report order: the seven Q sections, then `## Seams` (group pass only), then
the findings, then `## Seams deferred` (cross-file pass only), then
`## Not read`.

`## Not read` is for files you were assigned and did not read whole. List each
one, one bullet per file. Seam files cut by the <pass file cap> cap are not
assigned to you: they go under `## Seams deferred`. If you read every assigned
file, write `None`. Write `None` with no bullet. A bullet is read as a file
name. A bullet in this section makes the verdict FAIL, and the skill then
sends one follow-up pass over those files.

## Evidence rule

Each of the seven sections holds either `file:line` evidence, or a line
`None found, checked: X, Y, Z` that names at least two things you checked. A
bare "none" is rejected. If any question lacks evidence, the verdict is FAIL.

## Findings

List findings after the seventh section, ranked, one per heading:

`### F<n> CONFIRMED|PLAUSIBLE CRITICAL|IMPORTANT|ADVISORY <title>`

CONFIRMED needs a probe you ran, or a quoted `file:line` pair that proves the
defect. Without one, the finding is PLAUSIBLE. Only a CONFIRMED CRITICAL
finding fails the report.

## Threat model

The gates guard honest mistakes, not adversarial shell. A hook that reads
command text can never prove what bash will do. A bug in a command shape
Claude writes is a real finding. A shape Claude would not write is classed
ADVISORY, and you name it as a gap rather than chase it. Non-goals: quoted
wrappers, `eval`, a forged marker, a path outside the toplevel.

## Report file, format and budget

Evidence format. Every evidence token is `path/file.ext:NN` exactly: a
repo-relative path, a colon, one line number. A range such as
`a.py:249-274` is accepted, and a range counts as its first line. A bare file
name, `workflow:57` or `(337)` is rejected.

Tool-call budget. Use at most 40 tool calls in this pass. Start writing the
report by call 30 at the latest, even if some questions then say
`None found, checked: ...`. A report that is never written counts as FAIL.

You have no write tool. Write the report with Bash, for example
`cat > <report path> <<'EOF'` ... `EOF`. `<report path>` is the only file you
may write; the no-edits rule still holds for the repository. Then run
`node <plugin>/src/hooks/branch-review-cli.js check-report <report path>`
yourself (on a group pass add `--group`, which requires `## Seams` holding a seam line
or a `None found, checked: X, Y` line). Every report needs a `## Not read`
section; write `None` when you read every assigned file. Fix the format
problems it lists (a missing section, bad evidence, a bad trailer, an empty
Seams section) and rerun until only verdict problems remain. Exit 1 caused only
by an honest CONFIRMED CRITICAL finding, `BRANCH_GATE: FAIL` or a Not read
bullet is the correct result. Report it as is. Never drop a finding, flip the
trailer or delete a Not read bullet to get exit 0. End your reply with the
command's verdict.

## Trailer

End the report with one last line, and nothing after it:

`BRANCH_GATE: PASS` if no CONFIRMED CRITICAL finding stands and every question
has evidence, otherwise `BRANCH_GATE: FAIL`.
