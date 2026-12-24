# auto-handoff S1: probe findings

CONFIRMED: a mod loads from a plugin installed from a git marketplace.
CONFIRMED: it needs workspace trust. INFERRED: it needs no extra setting (the environment was not
isolated; other machines are GUESSED). CONFIRMED: `file://` is not accepted as a marketplace source.
CONFIRMED: a mod cannot submit a slash command with `$.prompt.submit`. CONFIRMED: `$.command.run`
works. CONFIRMED: `tool_response.agentId` links an Agent dispatch to its SubagentStop.

Claude Code 2.1.355, run 24 Dec 2026. Tags: CONFIRMED (seen in a logged run), INFERRED (follows from a
run, not seen directly), GUESSED (not tested). Logs are in `tmp/auto-handoff/out/` (gitignored).

## Enable

Setup: a probe plugin and marketplace in a scratch git repo, never pushed. Commit A: version 0.1.0,
no `modules`. Commit B: version 0.1.1, `modules` in `hooks/hooks.json`. Scratch `CLAUDE_CONFIG_DIR`.
B is a separate one-commit repo that replaces A, not a child of A.

- CONFIRMED (`cli.log`): `claude plugin marketplace add file://...` exits 1 with "Invalid marketplace
  source format. Try: owner/repo, https://..., or ./path".
- CONFIRMED (`cli.log`): the git source that works locally is smart HTTP on loopback
  (`http://127.0.0.1:<port>/probe.git`, served by `git http-backend`).
- CONFIRMED (`cli.log`): install at A gives 0.1.0, enabled. `marketplace update` then `plugin update`
  gives 0.1.1, "Restart to apply changes".
- CONFIRMED (`debug-installed.log`): after restart with `claude --debug`, the log
  says `hooks module probe-ah@probe-mkt loaded (worker, environment 1, tier user)` and the
  module's `session.start` hook ran. No `--plugin-dir`.
