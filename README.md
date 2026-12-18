# sdlc-claude-skills

The SDLC toolchain for Claude Code: skills, review sub-agents, pre-commit
hooks and slash commands that turn a change into a planned, reviewed,
tested commit. Extracted from `risk-claude-skills` so the generic
engineering workflow lives apart from the domain skills.

## Using the plugin

Plugin components are namespaced, so commands and skills are invoked with
the `sdlc:` prefix: `/sdlc:feature`, `/sdlc:feature-new`, `/sdlc:commit-prep`,
`/sdlc:review-timing`, `/sdlc:verify`, `/sdlc:orchestrate`, `/sdlc:handoff`,
`/sdlc:model-spend`, `/sdlc:fit`, `/sdlc:followup-fixes`, `/sdlc:main-model`, `/sdlc:max-rounds`, `/sdlc:statusline`,
`/sdlc:plan-spec`, `/sdlc:english-prose`, `/sdlc:code-review-pre-commit`,
`/sdlc:code-review-implementer`, `/sdlc:branch-review` and `/sdlc:sonar-triage`.
The six skills (`plan-spec`, `english-prose`, `code-review-pre-commit`,
`code-review-implementer`, `branch-review-run` and `sonar-triage`) can each be
called as `/sdlc:<name>`: none sets `disable-model-invocation`, and each has an
`argument-hint`. `/sdlc:branch-review` is a command that runs the
`branch-review-run` skill. There are five agents. The review agents are `sdlc:code-reviewer` and `sdlc:code-reviewer-deep`; the plan-step
agent is `sdlc:implementer`; the verification agent is `sdlc:verifier`; the Sonar
reader is `sdlc:sonar-reader`.
Both reviewers carry a `maxTurns` cap (75 and 60) that only cuts runaways; a report cut off without its `TDD_GATE` trailer counts as FAIL.

