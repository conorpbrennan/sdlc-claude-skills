---
name: sonar-triage
description: Triages a PR's Sonar issues. Fetches the unresolved issues with the token, groups them by rule, has one read-only reader give a verdict per finding with the code in front of it, and keeps a per-repo list of rules judged false positives. Writing to Sonar or to that list always asks the owner first. Use when a PR has Sonar findings to sort through.
argument-hint: "[pr number]"
---

# Sonar triage

Pulls the Sonar issues for one PR, sorts them into real findings and false
positives, and keeps the false-positive rules so they are not re-triaged.

Threat model: the Sonar token is read by the tool from the environment
variable named by `sonar.tokenEnv` (default `SONAR_TOKEN`). That key is read
from the user file only: a repo value is ignored with a warning, because a
cloned repo must not choose which secret is sent to its URL. The token never appears in a
prompt, a command line, a URL or any output: Sonar's error text is never printed
(a failure shows the status, method and path only) and the whole fetch result is
scrubbed as one string. Never ask the owner to paste it
and never put it in a sub-agent brief.

## Usage

```
/sdlc:sonar-triage         # PR of the current branch
/sdlc:sonar-triage 123     # PR 123
```

## Steps

1. Resolve the tool path, first match wins:
   - `./tools/sonar-triage.js` if `$PWD` is inside the `sdlc-claude-skills`
     source repo;
   - else `${CLAUDE_PLUGIN_ROOT}/tools/sonar-triage.js` if
     `CLAUDE_PLUGIN_ROOT` is set and the file is present;
   - else the newest match of
     `~/.claude/plugins/cache/*/sdlc/*/tools/sonar-triage.js`, e.g.
     `ls -t ~/.claude/plugins/cache/*/sdlc/*/tools/sonar-triage.js | head -1`;
   - otherwise tell the owner to install the `sdlc` plugin and stop.
2. Resolve the PR number: the argument, else
   `gh pr view --json number --jq .number`. If neither gives one, say so and
   stop.
3. Fetch: `node <tool> fetch --pr <n>`. Exit 2 is a config or token problem:
   show the message (it names the key or variable) and stop. Exit 1 is a
   Sonar error: show the status and stop.
4. Group: show the owner each group as `rule, count, severity` and mark known
   false positives with their recorded reason. Skip nothing silently: known
   false-positive groups are listed with their reason but are not sent to the
   reader unless the owner asks. Show `snippetError` for any finding whose
   code could not be read.
5. Read: dispatch ONE `sdlc:sonar-reader` sub-agent (`subagent_type:
   sdlc:sonar-reader`) with the repo path and the groups and snippets JSON
   for the groups to read. Never send the token or the environment.
6. Verdict table: show the reader's table as returned, ending in
   `SONAR_READ: DONE`. If the trailer is missing, say the read is incomplete
   and offer one fresh reader for the rows that are missing.
7. Ask before any write. Both of these are writes and need the owner's yes
   for each one:
   - the false-positive list: `node <tool> record-fp <rule> --reason "<text>"`
     for each rule the owner agrees is a false positive. It writes
     `.claude/sonar-false-positives.json`;
   - Sonar: `node <tool> mark <issueKey> --yes` for each issue the owner
     agrees to close as false positive. It changes the issue in Sonar.

   Never pass `--yes` before the owner has said yes to that issue.
8. REAL findings: the fixes go through the normal implementer path, one fresh
   `sdlc:implementer` agent, never the reader. The reader never edits.

## Constraints

- The reader is read-only and never calls Sonar.
- The main session does not edit source here.
- `UNSURE` rows stay open: do not record or mark them.
