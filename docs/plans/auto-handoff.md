# Auto handoff

Revision 2, 24 Dec 2026. Tier T1, eight steps (S1-S8; S7b replaces S7 only on the fallback path).
Branch `auto-handoff`, cut from origin/main at 8a72072. Plugin version at HEAD: 1.0.159.
Feature record: `features/auto-handoff.md` (untracked; acceptance empty, criteria proposed in section 3).

Requirement: when context use passes a set threshold (default 20%), write a handoff that includes
running agents, clear the session and resume from the handoff.

Evidence tags: CONFIRMED (seen in source, the Claude Code 2.1.355 mod types, or the tmp/probe-clear/
probe logs), INFERRED, GUESSED.

## 1. What this delivers, and what it does not

Delivers:
- A config key `contextThreshold` in `sdlc-review.json`: a percent (`20%`), a token count (`200k`,
  `1.5m`, `200000`) or `off`. Default `20%`. Read and written only through
  `src/hooks/lib/review-config.js` and its CLI. A command to show and set it (decision 2).
- A step id `auto-handoff` in the `orchestration` area of `src/hooks/lib/steps.js`, so
  `/sdlc:steps off auto-handoff` switches the whole feature off.
- An agent ledger: background Agent dispatches recorded per session, removed on SubagentStop. Built
  from Agent dispatches only, because a SubagentStop fired for an internal agent nobody dispatched
  (CONFIRMED, probe).
- `/sdlc:handoff auto <session id>`: the existing command, unattended, with one In flight entry per
  ledger agent (what it was asked, why, its latest report, what to do with its result), then a
  validation call. The new session reads this and has the context on every running agent.
- A mod (`hooks/auto-handoff.ts`) that watches `session.measure`, fires once per session after a turn
  ends over the threshold, has the handoff written, checks it, runs `/clear`, then submits
  `read <path>`. The Read turns orchestrator mode on through the existing trigger in
  `src/hooks/orchestrator-mode.js` (`HANDOFF_FILE`).
- Fallback (S7b, only if S1 finds the mod cannot be enabled from the installed plugin): a Stop-hook
  nudge that has the handoff written and tells the owner to type `/clear` and paste `read <path>`.

Does not:
- Inject the handoff through SessionStart `additionalContext`. That bypasses the orchestrator-mode
  trigger, and a later manual `/clear` would replay it.
- Change auto-compact. With auto-compact on, the measured percent is tokens over the model window
  (`SessionContextUsage.percent` in the mod types, CONFIRMED in the types; S2 checks it live), while
  compaction fires at the smaller compaction window. A threshold below the compaction point fires
  first, as with auto-compact off. A threshold at or above it never fires: compaction shrinks the
  context first. S8 documents this; nothing blocks it.
- Stop or message surviving agents itself. The handoff tells the next session what to do.
- List an agent continued with `SendMessage` after it stopped: it gets no new dispatch. S8 says so.
- Touch `src/statusline.js` except on the fallback path (S7b).

## 2. Working constraints

Apply to every step. A step does not repeat them.

- Repo rules (`CLAUDE.md`): work in this directory only; never `~/.claude/plugins/`. No worktree except
  the orchestrator's review worktree. No `git stash`.
- Every commit raises the plugin version: the orchestrator runs `node tools/plugin-version.js bump`
  before staging and stages `.claude-plugin/plugin.json`. Implementers never run it.
- Baseline gate, part of every step's GATE: `node src/test-plugin-layout.js`,
  `node src/test-suite-isolation.js`, `node src/hooks/test-review-config.js` and
  `node src/hooks/test-steps.js` each exit 0, and `claude plugin validate .` exits 0.
- Suite baseline at 8a72072: `bash tools/run-tests.sh` printed `Files: 72  failed: 0` (run 24 Dec 2026
  for this plan). Nothing is red at HEAD. The one full-suite run is in S8's GATE.
