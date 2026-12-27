---
description: Show the last 50 lines of ~/.claude/sdlc.log - why auto-handoff did or did not fire, optionally for one session
argument-hint: "[session id]"
---

# SDLC log

`~/.claude/sdlc.log` holds one JSON line per auto-handoff event: ids, fixed
reasons, counts and error messages. It holds no prompt, message or handoff
text.

## Arguments: $ARGUMENTS

A session id, or empty for every session.

## Instructions

`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

1. Empty: run `node <plugin>/src/hooks/auto-handoff-cli.js show`.
2. A session id: run
   `node <plugin>/src/hooks/auto-handoff-cli.js show --session <id>`, with
   the id as one quoted argument.
3. Print the lines as they are. No output means the log holds nothing for
   that session; say so.

Then, if the owner asked why a handoff did or did not fire, answer from
these events:

| Event | Meaning |
|---|---|
| `check` | the threshold test: `tokens`, `percent`, `fire` and `reason` |
| `baseline_off` | the session started too close to the threshold and never arms |
| `armed` | past the threshold; waiting for a quiet moment |
| `waiting` | what blocks it: `turn_not_answered`, `question`, `status_waiting`, `draft` or `turn_running` |
| `handoff_started`, `ready`, `take` | the handoff was asked for, checked and picked up |
| `cleared`, `carried`, `resumed` | `/clear`, the agent ledger moved, the resume prompt sent |
| `stopped` | the attempt ended: `baseline`, `no_handoff`, `new_turn`, `switched_off` or `failed` |
| `error` | an error message the mod caught |
| `ledger` | a background agent's `dispatch`, `stop`, `message` or `kill` |
