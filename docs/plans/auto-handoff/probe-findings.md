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