- CONFIRMED (`debug-installed.log`): the module is held until the workspace is trusted ("hooks modules
  not loaded until workspace trust is accepted").
- CONFIRMED (`tmp/auto-handoff/probe-home/settings.json.backup.2026-12-24T183255-pre-sdlc-model`):
  the scratch `settings.json` held two keys, `extraKnownMarketplaces` and `enabledPlugins`. Nothing else
  was set to enable modules. Later sessions changed `settings.json`; the live
  file now also has `model`.
- INFERRED: no environment variable is needed. None was set for this. The session inherited the shell
  environment, so this was not isolated.
- GUESSED: another machine or account loads modules the same way.
- GUESSED: a user who had already trusted the workspace and run 0.1.0 before updating loads the module
  too. Not tested.
- CONFIRMED (`cli.log`): `claude plugin validate` accepts `modules` in `hooks.json`. Exit 0. It lists
  the module's hooks and `$` calls.

## Submit

Session: `claude --plugin-dir <repo root> --plugin-dir <probe plugin>`, permission mode default. The
mod acted from a `$.clock.every` tick.

- CONFIRMED (`mod-p5.log`): `$.prompt.submit` with `/sdlc:handoff auto probe`
  is refused: "a text beginning with / would run a command as the user; run
  one with $.command.run({ command })". The command did not run.
- CONFIRMED (`mod-p5.log`, `p5-screen.txt`): `$.command.run({ command: 'sdlc:handoff', args: 'auto probe' })` ran
  the command. It resolved with one key, `text`. A `prompt.submit` hook saw origin `plugin`, command
  `sdlc:handoff`. The model gathered state and asked to create a `HANDOFF-*.md` file. The write was
  cancelled, so no file was made.
- CONFIRMED (`p5-screen.txt`): the file asked for was `HANDOFF-auto-probe-<time>.md`. The arguments
  were read as the slug, as `commands/handoff.md` says.
- INFERRED: the slug from these arguments is not stable. An earlier run asked for the branch name
  (seen on screen, not logged).
- CONFIRMED: the probe's own `command.run` hook for `sdlc:handoff` logged nothing for that call.
- INFERRED: a mod's `command.run` hook does not hear the mod's own `$.command.run`.

## Agent hook

One Haiku background agent, classic `PostToolUse` (matcher `Agent`) and `SubagentStop` hooks
(`classic.log`, key names only).

- CONFIRMED: `tool_input` keys: `description`, `model`, `prompt`, `subagent_type`.
- CONFIRMED: `tool_response` keys: `agentId`, `canContinueAgent`, `canReadOutputFile`, `description`,
  `isAsync`, `outputFile`, `prompt`, `resolvedModel`, `status`.
- CONFIRMED: `SubagentStop` keys: `agent_id`, `agent_transcript_path`, `agent_type`,
  `background_tasks`, `context_window`, `cwd`, `effort`, `hook_event_name`, `last_assistant_message`,
  `model`, `permission_mode`, `prompt_id`, `session_crons`, `session_id`, `stop_hook_active`,
  `transcript_path`.
- CONFIRMED: `tool_response.agentId` equals `SubagentStop.agent_id` (compared by hash). No other
  string key in the response matched. This is the id that links a dispatch to its SubagentStop.
- CONFIRMED: `PostToolUse` was logged before `SubagentStop`.
- CONFIRMED: `tool_input` had no `run_in_background` key, although the prompt asked for it.
- INFERRED: the launch was asynchronous (`isAsync`, `outputFile` and `status` keys; values not logged).
- GUESSED: a foreground dispatch carries the same `agentId` key. Not run.

## Mod test

- CONFIRMED (`cli.log`): `claude plugin test` on the probe plugin with one `tests/probe.test.ts` that
  imports `expect` and `test` from `claude-code/testing`: 1 pass, exit 0.
- CONFIRMED: it needs no `tsconfig.json` and no types folder. The copy tested (`testcopy/`) had neither,
  and the run created neither.
- CONFIRMED: loading a mod with `--plugin-dir` wrote `tsconfig.json` and `.claude-plugin/types/` into
  the plugin folder. These serve editor type checks.
- INFERRED: `claude plugin test` at the repo root also picks up `*.test.ts` files under `tmp/`. Its help
  says it runs every `*.test.ts` under the folder. Not run.

## Survivors

S2 setup, used by the four sections below. Claude Code 2.1.355, 24 Dec 2026. Haiku main session, permission
mode default, `--plugin-dir` probe mod, a scratch `CLAUDE_CONFIG_DIR`. `sleep`, Agent, SendMessage and
TaskStop were pre-allowed. A `$.clock.every` tick in the mod ran `/clear` with `$.command.run`, then the
resume prompt with `$.prompt.submit`. One tmux session, one run of each case. S2 logs are in
`tmp/auto-handoff/s2/out/`. Times are UTC.

Each run dispatched two Haiku background agents in one message. Each ran `sleep 60`.

Run 1, clear and do nothing else (`mod-run1.log`, `classic-run1.log`, `run1-screen.txt`):

- CONFIRMED: both agents were running in the background at clear time. Both launched at 19:28:42-43
  (`PostToolUse` status `async_launched`). The clear ran at 19:29:02. They stopped at 19:29:45. The
  session state read `busy` at the clear.
- CONFIRMED: both survived. Both reports arrived in the new session (`agent.report` `completed`, then a
  `task-notification` prompt, then the report on screen). Two of two, one run.
- CONFIRMED: each survivor's `SubagentStop` carried the new `session_id`.
- CONFIRMED: `command.run` did not wait for the agents. Called 19:29:02.328, resolved 19:29:02.391.
- CONFIRMED: `prompt.submit` did not wait. Called 19:29:03.217, resolved 19:29:03.264. The reply to it
  came before either agent stopped (`run1-screen.txt`; context measured at 19:29:04).

Run 2, clear, then SendMessage to one and TaskStop on the other (`mod-run2.log`, `classic-run2.log`,
`run2-screen.txt`). The resume prompt gave the new session both agent ids.

- CONFIRMED: `SendMessage` by agent id returned `success: true`, "Message queued for delivery to <id> at
  its next tool round. Moved 1 running tool call to the background without stopping it ... it is resumed
  with the message and notifies again".
- CONFIRMED: the message reached the agent. Its last reply was `DONE-C` and `PONG`; `PONG` was asked for
  only in the message.
- CONFIRMED: that agent reported twice and fired `SubagentStop` twice. The first (19:30:53) was interim:
  its sleep was still running. The second (19:31:32) was final. A first `SubagentStop` after a
  SendMessage is not proof the agent is done.
- CONFIRMED: `TaskStop` with `task_id` = agent id returned "Successfully stopped task: <id> (<description>)",
  `task_type` `local_agent`.
- CONFIRMED: the stopped agent sent `agent.report` `stopped` and a `task-notification` to the new session.
- CONFIRMED: no `SubagentStop` was logged for the stopped agent (one case).
- GUESSED: a new session can find a surviving agent without being given its id. Not tested.
- GUESSED: addressing by an agent name works the same. Not tested.
- GUESSED: foreground agents, teammates, agents that run longer than about 60 s, more than two agents, or
  two clears in a row behave the same. Not tested.

## Draft

(`mod-draft.log`, `draft-screen.txt`.) Text typed with `tmux send-keys`, no Enter. Then clear and submit
from the mod.

- CONFIRMED: `$.prompt.read()` before the clear returned the typed text, cursor at its end (`text` and
  `cursor` keys).
- CONFIRMED: the draft was kept. It read the same after the clear, after the submit and 12 s later, and it
  was still in the prompt box on screen.
- CONFIRMED: the draft was not sent. The `UserPromptSubmit` hook saw the mod's text only.
- GUESSED: a draft with a paste or image attachment, or an open slash-command menu, behaves the same. Not
  tested.
- CONFIRMED (`mod.log`): the mod's module state survived `/clear`. It logged `start` once, and its
  in-memory log still held the lines from before three clears.

## Waiting

(`mod.log`, `ask-screen.txt`, `perm-screen.txt`, `run1-screen.txt`.) Read with `$.session.info()`, field
`state`.

- CONFIRMED: with an AskUserQuestion open, `state` was `{status: "waiting", waitingFor: "input needed"}`.
- CONFIRMED: with a Bash permission prompt up, `state` was `{status: "waiting", waitingFor: "permission
  prompt"}`.
- CONFIRMED (`mod.log`; turn end from the scratch transcript of the first session under
  `tmp/auto-handoff/s2/home/projects/`): a running background agent makes status `busy`. The turn replied
  at 19:28:44. `state` read `busy` at 19:29:00 with both agents running, and `idle` at 19:29:48 after they
  finished.
- GUESSED: other dialogs (`/model`, a plugin's `$.ui.ask`, a sandbox request) also read `waiting`. Not
  tested.

## Auto-compact

(`mod.log`, `mod-run1.log`.) The scratch `settings.json` had `autoCompactEnabled: true`. Model
`claude-haiku-5-5`.

- CONFIRMED: `session.measure` `context` holds `tokens`, `window`, `percent`. `window` was 1000000.
- CONFIRMED: the percent basis is the model window. After several turns: `tokens` 24035, `percent` 2
  (24035 / 1000000). Over the compaction window it would be 6.
- CONFIRMED: `$.session.usage({breakdown: 'full'})` gave `rawMaxTokens` 400000, `maxTokens` 400000,
  `autoCompactThreshold` 367000, `autocompactSource` `experiment`, `isAutoCompactEnabled` true,
  `percentage` 6 (of the compaction window). The two percents differ.
- INFERRED: the 400000 window comes from a server-side experiment (`autocompactSource`), so another
  account or model can get a different figure.
- GUESSED: `autoCompactEnabled` in `settings.json` is what set `isAutoCompactEnabled`. Not compared with
  `false`.
- CONFIRMED: right after a clear, before any response, `context` holds `window` only: no `tokens`, no
  `percent`. No `session.measure` fired between the clear and the first response.
- CONFIRMED: the first figure after a clear and the resume prompt was `tokens` 19729, `percent` 2.
- GUESSED: `claude --resume` of a session gives the same first figure. Not run; "resume" here is the
  resume prompt after the clear.
- GUESSED: what a real auto-compaction does to these figures. None was triggered.

## Outcome

One line per probe in the plan's section 4 table. P1, P5 and P6 rest on the S1 sections above.

- P1: yes, after consent (workspace trust). S8 documents the step; S7 as written. CONFIRMED for a fresh
  install. GUESSED for a user already trusted on 0.1.0.
- P2: yes. S6 In flight entries say "message it by name". CONFIRMED by agent id; by name not tested.
- P3: all report. S6 as written. CONFIRMED for two agents, one run.
- P4: kept. S7 waits on an empty draft either way; the README line says a half-typed draft stays in the box.
- P5: no. S7 submits "Run the sdlc:handoff skill with args: auto <id>". CONFIRMED that `prompt.submit`
  refuses the command; `$.command.run` does run it (`## Submit`).
- P6: carries an agent id matching SubagentStop's `agent_id`. S5 as written. CONFIRMED.
- P7: `waiting`. S7 guard as written. CONFIRMED.
- P8: model window. S8 wording as section 1. CONFIRMED.
- P9: new. S4 as written: both are handled. CONFIRMED.
- P10: no, neither waits. S7 as written. CONFIRMED.

Mod enabled: yes
