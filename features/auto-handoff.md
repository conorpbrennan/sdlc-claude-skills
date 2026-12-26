# Auto Handoff

**Requirement**: When context use passes a set threshold (default 20%), write a handoff that includes running agents, clear the session and resume from the handoff.

**Started**: 2026-12-24
**Last updated**: 2026-12-24
**Branch**: auto-handoff

## Acceptance

1. `node src/hooks/review-config-cli.js context-threshold show` with no config prints mode `percent`, value 20; after `set 200k` mode `tokens`, value 200000; after `set off` mode `off`; `set 0%` exits 2.
2. `node src/hooks/auto-handoff-cli.js ready` exits 1 on a handoff missing a required section or a running agent and 0 on a complete one; `take` then prints the path once and `null` after.
3. `claude plugin test .` passes, covering: fires once over the threshold; no clear on an invalid handoff; no fire while waiting, after a question or with a draft; no arming in a session that starts over the threshold.
4. (needs live) With the plugin installed, threshold `75k` and one background agent running, the session writes the handoff, clears, resumes with orchestrator mode on, and handles the agent's report as its In flight entry says.
5. `bash tools/run-tests.sh` prints failed 0 and `claude plugin validate .` exits 0.

## Files involved

- .claude-plugin/plugin.json
- commands/context-threshold.md
- commands/log.md
- docs/plans/auto-handoff.md
- docs/plans/auto-handoff/tracker.md
- hooks/auto-handoff.test.ts
- hooks/auto-handoff.ts
- hooks/hooks.json
- src/hooks/agent-ledger.js
- src/hooks/auto-handoff-cli.js
- src/hooks/lib/auto-handoff.js
- src/hooks/lib/review-config.js
- src/hooks/lib/sdlc-log.js
- src/hooks/lib/steps.js
- src/hooks/review-config-cli.js
- src/hooks/test-agent-ledger.js
- src/hooks/test-auto-handoff.js
- src/hooks/test-review-config.js
- src/hooks/test-sdlc-log.js
- src/hooks/test-steps.js
- src/test-plugin-layout.js

## History

- 2026-12-24 `e0546d5` — auto-handoff S7c: log to ~/.claude/sdlc.log, shown by /sdlc:log
  - .claude-plugin/plugin.json
  - commands/log.md
  - docs/plans/auto-handoff.md
  - docs/plans/auto-handoff/tracker.md
  - hooks/auto-handoff.test.ts
  - hooks/auto-handoff.ts
  - src/hooks/agent-ledger.js
  - src/hooks/auto-handoff-cli.js
  - src/hooks/lib/sdlc-log.js
  - src/hooks/test-agent-ledger.js
  - src/hooks/test-auto-handoff.js
  - src/hooks/test-sdlc-log.js
  - src/test-plugin-layout.js

- 2026-12-24 `00e1c58` — auto-handoff S7: do not hand off after an interrupted or failed turn
  - .claude-plugin/plugin.json
  - hooks/auto-handoff.test.ts
  - hooks/auto-handoff.ts

- 2026-12-24 `a9b5404` — auto-handoff S7: mod that hands off, clears and resumes past the threshold
  - .claude-plugin/plugin.json
  - docs/plans/auto-handoff/tracker.md
  - hooks/auto-handoff.test.ts
  - hooks/auto-handoff.ts
  - hooks/hooks.json
  - src/test-plugin-layout.js

- 2026-12-24 `64a72ec` — auto-handoff S5: record agents as they are started, messaged or stopped
  - .claude-plugin/plugin.json
  - docs/plans/auto-handoff.md
  - docs/plans/auto-handoff/tracker.md
  - hooks/hooks.json
  - src/hooks/agent-ledger.js
  - src/hooks/auto-handoff-cli.js
  - src/hooks/lib/auto-handoff.js
  - src/hooks/test-agent-ledger.js
  - src/hooks/test-auto-handoff.js
  - src/test-plugin-layout.js

- 2026-12-24 `3531df6` — auto-handoff S4: agent ledger, one-time pointer, handoff check and CLI
  - .claude-plugin/plugin.json
  - docs/plans/auto-handoff.md
  - docs/plans/auto-handoff/tracker.md
  - src/hooks/auto-handoff-cli.js
  - src/hooks/lib/auto-handoff.js
  - src/hooks/test-auto-handoff.js
  - src/hooks/test-review-config.js
  - src/test-plugin-layout.js

- 2026-12-24 `d7bc538` — auto-handoff S3: context threshold setting, command and step id
  - .claude-plugin/plugin.json
  - commands/context-threshold.md
  - docs/plans/auto-handoff.md
  - docs/plans/auto-handoff/tracker.md
  - src/hooks/lib/review-config.js
  - src/hooks/lib/steps.js
  - src/hooks/review-config-cli.js
  - src/hooks/test-review-config.js
  - src/hooks/test-steps.js

## Verification — 2026-12-25 @ 13a716d

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `node src/hooks/review-config-cli.js context-threshold show` with no config prints mode `percent`, value 20; after `set 200k` mode `tokens`, value 200000; after `set off` mode `off`; `set 0%` exits 2. | PASS | With an empty scratch user config, `review-config-cli.js context-threshold show` printed `"mode":"percent","value":20`; after `set 200k` it showed `"mode":"tokens","value":200000`; after `set off`, `"mode":"off"`; `set 0%` printed usage with `rc=2` |
| 2 | `node src/hooks/auto-handoff-cli.js ready` exits 1 on a handoff missing a required section or a running agent and 0 on a complete one; `take` then prints the path once and `null` after. | PASS | With agent `abc123` recorded through `agent-ledger.js`, `ready` without `## State` gave `{"missing":["## State"]}` rc=1; without the agent in In flight, `{"missing":["abc123"]}` rc=1; complete handoff rc=0; `take` printed the path, then `null` |
| 3 | `claude plugin test .` passes, covering: fires once over the threshold; no clear on an invalid handoff; no fire while waiting, after a question or with a draft; no arming in a session that starts over the threshold. | PASS | `claude plugin test .` printed `25 pass 0 fail`, including fires once, invalid handoff never clears, waiting, `?` answer and draft block, and baseline never arms; added scratch case `PROBE starts over` (baseline 120 of 100) also passed |
| 4 | (needs live) With the plugin installed, threshold `75k` and one background agent running, the session writes the handoff, clears, resumes with orchestrator mode on, and handles the agent's report as its In flight entry says. | PASS | Live haiku in tmux, threshold 75k, one background agent: log showed `over threshold` 98105, `handoff_started` once, `ready ok`, `cleared`, `carried count 1`, `resumed`; orchestrator state for the new session was `"on":true` triggered by reading the handoff; it waited for the agent, then `cat result.txt` printed `AGENT-CODE-4471` |
| 5 | `bash tools/run-tests.sh` prints failed 0 and `claude plugin validate .` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 75  failed: 0`; `claude plugin validate .` printed `Validation passed with warnings`, `validate_rc=0` |

**Verdict**: PASS
