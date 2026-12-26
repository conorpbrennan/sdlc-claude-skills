---
description: Show the sdlc plugin version that is running, installed and in the local marketplace clone
---

# SDLC version

## Instructions

`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

1. Run `node <plugin>/tools/version-report.js`.
2. Print its three lines as they are.
3. If `running` differs from `installed`, say: restart Claude Code. Under
   `claude --plugin-dir` the two differ by design; say that instead.
4. If `marketplace` is newer than `installed`, say: run
   `/plugin update sdlc@sdlc-claude-skills`, then restart.

`marketplace` is as fresh as the last
`/plugin marketplace update sdlc-claude-skills`. It is not a check against
GitHub. Say so if the owner asks whether this is the latest.
