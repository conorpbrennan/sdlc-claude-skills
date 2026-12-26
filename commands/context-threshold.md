---
description: Show or set the context size that triggers auto-handoff (contextThreshold) in ~/.claude/sdlc-review.json - a percent of the window, a token count or off
---

# Context threshold

`contextThreshold` in `~/.claude/sdlc-review.json` is the context size at
which the `auto-handoff` step acts. The default is `20%`: 40k tokens of a
200k window. A repo file `<repo>/.claude/sdlc-review.json` that sets its
own `contextThreshold` wins in that repo.

## Arguments: $ARGUMENTS

A threshold, or empty. Empty shows the current state. A threshold is one of:

- a percent of the context window, a whole number from `1%` to `99%`;
- a token count of at least 10000: `200000`, `200k` or `1.5m`;
- `off`.

## Instructions

`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

1. Empty: run
   `node <plugin>/src/hooks/review-config-cli.js context-threshold show`.
   Print `text` and `source` (`repo config`, `user config` or `default`)
   from its JSON, and any warnings.
2. A value: run
   `node <plugin>/src/hooks/review-config-cli.js context-threshold set <value>`.
   Tell the owner the new value in one line. Relay any warning: a repo file
   that sets its own `contextThreshold` keeps that value in that repo.
3. If the command exits non-zero, relay its one-line error (an invalid
   value, a malformed or symlinked file) and say nothing was written.

Pass the value to the CLI as one quoted argument. Do not edit
`sdlc-review.json` by hand. To turn the step off without changing the value,
use `/sdlc:steps`.
