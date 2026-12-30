---
description: Write a fixed-form handoff file so a fresh session resumes in two or three turns, and print the line to paste into it
---

# Handoff

Write the handoff for the work in this session as one file in a fixed form,
then print the line the owner pastes into the new session. A fixed form with
the exact next action lets the next session act at once instead of
re-deriving state from the git log, the tracker and the code.

## Arguments: $ARGUMENTS

`[<slug>]`. The slug defaults to the current branch name. Slashes in a
branch name become hyphens.

`auto <session id>` writes the handoff without asking anything. Follow Auto
mode below.

`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

## Auto mode

**Stop working.** From now until /clear the only job is the handoff. The
session is cleared right after, so anything not in the file is lost.

- Start nothing new: no new task, lookup, investigation or agent. Do not start
  the next step of a sequence (a commit, a push, a merge). Leave running agents
  running.
- Do not wait for anything already running, whether a background command or a
  sub-agent. Leave it running and record it under In flight: what it is, where
  its output goes and what to do with the result. The one thing to finish is an
  edit half made, so no file is left broken.
- A message from the owner, or a notification, that arrives now is not worked
  on, however small it looks. Record it in the file, the owner's words
  verbatim, under Next action or Decisions. Tell the owner in one line that the
  next session picks it up.
- Capture what just happened before writing: results just received, findings and
  answers not yet on disk, and anything said to the owner that they may reply
  to.
- If something arrives or finishes after the file is written, add it to the
  file. After `ready`, run `ready` again.

Ask the owner nothing. Follow Instructions and Rules, with these changes.

- The slug is the branch. The filename adds `-<first 8 of id>` before `.md`,
  where id is the session id.
- Step 2 also runs
  `node <plugin>/src/hooks/auto-handoff-cli.js agents --session <id>`. It
  prints the ledger of running agents as a JSON list.
- In flight has one entry per ledger agent. The next session knows nothing
  about these agents, so each entry stands on its own and gives:
  - its id (`agentId`), and name if it has one;
  - its type (`subagentType`);
  - what it was asked, from the ledger `description` and `prompt`;
  - why it was asked;
  - the messages sent to it (`messages`);
  - its latest report, or `no report yet`;
  - `may have finished`, when the ledger flags `mayHaveFinished`;
  - where the report lands: the path its brief names, else `outputFile`;
  - what to do with its result;
  - that it can be messaged (SendMessage) or stopped (TaskStop) by id.
- The ledger can miss an agent. Also give an In flight entry to any agent you
  dispatched that has not reported and is not in the list.
- A report received but not yet acted on goes in Next action or Decisions.
- `outputFile` can be a full transcript. Say in the entry that the next
  session must not read it whole.
- Next action carries any question the session had not yet asked the owner.
- When trimming for size, never drop an agent's entry or its id.
- After the size check (step 5), run
  `node <plugin>/src/hooks/auto-handoff-cli.js ready --session <id> "<path>"`,
  with `<path>` absolute.
  On exit 1, fix the gaps it names (`missing` or `error`) and run it once
  more. Always run it, also when `agents` failed.
- Do not dispatch or message an agent after `ready`: that cancels it.
- Step 6 still applies. On exit 0, end with `AUTO-HANDOFF READY <path>` as
  the last line. Else end without that line.

## Instructions

1. Find the repo root (`git rev-parse --show-toplevel`) and settle the slug.
2. Fill State from commands, not from memory:
   - `git rev-parse --abbrev-ref HEAD`
   - `git log -1 --format='%h %s'`
   - `git status --short`
   - `date +%Y-%m-%d-%H%M` (the timestamp for the filename)
3. Create `tmp/` at the repo root if it is missing. Run
   `git check-ignore tmp/`. If it is not ignored, say so in the message to
   the owner: the handoff could be staged by accident. Do not edit
   `.gitignore`.
4. Write `tmp/HANDOFF-<slug>-<timestamp from step 2>.md` with the Write tool, using
   the template below verbatim. The filename must contain `HANDOFF`: that is
   what turns orchestrator mode on when the next session reads the file. The
   main session may write it while the mode is on.
5. Measure the file: `wc -c <path>`. Over 8,000 characters, trim it with
   the Edit tool until it is under, then measure again. Cut copied detail
   first (see Rules).
6. Print the path and the one line to paste: `read <path>`. Add the
   not-ignored warning from step 3 if it applies.

## Template

Every section is required. Write `none` where there is nothing to say.

```markdown
# Handoff: <slug>, <date time>

Run this session on Sonnet (`/model sonnet`). Opus is for writing new plans, plan source review and FAIL triage.
Work picked up from this handoff runs in sub-agents. The main session reads this file, writes step briefs,
dispatches implementers (model: "sonnet"), runs the review, and commits. It does not edit source or investigate inline.
It trusts implementer reports and does not poll (see `/sdlc:orchestrate`).

## Next action
<the single next thing to do, concrete enough to do without reading anything else: the dispatch to make with the
brief's path, or the exact command to run>

## State
- Branch / HEAD: <branch> @ <short sha> "<subject>"
- Staged / uncommitted: <paths, or none>
- Plan / tracker: <paths, and the step id it stands at>
- Review markers or blocks pending: <or none>

## In flight
<dispatched agents not yet reported, what each was asked, where its report will land; background commands still
running and where their output goes; or none>

## Decisions since the last handoff
<one line each, with why; or none>

## Already verified, do not re-check
<facts the next session should trust without re-running: test counts at HEAD, probes done; or none>

## Read only if needed
<at most three paths, each with the question it answers>
```

## Rules

- Keep the file under about 8,000 characters (step 5 measures it). A
  fresh session reads it whole and re-reads it on every turn, so size is
  cost. It carries pointers, current state and the next action, not copies.
  Detail lives in the plan, tracker, feature record and commit messages:
  link to it, do not copy it.
- Never paste credentials into it.
- Next action is one action. If two things are next, pick the first and put
  the second in Decisions or the tracker.

## Examples

```
/sdlc:handoff
/sdlc:handoff sonnet-steering
```
