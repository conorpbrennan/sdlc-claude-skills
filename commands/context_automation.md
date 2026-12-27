---
description: Show or set whether auto-handoff (write a handoff, then /clear) is enabled (contextAutomation in ~/.claude/sdlc-review.json) - true or false, default true
argument-hint: "[true|false]"
---

# Context automation

`contextAutomation` in `~/.claude/sdlc-review.json` turns the automated
context-window workflow on or off: past `contextThreshold`, write a handoff,
run `/clear` and resume from the file. The default is `true`. A repo file
`<repo>/.claude/sdlc-review.json` that sets its own `contextAutomation` wins
in that repo. A manual `/sdlc:handoff` is not affected.

## Arguments: $ARGUMENTS

`true`, `false` or empty. Empty shows the current state.

## Instructions

`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

1. Empty: run
   `node <plugin>/src/hooks/review-config-cli.js context-automation show`.
   Print `enabled` and `source` (`repo config`, `user config` or `default`)
   from its JSON, and any warnings.
2. A value: run
   `node <plugin>/src/hooks/review-config-cli.js context-automation set <value>`.
   Tell the owner the new value in one line. Relay any warning.
3. If the command exits non-zero, relay its one-line error and say nothing
   was written.

Pass the value to the CLI as one quoted argument. Do not edit
`sdlc-review.json` by hand.

`true` does not override a step turned off with `/sdlc:steps` or a
`contextThreshold` of `off`. After setting `true`, run
`node <plugin>/src/hooks/review-config-cli.js context-threshold show` and
`node <plugin>/src/hooks/steps-cli.js list`, and say so if `text` is `off` or the
`auto-handoff` step is off.
