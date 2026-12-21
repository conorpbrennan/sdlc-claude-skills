---
name: sonar-triage
description: Triages a PR's Sonar issues. Fetches the unresolved issues with the token, groups them by rule, has read-only readers (batches of at most 15) give a verdict per finding with the code in front of it, and keeps a per-repo list of rules judged false positives. Writing to Sonar or to that list always asks the owner first. Use when a PR has Sonar findings to sort through.
argument-hint: "[pr number]"
---

# Sonar triage

Pulls the Sonar issues for one PR, sorts them into `REAL`, `VALID-COSMETIC` and
`FALSE-POSITIVE` findings, and keeps the false-positive rules so they are not re-triaged.

Threat model: the Sonar token is read by the tool from the environment
variable named by `sonar.tokenEnv` (default `SONAR_TOKEN`, then `SONAR_API_KEY`; the environment first, then
the untracked `<repo>/.env`, then the token stored by `set-token` in
`~/.claude/sonar-token`). That key is read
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
   show the message (it names the key or variable) and stop. If the token is
   missing, tell the owner to store it once for every project by typing, in
   the prompt (the `!` prefix runs it here; replace `<tool>` with the path from
   step 1): `! read -rs T && printf '%s' "$T" | node <tool> set-token`.
   The token comes from stdin, so it stays out of history and of this chat.
   `node <tool> clear-token` removes it. Never take the token in chat. Exit 1 is a
   Sonar error: show the status and stop.
4. Group: show the owner each group as `rule, count, severity`. Rules listed
   in `.claude/sonar-false-positives.json` are known false positives: list
   them with their recorded reason and skip them, they are skipped unless the
   owner asks. Skip nothing silently. Show `snippetError` for any finding
   whose code could not be read.
5. Read: split the groups to read into batches of at most 15 findings, grouped
   by rule (a rule with more than 15 findings is split). Dispatch one
   `sdlc:sonar-reader` sub-agent per batch (`subagent_type:
   sdlc:sonar-reader`) with the repo path and that batch's groups and snippets
   JSON. Batches may run in parallel, the readers are read-only. Never send
   the token or the environment.
6. Verdict table: show the readers' tables as returned. Verdicts are `REAL`,
   `VALID-COSMETIC`, `FALSE-POSITIVE` and `UNSURE` (could not decide), each
   with `path/file.ext:NN` evidence. Every reader ends in `SONAR_READ: DONE`.
   If a trailer is missing, say that batch is incomplete and offer one fresh
   reader for its missing rows.
7. Ask before any write. Both of these are writes and need the owner's answer
   for each one:
   - the false-positive list: `node <tool> record-fp <rule> --reason "<text>"`
     for each rule the owner agrees is a false positive. It writes
     `.claude/sonar-false-positives.json`;
   - Sonar: `node <tool> mark <issueKey> --as falsepositive --comment "<text>"
     --yes` for each issue the owner agrees to close as a false positive, or
     `--as accept` for a `VALID-COSMETIC` issue the owner agrees to accept.
     `--comment` is optional. It changes the issue in Sonar.
     Re-running a `mark --comment` that already fully worked posts the comment
     again and then exits 1 (Sonar rejects a second transition), so after an
     exit 1 on a re-run, check the issue in Sonar first.

   Never pass `--yes` before the owner has said yes to that issue.
8. `REAL` findings: the fixes go through the normal implementer path, one
   fresh `sdlc:implementer` agent, never the reader. The reader never edits.

## Constraints

- The readers are read-only and never call Sonar.
- The main session does not edit source here.
- `UNSURE` rows stay open: do not record or mark them.
