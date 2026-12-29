# Handoff Stop Work

**Requirement**: When auto handoff starts, Claude does no more work: what the main session already has under way finishes and is captured in the handoff, so nothing is in flight in the main session.

**Started**: 2026-12-29
**Last updated**: 2026-12-29
**Branch**: handoff-stop-work

## Acceptance

1. The Auto mode section of `commands/handoff.md` tells the session to start no new task, lookup, investigation or agent until /clear.
2. The same section tells the session to finish only what the main session already has under way, and to record it in the file if a background command is still running.
3. The same section tells the session to record a later message or notification in the file and not work on it.
4. `node src/hooks/test-auto-handoff.js` exits 0.

## Files involved

- commands/handoff.md
- README.md

## History

- 2026-12-29 `19badfc` — auto handoff: stop all new work while the handoff is written

## Verification — 2026-12-29 @ 2049cbe

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | The Auto mode section of `commands/handoff.md` tells the session to start no new task, lookup, investigation or agent until /clear. | PASS | `grep -cF` on `S` printed `1` for "From now until /clear the only job is the handoff" and `1` for "Start nothing new: no new task, lookup, investigation or agent" |
| 2 | The same section tells the session to finish only what the main session already has under way, and to record it in the file if a background command is still running. | PASS | `grep -cF` on `S` printed `1` each for "Finish what the main session itself already has under way", "Finish it, do not extend it" and "If it is still running, record the command" |
| 3 | The same section tells the session to record a later message or notification in the file and not work on it. | PASS | `grep -cF` on `S` printed `1` for "A message from the owner, or a notification, that arrives now is not worked on" and `1` for "Record it in the file" |
| 4 | `node src/hooks/test-auto-handoff.js` exits 0. | PASS | `node src/hooks/test-auto-handoff.js` gave `rc=0` and `Results: 70 passed, 0 failed` |

**Verdict**: PASS