- Single owners (import, never reimplement):
  - `src/hooks/lib/review-config.js`: `loadLayers`, `pickFromLayers`, `updateConfigFile`,
    `repoConfigPath`; from S3 `parseContextThreshold`, `resolveContextThreshold`.
  - `src/hooks/lib/steps.js`: `stepState` (the feature's switch).
  - `src/hooks/lib/hook-output.js`: hook replies.
  - `src/hooks/lib/auto-handoff.js` (from S4): ledger, pending pointer, validation, threshold test.
  - Atomic write: copy the pattern of `writeState` in `src/hooks/orchestrator-mode.js` (temp file in
    the same directory, then rename). Do not export it from there.
- Code style: no in-line or lazy `require`/`import`; a named constant for every key, label, regex,
  path and number; an Args/Returns comment on every function; every function at most 15 complexity.
- TDD: run the named test once, red, before the code exists; quote it. Test and code are staged
  together. The mod's tests are `*.test.ts`, run by `claude plugin test .`.
- Test isolation: tests set `SDLC_REVIEW_CONFIG_USER`, `CLAUDE_CONFIG_DIR` and
  `SDLC_AUTO_HANDOFF_DIR` to a `fs.mkdtempSync` sandbox. No test reads the owner's `~/.claude`. Every
  `test-*.js` under `src/`, `src/hooks/` and `tools/` calls `isolateGitEnv()`
  (`src/test-suite-isolation.js`).
- No client data: findings, reports and the tracker hold field names, counts and fixed labels. Never a
  session id, prompt text, transcript path or env value.
- Harness facts. The gates read every Bash command, a sub-agent's included: write files with Write or
  Edit, never a heredoc; keep `$(` out of any command that names a commit. A sub-agent's cwd resets:
  every command starts `cd /home/coder/dev/sdlc-claude-skills &&`. The gates see `.js`, `.ts`, `.md`,
  `.json`. Multi-edit document changes use `edit_doc.py` from the plan-spec skill directory.
- Mod rule (CONFIRMED, probe): `$` may be passed only to functions declared at the top of the mod file
  or imported from the mod's own files. `/clear` runs only from a `$.clock.every` tick, never inside
  a hook the turn waits on.
- Commit protocol (orchestrator), separate Bash commands: (1) the bump; (2) `git add` the step's files,
  `.claude-plugin/plugin.json`, `features/auto-handoff.md`, the tracker; (3)
  `git commit -F tmp/auto-handoff/msg-<step>.txt` once, expecting the PRE_COMMIT_REVIEW block. The
  message file is written with Write and ends with the session's co-author line. On PASS run the
  block's printf recipe verbatim, then retry once.
- Always-permitted paths, never listed in a step: this plan; the run directory docs/plans/auto-handoff/
  (tracker.md and S1's probe-findings.md committed; reports/ gitignored); `features/auto-handoff.md`;
  `.claude-plugin/plugin.json`; tmp/auto-handoff/ (gitignored scratch, probe sessions and configs).
- Implementer: Sonnet, `subagent_type: "sdlc:implementer"`, `model: "sonnet"`. Reviewer round 1
  `sdlc:code-reviewer`, round 2 `sdlc:code-reviewer-deep`. Cap two rounds.
- Handoff rule. Work from a handoff runs in sub-agents, never in the main session. The main session
  reads the handoff, writes the step brief, dispatches the implementer, runs the review and commits.
  It never edits source. A fix found mid-run goes to a fresh fix agent. One fresh agent per role per
  round. Every handoff says this.

### Reviewer brief, pasted before every step's REVIEW field

> Threat model (CLAUDE.md, "Reviewing this project's own gates"): the hooks and the mod guard against
> honest mistakes in ordinary sessions. Non-goals, ADVISORY at most: adversarial shell; a hand-edited
> ledger, pointer or handoff file; two sessions sharing one session id; a model that writes a handoff
> and lies about it. Genuine findings get fixed: a clear that loses work, a loop, a replay, one session
> taking another's handoff. Cap two rounds; do not offer a third.

## 3. Owner decisions

All six approved as recommended by the owner, 24 Dec 2026, with AC1-AC5.

1. **Standing authorisation.** Stage, commit and dispatch fix agents unattended for S1-S8, overriding
   "commit only when the user asks" for this run. Any hook block other than the expected first
   PRE_COMMIT_REVIEW stops the run (CLAUDE.md). No push, no PR. S1 and S2 drive spare `claude`
   sessions in tmux with throwaway configs and Haiku agents (cents). Blocks S1. Recommend: yes.
2. **Command shape.** (a) one `/sdlc:context-threshold [value]`, empty shows, a value sets, `off`
   turns off: the house form of `/sdlc:max-rounds` and `/sdlc:main-model`; one file. (b) two
   commands, `/sdlc:set-context-threshold <value>` and `/sdlc:get-context-threshold`, as the owner
   wrote; two files, same CLI. Blocks S3. Recommend: (a).
3. **Units.** (a) percent or token count; a token count is the safe choice on a 200k-window model,
   where 20% is 40k and a resumed session can start above it. (b) percent only. Blocks S3.
   Recommend: (a).
4. **Where it is read.** (a) user file and repo file, repo wins (as `maxRounds`); set writes the user
   file and warns when a repo file wins. (b) user file only. Blocks S3. Recommend: (a).
5. **Default for every plugin user.** (a) `20%` as asked: every user who updates gets auto clears at
   200k on a 1M model; S8's README says how to turn it off. (b) default `off`, the owner sets `20%`.
   Blocks S3. Recommend: (a), as the owner asked.
6. **Fallback if the mod cannot be enabled (S1 `Mod enabled: no`).** (a) build S7b: a Stop-hook nudge
   that needs the sdlc status line for the context figure, and the owner types `/clear`. (b) stop after
   S6 and ship `/sdlc:handoff auto` by hand. Blocks S7. Recommend: (a).

Named-reader condition: one, at the S2/S3 break. The owner reads the findings file and confirms the
`## Outcome` section (S7 or S7b; the guard and In flight wording). S3 waits for it.

Proposed acceptance criteria (for the owner to put in the feature record; this plan does not edit it):
- AC1: with no config, `node src/hooks/review-config-cli.js context-threshold show` prints mode
  `percent`, value 20, source `default`; after `set 200k` it prints mode `tokens`, value 200000; after
  `set off` it prints mode `off`; `set 0%` exits 2.
- AC2: `node src/hooks/auto-handoff-cli.js ready` exits 1 on a handoff missing a required section or
  a running ledger agent, and 0 on a complete one; `take` then prints the path once and `null` after.
- AC3: `claude plugin test .` passes, and its cases cover: fires once when a turn ends over the
  threshold; no clear on an invalid handoff; no fire while waiting, after a question or with a draft;
  no arming in a session that starts at 75% of the threshold or more.
- AC4 (needs live): in a spare tmux session with the plugin installed, threshold `60k` and one
  background agent running, the session writes the handoff, clears, resumes with orchestrator mode
  on, and the agent's report is handled as its In flight entry says.
- AC5: `bash tools/run-tests.sh` prints failed 0 and `claude plugin validate .` exits 0.

## 4. Order and seams

Before S1 (orchestrator): the owner answers section 3; the tracker created at tracker.md in the run
directory. The feature record is staged with S1.

No frozen target. The findings file plays that role from S2's commit; a later change to it is an
amendment recorded in the tracker.

Order: S1 (probe: enable, submit, Agent hook, mod test) -> S2 (probe: survivors, draft, waiting,
auto-compact) -> owner break -> S3 (config, command, step id) -> S4 (lib and CLI) -> S5 (ledger hook)
-> S6 (handoff auto) -> S7 (mod) or S7b (fallback) -> S8 (docs, full suite).

What S1 and S2 change, by outcome:

| Probe | Outcome | Changes |
|---|---|---|
| P1 mod loads after a git-source install updates to a commit with `modules`, and a restart | yes, no extra step | S7 as written |
| P1 | yes, after a setting, consent or reinstall | S8 documents the step; S7 as written |
| P1 | no | S7b replaces S7 (decision 6) |
| P2 new session can SendMessage / TaskStop a surviving agent | yes | S6 In flight entries say "message it by name" |
| P2 | no | S6 says "cannot reach it: wait for its report, or re-dispatch" |
| P3 several background agents survive one clear | all report | S6 as written |
| P3 | some lost | S6 marks each "re-dispatch if no report by <time>" |
| P4 half-typed draft at clear time | kept or lost | S7 waits on an empty draft either way; finding fixes the README line |
| P5 `$.prompt.submit` of `/sdlc:handoff auto x` runs the command | yes | S7 submits the command line |
| P5 | no | S7 submits "Run the sdlc:handoff skill with args: auto <id>" |
| P6 PostToolUse on a background Agent call | carries an agent id matching SubagentStop's `agent_id` | S5 as written |
| P6 | no id | S5 keys entries by `tool_use_id` and S2 records how SubagentStop links |
| P7 `$.session.info()` while AskUserQuestion / a permission prompt is open | `waiting` | S7 guard as written |
| P8 auto-compact percent basis | model window | S8 wording as section 1 |
| P9 `session_id` on a survivor's SubagentStop | old or new | S4 as written: both are handled |
| P10 `command.run` and `prompt.submit` wait for running agents | no | S7 as written |
| P10 | yes | no clear around running agents: at the owner break choose wait or no clear, and amend S6 and S7 before S3 |

### Seam table

| artefact | producer | consumer | shape |
|---|---|---|---|
| findings file (run directory, probe-findings) | S1, S2 | S3-S8, owner | headings `## Enable`, `## Submit`, `## Agent hook`, `## Mod test` (S1); `## Survivors`, `## Draft`, `## Waiting`, `## Auto-compact`, `## Outcome` (S2); `## Outcome` ends with `Mod enabled: yes` or `Mod enabled: no` |
| `contextThreshold` key | S3 | S4, S8 | string in `sdlc-review.json`: `<1-99>%`, `<n>k`, `<n>m`, `<n>` (tokens, at least 10000) or `off`; default `20%` |
| `parseContextThreshold(text)` | S3 | S3, S4 | `{mode: 'percent'\|'tokens'\|'off', value: number\|null}` or `null` when invalid |
| `resolveContextThreshold({repoRoot})` | S3 | S4 | `{mode, value, text, source: 'repo config'\|'user config'\|'default', warnings}` |
| `context-threshold show \| set <v>` on `src/hooks/review-config-cli.js` | S3 | command file, S8 | stdout one JSON line `{mode, value, text, source, warnings}`; exit 2 usage or invalid, 1 unwritable |
| step id `auto-handoff` | S3 | S4, S5, S7, S7b | in `AREAS.orchestration.steps`; default on |
| `STATE_DIR_ENV`, state dir | S4 | S5, S7 tests | `'SDLC_AUTO_HANDOFF_DIR'`; default `path.join(os.tmpdir(), 'sdlc-auto-handoff')` |
| ledger file | S4 | S4 | state dir, file SID.agents.jsonl (SID with `[^\w.-]` as `_`), append-only, one of these per line: `{agentId, name, description, subagentType, prompt, outputFile, at}`, `{stop: agentId}`, `{messaged: idOrName, text}` (text cut to `PROMPT_EXCERPT_CHARS`), `{killed: idOrName}`, `{to: newSid}` |
| pending pointer | S4 | S4 | state dir, file SID.pending.json: `{path, at}`; read once, then deleted |
| `REQUIRED_SECTIONS` | S4 | S4, S6 | the six `## ` headings of the template in `commands/handoff.md`, verbatim |
| `validateHandoff(text, running)` | S4 | S4 CLI | `{ok: boolean, missing: string[]}`: a missing heading, or an agent whose id is absent from the In flight section |
| `overThreshold(threshold, context)` | S4 | S4 CLI | boolean, true at or over; `context` is `{tokens?, percent?}`; false when the figure it needs is absent or mode is off |
| `src/hooks/auto-handoff-cli.js` | S4 | S6, S7, S7b | `agents --session S` -> JSON list; `ready --session S <path>` -> exit 0 and writes the pointer, else exit 1 and JSON `{missing}`; `take --session S` -> JSON `{path}` or `null`; `carry --from A --to B` -> JSON `{moved}`; `check --session S --tokens N [--percent P] [--repo R]` (R defaults to cwd) -> JSON `{fire, mode, value, reason}`; exit 2 on usage |
| `src/hooks/agent-ledger.js` wiring | S5 | S7 | PostToolUse matcher `Agent\|SendMessage\|TaskStop`, and SubagentStop, in `hooks/hooks.json` |
| `/sdlc:handoff auto <sid>` | S6 | S7, S7b | writes `tmp/HANDOFF-<slug>-<timestamp>-<first 8 of sid>.md`, runs `ready`, ends its turn with the line `AUTO-HANDOFF READY <path>`; the text that asks for it (mod, Stop hook) says `Start no new agents.` |
| resume prompt | S7, S7b | orchestrator-mode trigger | `read <path>` |
| `modules` in `hooks/hooks.json` | S7 | engine | `["./auto-handoff.ts"]` |

## 5. The steps

**S1. The findings file says whether a mod loads from the installed plugin, and how the plumbing looks.**
NEW the findings file: probe-findings.md in the run directory docs/plans/auto-handoff/.

WHAT TO BUILD (no feature code; scratch under tmp/auto-handoff/):
- Copy the probe mod tmp/probe-clear/mod into tmp/auto-handoff/probe-plugin/ with manifest and
  marketplace file, as a local git repo (never pushed). In a scratch `CLAUDE_CONFIG_DIR`
  (tmp/auto-handoff/probe-home), add it as a git source (`file://`), install at a commit without
  `modules`, then update to a version-raised commit with it and restart `claude --debug`. Record whether
  the module loads and what enables it, or that no local git source is accepted (`## Enable`). Also: does
  `claude plugin validate` accept `modules` in `hooks.json`?
- P5: arm the probe and have it submit `/sdlc:handoff auto probe` (with `claude --plugin-dir .`);
  record whether the command ran (`## Submit`).
- P6: a classic PostToolUse hook on Agent and a SubagentStop hook log key names only. Dispatch one
  Haiku background agent. Record the `tool_input` and `tool_response` key names, and whether an id in
  the response equals SubagentStop's `agent_id` (`## Agent hook`).
- `## Mod test`: run `claude plugin test` on the probe plugin with one trivial `*.test.ts`; record
  the files it needs (tsconfig, types folder) and the exit code.
- Tag each claim CONFIRMED, INFERRED or GUESSED. Key names and counts only.

IMPORTS: none.
ASSUMES LANDED: nothing beyond HEAD.
MUST NOT TOUCH: every path under `src/`, `hooks/`, `commands/`, `tools/`; `README.md`; `CLAUDE.md`.

TESTS FIRST: none; nothing ships.

GATE: on the findings file, `grep -cE '^## (Enable|Submit|Agent hook|Mod test)$'` prints 4 and
`grep -E '[0-9a-f]{8}-[0-9a-f]{4}-'` prints nothing and
`git status --porcelain -- src hooks commands tools` prints nothing and the baseline gate.

REVIEW:
1. Does `## Enable` come from a real install into a scratch config dir, not from `--plugin-dir`?
2. Does each claim carry a tag, and is every CONFIRMED claim backed by a logged run?
3. Does `## Agent hook` say which id links a dispatch to its SubagentStop?
4. Does the file hold a session id, prompt text, path under `~` or env value?
FAIL if: `## Enable` rests on `--plugin-dir`; an untagged claim; identifying data; feature code.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 40 tool calls, 45 minutes (tmux sessions, an install into a scratch config). One round.

**S2. The findings file says how surviving agents, drafts, open prompts and auto-compact behave.**
EXTEND the findings file.

WHAT TO BUILD (scratch under tmp/auto-handoff/, `claude --plugin-dir` with the probe mod):
- P2, P3: dispatch two Haiku background agents that sleep about 60 seconds, then clear from the mod.
  In the new session try `SendMessage` to one and `TaskStop` on the other. Record what each call
  returned, which reports arrived, the `session_id` on each survivor's SubagentStop, and whether
  `command.run` and `prompt.submit` waited for the agents, with timestamps (`## Survivors`).
- P4: type text in the prompt box (tmux send-keys, no Enter), then clear and submit. Record whether
  the draft survived, was sent, or was lost, and what `$.prompt.read()` returned before (`## Draft`).
- P7: log `$.session.info()` state while an AskUserQuestion is open and while a permission prompt is up
  (`## Waiting`). Record that a running background agent makes status `busy`.
- P8: with `autoCompactEnabled` true in the scratch config, log `session.measure` context and
  `$.session.usage({breakdown})`; record the percent basis, the compaction window, and the first figure after
  a clear and resume (`## Auto-compact`).
- `## Outcome`: one line per row of section 4's outcome table, then `Mod enabled: yes|no` from S1.

IMPORTS: none.
ASSUMES LANDED: S1.
MUST NOT TOUCH: as S1.

TESTS FIRST: none; nothing ships.

GATE: `grep -cE '^## (Survivors|Draft|Waiting|Auto-compact|Outcome)$'` on the findings file prints 5
and `grep -cE '^Mod enabled: (yes|no)$'` prints 1 and the S1 id grep prints nothing and
`git status --porcelain -- src hooks commands tools` prints nothing and the baseline gate.

REVIEW:
1. Did both agents run in the background at clear time, shown by the log?
2. Does `## Outcome` pick a row for every probe in section 4's table?
3. Is each untested case named as untested, not guessed?
FAIL if: an outcome row is missing; a claim not observed is CONFIRMED; identifying data.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 40 tool calls, 45 minutes (agents sleep 60 s each run). One round. Then the owner break.

**S3. `contextThreshold` resolves, sets and shows, and `auto-handoff` is a workflow step.**
EXTEND `src/hooks/lib/review-config.js`, `src/hooks/review-config-cli.js`,
`src/hooks/test-review-config.js`, `src/hooks/lib/steps.js`, `src/hooks/test-steps.js`.
NEW `commands/context-threshold.md` (decision 2a; for 2b, `commands/set-context-threshold.md` and
`commands/get-context-threshold.md` instead).

WHAT TO BUILD:
- Constants `CONTEXT_THRESHOLD_KEY = 'contextThreshold'`, `THRESHOLD_MODES` frozen
  `{PERCENT: 'percent', TOKENS: 'tokens', OFF: 'off'}`, `MIN_THRESHOLD_TOKENS = 10000`;
  `DEFAULTS.contextThreshold = '20%'`.
- `parseContextThreshold(text)` per the seam table. Trim, lower-case. `k` times 1000, `m` times
  1,000,000, rounded down. Percent a whole number 1-99. Else `null`. `text` is the trimmed, lower-cased
  input; `set` stores it.
- `resolveContextThreshold({repoRoot})` through `loadLayers` and `pickFromLayers` (repo wins); an
  invalid value warns and falls through, as `maxRounds` does.
- `setContextThreshold(text)` through `updateConfigFile` on the user file; rejects `null` parses.
- CLI `context-threshold show | set <value>`, written as `maxRoundsCmd`; `set` warns when a repo file
  wins.
- Command file in the style of `commands/max-rounds.md`; notes that 20% of a 200k window is 40k.
- `steps.js`: append `auto-handoff` to `AREAS.orchestration.steps`.

IMPORTS: `src/hooks/lib/review-config.js` (`loadLayers`, `pickFromLayers`, `updateConfigFile`).
ASSUMES LANDED: S2 and the owner break.
MUST NOT TOUCH: `src/hooks/lib/auto-handoff.js`, `src/hooks/auto-handoff-cli.js` (S4); `hooks/hooks.json`.

TESTS FIRST: in `src/hooks/test-review-config.js`, a table `THRESHOLD_CASES` (columns text, mode,
value) with rows `20%`, `200k`, `1.5m`, `200000`, `off`, `OFF`, `0%`, `100%`, `5k`, `abc`, ``
(the last five parse to null); a resolve test (default, user, repo wins, invalid warns); a set test
(keeps other keys); a CLI test for `show` and `set off`. In `src/hooks/test-steps.js`, one row:
`auto-handoff` off inside an on `orchestration` area.

GATE: `node src/hooks/test-review-config.js` and `node src/hooks/test-steps.js` and
`node src/hooks/test-steps-cli.js` exit 0 and the baseline gate.

REVIEW:
1. Does `1.5m` give 1500000 and `5k` give null (under the minimum)?
2. Does an invalid repo value fall through to the user value with a warning naming the file?
3. Does `set` keep every other key in the user file?
4. Does the command file match decision 2 and use namespaced `/sdlc:` names only?
FAIL if: a parse outside the table; a write not through `updateConfigFile`; a bare command name.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 30 tool calls; baseline. One round.

**S4. `src/hooks/lib/auto-handoff.js` and its CLI hold the ledger, the pointer, validation and the check.**
NEW `src/hooks/lib/auto-handoff.js`, `src/hooks/auto-handoff-cli.js`, `src/hooks/test-auto-handoff.js`.
EXTEND `src/test-plugin-layout.js` (add `auto-handoff-cli.js` to `NOT_HOOKS`),
`src/hooks/test-review-config.js` (S3 review: add `THRESHOLD_CASES` rows `10000`, `9999`, `1%`, `99%`,
`10000.5`).

WHAT TO BUILD:
- The exports and file shapes in the seam table. Never throws: a broken ledger line is skipped, a
  broken pointer is `null`. The ledger is appended, never rewritten; other writes atomic (section 2).
- The ledger is replayed once, in line order, into one map of agentId to state. A `messaged` or
  `killed` target that equals a recorded agentId applies to that agent; otherwise it is a name and
  applies to the latest agent of that name still listed at that line. A `messaged` name with no listed
  agent applies to the latest recorded agent of that name (the message resumes it). `killed` removes
  only agents already recorded. A `stop` counts even for an id not yet recorded.
- Listed means not killed, and either no `stop` or a `messaged` (then marked
  `mayHaveFinished: true`: a messaged agent reports one stop while still working).
- `carryAgents(from, to)` appends the `to` line to `from` first, then reads `from` and writes each
  listed entry and its `messaged` lines, addressed by agentId.
- `validateHandoff` requires each listed agent's id in "## In flight"; a name is not enough.
- `ready` removes any earlier pointer before doing anything else. Only a missing ledger file is an
  empty ledger; on any other read error `ready` and `agents` exit 1 with `error` in the JSON line.
- `prompt` is cut to `PROMPT_EXCERPT_CHARS = 500`; ledger files are mode 0600. `recordStop` appends to
  its own session's file first, then to each `to` target down the chain, and keeps an unknown id.
- `REQUIRED_SECTIONS` copied verbatim from the template in `commands/handoff.md`; a test reads that
  file and asserts every heading is present.
- `check` returns `fire: false` with a reason when the step is off (`stepState('auto-handoff')`), the
  threshold is off, or the figure is missing. It holds no per-session state.
- CLI argument parsing in the style of `src/hooks/review-config-cli.js`; one JSON line on stdout.

IMPORTS: `src/hooks/lib/review-config.js` (`resolveContextThreshold`); `src/hooks/lib/steps.js`
(`stepState`).
ASSUMES LANDED: S3.
MUST NOT TOUCH: `hooks/hooks.json`, `commands/handoff.md`, `src/hooks/lib/review-config.js`.

TESTS FIRST: `src/hooks/test-auto-handoff.js`: a table `VALIDATE_CASES` (columns name, text, running,
ok, missing) with rows complete, a missing heading, an agent absent from In flight, In flight `none`
with an agent running, In flight `none` with none running; a ledger test (record two, stop one, carry, stop
by old id, stop before record, stop of an agent dispatched in a resumed old session, stop between the
`to` line and the copy, messaged then stop stays listed, killed removes, broken line); a pointer test
(`ready` then `take` twice gives path then
`null`; two session ids do not see each other's); a `check` table (percent over, percent under, tokens over,
off, step off, percent missing); the `REQUIRED_SECTIONS` drift test.

GATE: `node src/hooks/test-auto-handoff.js` exits 0 and the baseline gate.

REVIEW:
1. Can session A's `take` ever return session B's pointer?
2. Does a second `take` return `null` even when the first was interrupted after reading?
3. Does validation match agents by id inside the In flight section only?
4. Does any path throw on a missing or malformed file?
FAIL if: a pointer readable twice; a cross-session read; a throw on bad input; state in `check`.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 35 tool calls; baseline. One or two rounds.

**S5. Background Agent dispatches are recorded per session and dropped when they stop.**
NEW `src/hooks/agent-ledger.js`, `src/hooks/test-agent-ledger.js`.
EXTEND `hooks/hooks.json`, `src/test-plugin-layout.js` (the frozen wiring).

WHAT TO BUILD:
- PostToolUse with `tool_name` `Agent`: `recordAgent` with the id named in the findings
  `## Agent hook`, `name`, `description`, `subagent_type`, `prompt`, `outputFile`.
- PostToolUse `SendMessage`: `recordMessage(session_id, tool_input.to, tool_input.message)`.
- PostToolUse `TaskStop`: `recordKilled(session_id, tool_input.task_id)`. A target not in the ledger is
  ignored by the reader.
- SubagentStop: `recordStop(session_id, agent_id)`.
- Silent always: no stdout, exit 0. Does nothing when the `auto-handoff` step is off.
- Wire a PostToolUse block with matcher `Agent|SendMessage|TaskStop` and a new SubagentStop block, timeout 5.

IMPORTS: `src/hooks/lib/auto-handoff.js` (`recordAgent`, `recordStop`, `recordMessage`,
`recordKilled`); `src/hooks/lib/steps.js`.
ASSUMES LANDED: S4.
MUST NOT TOUCH: `src/hooks/orchestrator-mode.js`.

ALSO (S4 review, round 2), EXTEND `src/hooks/lib/auto-handoff.js`, `src/hooks/auto-handoff-cli.js`,
`src/hooks/test-auto-handoff.js`:
- `recordAgent` and `recordMessage` remove that session's pending pointer, so an agent dispatched or
  messaged after `ready` makes `take` return `null`.
- `carryAgents` returns `null` on an unreadable ledger or a failed append; the CLI exits 1 with `error`.
- `check(null)` does not throw.
Each gets a test row first.

TESTS FIRST: `src/hooks/test-agent-ledger.js`, a table (columns event, input, ledger after) with rows
dispatch running, stop before dispatch not running, stop removes, unknown stop adds nothing running,
messaged then stop stays listed, TaskStop removes,
step off records nothing, non-JSON stdin silent.

GATE: `node src/hooks/test-agent-ledger.js` exits 0 and the baseline gate.

REVIEW:
1. Does the hook use the findings' id for both events, so a stop matches its dispatch?
2. Is the existing PostToolUse `Read|Bash|Skill|Agent` block untouched?
3. Is the frozen wiring in `src/test-plugin-layout.js` updated, not loosened?
FAIL if: any stdout; a finished agent listed as running; an existing hook block changed.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 25 tool calls; baseline. One round.

**S6. `/sdlc:handoff auto <session id>` writes a checked handoff without asking anything.**
EXTEND `commands/handoff.md`.

WHAT TO BUILD:
- An Arguments line for `auto <session id>`, and the line "`<plugin>` is `${CLAUDE_PLUGIN_ROOT}`."
  Auto mode opens with "Start no new agents until /clear. Leave running agents running." Then: the slug
  is the branch; the filename adds `-<first 8 of id>`
  before `.md`; step 2 adds `node <plugin>/src/hooks/auto-handoff-cli.js agents --session <id>`.
- In flight, one entry per ledger agent, written so a session with no other context understands it:
  id (and name), type, what it was asked (from the ledger `description` and `prompt`, no client data),
  why, messages sent to it, its latest report or `no report yet`, `may have finished` when flagged,
  where the report lands, what to do with its result, and that it can be messaged or stopped by id. Next
  action carries any question the session had not yet asked the owner.
- After the size check: `ready --session <id> <path>`. On exit 1, fix the named gaps and run it once
  more. On exit 0 end with `AUTO-HANDOFF READY <path>` as the last line, else without it. Ask nothing.
- Without `auto`, the command is unchanged.

IMPORTS: `src/hooks/auto-handoff-cli.js` (`agents`, `ready`).
ASSUMES LANDED: S4, S5.
MUST NOT TOUCH: the template's six headings (S4's drift test reads them).

TESTS FIRST: none for prose; S4's drift test covers the headings. The test that covers this step is
`node src/hooks/test-auto-handoff.js`.

GATE: `node src/hooks/test-auto-handoff.js` exits 0 and `grep -c 'AUTO-HANDOFF READY'
commands/handoff.md` prints at least 1, `grep -c 'Start no new agents' commands/handoff.md` and
`grep -c 'CLAUDE_PLUGIN_ROOT}`\.' commands/handoff.md` each print at least 1, and the baseline gate.

REVIEW:
1. Is the manual path word-for-word unchanged?
2. Does auto mode ask the owner nothing and end with the ready line?
3. Does each In flight entry give the next session enough to act on a report it knows nothing about?
FAIL if: the manual path changed; auto mode can end without running `ready`.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 15 tool calls; baseline. One round.

**S7. The mod fires once past the threshold, has the handoff checked, clears and resumes.**
NEW `hooks/auto-handoff.ts`, `hooks/auto-handoff.test.ts`, and any file the findings `## Mod test`
names as needed. EXTEND `hooks/hooks.json` (`modules`), `src/test-plugin-layout.js` (assert it).
Built only when the findings say `Mod enabled: yes`.

WHAT TO BUILD:
- State per session id (`$.session.id()` on each event; module state outlives a clear, CONFIRMED):
  `baseline`, `fired`, `phase` (`idle`, `armed`, `writing`, `clearing`), last context, `turnRunning`,
  last `answer` and `reason` from `turn.complete`.
- `session.measure`: store `e.context`; the first figure of a session id is its baseline.
- Turn events with `e.agentId` (a subagent) are ignored. `turn.start` sets `turnRunning`;
  `turn.complete` clears it. On reason `answer`, phase `idle`, not
  fired: spawn `check` (via `$.process.spawn`, `${$.plugin.root}`); on `fire` set `armed`. If `check`
  on the baseline divided by `BASELINE_MARGIN = 0.75` fires, never arm; one notice to raise the threshold.
- Guards, all needed before each action: no turn running; `$.session.info()` state not `waiting`; last
  answer, trimmed, not ending in `?`; `$.prompt.read().text` empty. A failed guard waits for the next tick
  or turn end.
- A 1 s `$.clock.every` tick. `armed`: set `fired`, run `$.command.run` of `sdlc:handoff` with args
  `auto <sid>` (not `prompt.submit`, which refuses a leading `/`), phase `writing`. The `Start no new
  agents` line is in the command's auto mode. `writing`, after the next `turn.complete`: spawn
  `take`. A path: phase `clearing`, re-check the guards, and with no main `turn.start` since the handoff
  turn ended (else a notice naming the path) run `$.command.run({command: 'clear'})`, read the new id, spawn
  `carry`, submit `read <path>`, phase `idle` under the new id. `null`: no clear; one notice to run
  `/sdlc:handoff` and `/clear` by hand.
- Any failure: one notice, no clear, no second fire in that id.

IMPORTS: `src/hooks/auto-handoff-cli.js` (`check`, `take`, `carry`), by process.
ASSUMES LANDED: S6.
MUST NOT TOUCH: `src/hooks/lib/auto-handoff.js`, `src/hooks/agent-ledger.js`, `commands/handoff.md`.

TESTS FIRST: `hooks/auto-handoff.test.ts`, a table (columns name, events, expected) with rows: crosses
then fires once; a subagent end while `writing` does not call `take`; a subagent end leaves
`turnRunning`; a main turn after `take` blocks the clear; second crossing in one id does not fire; invalid
handoff (take `null`) never clears; waiting status blocks; answer ending `?` blocks; draft blocks; baseline
at 80% of the threshold never arms, one notice; new id after clear is armed afresh. The CLI is mocked.

GATE: `claude plugin test .` exits 0 and the baseline gate.

REVIEW:
1. Can any path run `/clear` without `take` returning a path for this session id?
2. Can the resumed session fire again at once?
3. Does every function that takes `$` sit at the top of the file or in the mod's own files?
4. Does a long turn always finish before the handoff prompt is submitted?
FAIL if: a clear without a valid handoff; a loop; `/clear` from inside a waited-on hook.

ROLLBACK: a single `git revert` of this step's commit (S8 docs then name a missing feature; revert S8 first).
BUDGET: about 40 tool calls, 30 minutes. One or two rounds.

**S7b. (Fallback, decision 6a, only when `Mod enabled: no`.) A Stop hook has the handoff written and
tells the owner to clear.**
NEW `src/hooks/auto-handoff-stop.js`, `src/hooks/test-auto-handoff-stop.js`. EXTEND `src/statusline.js`,
`src/test-statusline.js`, `src/hooks/lib/auto-handoff.js`, `hooks/hooks.json`, `src/test-plugin-layout.js`.

WHAT TO BUILD:
- `src/statusline.js` writes `{tokens, window, percent}` from its stdin `context_window` to the
  state dir as SID.context.json (atomic, silent on failure).
- Stop hook: once per session id, when `check` on that figure says fire and `stop_hook_active` is not
  true, block the stop with: start no new agents, run `/sdlc:handoff auto <sid>`, then tell the owner to
  type `/clear` and paste `read <path>`. Without the status line there is no figure and it does nothing.
- The same file handles UserPromptSubmit: a prompt `read <path ending -<sid8>.md>` of a HANDOFF file
  carries the ledger whose session id starts with `<sid8>` to the current session (`carryAgents`; the lib
  gains `ledgerIdByPrefix`). Silent always.

IMPORTS: `src/hooks/lib/auto-handoff.js`; `src/hooks/lib/hook-output.js`.
ASSUMES LANDED: S6.
MUST NOT TOUCH: `hooks/auto-handoff.ts` (S7).

TESTS FIRST: `src/hooks/test-auto-handoff-stop.js` table: over fires once; second stop silent; under
silent; no figure silent; step off silent; a `read` of a handoff carries the old session's agents.
`src/test-statusline.js`: one case for the context file.

GATE: the two named tests exit 0 and the baseline gate.

REVIEW:
1. Can the hook block a stop twice in one session?
2. Does a status-line write failure change the status line's output?
FAIL if: a second block in one session; status line output changed.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 30 tool calls; baseline. One round.

**S7c. auto-handoff writes `~/.claude/sdlc.log`, and `/sdlc:log` shows it.**
NEW `src/hooks/lib/sdlc-log.js`, `src/hooks/test-sdlc-log.js`, `commands/log.md`.
EXTEND `src/hooks/auto-handoff-cli.js`, `src/hooks/agent-ledger.js`, `hooks/auto-handoff.ts` and their tests,
`src/test-plugin-layout.js`.
Owner request at the S7 break: a log to diagnose why it did or did not fire.

WHAT TO BUILD:
- `logEvent(event, fields)`: one JSON line `{ts, event, ...}` appended to `~/.claude/sdlc.log` (env
  `SDLC_LOG_PATH` overrides), mode 0600, trimmed with `rotate` from `src/hooks/timing-log.js`. Never
  throws.
- Events (constants): armed, waiting (with the guard's reason, only when the reason changes), baseline_off,
  handoff_started, check, ready (ok, or the missing ids), take, cleared, carried, resumed, stopped (the
  notice id), error (the error message), ledger (dispatch, stop, message, kill, with the agent id).
- The CLI gains `log --session S --event E [--reason R]`; the mod logs through it. The CLI logs its own
  `ready`, `take`, `carry` and `check`. The mod's `catch` paths log the message they now discard.
- No content: ids, fixed reasons, counts and error messages only. Never a prompt, message or handoff text.
- `/sdlc:log [session id]`: the last 50 lines, filtered to the session when given, through the CLI.

IMPORTS: `src/hooks/timing-log.js` (`rotate`).
ASSUMES LANDED: S7.
MUST NOT TOUCH: `src/hooks/pre-commit-review.js` and the other review hooks.

TESTS FIRST: `src/hooks/test-sdlc-log.js` (line shape, rotate, unwritable path is silent, no content fields);
one row each in the CLI, ledger and mod tables.

GATE: `bash tools/run-tests.sh` prints failed 0 and `claude plugin test .` and `claude plugin validate .`
exit 0.

REVIEW:
1. Can a log failure change a hook's, the CLI's or the mod's behaviour?
2. Can any prompt, message or handoff text reach the log?
FAIL if: stdout from a silent hook; content in the log; a log error that stops a handoff.

ROLLBACK: revert this step.
BUDGET: about 35 tool calls. One or two rounds.

**S8. README and CLAUDE.md describe the feature, and the full suite is green.**
EXTEND `README.md`, `CLAUDE.md`.

WHAT TO BUILD:
- README: the hook table rows for `agent-ledger.js` (and `auto-handoff-stop.js` on the fallback); the
  mod; the steps table row for `auto-handoff`; the command; the config key with its forms; the
  auto-compact paragraph from section 1; how to enable the mod, also after an update (findings `## Enable`);
  what happens to running agents and a half-typed draft (findings `## Survivors`, `## Draft`); how to turn
  it off.
- CLAUDE.md "What ships here": one row for the feature's paths.
- README: `~/.claude/sdlc.log` and `/sdlc:log` (S7c).

IMPORTS: none.
ASSUMES LANDED: S7 or S7b.
MUST NOT TOUCH: every path under `src/`, `hooks/`, `commands/`.

TESTS FIRST: none; prose. `src/test-plugin-layout.js` checks the docs' paths and namespaced commands.

GATE: `bash tools/run-tests.sh` prints failed 0 and `claude plugin test .` exits 0 (S7 path) and
`claude plugin validate .` exits 0 and the baseline gate.

REVIEW:
1. Does every claim about runtime behaviour match the findings file?
2. Does the auto-compact paragraph say a threshold at or above the compaction point never fires?
FAIL if: a behaviour stated that no finding or test backs; a bare command name.

ROLLBACK: a single `git revert` of this step's commit.
BUDGET: about 20 tool calls; the full suite takes several minutes. One round.

## 6. What NOT to do

- Do not build the agent list from SubagentStop or `$.agent.list()`: internal agents show up there.
- Do not clear from a hook the turn waits on; it cannot run there (probe).
- Do not resume through SessionStart `additionalContext` (section 1).
- Do not treat session status `busy` as "a turn is running": a background agent sets it.
- Do not add a third review round, or a guard per finding (memory: root cause first).

## 7. Definition of done

On the S7 path, at the S8 commit:
- `bash tools/run-tests.sh` prints failed 0 (the one full-suite run, S8).
- `claude plugin test .` exits 0 and `claude plugin validate .` exits 0.
- `node src/hooks/review-config-cli.js context-threshold show` prints mode `percent`, value 20 with no
  config file (sandboxed `SDLC_REVIEW_CONFIG_USER`).
- The findings file's GATE greps from S1 and S2 hold.
- AC4 runs live (needs-live) after merge, by `/sdlc:verify`.

On the S7b path: the same without `claude plugin test .`, plus `node src/hooks/test-auto-handoff-stop.js`.