Your own config stays in `~/.claude/`: `tdd-mandate.json`,
`review-policy.json`, `hygiene-repos.json`, `verify-repos.json` and
`sdlc-review.json`. Each is optional. The plugin writes to `~/.claude/` in one
place only: the session-start hook sets `promptCacheTtl`, `model` and
`extraKnownMarketplaces` in `settings.json` (see
[Model steering](#model-steering) and [Auto-update](#auto-update)). See
[Configuration](#configuration) and the `.claude/*.json.example` templates.

### Install

Add this repository as a marketplace, then install the plugin from it:

```
/plugin marketplace add conorpbrennan/sdlc-claude-skills
/plugin install sdlc@sdlc-claude-skills
```

or from a shell:

```bash
claude plugin marketplace add conorpbrennan/sdlc-claude-skills
claude plugin install sdlc@sdlc-claude-skills
```

Then restart Claude Code; the plugin loads only after a restart.

### Update

Two steps, in order: refresh the marketplace, then update the plugin from it.
If either step fails with `Marketplace 'sdlc-claude-skills' not found` or
`Plugin "sdlc" not found`, the marketplace was never added on this machine:
run the [Install](#install) steps instead.

```
/plugin marketplace update sdlc-claude-skills
/plugin update sdlc@sdlc-claude-skills
```

or from a shell:

```bash
claude plugin marketplace update sdlc-claude-skills
claude plugin update sdlc@sdlc-claude-skills
```

Then restart Claude Code; the update takes effect only after a restart.

### Auto-update

You do not need to run the update steps by hand. Claude Code leaves
auto-update off for a third-party marketplace, and a plugin cannot switch it
on through its own `settings.json`. So the session-start hook does it. On the
first session after install it sets `"autoUpdate": true` on the
`sdlc-claude-skills` entry of `extraKnownMarketplaces` in
`~/.claude/settings.json`, with a `settings.json.backup.<UTC timestamp>-pre-sdlc-autoupdate`
copy. Claude Code then checks for a new version after the first message of
each session (up to 10 minutes later), updates the files on disk and asks for
`/reload-plugins`. A new version is detected by the `version` in
`.claude-plugin/plugin.json`, which every commit raises.

The hook acts only when Claude Code's own record
(`~/.claude/plugins/known_marketplaces.json`) shows the marketplace was added
from `conorpbrennan/sdlc-claude-skills`. A fork or local-path marketplace of
the same name is left alone. A value you set yourself is kept, true or false.
To opt out, set `"autoUpdate": false` on that entry, or
`touch ~/.claude/sdlc-autoupdate.disabled`. `DISABLE_UPDATES`,
`DISABLE_AUTOUPDATER` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` switch
Claude Code's update pass off whatever the setting says.

`DISABLE_AUTOUPDATER=1` also stops plugin auto-update, even when the marketplace
has `"autoUpdate": true`, and it hides the auto-update toggle. To keep plugin updates with that
variable set, also set `FORCE_AUTOUPDATE_PLUGINS=1`. `DISABLE_UPDATES=1` is
stricter: `FORCE_AUTOUPDATE_PLUGINS` does not override it. Not confirmed: whether
a variable set in the `env` block of `settings.json` counts for the updater. The
shell does receive it. When updates are on, one runs after the first message of a session,
after a random delay of up to ten minutes. It copies a plugin only when `version`
in `.claude-plugin/plugin.json` changed, so every commit to this repo bumps it.
Hooks and MCP servers keep the old path until `/reload-plugins`. Monitors need a
restart. Source: the Claude Code docs, `plugins/loading.md` and `env-vars.md`.

Because updates now flow in unattended, a change pushed to this repo reaches
every install. That includes changes to the shipped defaults (see
[Model steering](#model-steering)).

### Developing the plugin

This repository is the source of truth. To load a working copy instead of the
installed plugin:

```bash
claude --plugin-dir ~/dev/sdlc-claude-skills
```

Check the manifests before pushing with `claude plugin validate .`.

---

## The loop

```
  plan            /sdlc:plan-spec  ──────────► a plan of one-commit steps
    │
    ▼
  build           implementer sub-agent per step
    │
    ▼
  pre-flight      /sdlc:commit-prep  ────────► ruff + pytest + coverage
    │
    ▼
  commit          pre-commit-feature.js  ─► is there a feature file?
                  pre-commit-review.js   ─► is there a fresh marker?
                  pre-commit-hygiene.js  ─► do lint and tests pass?
    │  (blocked)
    ▼
  review          /sdlc:code-review-pre-commit ─► code-reviewer sub-agent
    │                                        ends in TDD_GATE: PASS|FAIL
    ├─ FAIL ──►   /sdlc:code-review-implementer ─► fix items, re-review
    └─ PASS ──►   write marker, hand back to the user to commit
    │
    ▼  (once per branch, after the last commit)
  verify          /sdlc:verify ─► verifier sub-agent ─► VERIFY_GATE: PASS|FAIL
    │                             recorder writes ## Verification + marker
    ▼
  pull request    gh pr create (gated per repo by pre-pr-verify.js and
                  pre-pr-branch-review.js)
```

A completed review never commits on your behalf. It writes the marker; the
commit stays your command. Verification is the same: `/sdlc:verify` changes
the feature record and writes its marker, and the commit and the PR stay yours.

---

## What gets installed where

`/plugin install` copies the repository into Claude Code's plugin cache
(`~/.claude/plugins/cache/`), and everything runs from there. Nothing is copied
into `~/.claude/skills`, `hooks` or `tools`, and neither `settings.json` nor
`CLAUDE.md` is edited: disabling the plugin turns all of it off. The one
exception is the opt-in `/sdlc:statusline install`, which writes the
`statusLine` key (see [Status line](#status-line)).

| Source | At run time | Purpose |
|---|---|---|
| `.claude-plugin/plugin.json`, `marketplace.json` | read by `/plugin` | the `sdlc` plugin, served by the `sdlc-claude-skills` marketplace |
| `skills/*/SKILL.md` | skills `sdlc:plan-spec`, `sdlc:code-review-pre-commit`, `sdlc:code-review-implementer`, `sdlc:english-prose`, `sdlc:branch-review-run`, `sdlc:sonar-triage` | the six skills |
| `agents/*.md` | `sdlc:code-reviewer` (Sonnet), `sdlc:code-reviewer-deep` (Opus) | the review sub-agents |
| `agents/implementer.md` | `sdlc:implementer` (Sonnet, 80 turns) | the plan-step implementer; at 60 turns it wraps up, past 80 it reports PARTIAL |
| `agents/sonar-reader.md` | `sdlc:sonar-reader` (Sonnet) | the read-only Sonar finding reader dispatched by `/sdlc:sonar-triage` |
| `skills/sonar-triage/SKILL.md` | `/sdlc:sonar-triage [pr]` | fetches a PR's Sonar issues with `tools/sonar-triage.js`, groups them by rule, dispatches one reader per batch of at most 15 findings, shows a verdict table, and asks before any write to Sonar or to `.claude/sonar-false-positives.json` |
| `agents/verifier.md` | `sdlc:verifier` (Sonnet) | the read-only verification sub-agent |
| `commands/*.md` | `/sdlc:commit-prep`, `/sdlc:review-timing`, `/sdlc:feature`, `/sdlc:feature-new`, `/sdlc:orchestrate`, `/sdlc:handoff`, `/sdlc:model-spend`, `/sdlc:fit`, `/sdlc:followup-fixes`, `/sdlc:main-model`, `/sdlc:max-rounds`, `/sdlc:statusline` | slash commands |
| `commands/verify.md` | `/sdlc:verify` | dispatches the verifier, then runs the recorder |
| `hooks/hooks.json` | registered while the plugin is enabled | wires `src/hooks/*.js` to events through `${CLAUDE_PLUGIN_ROOT}` |
| `src/hooks/*.js`, `src/hooks/lib/*.js` (not `test-*`) | run in place from the cache | the gates and their shared helpers |
| `src/hooks/pre-pr-verify.js` | PreToolUse on `Bash` | the `gh pr create` gate, per repo |
| `src/hooks/verify-preflight-cli.js` | run by `/sdlc:verify` first | `check` flags criteria that name a missing path or need a deploy or upload, and a dirty tree; `defer` moves criteria to `## Deferred` |
| `src/hooks/record-verification.js` | run by `/sdlc:verify` | turns a verifier report into the `## Verification` section and the marker |
| `instructions/*-snippet.md` | injected each session by `session-start-instructions.js` | the instructions Claude follows on a block, including the TDD mandate; the same hook warns when a legacy install is still wired, turns on auto-update for this plugin's marketplace (see Auto-update below), sets `"promptCacheTtl": "1h"` in the user settings file when a per-token backend would use the 5-minute prompt cache (opt out with `~/.claude/sdlc-cache-ttl.disabled`), and copies `mainModel` from `~/.claude/sdlc-review.json` into settings `model`; both apply from the next session |
| `src/statusline.js`, `src/lib/day-cost.js`, `src/statusline-install.js` | the installer copies the first two to the plugin data directory | the opt-in status line and its installer (see [Status line](#status-line)) |
| `tools/*.py` | run in place, found by `/sdlc:review-timing` | timing analyser |
| `.claude/*.json.example` | templates only | thresholds, repo opt-ins, TDD exemptions |
| `legacy/hooks-config.json` | read only by `uninstall.sh` | the pre-plugin wiring it strips from `settings.json` |

Your config lives in `~/.claude/*.json` and the plugin only reads it. Copy a
`.json.example` there to tune per-repo thresholds, opt-ins or exemptions; every
file is optional. `tdd-mandate.json` starts empty, because the mandate is on by
default and that file only lists the exceptions.

---

## The skills

### `plan-spec`
Writes an implementation plan sub-agents can build unattended — one step
per commit, one review per commit — or runs a plan that already exists.
Carries the step form, the plan skeleton, the pre-run review loop and the
four dispatch prompts. Not for search-shaped work, where the step list
cannot be fixed before dispatch.

Its implementer prompt (§21.1) and reviewer prompt (§21.2) carry two rule sets.
Every function stays at most 15 complexity, split by named intent, not by line
count. The near-limit rule: a function that scores 12 or more is first pinned with a
passing test, then a helper is extracted with no behaviour change, then the
step's change is made, all inside one step with no commit. The plan writer's
rule puts the pinning test in the step's TESTS FIRST, or in its
own step ahead of the change when the pin is large. The test-writing rules cover
Sonar S5778, S9073, S9002, S8993 and S8999: one call inside `pytest.raises`
with arguments set up first, always `match=`, one condition per `assert`,
`tmp_path` in function-scoped tests, fixtures passed as parameters, and
`pytest_plugins` only in `conftest.py`. The reviewer checks them in any test the
diff adds. The tests pin the wording. They cannot show an implementer follows it.

### `english-prose`
`[text or file path]`

Writes or rewrites text in plain, simple English in Conor's tone: terse,
direct, finding first. For anything another person will read — reports,
DBA or infra messages, incident write-ups, summaries, emails, Teams or chat
replies. Not for internal working notes, code, or commit messages.

### `code-review-pre-commit`
`[files|staged] [--fresh] [--deep]`

Runs the review a `PRE_COMMIT_REVIEW` hook block asks for: one
`code-reviewer` sub-agent on the staged diff, ending in the `TDD_GATE`
trailer, then writes the marker using the `printf` command from the block
message. Round 1 is always `code-reviewer` (Sonnet); `--deep` selects
`code-reviewer-deep` (Opus) for the rerun after a FAIL. On a gap-patching block it
patches uncovered lines instead and writes no marker: the new tests are
staged and the commit retried. Its report ends in `GAP_PATCH`, not
`TDD_GATE`, so it cannot license the marker. The hook approves on coverage
only once no Python file differs from its staged copy and no test file or
`conftest.py` is untracked or gitignored (a test inside a wholly ignored
directory is the one it cannot see). Not for ad-hoc PR review — use the
built-in `/code-review` for that.

### `branch-review`
`[on [--mode advisory|enforce] | off | status]`

Reviews the whole branch against its base before the pull request. Under
the size cap the review is one pass: one fresh `code-reviewer-deep` sub-agent
reads the changed files whole and looks for defects that only show across
files. Over the cap it fills each pass by changed-line and file count, then runs one
cross-file pass over only the seam files the group passes name (at most
`passFiles` of them); with none named, that pass is skipped. A CLI plans the review and checks
each report. On PASS the skill writes the marker that `pre-pr-branch-review.js`
reads. It does not commit, push or open the PR. `/sdlc:branch-review
on|off|status` lists or unlists the current repo in
`~/.claude/branch-review-repos.json`; the step switch is
`/sdlc:steps off branch-review`. Settings are the `branchReview` keys in
`sdlc-review.json`: `model` (opus), `maxRounds` (2), `maxChangedLines`
(8000), `maxPassLines` (6000, the most changed lines in one pass of an
over-cap review), `maxPassFiles` (25, the most files in one pass; more files
than this also makes a review over-cap) and `excludePaths` (default none;
glob patterns left out of the plan, the review and the marker hash, for
example `run/**`; an entry may not start with `-` or `:`). A pattern uses `glob` magic, where `*` does not cross `/`: `*.lock` excludes nothing under a directory, so write `**/*.lock`. The defaults come
from PR 47: its groups held 15,591 lines in one 114-file pass, which ran out
of turns and left no report, while a 9,900-line pass finished; its `run/`
reports (5,424 lines) were not code.

The CLI is `src/hooks/branch-review-cli.js`. Its subcommands:

- `plan`: prints one JSON line with the base, the changed files, `overCap`, the
  `groups` (each at most `passLines` changed lines and `passFiles` files, unless
  it is one file), `passFiles`, the `excluded` patterns and the marker recipe.
- `check-report <file> [--group]`: parses a report and exits 0 on PASS, 1 on
  FAIL, 2 on a usage error or an unreadable file. The exit code is the verdict,
  not the report's own trailer. A report fails on a `BRANCH_GATE: FAIL` trailer,
  an open CONFIRMED CRITICAL finding, a `## Not read` section that is missing,
  blank or prose, or a `## Not read` section that lists a file. Write `None` when
  every file was read; it counts with or without backticks, bold, a bullet or a
  note. With `--group` the report also needs a `## Seams` section with content.
  `--group` on any other subcommand is a usage error.
- `known <report>...`: prints the findings of the last round's reports, so the
  next round's reviewers skip them. Open CONFIRMED CRITICAL findings are not
  skipped: they are listed last under `Open CRITICAL findings to re-check:`, so
  the reviewer checks them again. It prints `none` when there is nothing to list.
- `enable`, `disable`, `status`: what `/sdlc:branch-review on|off|status` runs.

Each group pass writes a `## Seams` section: one `path:NN -> path:NN` line for
each call or data handoff that leaves its group, or `None found, checked: X, Y`. The cross-file pass reads only those files, at most
`passFiles` of them; seam files cut by the cap go under `## Seams deferred`. A pass
that lists files under `## Not read` fails. The skill then runs one follow-up pass
over those files only, in the same round. A follow-up that lists Not read files
itself fails the round and goes to the owner. Up to four group passes run in
parallel.

### `sonar-triage`
`[pr number]`

Sorts a PR's unresolved Sonar issues into verdicts, and writes to Sonar only
when you say yes. The tool is `tools/sonar-triage.js`. It has three subcommands:

- `fetch --pr <n>`: prints the PR's unresolved issues grouped by rule, with the
  code around each one.
- `record-fp <rule> --reason "<text>"`: adds a rule to
  `.claude/sonar-false-positives.json`, so it is not triaged again.
- `mark <issueKey> [--as falsepositive|accept] [--comment "<text>"] --yes`:
  changes one issue in Sonar. `--as` defaults to `falsepositive`. Without `--yes`
  it prints what it would send, exits 2 and sends nothing. The skill passes
  `--yes` only after you answer for that issue. With `--comment`, it posts the
  comment first and the transition second. A failed step can then be retried with
  the same command. Re-running a `mark --comment` that already worked posts the
  comment again, then exits 1, because Sonar rejects a second transition. After
  an exit 1 on a re-run, check the issue in Sonar first. A retry after a failed
  transition can also post the comment twice.

Exit codes: 0 ok, 1 Sonar returned an error or was unreachable, 2 usage, config
or missing token.

The token. The tool reads the environment variable named by `sonar.tokenEnv`
(default `SONAR_TOKEN`). If that is empty, it reads the one line `NAME=value`
for that name from `<repo>/.env`, and no other key of that file. It refuses a
`.env` that git tracks (exit 2). It sends the token only as a Bearer
`Authorization` header, and removes it from every line it prints.
`sonar.tokenEnv` is read from the user file only. For a repo whose token is
`SONAR_API_KEY`, set `"sonar": { "tokenEnv": "SONAR_API_KEY" }` in
`~/.claude/sdlc-review.json`.

The reader. `sdlc:sonar-reader` is read-only and works on one batch of at most 15
findings, grouped by rule. A rule with more than 15 findings is split, and
batches may run in parallel. Each finding gets a verdict with a
`path/file.ext:NN` as evidence: `REAL`, `VALID-COSMETIC`, `FALSE-POSITIVE` or
`UNSURE`. When operand types decide the answer (S1940 on frozensets, S7517 on
tuple-key loops), the reader cites a probe: a `python3 -c` one-liner that writes
nothing. With no probe it says `UNSURE`. It never reads `.env`, never runs a
test and never runs the tool. `UNSURE` rows stay open: they are not recorded or
marked.

### `code-review-implementer`
`[all|critical|important|advisory|<item-numbers>]`

Applies the numbered `ACTIONABLE ITEMS` from the most recent review report
through one Sonnet sub-agent that makes the minimum change per item and
runs the tests. Use after a `TDD_GATE: FAIL`, before the rerun.

---

## The commands

| Command | Does |
|---|---|
| `/sdlc:commit-prep [--skip-tests]` | Runs ruff + the full pytest suite + coverage before you stage, so hygiene and review failures collapse into one round-trip. It sets `STAGED_PY` (one path per line) and `STAGED_PY_PKGS` from the working tree, in the shape the hygiene hook uses, for the configured checks. Never stages or commits. |
| `/sdlc:review-timing [--days N] [--repo PATH] [--json]` | Fast-path hit rate, per-gate breakdown, p50/p95 on coverage regen and diff-cover. |
| `/sdlc:feature <slug>` / `/sdlc:feature list` | Recall prior context for a feature branch. |
| `/sdlc:feature-new <slug> "<requirement>" ["<criterion>" ...]` | Seed or update `features/<slug>.md`, including its 2–5 `## Acceptance` criteria. |
| `/sdlc:orchestrate on\|off\|status` | Switch orchestrator mode: the main session dispatches sub-agents instead of editing source. See [Model steering](#model-steering). |
| `/sdlc:steps [on\|off <area\|step> [repo]]` | List every workflow step with its state and the source of that state, or switch one area or step on or off. See [Turning steps off](#turning-steps-off). |
| `/sdlc:handoff [slug]` | Write a fixed-form handoff file in `tmp/` and print the line that resumes it in a fresh session. |
| `/sdlc:model-spend [--days N \| --since ISO] [--until ISO] [--split ISO] [--json]` | Weekly model spend from local transcripts: Opus and Sonnet share, orchestration, untiered Opus dispatches, review round 3, (section 8) main-session prompt cache cost by backend and TTL, (section 9) orchestration signals per 10 implementer dispatches, by session group, and (section 10) the PARTIAL rate by dispatch size: prompt bytes, tool calls, files edited, test files named. |
| `/sdlc:fit [--days N] [--json]` | Usage fit from local transcripts: context size, resets, model mix, cache backend, and what each lever would have saved on your own history. Counterfactuals at list prices, not forecasts. |
| `/sdlc:main-model [haiku\|sonnet\|opus\|off]` | Show or set the persistent main-session model (`mainModel` in `~/.claude/sdlc-review.json`; unset by default, so opt-in). `off` stores an explicit opt-out. |
| `/sdlc:max-rounds [n]` | Show or set the review round cap (`maxRounds` in `~/.claude/sdlc-review.json`, default 2). Warns when the repo file sets its own cap, which wins there. |
| `/sdlc:statusline [install\|remove\|preview] [force]` | Install or remove the sdlc status line. No argument previews and writes nothing. See [Status line](#status-line). |
| `/sdlc:followup-fixes [report\|show\|set <key> <value>] [--json] [--repo PATH] [--rev REF]` | How often the gates miss something: the share of change commits that a fix commit followed on the same files within a window. The headline rate leaves out gate fixes (Sonar, Gitar, review, lint); a second rate includes them. Fix commits are found by subject pattern, so the numbers are a heuristic. `report` is the default; `--rev` measures a ref other than HEAD. `show` prints the config and where each value comes from; `set` writes one key to `~/.claude/sdlc-review.json`. Read-only apart from `set`. Keys: see [Configuration](#claudesdlc-reviewjson). |
| `/sdlc:sonar-triage [pr number]` | Sort a PR's unresolved Sonar issues into verdicts, and write to Sonar only when you say yes. See [`sonar-triage`](#sonar-triage). |
| `/sdlc:branch-review [on [--mode advisory\|enforce] \| off \| status]` | Review the whole branch against its base with a fresh reviewer, and on PASS write the branch-review marker. `on`, `off` and `status` list, unlist or show the current repo in `~/.claude/branch-review-repos.json`. Never commits or opens the PR. |
| `/sdlc:verify` | Check the branch against its `## Acceptance` criteria: dispatches the `verifier` sub-agent, then records the result in the feature record and, on PASS, writes `.git/.claude-last-verify`. Needs a clean tree. Never commits or opens the PR. |

---

## The hooks

Wired to events by `hooks/hooks.json`. The `PreToolUse` chain runs
in order, cheapest rejection first.

| Hook | Event | Gate |
|---|---|---|
| `session-start-feature.js` | SessionStart | Creates `features/<branch>.md` on a new feature branch and asks for the requirement |
| `enforce-review-implementer.js` | UserPromptSubmit | Routes review-fix prompts through the implementer skill |
| `orchestrator-mode.js` | UserPromptSubmit, PreToolUse (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`), PostToolUse (`Read`, `Bash`, `Skill`, `Agent`) | Orchestrator mode: turns on from a handoff, denies main-session code edits, nudges after inline Bash |
| `rule-reminder.js` | UserPromptSubmit | Injects a three-point end-of-turn check: no option question outside a gate, open the code behind every claim, a negative result is not a stop. Step `rule-reminder` (area `conduct`) |
| `rule-stop-hook.js` | Stop | Blocks a turn that ends in an option question to the owner outside the gates (commit, push, secrets, delete or overwrite, spend). Step `rule-stop-hook` (area `conduct`). Each block is logged to `sdlc-rule-stop.log` in the config dir |
| `session-start-instructions.js` | SessionStart | Injects the session instructions; sets `promptCacheTtl` and `model` in settings.json (see [Model steering](#model-steering)) |
| `agent-tier-gate.js` | PreToolUse (`Agent`) | Opus dispatch needs a `TIER` reason; unset models on built-in agents go to Sonnet |
| `read-trim.js` | PostToolUse (`Read`) | Trims whole-file Reads over 12,000 chars inside sub-agents |
| `pre-commit-feature.js` | PreToolUse | Blocks source commits on trunk, and on a branch until the feature file has a real requirement |
| `pre-commit-review.js` | PreToolUse | Blocks unless `.git/.claude-last-review` is fresh and both hashes match |
| `pending-review-gate.js` | PreToolUse | Dormant — nothing writes its marker today |
| `enforce-co-author.js` | PreToolUse | Attribution trailer |
| `pre-commit-hygiene.js` | PreToolUse | ruff + targeted pytest in opted-in repos |
| `post-edit-complexity.js` | PostToolUse (`Edit`, `Write`, `MultiEdit`) | Reports over-limit functions on the lines an edit touched, in opted-in repos. Feedback only. See [post-edit-complexity](#post-edit-complexity) |
| `pre-pr-verify.js` | PreToolUse | On `gh pr create` in a repo listed in `verify-repos.json`: a notice (advisory, the default) or a block (enforce) when the verification is missing or stale |
| `pre-pr-branch-review.js` | PreToolUse | On `gh pr create` in a repo listed in `branch-review-repos.json`: a notice (advisory, the default) or a block (enforce) when the branch review is missing, stale, empty or unreadable, or the base is unresolved (`no-base`) or HEAD is detached (`detached`) |
| `post-commit-notify.js`, `claude-attribution-note.js`, `post-commit-feature.js` | PostToolUse | Notification, attribution note, sha-stamped feature history |

`stop-review-trigger.js`, `post-commit-review.js` and `protect-user-dir.js` are not wired. They live in `src/unwired/` with their tests, so `src/hooks/` holds only wired hooks (a layout test checks it).

### `post-edit-complexity`

PostToolUse on `Edit|Write|MultiEdit`, timeout 10 s. After a `.py` file is saved in a repo listed in `~/.claude/hygiene-repos.json`, it prints a note to the model for each function on the touched lines whose cognitive complexity is over the limit: `<name>: complexity <score>, limit <n>`. The limit is the repo's `maxComplexity` key, default 15. `Write` touches the whole file. `Edit` touches the lines where `new_string` sits in the saved file. `MultiEdit` touches the lines of each of its edits that it can place. Functions off those lines are not reported. Step id `post-edit-complexity` (area `standalone`; see [Turning steps off](#turning-steps-off)). It is feedback only: it never blocks and always exits 0.

Why not C901 alone. On PR 47, McCabe and the Sonar cognitive score disagreed on four functions that Sonar flagged under S3776:

| McCabe | Sonar cognitive |
|---|---|
| 17 | 31 |
| 12 | 22 |
| 8 | 16 |
| 9 | 16 |

C901 at 15 catches 1 of the 4. The hook scores with its own scorer (`src/hooks/lib/complexity-ast.py`) and uses C901 only when that scorer fails.

The same hook reports the S5778 hit on touched lines: in a file named `test_*.py` or `*_test.py`, a `with pytest.raises(...)` whose body holds more than one call. The counting rules are in the helper's docstring; edit them there:
- A chained call counts each call in the chain.
- A call with a nested call as an argument counts both.
- One call with arguments prepared beforehand is not reported.
- Only `pytest.raises(...)` and bare `raises(...)` open the check.
- Files that are not test files are not checked.

With `ruff` on PATH it also runs `ruff check --select PT018,PT011` and reports hits on touched lines. The hook never calls `uvx` (it can fetch from the network). Without `ruff` it prints one `ruff not found` line per session and goes on: the scorer and S5778 still run, the PT018, PT011 and C901 parts are skipped. Time limits: the scorer helper gets 5 s. The whole hook works to a 9 s budget, and ruff gets what is left of it (at least 1 s), under the 10 s hook timeout. When the scorer fails, the same ruff call also runs C901 at the repo's limit.

The commit-time check is the `ruff-sonar-class` hygiene check (see [`~/.claude/hygiene-repos.json`](#claudehygiene-reposjson)), not this hook.

At session start, in a repo listed in `hygiene-repos.json`, `session-start-instructions.js` adds a four-line "Code shape" note: every function stays at most 15 complexity, split by named intent, at a score of 12 or more extract a helper before adding a branch, and the hook above reports over-limit functions after each save. It prints only when the step `code-shape-guidance` is on. The number 15 and 12 are fixed in the text. They do not follow `maxComplexity`. The `session-instructions` step does not switch it.

Known gaps:
- An ambiguous edit makes the hook silent: a `new_string` that occurs more than once in the saved file, or an Edit with `replace_all`. For a `MultiEdit`, each ambiguous entry is skipped. A missed report is accepted; a false one is not.
- Lone-CR line endings are not handled.
- The `additionalContext` output shape is not confirmed against the Claude Code docs.

### What counts as code

Four lists in `src/hooks/lib/source-files.js` decide how far the gates reach, and
they are not the same list.

`SOURCE_EXTENSIONS` is what the gates *look at*. `.sh` and `.ps1` are in it. They
were not — in any of the four copies — and the consequence was specific: a diff touching only `install.sh` and
`uninstall.sh` — the two scripts that delete paths under `~/.claude` and rewrite
your global `CLAUDE.md` and `settings.json` — yielded zero code files and was
approved via `staged-no-code` with no review requested.

`CLASSIFIER_LANGUAGES` is what `lib/diff-classifier.js` can actually *read*, and
adding shell to the first list without this second one made things worse rather
than better. The classifier recognises Python/JS-family keywords, assignments and
calls; a shell command is a bare word list, so `rm -rf "$HOME/.claude"`,
`curl … | sh` and `chmod 777 /etc/passwd` all score zero semantic lines. The
silent approval simply moved from `staged-no-code` to the `trivial-diff` fast
path — which writes a `PASS` marker, crediting a review that never ran. Any staged
file outside `CLASSIFIER_LANGUAGES` now skips both fast paths and falls through to
a real review.

`COVERAGE_LANGUAGES` does the same job for the coverage gate. Without it a
shell-only commit made `coverage.xml` look stale, and because the hygiene cov
check is itself guarded on staged Python, nothing would ever refresh it: the hook
waited out `COV_WAIT_TIMEOUT_MS` — two minutes by default — and then blocked with
advice no one could act on.

`EXCLUDE_PATTERNS` is never reviewed whatever the extension, and the full list is
`.claude/`, `.vscode/`, `.idea/`, `node_modules/`, `__pycache__/`, `vendor/`,
`third_party/`, `.venv/` and `venv/`. Exclusions win over the extension, which is
load-bearing: installing this project copies its own hooks into `.claude/`, and
gating those would make every install a reviewable change. `dist/` and `build/` are
deliberately absent — they were there briefly and un-gated
`build/scripts/release.sh`, and plenty of projects keep hand-written source in
both. An exclusion list is the one place a wrong entry makes the gate quietly
weaker.

All four lists live in `src/hooks/lib/source-files.js` and nowhere else. They used
to be copied into four hooks, and the copies drifted: `.sh` was added to the review
gate alone, so `lib/feature-file.js` still read a shell-only commit as docs-only and
let `install.sh` onto `main` with no branch and no feature file.
`src/hooks/test-source-files.js` carries a drift guard that fails if any hook grows
its own copy again, and `src/hooks/test-fast-path-languages.js` runs the real hook
against throwaway repositories to assert a shell diff is neither approved nor
marked.


### The TDD mandate

On by default, in every repository. `pre-commit-review.js` reads the session
transcript to see which file you edited first and blocks two shapes: `code_first`
(implementation edited before its test) and `no_tests` (implementation staged with
no test in the diff). When order cannot be determined — no transcript, or files
staged in an earlier session — the order check is skipped but a test must still be
present, because that is decided from the index alone. An unverifiable order is not
an excuse for a missing test.

A change can also go in as two commits, test first. An implementation commit with
no test passes when the commit just before it (HEAD, or HEAD~1 for `--amend`) is
test-only and adds test code. Until 2026-10-12 the docs promised this and the gate
blocked the second commit as `no_tests` every time. Committing the test first is
also the way through a `code_first` block.

A refactor that tests already cover can be declared instead: put
`Refactor: <reason>; covered by <test path>[::name], ...` in the message's last
paragraph. Trailer paragraphs such as `Co-Authored-By:` may follow it: the line is
read from the last paragraph that is not a pure trailer block. That paragraph may
hold only `Key: value` lines, so a subject line and a `Refactor:` line with no blank
line between them are not a declaration. The key is case-sensitive. The reason may
hold a semicolon, because it runs to the last `; covered by `. A line with two
`covered by` keeps only the last list of refs. Each ref must be a test file in HEAD, unchanged in this commit, and a
`::name` must appear in HEAD's copy; otherwise the commit is blocked as `no_tests`
with the failing ref named. When the review step is on, a declared refactor always gets the full review (never
the fast path); the block message adds a "This commit declares a refactor" line,
and the reviewer runs the refs and fails the review on a failing ref or a
behaviour change. With the review step off the refs are checked and nothing runs them. It reads `-m` text, a `-F file` (a relative path is read from the hook's directory, as git does), a heredoc on `-F -` and `--trailer` values, through `src/hooks/lib/commit-message.js`, the reader `enforce-co-author.js` shares. It does not read `-m "$(cat <<EOF ...)"`: that message is unknown until the shell runs, so the hook sees no declaration. A message it cannot read (a `-F` file that is missing, say) changes nothing when no `Refactor:` line was seen first: the commit stays `no_tests`. When a `Refactor:` line was seen first, the block names the read problem. A `-m` value that holds a `$` or a backtick counts as unknown, such as `-m "costs $5"`.
Turn it off with `"declared_refactor": false` in `~/.claude/tdd-mandate.json`.

What counts as a test is a path convention, listed in
`src/hooks/lib/tdd-order.js`: a `test/`, `tests/`, `spec/` or `__tests__/`
directory; a `test-` or `test_` prefix; a `_test.` or `.test.` or `.spec.` infix;
`_spec.rb`; or a `*Test.java`-style suffix **inside** a test directory, where a
.NET `Tests/`, `<Name>.Tests/` or `<Name>.Specs/` folder (any case, plural only)
also counts. That last restriction matters: a bare `*Spec.java` rule swept in
whole public APIs (JavaPoet's `TypeSpec`, KotlinPoet's `FileSpec`), and calling
production code a test is the fail-open direction.

A `features/` directory is Cucumber's, and its step definitions count as tests.
If this project's own feature records live there too, they are `.md` and
therefore not code, so they are exempt rather than mistaken for tests.

It was written long before it ran. The opt-in was an allowlist at
`~/.claude/tdd-order-repos.json` that nobody had created, and `loadTddOrderRepos`
returned `[]` on any read failure, so the gate was dormant everywhere. Switching it
on first required fixing what it considered a test: the recogniser matched
`test_foo.py` but not `test-foo.js`, so all 17 of this project's own test files
classified as implementation and every commit here would have been blocked as
`no_tests`.

Exempt automatically: `.md`, `.json`, `.toml`, `.yaml`, `.yml`, `.lock`, dotfiles,
extensionless files. There is no exempt-directory list — `tmp/` and `.planning/`
had one and lost it, so code committed there needs a test like any other. A
docs-only commit is never gated. Everything else is implementation, shell included.

To exempt a repository: `touch .claude/tdd-mandate.disabled`, or add its path to
`exempt_repos` in `~/.claude/tdd-mandate.json`. To exempt a path rather than a whole
repository, use `exempt_paths` in the same file — a trailing slash makes it a
directory prefix. There is no hardcoded directory list: there was, and a
project-specific `features/` prefix sitting in a shared library silently un-gated
every Cucumber suite, since that is where step definitions live. A config file that will not parse
does **not** disable the mandate — a typo must not silently switch off gating
everywhere.

What counts as a test is a path convention in `src/hooks/lib/tdd-order.js`. The
capitalised `*Test.java` / `*Spec.kt` suffix counts only **inside** a test
directory, which includes a .NET `Tests/`, `<Name>.Tests/` or `<Name>.Specs/` folder
in any case (`CCF.TESTS/`), plural only: a bare rule swept in whole public APIs — JavaPoet's `TypeSpec`,
KotlinPoet's `FileSpec`, `tensor_spec.py` — and calling production code a test is
the fail-open direction, because it moves the file out of the implementation set
*and* into the test set, so a commit with no test stops being `no_tests`.

### Staging and committing are two commands

`lib/commit-command.js` classifies the Bash command before any index-based
gate runs, and blocks outright anything whose committed contents cannot be
known from the index at hook time — a staging step chained onto the commit,
`-a`/`-i`/`--patch`, a pathspec on the commit, a branch switch or reset in
the same command, `-C otherdir`, a `cd` out of the repo, or a commit wrapped
in `bash -c`, `eval`, `$( )` or a heredoc. Fail closed by design.

Known boundary: the classifier cannot see inside a script or build target
(`bash deploy.sh`, `make commit`), so those are not gated. The commit must
be typed in its own Bash command.

Every git read fails closed (`lib/git-read.js`). A `git diff --cached` that
errors returns null, never an empty list, so a read failure blocks with
"could not be read" rather than passing as "nothing staged". No lock or
marker is written on such a block, so the retry re-reads the index.

Every PreToolUse block goes out through `lib/hook-output.js` as a
`permissionDecision: deny`. Claude sees `permissionDecisionReason` and nothing
else: `systemMessage` goes to the user, and the legacy `reason` is dropped once
the deny shape is present. So the deny reason carries the full instructions:
the marker recipe, the rounds policy, a failing check's output. Until 2026-10-12
those were in `systemMessage` only, and Claude never saw them.

### Marker protocol

The review gate opens on exactly one thing: a fresh `.git/.claude-last-review`
whose body is

```
PASS
<staged diff hash>
<coverage.xml hash>
<agent:round:PASS>
```

and whose two hashes match the index and `coverage.xml` *now*. A marker never hides
a TDD verdict that depends on the commit message. With the TDD mandate on, the
marker (and a replayed review-in-flight note) stands only when the TDD gate for the
current command says continue. A message that carries a `Refactor:` line is never
answered from the 30-second prior-block marker: the checks run again. Claude writes
it on `TDD_GATE: PASS` by running the `printf` from the block message
verbatim — that command recomputes both hashes at write time. Then Claude
stops. A completed review does not grant permission to commit.

The lock, `.git/.claude-review-in-progress`, means "a review was requested
for this diff and has not passed". It never approves. Delete it to force a
fresh review. Only the review-required block writes it: the TDD,
coverage-stale and gap-patch blocks ask for a code or coverage change, not
a review, so their retries go back through the gate that blocked them. On
the hygiene path that means a retry waits for fresh coverage again, up to
`COV_WAIT_TIMEOUT_MS` (two minutes by default).

---

## Model steering

Prompt-cache TTL. Claude Code gives the main conversation a 1-hour prompt cache on a claude.ai subscription, but 5 minutes on an API key, a custom `ANTHROPIC_BASE_URL` gateway, Bedrock, Vertex or Foundry. On 5 minutes, every wait over 5 minutes (a sub-agent, a review, the owner) re-caches the whole context. A plugin cannot set the TTL through plugin settings, so `session-start-instructions.js` writes `"promptCacheTtl": "1h"` into the user settings file (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`) at session start when it finds a per-token backend on the 5-minute default. It keeps every other key, copies the old file to `settings.json.backup.<UTC timestamp>-pre-sdlc-cache-ttl` first, and tells the owner. The setting takes effect from the next session; the session that wrote it stays on 5 minutes. To opt out, `touch ~/.claude/sdlc-cache-ttl.disabled` (in the config directory); the hook then only warns. If settings.json is not a JSON object or cannot be written, the hook warns and the manual fix is `export CLAUDE_CODE_PROMPT_CACHE_TTL=1h` in the shell profile that launches claude. The hook does nothing if you have already chosen a TTL: `CLAUDE_CODE_PROMPT_CACHE_TTL` set to `1h` or `5m` (in your shell or an `env` block), a `promptCacheTtl` setting, `ENABLE_PROMPT_CACHING_1H` or `FORCE_PROMPT_CACHING_5M`. Sub-agents stay on 5 minutes on purpose. A 1h cache write costs more, and sub-agents mostly run without pauses, so a longer cache rarely helps them. `/sdlc:fit` prices the 1h cache for the main session only, and only on a per-token backend.

Main-session model. `mainModel` (`haiku`, `sonnet` or `opus`) in `~/.claude/sdlc-review.json` makes the main-session model persistent when settings.json is reset on container start. It is opt-in: `defaults/sdlc-review.json` ships no `mainModel`, so installing the plugin never changes the `model` in settings.json. Run `/sdlc:main-model sonnet` (or `haiku`, `opus`) to turn it on. If the shipped file ever carries a `mainModel`, it applies whenever the user file has no `mainModel` key (or there is no user file) and overwrites an existing `model`. A plugin cannot set `model` through its own `settings.json` (Claude Code honours only `agent` and `subagentStatusLine` there), so the hook does it. `/sdlc:main-model off` stores `"mainModel": "off"` as an explicit opt-out. A malformed user file gets no default. At session start `session-start-instructions.js` writes it into `model` in `<config dir>/settings.json` when they differ, with the same safe single-key writer and a `settings.json.backup.<UTC timestamp>-pre-sdlc-model` copy, and tells the owner. It applies from the next session. It is read from the user file only (a repo file's `mainModel` is ignored with a warning, since settings.json is global), and an invalid value does nothing. If `ANTHROPIC_MODEL` is set it overrides settings, so the hook warns that `mainModel` has no effect. `/sdlc:main-model [haiku|sonnet|opus|off]` shows (the effective model and whether it comes from the user file, the shipped default or an opt-out) or changes it; `/model` changes only the current session.

- **Goal.** The main session runs on Sonnet (`mainModel`). Volume work (building, reviewing, investigating) runs on Sonnet. Opus is used where it is stated on purpose: writing new plans (switch with `/model`; editing an existing plan runs on Sonnet), plan source review, round-2 code review.
- **Keep the main context short.** Every call re-reads the whole conversation. A call at 300K tokens costs far more than one at 100K, and a long session pays that on every turn. When the context reaches about a fifth of the window, run `/sdlc:handoff`, then `/clear`, then resume from the handoff file. Several short sessions cost less than one long one. Orchestrator mode also helps: it keeps the work in sub-agents, so the main context grows slowly. `/sdlc:fit` shows how much of your cost is in calls over 300K.
- **`sdlc-review.json`** sets the models. Layers, weakest first: built-in defaults, `~/.claude/sdlc-review.json`, `<repo>/.claude/sdlc-review.json`, path rules, then a one-off `--model` on `/sdlc:code-review-pre-commit`. A rule is `{ "paths": [...], "round1": "<model>", "round2": "<model>" }`. Rules from both files apply, and the strongest matching model wins (opus, then sonnet, then haiku). Copy `.claude/sdlc-review.json.example`; every key is optional.
- **Keys.** `round1` (default sonnet) and `round2` (default opus) are the models for the first review and for reruns. Round 1 always runs `code-reviewer`, later rounds `code-reviewer-deep`: only the model is configurable. `maxRounds` (default 2) is enforced by the gate: it refuses a marker for a higher round. Show or set it in the user file with `/sdlc:max-rounds [n]` (CLI: `review-config-cli.js max-rounds show | set <n>`); `set` warns when the repo file sets its own `maxRounds`, which wins there. `planReview.source` (opus), `planReview.consistency` (sonnet) and `planReview.cap` (2) steer the `plan-spec` review rounds. `orchestrator.bashNudge` (8) is the nudge threshold below. `sonar.url`, `sonar.projectKey` and `sonar.tokenEnv` (default `SONAR_TOKEN`) steer `/sdlc:sonar-triage`: empty url and project key fall back to `sonar.host.url` and `sonar.projectKey` in `<repo>/sonar-project.properties`, and the token is read from the named environment variable, else from the one line `NAME=value` of `<repo>/.env` (optional `export `, optional quotes; no other key is read, and a `.env` that git tracks is refused with exit 2). Example for a repo that keeps the token in a git-ignored `.env`: `"sonar": { "url": "https://sonarqube.us", "projectKey": "<key>", "tokenEnv": "SONAR_API_KEY" }`, the `tokenEnv` part in the user file. `node tools/sonar-triage.js mark <issue> --as falsepositive|accept [--comment "<text>"] --yes` posts, with a comment, `api/issues/add_comment` first and then `api/issues/do_transition`; re-running a `mark --comment` that already fully worked posts the comment again and then exits 1 (Sonar rejects a second transition), so after an exit 1 on a re-run, check the issue in Sonar first; without `--yes` it prints what it would send, exits 2 and sends nothing. Auth is a bearer token (SonarQube or SonarCloud recent enough for it). `sonar.tokenEnv` is read from the user file only (a repo value is ignored with a warning): a cloned repo must not choose which secret is sent to its URL. The gate message names the reviewer and model it expects.
- **Globs.** `**/*.md` does not match a root-level file such as `README.md`. List `*.md` too, as the example does.
- **A bad file never blocks.** Invalid JSON or an invalid value is ignored with a one-line warning, and the next layer applies.
- **`agent-tier-gate.js`** (PreToolUse on `Agent`). An Opus or Fable dispatch needs a `TIER: opus: <category>` line, where the category is plan writing, plan source review, fail triage, or user asked (the last raises a confirm prompt), or it is denied. Plan writing is for new plans only: folding findings into, revising or adding to an existing plan runs on Sonnet (the gate checks the description and the first sentence of the prompt for edit wording). Any other reason is denied; the dispatch goes on Sonnet. A `general-purpose`, `Explore` or `Plan` dispatch with no model (or `inherit`) is rewritten to Sonnet. The same three types get a short context-budget block appended to the prompt (`lib/context-budget.js`, once, in the same `updatedInput`). `sdlc:*` agents, `fork` and custom agents are untouched. A Fable dispatch also passes the Fable access check (next bullet).

- **Fable access** (`lib/fable-access.js`, called by `agent-tier-gate.js`). Checked: an `Agent` dispatch with an explicit Fable model, any `subagent_type`, while the `agent-tier-gate` step is on. Signal: the newest decisive record in the last 1 MB of the session transcript. A Fable reply or `inference_geo` of `"global"` means reachable. A failed Agent task-notification that quotes the 403, or `inference_geo` of `""`, means unreachable. Anything else is unknown. Evidence: `"global"` as reachable on the direct backend is CONFIRMED by two probe runs. `""` as the gateway is INFERRED, because no probe run went through the gateway; it is not proof (`docs/plans/fable-access-check/probe-findings.md`). Modes: `fableAccess` in `~/.claude/sdlc-review.json`, user file only: `auto` (default), `on` (skip the check), `off` (deny every Fable dispatch). A repo-file value is ignored with a warning. Cache: one verdict per session in `os.tmpdir()` under `sdlc-fable-access` (override with `SDLC_FABLE_ACCESS_DIR`), kept 10 minutes. `unknown` is never cached. Fails closed: an undecided or erroring check denies. The first Fable dispatch of a session can read unknown and is denied until an assistant record exists; set `fableAccess` to `"on"` to skip the check. Fallback: the deny reason says to re-dispatch with `model: "opus"` and a `TIER: opus: <category>` line if the prompt has none. Not covered: the main session's own model, a Fable model set only in agent frontmatter, and any handoff between sessions.
- **`read-trim.js`** (PostToolUse on `Read`). Inside a sub-agent, a whole-file text read over 12,000 chars is cut to whole lines plus a note saying how to read the rest. Ranged reads (`offset` or `limit`), the main session and non-text results are untouched.
- **Orchestrator mode** (`orchestrator-mode.js`). It turns on when the main session reads a handoff or tracker file (a `.md` named `*handoff*`, or with `tracker` in its path) or runs `plan-spec run`. While on, it denies Edit, Write, MultiEdit and NotebookEdit in the main session on code: the extensions in `lib/source-files.js` (`SOURCE_EXTENSIONS`) plus `.ipynb`. Every other file stays writable: docs, config, data, handoffs, trackers, reports, briefs, plans, feature records, memory and temp files. Code under `/tmp` and the handoff, tracker, report and brief paths stays writable too. After `bashNudge` inline Bash commands with no Agent dispatch in between, it adds a nudge to hand the work to a sub-agent. Commands such as `git add`, `git status`, `gh` and `printf` do not count. Sub-agents are never affected. `/sdlc:orchestrate on|off|status` is the owner's switch; after `off`, triggers do not turn it back on in that session.
- **`/sdlc:handoff [slug]`** writes `tmp/HANDOFF-<slug>-<timestamp>.md` in a fixed form (next action, state, in flight, decisions, verified facts) and prints the line to paste into a fresh session. Reading that file turns orchestrator mode on there.
- **`/sdlc:model-spend [--days N | --since ISO] [--until ISO] [--split ISO] [--json]`** reads `~/.claude/projects` transcripts and reports the Opus and Sonnet share of cost, main-session work versus orchestration, Opus sub-agents without a `TIER` line, sessions that reached review round 3, (section 9) orchestration signals per 10 implementer dispatches, and (section 10) the PARTIAL rate by dispatch size: prompt bytes, tool calls, files edited, test files named. `--since` replaces `--days`, `--until` drops later messages in every section, `--split` splits section 9 into before and after groups. List-price estimates, local files only.
- **`/sdlc:fit [--days N] [--json]`** reads the same transcripts. For each week it prints how much main-session cost is in long-context calls, how often you reset, the model mix and the cache rebuild cost. It then prices four levers and a combined total:
  - `context-reset`: calls over 300K repriced at your under-100K cost per call. Exact arithmetic.
  - `sonnet-main`: 30 to 45 percent off the Opus and Fable work on the main session. An estimate.
  - `cache-1h-main`: about 70 percent of the main-session cache rebuild cost on a per-token backend. An estimate. Not applicable on a claude.ai login.
  - `cap-runaway-subagents`: the cost past call 40 of sub-agent runs over 100 calls. An upper bound, because a fresh agent redoes some of that work.

  Percentages are of total cost: main session plus sub-agents. The combined total applies the levers one after another, so overlapping savings are not counted twice. There is no sub-agent cache lever; see the cache note above. If you already use a lever, its saving is already in your history, so compare the default window with `--days 7`. All figures are what the levers would have saved on your own history at list prices. They are not forecasts. On a claude.ai subscription, read the shares, not the dollars. The tool only reads, and prints numbers and fixed labels only.

## Configuration

### `~/.claude/sdlc-review.json`
Model steering: `round1`, `round2`, `maxRounds`, `planReview`, `branchReview` (`model`, `maxRounds`, `maxChangedLines`, `maxPassLines`, `maxPassFiles`, `excludePaths`), `orchestrator.bashNudge`, path `rules`, `mainModel`, `fableAccess`, `sonar` (`url`, `projectKey`, `tokenEnv`; see [`sonar-triage`](#sonar-triage)), `steps` (which workflow steps are on; see [Turning steps off](#turning-steps-off)) and `followupFixes` (see below). A repo file `<repo>/.claude/sdlc-review.json` layers over it, except `mainModel` and `fableAccess`, and `sonar.tokenEnv`, which are read from the user file only. Template: `.claude/sdlc-review.json.example`. Details under [Model steering](#model-steering).

`followupFixes` tunes `/sdlc:followup-fixes`. Set a key with
`/sdlc:followup-fixes set <key> <value>`; a repo file wins over the user file in that repo.

| Key | Default | Meaning |
|---|---|---|
| `windowDays` | 14 | A fix counts when it lands within this many days of the change. |
| `lookbackDays` | 90 | How far back the tool reads history. |
| `minSharedFiles` | 1 | A change is linked to a fix when it is the last commit to touch at least this many of the fix's files. |
| `hotFilePercent` | 30 | A file in more than this share of commits (1 to 100) is ignored when linking, so version files and lockfiles do not link everything. |
| `fixPattern` | `\b(fix\|fixes\|hotfix\|bugfix\|revert)\b` | Regex, case-insensitive, matched on commit subjects to find fix commits. |
| `fixExcludePattern` | `sonar\|gitar\|review\|\bruff\b\|\blint\b\|fix round\|\bpr ?#?\d+\b` | Regex on subjects; a matching fix is a gate fix. Empty excludes nothing. |

Feature records and `.md` files never count as shared files. `windowDays`, `lookbackDays` and
`hotFilePercent` can also be passed to `tools/followup-fixes.js` as `--window-days`,
`--lookback-days` and `--hot-file-percent`.

### `~/.claude/hygiene-repos.json`
Per-repo opt-in for the hygiene gate: `setup` shell lines plus a list of
`{ name, command }` checks. Seeded from `.claude/hygiene-repos.json.example`,
which carries the canonical ruff-check → ruff-format → targeted pytest-cov →
diff-cover recipe. Copy that rather than inventing a variant. The pytest
check runs only the tests that match the staged modules
(`test_<basename>*.py`, found anywhere in the repo outside `.venv`,
`node_modules` and `archive`, plus any staged test file); with no match it runs the
`smoke` marker or warns, and diff-cover is skipped because no `coverage.xml`
was written. The full suite runs in `/sdlc:verify` and `/sdlc:commit-prep`.
Hygiene pytest cost 436 min/week on 19 Oct 2026, 22 min per commit in the
one large worktree, on the full suite.

The example also has an optional `ruff-sonar-class` check. It runs ruff with
`--no-fix` and reports only findings on staged lines, so old code in an edited file never blocks a
commit; a renamed file counts as new (`--no-renames` shows delete plus add), so its old findings show until fixed or the rename is committed alone (`tools/ruff-staged-lines.js` does the filtering; point the path at your
copy). It maps ruff rules to Sonar findings: SIM117 to S9154 (nested `with`),
C420 to S7519 (`dict.fromkeys`), C901 and PLR0911/PLR0912/PLR0915 approximate S3776
(the metrics differ), PT018 to S9073 (composite assert), PT011 (`pytest.raises` without
`match`). Limits: C901 at 15 (set by `--config 'lint.mccabe.max-complexity = 15'`,
Sonar's limit; ruff's default of 10 is stricter and would block commits Sonar
passes); PLR0911, PLR0912, PLR0915 at ruff's defaults (6 returns, 12 branches,
50 statements). Put it before the `--fix` check: ruff reads the working tree but the
ranges come from the index, so a `--fix` that removes an unused import shifts rows and
drops a staged finding. A partially staged file is compared on working-tree rows
(linting the index blob is the exact fix, not done here). C901, PLR0911, PLR0912 and PLR0915
report on the `def` row, so a function made complex only by staged lines inside an
old `def` is not caught. It is repo config, not core sdlc. It does not replace Sonar: Sonar's
own rules (S1940, S7517 ...) still run on the PR.

The example passes staged names to ruff through `tr` and `xargs -0`, so a name
with a space or a quote reaches ruff whole. `STAGED_PY` holds one absolute path
per line, and `/sdlc:commit-prep` builds it in the same shape. The `pytest-cov`
check builds its test and package lists as NUL-separated bash arrays for the same
reason. That check needs bash 4.4 (for `mapfile -d`) and GNU `sort -z`.

The optional `maxComplexity` key (a number, default 15) sets the limit that
`post-edit-complexity` reports against for the repo. It does not change the
`ruff-sonar-class` check, which sets C901 at 15 on its own command line.

The optional `lockDrift` key warns when an installed package differs from `uv.lock`:
`"lockDrift": [{ "lock": "uv.lock", "venv": ".venv", "packages": ["qdspy"] }]`, paths
relative to the repo root. Only the listed packages are checked. The hook compares the
lock's version with the `*.dist-info` folder names in the venv (`lib/python*/site-packages`
or `Lib/site-packages`); no Python is run. It runs before the marker short-circuit, so a
cached PASS still warns. Drift never blocks: the commit goes through with a
``PRE_COMMIT_HYGIENE warning: qdspy: installed 0.2.57, uv.lock 0.2.68 (.venv). Run `uv sync`.``
message. An unreadable lock or venv is one warning line. A failing check still blocks.

The recipe runs pytest with `-n auto --dist loadfile` when xdist imports and
warns and runs serially otherwise; move any fixed-path fixture (`.db`,
`.sqlite`, `/tmp/<name>`) to a `tmp_path` fixture (function-scoped tests) or `tmp_path_factory` (shared fixtures only) before a repo opts in.

The hook runs `bash -c`, not a login shell, so conda must be sourced
explicitly in `setup`.

A `ruff check --fix` or `ruff format` check that rewrites a staged file
leaves the rewrite unstaged. The coverage gate then skips its fast path and
names the file, because `coverage.xml` measured the rewrite rather than the
index: stage it and retry.

For Python repos also using the coverage gate, include a pytest-cov check
(any check whose name contains "cov" or whose command uses `--cov-*`). When
the review hook finds `coverage.xml` older than a staged file it does not
run pytest-cov itself — it polls for the parallel hygiene hook to refresh
it (120s default, `COV_WAIT_TIMEOUT_MS` to override) and blocks if no cov
check is configured or the wait times out.

### `~/.claude/verify-repos.json`
Per-repo opt-in for `pre-pr-verify.js`, keyed by git toplevel:
`{ "version": 1, "repos": { "<toplevel>": { "mode": "advisory" } } }`.
Seeded from `.claude/verify-repos.json.example`. A repo not listed is not
gated.

- `advisory` (the default, and what a missing `mode` means): `gh pr create`
  runs. When the verification is missing or stale, the user sees a notice.
  Claude does not see it; Claude learns the rule from the session
  instructions.
- `enforce`: the same states block `gh pr create` until `/sdlc:verify`
  passes. A config that cannot be read blocks too, because the mode cannot be
  known.

`/sdlc:verify` runs a preflight before it dispatches the verifier. It stops on
a backticked path in a criterion that is neither in HEAD nor on disk, and on a
dirty tree. It lists criteria that mention a deploy, upload, live, production,
staging, publish, `kubectl`, an `s3://` path, S3 buckets, a liveness or readiness
probe, probing a cluster, service or endpoint, or pods in a cluster, and the owner can defer them: they move to a `## Deferred`
section with the reason and are reported in the final message. The dirty-tree
check, in the preflight and in the recorder, skips untracked files that match
`verify.ignorePaths` in `sdlc-review.json` (user and repo files, repo first).
Patterns are gitignore-lite: `*` within a path segment, `**` across segments,
a trailing `/` for a directory prefix, no `/` for any depth. A modified,
staged or deleted tracked file always counts.
`{ "verify": { "ignorePaths": ["*.log"] } }`.

The marker is keyed on the code tree without `features/*.md`, plus the
acceptance criteria. Committing the feature record that `/sdlc:verify` writes
keeps it fresh. Any other committed change, or a criteria edit, makes it
stale. Only `gh pr create` is gated: not `git push`, not `gh pr merge`, not a
PR opened from the web.

### `~/.claude/branch-review-repos.json`
Per-repo opt-in for `pre-pr-branch-review.js`, keyed by git toplevel:
`{ "version": 1, "repos": { "<toplevel>": { "mode": "advisory", "base": "origin/main" } } }`.
The `BRANCH_REVIEW_REPOS_CONFIG` environment variable overrides the path.
`/sdlc:branch-review on|off|status` edits the entry for the current repo.
A repo not listed is not gated.

- `mode`: `advisory` (the default, and what a missing `mode` means) or
  `enforce`. Advisory: `gh pr create` runs. When the review is missing,
  stale, empty or unreadable, the user sees a notice. Claude does not see it;
  Claude learns the rule from the session instructions. Enforce: the same
  states block `gh pr create`, and the block names the fix.
- `base`: the ref the branch is compared with. A missing `base` means the ref
  `origin/HEAD` points at. If the base does not resolve to a commit, the state is `no-base`.
- Fail-closed in every mode: a config that cannot be read or parsed, and an
  invalid `mode` or `base` in the repo's own entry. The mode cannot be known,
  so the PR is blocked.

The marker is `.git/.claude-last-branch-review`. It has four lines: `PASS`,
the HEAD sha, a hash of the branch diff against the base, and a tag
(`code-reviewer-deep:round<n>`). The hook never runs the review and never
writes the marker. The block text carries a command that records it. A change
to the branch diff makes the marker stale. A change to `features/*.md` does
not, because the hash leaves those files out. Only `gh pr create` is gated:
not `git push`, not `gh pr merge`, not a PR opened from the web.

### `~/.claude/review-policy.json`
Per-repo fast-path tuning for `pre-commit-review.js`:
`presentational_paths`, `trivial_line_threshold`, `diff_cover_threshold`,
`branch_cover_threshold`, `max_tests_per_commit`. Defaults apply where a repo or field is absent.

The review-required block message ends its file list with an advisory line,
`Tests added: <functions> functions, <rows> parametrised rows, <testLines>/<sourceLines> test/source lines (ceiling <max_tests_per_commit>).`
It counts the staged source diff the hook already read, through
`src/hooks/lib/added-tests.js`; the rows figure counts parametrise decorators.
A failed read prints `Tests added: unreadable.` The ceiling (default 8) never
blocks and never touches a marker. The coverage thresholds stay at 95 and 90 on
22 Oct 2026 evidence (3 of 31 hygiene blocks, 10 of 285 review blocks were coverage).

### Emergency override
```bash
printf 'PASS\n%s' "$(git diff --cached | git hash-object --stdin)" > .git/.claude-last-hygiene
```

### Status line

The status line shows context used, model, cost and branch:

```
ctx 27% used (54k/200k) | Sonnet | $1.20 day $3.50 | branch
```

The context segment is green below 20 percent used, amber from 20 to 29,
and red from 30.

```
/sdlc:statusline preview          # dry run, writes nothing (also the default)
/sdlc:statusline install          # install
/sdlc:statusline install force    # replace a statusLine that is already set
/sdlc:statusline remove           # remove it
```

The installer merges only the `statusLine` key into `settings.json`. Every other
key stays as it was. An existing `statusLine` of yours is kept unless you pass
`force`. A backup `settings.json.backup.<UTC>-pre-sdlc-statusline` is written
beside `settings.json` before any change. The scripts are copied to the plugin
data directory (`CLAUDE_PLUGIN_DATA`; when that is unset,
`<config dir>/plugins/data/sdlc-sdlc-claude-skills`, where the config dir is
`CLAUDE_CONFIG_DIR` or `~/.claude`), so the path survives plugin updates.
`remove` deletes the `statusLine` key and the `statusline` directory in the data
directory. The status line appears from the next session or refresh. It needs
Node. It uses `git` for the branch name when `git` is installed and shows
`no git` otherwise.

The installer exits 0 when done, 2 when it refused and wrote nothing (for
example, a `settings.json` that is not valid JSON, or a data directory path with
a quote, `$`, backtick or backslash), and 1 on an unexpected failure.

Two caveats:

- The `day $X` figure is an estimate. It uses rates probed from the gateway, not
  published list prices. Edit the rate table in `src/lib/day-cost.js` if yours
  differ.
- A plugin cannot set `statusLine` on its own: Claude Code drops every plugin
  settings key except `agent` and `subagentStatusLine`. That is why this is a
  command you run.

### Turning steps off

Use the `steps` block in `sdlc-review.json`, or run `/sdlc:steps`. `/sdlc:steps` lists every step with its state and where that state came from. `/sdlc:steps off <area|step> [repo]` switches one area or step off. `/sdlc:steps on <area|step> [repo]` switches it back on. Each writes one `sdlc-review.json` and nothing else.

```json
{
  "steps": {
    "hygiene": true,
    "orchestration": { "enabled": true, "read-trim": false },
    "features": false
  }
}
```

An area is a boolean, or an object with `enabled` and any of its step ids. In the example, `features` is off, and `orchestration` is on except `read-trim`. Put the block in `~/.claude/sdlc-review.json` (all repos) or `<repo>/.claude/sdlc-review.json` (one repo). Run `/sdlc:steps` with no arguments to see all area and step ids.

The rules:

- R1. In one file, a step key beats the area's `enabled`, which beats the area as a boolean.
- R2. Guard areas read the user file only. A repo file cannot switch them off. `/sdlc:steps` warns when the repo value is `false`, and ignores the key.
- R3. For other areas, the repo file beats the user file.
- R4. A step with no setting is on.
- R5. An alias that says off wins over the block. `/sdlc:steps` shows `block says on; the alias wins`.
- R6. A bad value (a wrong type, an unknown area or step) is skipped with a warning naming the file and key.

Hygiene and verify stay opt-in per repo. A repo must be listed in `~/.claude/hygiene-repos.json` or `~/.claude/verify-repos.json` for the step to run. `"hygiene": true` in the block does not add a repo to either list. Setting it to `false` switches the step off even for a listed repo.

Config-directory files live in `$CLAUDE_CONFIG_DIR`, else `~/.claude`. The exception is `hygiene-repos.json`: `post-edit-complexity.js`, `lib/complexity.js`, `pre-commit-hygiene.js` and `pre-commit-review.js` always read `~/.claude/hygiene-repos.json`, whatever `$CLAUDE_CONFIG_DIR` says. Each checks the `HYGIENE_REPOS_CONFIG` environment override first. Repo files live in `<repo>/.claude/`.

| Area | Guard | Steps | Alias (still works) |
|---|---|---|---|
| `orchestration` | no | `orchestrator-mode`, `enforce-review-implementer`, `agent-tier-gate`, `agent-default-model`, `context-budget`, `read-trim` | `orchestrator-mode`: `/sdlc:orchestrate off` for the current session. It turns on again when the session reads a handoff or tracker file or runs `plan-spec run`. The block is the permanent switch. Model choices for the review rounds and plan review are set in `sdlc-review.json` (see [Model steering](#model-steering)). |
| `features` | no | `session-start-feature`, `pre-commit-feature`, `post-commit-feature` | Per repo: `touch .claude/feature-tracking.disabled`. One file switches off all three. |
| `tdd` | yes | `tdd-mandate` | Per repo: `touch .claude/tdd-mandate.disabled`, or add the repo to `exempt_repos` in `~/.claude/tdd-mandate.json`. Per path: `exempt_paths` in the same file. See [The TDD mandate](#the-tdd-mandate). |
| `review` | yes | `review-gate`, `pending-review-gate`, `plan-review` | None. `pending-review-gate.js` is dormant. |
| `hygiene` | no | `pre-commit-hygiene` | It is opt-in. Remove the repo from `~/.claude/hygiene-repos.json`. For one commit, use the emergency override above. |
| `verification` | no | `pre-pr-verify` | It is opt-in. Remove the repo from `~/.claude/verify-repos.json`, or set its `mode` to `advisory` so it warns and never blocks. |
| `branch-review` | no | `pre-pr-branch-review` | It is opt-in. Remove the repo from `~/.claude/branch-review-repos.json`, set its `mode` to `advisory`, or run `/sdlc:branch-review off` in the repo. `/sdlc:steps off branch-review` switches the step off. |
| `commit-conventions` | yes | `enforce-co-author`, `claude-attribution-note`, `post-commit-notify` | None. |
| `conduct` | no | `rule-stop-hook`, `rule-reminder` | `/sdlc:steps off rule-reminder`, or `off conduct`. |
| `standalone` | no | `main-model` | `/sdlc:main-model off`, which sets `"mainModel": "off"` in the user file. |
| `standalone` | no | `cache-ttl` | `touch ~/.claude/sdlc-cache-ttl.disabled`. The hook then only warns. |
| `standalone` | no | `marketplace-autoupdate` | `touch ~/.claude/sdlc-autoupdate.disabled`, or set `"autoUpdate": false` on the marketplace entry. See [Auto-update](#auto-update). |
| `standalone` | no | `session-instructions` | None. |
| `standalone` | no | `post-edit-complexity` | `/sdlc:steps off post-edit-complexity`. It is opt-in: it runs only in repos listed in `~/.claude/hygiene-repos.json`, and prints a note for each over-limit function on the lines an edit touched. |
| `standalone` | no | `code-shape-guidance` | `/sdlc:steps off code-shape-guidance`. It is opt-in: the session-start hook adds a four-line complexity note only in repos listed in `~/.claude/hygiene-repos.json`. |
| Status line | n/a | the installed `statusLine` key | `/sdlc:statusline remove`, or edit `statusLine` out of `settings.json`. Not a `steps` block entry. |
| Everything | n/a | the whole plugin | `/plugin disable sdlc@sdlc-claude-skills`. This switches off every hook, skill and command. |

The reporting commands (`/sdlc:model-spend`, `/sdlc:fit`,
`/sdlc:review-timing`) only run when you invoke them. They have no switch.

---

## Tests

```bash
bash tools/run-tests.sh [-j N]
```

`tools/run-tests.sh` runs every suite in parallel (`-j` defaults to `nproc`),
points `TIMING_LOG_PATH` at a scratch file so no suite writes fixture rows to
`~/.claude/code-review-timing.jsonl`, prints one `rc=N file` line per file and
exits non-zero if any file did. To run one suite, use its own command, for
example `node src/hooks/test-X.js` or `bash src/hooks/test-X.sh`.

`src/test-claude-md-section.js` tests `src/lib/claude-md-section.js` directly,
including a block of assertions stating that the inputs which broke the previous
heading-matching design — fenced examples, prefix headings, mid-sentence
mentions, CRLF, tabs — are not matches at all now. Those are the assertions that
should fail if anyone reintroduces pattern matching over the user's text.

Run these from a clone with history, not from this repo before its first
commit: `test-pre-commit-review.js` stages its fixtures with `git add -f`
against `$PWD`'s repo, and in a repo with no commit it blocks before its
cleanup runs, leaving `features/pre-commit-hook-test.md` and
`tmp/pre-commit-hook-test-fixture.xml` in your index.

`src/test-unmerge-hooks.js` and `src/test-unmerge-claude-md.js` build the
`settings.json` and `CLAUDE.md` a legacy install wrote with the frozen mergers in
`legacy/`, then check that `uninstall.sh`'s unmergers reverse them exactly.

Every suite passes. Run them from a clone with history, not from this repo
before its first commit — see the note above.

`test-pre-commit-review.js` also reads this repository's HEAD. Its TDD-mandate
fixtures run with no transcript, so the hook's split rule asks whether HEAD is
a test-only commit. While HEAD holds test files and nothing else that is code,
10 of its cases fail. They pass again once HEAD carries implementation.

`test-stop-hook.sh` used to fail 3 of 14 and is now 14/14. The cause was the review
markers living in `$HOME`: the suite backed up, deleted and restored the user's real
review state on every run, and fought itself. Moving the markers into each
repository's git dir fixed the hook and the tests together.

A third, `test-pre-commit-feature.sh`, fails if run with `$PWD` inside a
repository that has no commit yet — two pass-through cases inherit the
ambient working directory instead of using a temp repo, so an unborn `HEAD`
makes them block. It passes from any repo with history.

---

## Known issues

**`protect-user-dir.js` is not wired.** It sits in `src/unwired/` with its
passing test. `hooks/hooks.json` declares no `Edit`/`Write` entry for it, so
the guard against editing `~/.claude` directly is not active. It is left off
on purpose: it blocks every edit under `~/.claude/` (including `settings.json`
and `CLAUDE.md`), which a plugin should not impose on its users, and its
message still points at the retired `install-skills.sh`.

**Hook timeouts are seconds.** Claude Code reads `timeout` in `hooks/hooks.json`
as seconds. A hook that times out does not block the tool call; it lets it
through. So a hung gate fails open after its timeout. The values are short
(5 to 30 s) except `pre-commit-hygiene.js` (300 s, it runs ruff and pytest).

**The review gate can fail open on a slow coverage refresh.** `pre-commit-review.js`
waits up to 120 s (`COV_WAIT_TIMEOUT_MS`) for the hygiene hook to refresh
`coverage.xml`. Its own hook timeout in `hooks/hooks.json` is 30 s. If the wait
outlasts 30 s, Claude Code ends the hook and the call goes through. Confirmed from
the two values. Not reproduced.

**The hygiene example allows more time than its hook.** The example sets
`timeoutMs` to 900000, which is 900 s for each check. The hook timeout for
`pre-commit-hygiene.js` is 300 s. One slow check ends the hook at 300 s and the
call goes through. Without `timeoutMs`, each check gets 180 s.

**The Sonar URL can come from the repo.** `sonar.url` and `sonar.projectKey` come
from the repo's `.claude/sdlc-review.json` over the user file, and fall back to
`sonar-project.properties`. A cloned repo can name the server that receives the
token. Only `sonar.tokenEnv` is limited to the user file. That limits which secret
is sent, not where. Check a repo's `sonar` setting before you run
`/sdlc:sonar-triage` in a repo you do not trust.

**The `pytest-cov` hygiene example needs bash 4.4 and GNU `sort -z`.** It uses
`mapfile -d` (bash 4.4) and `sort -zu`. What it
does on an older bash or a `sort` without `-z` is not confirmed: it was not run
on either.

**A subject and a `Refactor:` line in one paragraph are not a declaration.** Put
a blank line between them. The shape counted before PR 50's last fix. Now the
commit is blocked as `no_tests`.

---

## Timing log

Both gates append JSONL to `~/.claude/code-review-timing.jsonl` —
`hook.start`/`hook.end` with per-gate durations, `regen.coverage` and
`diff_cover` phase timings, per-check `hygiene.check` events, and
`review.completed_inferred` durations derived from the lock→retry delta, so
sub-agent review cost shows up even though hooks cannot observe the
sub-agent. Rotates at 10k lines. Read it with `/sdlc:review-timing`.
