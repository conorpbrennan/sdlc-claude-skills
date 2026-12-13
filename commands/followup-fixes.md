---
description: Followup-fix rate - how often a commit was followed by a fix commit on the same files, a measure of what the gates missed
argument-hint: [report|show|set <key> <value>] [--json] [--repo <path>]
---

<objective>
Measure how often the gates (tests, review, Sonar) miss something. The tool counts change commits that a fix commit followed on the same files within a window, and reports the share. The numbers are a heuristic: fix commits are found by subject pattern and linked by shared files.
</objective>

<arguments>
Parse `$ARGUMENTS`:

- empty or `report` - run the tool and summarise it. `--json` and `--repo <path>` pass through to the tool.
- `show` - print the config and where each value comes from.
- `set <key> <value>` - set one key in the user `sdlc-review.json`. Keys: `windowDays`, `lookbackDays`, `minSharedFiles` (whole numbers of 1 or more), `hotFilePercent` (1 to 100, default 30: a file in more than this share of the commits is ignored when linking a fix to a change, so version files and lockfiles do not link everything) and `fixPattern` (a regex, matched case-insensitively against commit subjects).
- anything else - say the accepted forms and stop.
</arguments>

<steps>
`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`.

1. `report`: resolve the tool path, first match wins:
   - `./tools/followup-fixes.js` if `$PWD` is inside the `sdlc-claude-skills` source repo;
   - else `${CLAUDE_PLUGIN_ROOT}/tools/followup-fixes.js` if that variable is set and the file exists;
   - else the newest match of
     `~/.claude/plugins/cache/*/sdlc/*/tools/followup-fixes.js`, e.g.
     `ls -t ~/.claude/plugins/cache/*/sdlc/*/tools/followup-fixes.js | head -1`;
   - otherwise tell the user to install or update the `sdlc` plugin from the
     `sdlc-claude-skills` marketplace, and stop.
   Run `node <resolved path> [--repo <path>] [--json]`. It has no dependencies.
2. `show`: run `node <plugin>/src/hooks/review-config-cli.js followup-fixes show`. Print each key, its value and its `source` (`repo config`, `user config` or `default`), and any warnings.
3. `set <key> <value>`: run `node <plugin>/src/hooks/review-config-cli.js followup-fixes set <key> <value>`. Tell the owner the new value in one line. If a repo file `<repo>/.claude/sdlc-review.json` sets the same key, warn that the repo file wins in that repo.
4. If a config command exits 2, relay its one-line error and say nothing was written. If the tool exits non-zero, show its one-line error and stop.
</steps>

<output>
For `report`, lead with the rate: "N of M change commits (X%) were followed by a fix on the same files within W days." Then, in short plain sentences: fix commits and how many were unattributed, the top files touched by fixes, and the escaped commits worth a look. State that the numbers are a heuristic and name the knobs: `fixPattern`, `windowDays`, `minSharedFiles`. If the rate is n/a, say no change commit is old enough to have had a full window. Do not pad.
</output>

<constraints>
- Read-only except `set`, which writes only the user `sdlc-review.json` through the CLI.
- Never edit `sdlc-review.json` by hand.
- Do not touch git state.
</constraints>
