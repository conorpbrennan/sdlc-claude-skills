# sdlc-claude-skills

The SDLC toolchain for Claude Code. It holds skills, review sub-agents,
pre-commit hooks and slash commands that turn a change into a planned,
reviewed, tested commit. It was extracted from `risk-claude-skills`, so the
generic engineering workflow lives apart from the domain skills.

## Using the plugin

Plugin components are namespaced. Call commands and skills with the `sdlc:`
prefix. The commands and skills are:

`/sdlc:feature`, `/sdlc:feature-new`, `/sdlc:commit-prep`,
`/sdlc:review-timing`, `/sdlc:verify`, `/sdlc:orchestrate`, `/sdlc:steps`,
`/sdlc:handoff`, `/sdlc:context_automation`, `/sdlc:context-threshold`, `/sdlc:log`, `/sdlc:model-spend`,
`/sdlc:fit`, `/sdlc:followup-fixes`, `/sdlc:main-model`, `/sdlc:max-rounds`, `/sdlc:statusline`, `/sdlc:version`, `/sdlc:plan-spec`,
`/sdlc:english-prose`, `/sdlc:code-review-pre-commit`,
`/sdlc:code-review-implementer`, `/sdlc:branch-review` and `/sdlc:sonar-triage`.

There are six skills: `plan-spec`, `english-prose`, `code-review-pre-commit`,
`code-review-implementer`, `branch-review-run` and `sonar-triage`. Call each as
`/sdlc:<name>`. None sets `disable-model-invocation`, and each has an
`argument-hint`. `/sdlc:branch-review` is a command that runs the
`branch-review-run` skill.

There are five agents:

- Review agents: `sdlc:code-reviewer` and `sdlc:code-reviewer-deep`.
- Plan-step agent: `sdlc:implementer`.
- Verification agent: `sdlc:verifier`.
- Sonar reader: `sdlc:sonar-reader`.

Both reviewers have a `maxTurns` cap (75 and 60). The cap only stops runaways. A report cut off without its `TDD_GATE` trailer counts as FAIL.

Your own config stays in `~/.claude/`: `tdd-mandate.json`,
`review-policy.json`, `hygiene-repos.json`, `verify-repos.json` and
`sdlc-review.json`. Each is optional. The plugin writes to `~/.claude/`. The
session-start hook sets `promptCacheTtl`, `model` and
`extraKnownMarketplaces` in `settings.json` (see
[Model steering](#model-steering) and [Auto-update](#auto-update)).
[Auto-handoff](#auto-handoff) also appends to `~/.claude/sdlc.log`. See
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

Then restart Claude Code. The plugin loads only after a restart.

### Update

Run two steps, in order: refresh the marketplace, then update the plugin from it.
If either step fails with `Marketplace 'sdlc-claude-skills' not found` or
`Plugin "sdlc" not found`, you never added the marketplace on this machine.
Run the [Install](#install) steps instead.

```
/plugin marketplace update sdlc-claude-skills
/plugin update sdlc@sdlc-claude-skills
```

or from a shell:

```bash
claude plugin marketplace update sdlc-claude-skills
claude plugin update sdlc@sdlc-claude-skills
```

Then restart Claude Code. The update takes effect only after a restart.

### Auto-update

You do not need to run the update steps by hand. Claude Code leaves
auto-update off for a third-party marketplace, and a plugin cannot switch it
on through its own `settings.json`. So the session-start hook does it. On the
first session after install, it sets `"autoUpdate": true` on the
`sdlc-claude-skills` entry of `extraKnownMarketplaces` in
`~/.claude/settings.json`. It first makes a `settings.json.backup.<UTC timestamp>-pre-sdlc-autoupdate`
copy. After the first message of each session, Claude Code checks for a new
version, up to 10 minutes later. It updates the files on disk and asks for
`/reload-plugins`. It detects a new version by the `version` in
`.claude-plugin/plugin.json`, which every commit raises, except one that only
changes `features/*.md`.

The hook acts only when Claude Code's own record
(`~/.claude/plugins/known_marketplaces.json`) shows the marketplace was added
from `conorpbrennan/sdlc-claude-skills`. It leaves a fork or local-path marketplace
of the same name alone. It keeps a value you set yourself, true or false.
To opt out, set `"autoUpdate": false` on that entry, or run
`touch ~/.claude/sdlc-autoupdate.disabled`. `DISABLE_UPDATES`,
`DISABLE_AUTOUPDATER` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` switch
Claude Code's update pass off whatever the setting says.

`DISABLE_AUTOUPDATER=1` also stops plugin auto-update, even when the marketplace
has `"autoUpdate": true`. It also hides the auto-update toggle. To keep plugin updates with that
variable set, also set `FORCE_AUTOUPDATE_PLUGINS=1`. `DISABLE_UPDATES=1` is
stricter: `FORCE_AUTOUPDATE_PLUGINS` does not override it.

Tested on 18 Dec 2026. `FORCE_AUTOUPDATE_PLUGINS=1` was set both in the `env`
block of `settings.json` and as an `export` in `~/.bashrc`. `DISABLE_AUTOUPDATER=1`
was still set. The plugin went from 1.0.154 to 1.0.155 about three minutes
after the first message, with no manual update. Not confirmed: which of the
two settings did it.

When updates are on, one runs after the first message of a session, after a
random delay of up to ten minutes. It copies a plugin only when `version`
in `.claude-plugin/plugin.json` changed, so every commit that ships plugin
content bumps it.
Hooks and MCP servers keep the old path until `/reload-plugins`. Monitors need a
restart. Source: the Claude Code docs, `plugins/loading.md` and `env-vars.md`.

Updates now flow in unattended. A change pushed to this repo therefore reaches
every install. That includes changes to the shipped defaults (see
[Model steering](#model-steering)).

### Developing the plugin

This repository is the source of truth. To load a working copy instead of the
installed plugin, run:

```bash
claude --plugin-dir ~/dev/sdlc-claude-skills
```

Check the manifests before pushing with `claude plugin validate .`. Before each
commit that ships plugin content, run `node tools/plugin-version.js bump`.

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

A completed review never commits for you. It writes the marker, and the
commit stays your command. Verification works the same way. `/sdlc:verify` changes
the feature record and writes its marker. The commit and the PR stay yours.

---

## What gets installed where

`/plugin install` copies the repository into Claude Code's plugin cache
(`~/.claude/plugins/cache/`), and everything runs from there. Nothing is copied
into `~/.claude/skills`, `hooks` or `tools`. `CLAUDE.md` is never edited.
`settings.json` is edited by the session-start hook (`promptCacheTtl`, `model`,
`extraKnownMarketplaces`) and by the opt-in `/sdlc:statusline install`
(`statusLine`, see [Status line](#status-line)). Disabling the plugin does not
undo those keys.

| Source | At run time | Purpose |
|---|---|---|
| `.claude-plugin/plugin.json`, `marketplace.json` | read by `/plugin` | the `sdlc` plugin, served by the `sdlc-claude-skills` marketplace |
| `skills/*/SKILL.md` | skills `sdlc:plan-spec`, `sdlc:code-review-pre-commit`, `sdlc:code-review-implementer`, `sdlc:english-prose`, `sdlc:branch-review-run`, `sdlc:sonar-triage` | the six skills |
| `agents/*.md` | `sdlc:code-reviewer` (Sonnet), `sdlc:code-reviewer-deep` (Opus) | the review sub-agents |
| `agents/implementer.md` | `sdlc:implementer` (Sonnet, 80 turns) | the plan-step implementer. At 60 turns it wraps up. Past 80 it reports PARTIAL |
| `agents/sonar-reader.md` | `sdlc:sonar-reader` (Sonnet) | the read-only Sonar finding reader that `/sdlc:sonar-triage` dispatches |
| `skills/sonar-triage/SKILL.md` | `/sdlc:sonar-triage [pr]` | fetches a PR's Sonar issues with `tools/sonar-triage.js` and groups them by rule. It dispatches one reader per batch of at most 15 findings and shows a verdict table. It asks before any write to Sonar or to `.claude/sonar-false-positives.json` |
| `agents/verifier.md` | `sdlc:verifier` (Sonnet) | the read-only verification sub-agent |
| `commands/*.md` | `/sdlc:commit-prep`, `/sdlc:review-timing`, `/sdlc:feature`, `/sdlc:feature-new`, `/sdlc:orchestrate`, `/sdlc:handoff`, `/sdlc:context_automation`, `/sdlc:context-threshold`, `/sdlc:log`, `/sdlc:model-spend`, `/sdlc:fit`, `/sdlc:followup-fixes`, `/sdlc:main-model`, `/sdlc:max-rounds`, `/sdlc:statusline`, `/sdlc:version`, `/sdlc:steps`, `/sdlc:branch-review` | slash commands |
| `commands/verify.md` | `/sdlc:verify` | dispatches the verifier, then runs the recorder |
| `hooks/hooks.json` | registered while the plugin is enabled | wires `src/hooks/*.js` to events through `${CLAUDE_PLUGIN_ROOT}` |
| `src/hooks/*.js`, `src/hooks/lib/*.js` (not `test-*`) | run in place from the cache | the gates and their shared helpers |
| `hooks/auto-handoff.ts` | a hooks module named in `hooks/hooks.json` | hands off, clears and resumes past the context threshold (see [Auto-handoff](#auto-handoff)) |
| `src/hooks/pre-pr-verify.js` | PreToolUse on `Bash` | the `gh pr create` gate, per repo |
| `src/hooks/verify-preflight-cli.js` | run by `/sdlc:verify` first | `check` flags criteria that name a missing path or need a deploy or upload, and a dirty tree. `defer` moves criteria to `## Deferred` |
| `tools/suite-stamp.js` | run by `/sdlc:verify` and plan runs | `run --cmd-file <file>` runs the one-line test command with `bash -e` and `pipefail` and stamps a green result against the working tree. A red or killed run leaves no stamp. `check` reuses it while the tree and the command are unchanged, for one hour. A `coverage.xml` the green run wrote (created, or gave a new mtime) is copied into the git dir; `check` puts it back into the working tree if it was since changed or deleted. A `coverage.xml` the run did not write is never restored: `check` says `RUN` if it changed or was deleted. Ignored files, the environment, databases, `features/*.md`, `run/tracker.md`, `run/reports/*.md` and a `coverage.xml` outside the current directory are not covered. A dirty submodule is never reused. Join suites with `&&` only, with nothing after the list and no suite in the background. Prints `SLOW:` over 5 minutes (`SUITE_SLOW_SECONDS`). Only one `run` per machine runs its suite at a time: the others wait, and exit 2 without running after `SDLC_SUITE_LOCK_WAIT` seconds (default 1800). `SDLC_SUITE_LOCK_DIR` moves the lock: it should name a directory the lock owns, which it creates and removes. A directory holding only other files is left as it is, and `run` exits 2 without running. Runs that do not share the lock can overlap (another `SDLC_SUITE_LOCK_DIR`, a `run` started inside a suite, or the limits in `src/hooks/lib/suite-lock.js`, such as a runner killed between starting its suite and recording its pid); then a green run that ends after a red one, or that ended while a later-killed run was going, still stamps. The lock is `/tmp/sdlc-suite.lock`, on Windows `%ProgramData%\sdlc-suite.lock`; `SDLC_SUITE_LOCK_DIR` overrides it. A raw test command and the hygiene checks do not take it |
| `src/hooks/record-verification.js` | run by `/sdlc:verify` | turns a verifier report into the `## Verification` section and the marker |
| `instructions/*-snippet.md` | injected each session by `session-start-instructions.js` | the instructions Claude follows on a block, including the TDD mandate. The same hook warns when a legacy install is still wired. It turns on auto-update for this plugin's marketplace (see Auto-update below). It sets `"promptCacheTtl": "1h"` in the user settings file when a per-token backend would use the 5-minute prompt cache (opt out with `~/.claude/sdlc-cache-ttl.disabled`). It copies `mainModel` from `~/.claude/sdlc-review.json` into settings `model`. Both settings apply from the next session |
| `src/statusline.js`, `src/lib/day-cost.js`, `src/lib/pending-model.js`, `src/statusline-install.js` | the installer copies all but itself to the plugin data directory | the opt-in status line and its installer (see [Status line](#status-line)) |
| `tools/*.py` | run in place, found by `/sdlc:review-timing` | timing analyser |
| `tools/*.js`, `tools/lib/` | run in place | `model-spend`, `usage-fit`, `followup-fixes`, `version-report`, `sonar-triage`, `ruff-staged-lines`, `make-history-fixture`, `measure-tests` (test counts), `plugin-version` (repo version bump) |
| `.claude/*.json.example` | templates only | thresholds, repo opt-ins, TDD exemptions |
| `legacy/hooks-config.json` | read only by `uninstall.sh` | the pre-plugin wiring it strips from `settings.json` |

Your config lives in `~/.claude/*.json`. The plugin writes it only when you run
a command that sets a value. Copy a
`.json.example` there to tune per-repo thresholds, opt-ins or exemptions. Every
file is optional. `tdd-mandate.json` starts empty. The mandate is on by
default, and that file only lists the exceptions.

---

## The skills

### `plan-spec`
Writes an implementation plan that sub-agents can build unattended, or runs a
plan that already exists. The plan has one step per commit and one review per
commit. The skill carries the step form, the plan skeleton, the pre-run review
loop and the four dispatch prompts. Do not use it for search-shaped work, where
the step list cannot be fixed before dispatch.

Its implementer prompt (§21.1) and reviewer prompt (§21.2) carry two rule sets.

Complexity rules:
- Every function stays at most 15 complexity. Split by named intent, not by line count.
- Near-limit rule: a function that scores 12 or more is handled in three moves.
  First pin it with a passing test. Then extract a helper with no behaviour
  change. Then make the step's change. All three happen inside one step, with no commit.
- The plan writer puts the pinning test in the step's TESTS FIRST. When the pin
  is large, it goes in its own step ahead of the change.

Test-writing rules:
- They cover Sonar S5778, S9073, S9002, S8993 and S8999.
- Put one call inside `pytest.raises`, with arguments set up first.
- Always use `match=`.
- Use one condition per `assert`.
- Use `tmp_path` in function-scoped tests.
- Pass fixtures as parameters.
- Use `pytest_plugins` only in `conftest.py`.
- The reviewer checks these rules in any test the diff adds.

The tests pin the wording. They cannot show that an implementer follows it.

### `english-prose`
`[text or file path]`

Writes or rewrites text in plain, simple English in Conor's tone: terse,
direct, finding first. Use it for anything another person will read: reports,
DBA or infra messages, incident write-ups, summaries, emails, Teams or chat
replies. Do not use it for internal working notes, code, or commit messages.

### `code-review-pre-commit`
`[files|staged] [--fresh] [--deep] [--model <haiku|sonnet|opus>]`

Runs the review that a `PRE_COMMIT_REVIEW` hook block asks for. One
`code-reviewer` sub-agent reviews the staged diff and ends with the `TDD_GATE`
trailer. The skill then writes the marker, using the `printf` command from the
block message. Round 1 is always `code-reviewer` (Sonnet). `--deep` selects
`code-reviewer-deep` (Opus) for the rerun after a FAIL.

The reviewer runs `src/hooks/review-snapshot-cli.js` first and last. It prints
a hash of the staged diff and a hash of the staged files' content in the
working tree. The review fails only if one of them moves or the command fails.
Other changes to the tree are named in the report and do not fail it. The skill
writes the marker only if the staged diff still matches the report's
`REVIEWED_STAGED` line.

On a gap-patching block, the skill patches uncovered lines instead and writes no
marker. The new tests are staged and the commit is retried. Its report ends in
`GAP_PATCH`, not `TDD_GATE`, so it cannot license the marker.

The hook approves on coverage only when two things hold:
- No Python file differs from its staged copy.
- No test file or `conftest.py` is untracked or gitignored. The hook cannot see
  a test inside a wholly ignored directory.

Do not use it for ad-hoc PR review. Use the built-in `/code-review` for that.

### `branch-review`
`[on [--mode advisory|enforce] | off | status]`

Reviews the whole branch against its base before the pull request. Under the
size cap, the review is one pass. One fresh `code-reviewer-deep` sub-agent reads
the changed files whole. It looks for defects that only show across files.

Over the cap, the skill fills each pass by changed-line and file count. It then
runs one cross-file pass. That pass reads only the seam files that the group
passes name, at most `passFiles` of them. With none named, the pass is skipped.

A CLI plans the review and checks each report. On PASS, the skill writes the
marker that `pre-pr-branch-review.js` reads. It does not commit, push or open
the PR.

`/sdlc:branch-review
on|off|status` lists or unlists the current repo in
`~/.claude/branch-review-repos.json`. The step switch is
`/sdlc:steps off branch-review`.

Settings are the `branchReview` keys in `sdlc-review.json`:
- `model` (opus).
- `maxRounds` (3).
- `maxChangedLines` (8000).
- `maxPassLines` (6000): the most changed lines in one pass of an over-cap review.
- `maxPassFiles` (25): the most files in one pass. More files than this also
  makes a review over-cap.
- `excludePaths` (default none): glob patterns left out of the plan, the review
  and the marker hash, for example `run/**`. An entry may not start with `-` or `:`.

A pattern uses `glob` magic, where `*` does not cross `/`. So `*.lock` excludes
nothing under a directory. Write `**/*.lock`.

The defaults come from PR 47. Its groups held 15,591 lines in one 114-file pass.
That pass ran out of turns and left no report. A 9,900-line pass finished. Its
`run/` reports (5,424 lines) were not code.

The CLI is `src/hooks/branch-review-cli.js`. Its subcommands:

- `plan`: prints one JSON line. It holds the base, the changed files, `overCap`,
  the `groups`, `passFiles`, the `excluded` patterns and the marker recipe. Each
  group has at most `passLines` changed lines and `passFiles` files, unless it
  is one file.
- `check-report <file> [--group]`: parses a report. It exits 0 on PASS, 1 on
  FAIL, and 2 on a usage error or an unreadable file. The exit code is the
  verdict, not the report's own trailer. A report fails on any of these:
  - a `BRANCH_GATE: FAIL` trailer;
  - an open CONFIRMED CRITICAL finding;
  - a `## Not read` section that is missing, blank or prose;
  - a `## Not read` section that lists a file.

  Write `None` when every file was read. It counts with or without backticks,
  bold, a bullet or a note. With `--group`, the report also needs a `## Seams`
  section with content. `--group` on any other subcommand is a usage error.
- `known <report>...`: prints the findings of the last round's reports, so the
  next round's reviewers skip them. Open CONFIRMED CRITICAL findings are not
  skipped. They are listed last under `Open CRITICAL findings to re-check:`, so
  the reviewer checks them again. It prints `none` when there is nothing to list.
- `enable`, `disable`, `status`: what `/sdlc:branch-review on|off|status` runs.

Each group pass writes a `## Seams` section. It holds one `path:NN -> path:NN`
line for each call or data handoff that leaves its group. Or it holds
`None found, checked: X, Y`.

The cross-file pass reads only those files, at most `passFiles` of them. Seam
files cut by the cap go under `## Seams deferred`.

A pass that lists files under `## Not read` fails. The skill then runs one
follow-up pass over those files only, in the same round. If the follow-up lists
Not read files itself, the round fails and goes to the owner. Up to four group
passes run in parallel.

### `sonar-triage`
`[pr number]`

Sorts a PR's unresolved Sonar issues into verdicts. It writes to Sonar only when
you say yes. The tool is `tools/sonar-triage.js`. It has five subcommands. `set-token` and `clear-token` are covered below. The
other three:

- `fetch --pr <n>`: prints the PR's unresolved issues grouped by rule, with the
  code around each one.
- `record-fp <rule> --reason "<text>"`: adds a rule to
  `.claude/sonar-false-positives.json`, so it is not triaged again.
- `mark <issueKey> [--as falsepositive|accept] [--comment "<text>"] --yes`:
  changes one issue in Sonar. `--as` defaults to `falsepositive`. Without `--yes`
  it prints what it would send, exits 2 and sends nothing. The skill passes
  `--yes` only after you answer for that issue. With `--comment`, it posts the
  comment first and the transition second. A failed step can then be retried with
  the same command. Two cases post the comment twice:
  - Re-running a `mark --comment` that already worked posts the comment again,
    then exits 1, because Sonar rejects a second transition. After an exit 1 on
    a re-run, check the issue in Sonar first.
  - A retry after a failed transition can also post the comment twice.

Exit codes: 0 ok, 1 Sonar returned an error or was unreachable, 2 usage, config
or missing token.

The token. The tool reads the environment variable named by `sonar.tokenEnv`
(default `SONAR_TOKEN`). With the default, it tries `SONAR_API_KEY` next. If both
are empty, it reads the one line `NAME=value` for those names from
`<repo>/.env`, and no other key of that file. If the project has none, it uses
the token stored for all projects (below). A name set in the user file gets no
fallback. It refuses a
`.env` that git tracks (exit 2). It sends the token only as a Bearer
`Authorization` header. It removes the token from every line it prints.
`sonar.tokenEnv` is read from the user file only. For a repo whose token is
`SONAR_API_KEY`, set `"sonar": { "tokenEnv": "SONAR_API_KEY" }` in
`~/.claude/sdlc-review.json`.

Store the token once for every project. Type this in the prompt, with the path to
`tools/sonar-triage.js`:

```
! read -rs T && printf '%s' "$T" | node tools/sonar-triage.js set-token
```

It prompts without echo, reads the token from stdin and writes it to
`~/.claude/sonar-token` with mode 600. The token never lands in a command line,
shell history or this chat. To use another file, set `SDLC_SONAR_TOKEN_FILE`. To
remove the stored token, run `node tools/sonar-triage.js clear-token`. The order is: environment variable,
then the project's `.env`, then this file. With no token anywhere, the tool exits
2 and prints the `set-token` command.

The reader. `sdlc:sonar-reader` is read-only. It works on one batch of at most 15
findings, grouped by rule. A rule with more than 15 findings is split. Batches
may run in parallel. Each finding gets a verdict with a `path/file.ext:NN` as
evidence: `REAL`, `VALID-COSMETIC`, `FALSE-POSITIVE` or `UNSURE`.

When operand types decide the answer (S1940 on frozensets, S7517 on tuple-key
loops), the reader cites a probe. The probe is a `python3 -c` one-liner that
writes nothing. With no probe, the reader says `UNSURE`. It never reads `.env`,
never runs a test and never runs the tool. `UNSURE` rows stay open: they are not
recorded or marked.

### `code-review-implementer`
`[all|critical|important|advisory|<item-numbers>]`

Applies the numbered `ACTIONABLE ITEMS` from the most recent review report. One
Sonnet sub-agent makes the minimum change per item and runs the tests. Use it
after a `TDD_GATE: FAIL`, before the rerun.

---

## The commands

| Command | Does |
|---|---|
| `/sdlc:commit-prep [--skip-tests]` | Runs ruff, the full pytest suite and coverage before you stage. Hygiene and review failures then come back in one round-trip. It sets `STAGED_PY` (one path per line) and `STAGED_PY_PKGS` from the working tree, in the shape the hygiene hook uses, for the configured checks. Never stages or commits. |
| `/sdlc:review-timing [--days N] [--repo PATH] [--json]` | Shows the fast-path hit rate, a per-gate breakdown, and p50/p95 for coverage regen and diff-cover. Under `Blocks by cause` it lists why each command-shape and TDD block fired and which agent ran the command. Under `Review asks` it says why each review was asked for: the first ask for a change, the same diff again, or a diff that changed while an earlier ask was still open. It gives the marker state the gate found each time, and estimates how many PASS markers were written and then voided by a changed diff. It is an estimate because an approve in the log does not prove a commit landed: it reads too high after a commit from your own terminal (the hook does not see it), and too low when another gate (hygiene) blocks a commit the review gate approved. `Log covers` gives the span the log really holds. The log keeps its last 10,000 lines, so the span can be shorter than `--days`. |
| `/sdlc:feature <slug>` / `/sdlc:feature list` | Recalls prior context for a feature branch. |
| `/sdlc:feature-new <slug> "<requirement>" ["<criterion>" ...]` | Seeds or updates `features/<slug>.md`, including its 2–5 `## Acceptance` criteria. |
| `/sdlc:orchestrate on\|off\|status` | Switches orchestrator mode. In this mode the main session dispatches sub-agents and does not edit source. See [Model steering](#model-steering). |
| `/sdlc:steps [on\|off <area\|step> [repo]]` | Lists every workflow step with its state and where that state comes from. Can also switch one area or step on or off. See [Turning steps off](#turning-steps-off). |
| `/sdlc:handoff [slug]` | Writes a fixed-form handoff file in `tmp/`. Prints the line that resumes it in a fresh session. `/sdlc:handoff auto <session id>` writes it without asking anything; [Auto-handoff](#auto-handoff) runs it. In auto mode the session starts no new work and waits for nothing already running: it records running work and later messages in the file. |
| `/sdlc:context_automation [true\|false]` | Shows or sets `contextAutomation`: whether [Auto-handoff](#auto-handoff) runs. Default `true`. |
| `/sdlc:context-threshold [value]` | Shows or sets `contextThreshold`, the context size at which [Auto-handoff](#auto-handoff) acts. |
| `/sdlc:log [session id]` | Shows the last 50 lines of `~/.claude/sdlc.log`. |
| `/sdlc:version` | Shows the running, installed and marketplace-clone plugin versions. |
| `/sdlc:model-spend [--days N \| --since ISO] [--until ISO] [--split ISO] [--json]` | Weekly model spend from local transcripts. It reports the Opus and Sonnet share, orchestration, untiered Opus dispatches and review round 3. Section 8 gives main-session prompt cache cost by backend and TTL. Section 9 gives orchestration signals per 10 implementer dispatches, by session group. Section 10 gives the PARTIAL rate by dispatch size: prompt bytes, tool calls, files edited, test files named. |
| `/sdlc:fit [--days N] [--json]` | Usage fit from local transcripts: context size, resets, model mix, cache backend, and what each lever would have saved on your own history. The figures are counterfactuals at list prices, not forecasts. |
| `/sdlc:main-model [haiku\|sonnet\|opus\|off]` | Shows or sets the persistent main-session model (`mainModel` in `~/.claude/sdlc-review.json`). It is unset by default, so it is opt-in. `off` stores an explicit opt-out. |
| `/sdlc:max-rounds [n]` | Shows or sets the review round cap (`maxRounds` in `~/.claude/sdlc-review.json`, default 3). Warns when the repo file sets its own cap. The repo cap wins there. |
| `/sdlc:statusline [install\|remove\|preview] [force]` | Installs or removes the sdlc status line. With no argument it previews and writes nothing. See [Status line](#status-line). |
| `/sdlc:followup-fixes [report\|show\|set <key> <value>] [--json] [--repo PATH] [--rev REF]` | Shows how often the gates miss something: the share of change commits followed by a fix commit on the same files within a window. The headline rate leaves out gate fixes (Sonar, Gitar, review, lint). A second rate includes them. Fix commits are found by subject pattern, so the numbers are a heuristic. `report` is the default. `--rev` measures a ref other than HEAD. `show` prints the config and where each value comes from. `set` writes one key to `~/.claude/sdlc-review.json`. Read-only apart from `set`. For keys, see [Configuration](#claudesdlc-reviewjson). |
| `/sdlc:sonar-triage [pr number]` | Sorts a PR's unresolved Sonar issues into verdicts. Writes to Sonar only when you say yes. See [`sonar-triage`](#sonar-triage). |
| `/sdlc:branch-review [on [--mode advisory\|enforce] \| off \| status]` | Reviews the whole branch against its base with a fresh reviewer. On PASS it writes the branch-review marker. `on`, `off` and `status` list, unlist or show the current repo in `~/.claude/branch-review-repos.json`. Never commits or opens the PR. |
| `/sdlc:verify` | Checks the branch against its `## Acceptance` criteria. It dispatches the `verifier` sub-agent and records the result in the feature record. On PASS it writes `.git/.claude-last-verify`. Needs a clean tree. Never commits or opens the PR. |

---

## The hooks

`hooks/hooks.json` wires each hook to an event. Claude Code runs the
matching `PreToolUse` hooks in parallel.

| Hook | Event | Gate |
|---|---|---|
| `session-start-feature.js` | SessionStart | Creates `features/<branch>.md` on a new feature branch and asks for the requirement |
| `enforce-review-implementer.js` | UserPromptSubmit | Sends review-fix prompts through the implementer skill |
| `orchestrator-mode.js` | UserPromptSubmit, PreToolUse (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`), PostToolUse (`Read`, `Bash`, `Skill`, `Agent`) | Orchestrator mode: turns on from a handoff, denies main-session code edits, nudges after inline Bash |
| `rule-reminder.js` | UserPromptSubmit | Adds a three-point end-of-turn check: no option question outside a gate, open the code behind every claim, a negative result is not a stop. Step `rule-reminder` (area `conduct`) |
| `rule-stop-hook.js` | Stop | Blocks a turn that ends in an option question to the owner outside the gates (commit, push, secrets, delete or overwrite, spend). Step `rule-stop-hook` (area `conduct`). Each block is logged to `sdlc-rule-stop.log` in the config dir |
| `session-start-instructions.js` | SessionStart | Adds the session instructions. Sets `promptCacheTtl` and `model` in settings.json (see [Model steering](#model-steering)) |
| `agent-tier-gate.js` | PreToolUse (`Agent`) | An Opus dispatch needs a `TIER` reason. Built-in agents with no model go to Sonnet |
| `read-trim.js` | PostToolUse (`Read`) | Trims whole-file Reads over 12,000 chars inside sub-agents |
| `agent-ledger.js` | PostToolUse (`Agent`, `SendMessage`, `TaskStop`), SubagentStop | Records the session's background agents for [Auto-handoff](#auto-handoff). Feedback only: no output, never blocks |
| `review-guard.js` | PreToolUse (`Agent`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`), PostToolUse (`Agent`, `TaskStop`), PostToolUseFailure (`Agent`), SubagentStart, SubagentStop | Denies edits in the tree a `code-reviewer` is reading, until it stops, its Agent call fails or is interrupted, or 20 minutes pass. Ignored files, `features/*.md`, `run/tracker.md`, `run/reports/*.md` and handoff `.md` files in `tmp/` stay writable. A speed guard: it does not see Bash writes or other sessions. A dispatch with no reviewer start (denied by another hook) locks the tree for 2 minutes, or until a reviewer started after it stops. Reviewers running together in the foreground hold each other's trees until all stop. Step `review-guard` |
| `pre-commit-feature.js` | PreToolUse | Blocks source commits on trunk. On a branch, blocks them until the feature file has a real requirement |
| `pre-commit-review.js` | PreToolUse | Blocks unless `.git/.claude-last-review` is fresh and both hashes match |
| `pending-review-gate.js` | PreToolUse | Dormant. Nothing writes its marker today |
| `enforce-co-author.js` | PreToolUse | Attribution trailer |
| `pre-commit-hygiene.js` | PreToolUse | ruff + targeted pytest in opted-in repos |
| `post-edit-complexity.js` | PostToolUse (`Edit`, `Write`, `MultiEdit`) | In opted-in repos, reports over-limit functions on the lines an edit touched. Feedback only. See [post-edit-complexity](#post-edit-complexity) |
| `post-edit-tdd-note.js` | PostToolUse (`Edit`, `Write`, `MultiEdit`) | Says at edit time that an implementation file was saved with no test change in the tree, and how to pass the TDD gate. Feedback only. Step `tdd-edit-note`. See [The edit-time note](#the-edit-time-note) |
| `pre-pr-verify.js` | PreToolUse | On `gh pr create` in a repo listed in `verify-repos.json`: gives a notice (advisory, the default) or a block (enforce) when the verification is missing or stale |
| `pre-pr-branch-review.js` | PreToolUse | On `gh pr create` in a repo listed in `branch-review-repos.json`: gives a notice (advisory, the default) or a block (enforce) when the branch review is missing, stale, empty or unreadable. It does the same when the base is unresolved (`no-base`) or HEAD is detached (`detached`) |
| `post-commit-notify.js`, `claude-attribution-note.js`, `post-commit-feature.js` | PostToolUse | Notification, attribution note, sha-stamped feature history |

`stop-review-trigger.js`, `post-commit-review.js` and `protect-user-dir.js` are not wired. They live in `src/unwired/` with their tests. So `src/hooks/` holds only wired hooks (a layout test checks this).

### `post-edit-complexity`

This hook runs PostToolUse on `Edit|Write|MultiEdit`, with a timeout of 10 s. It acts after a `.py` file is saved in a repo listed in `~/.claude/hygiene-repos.json`. For each function on the touched lines whose cognitive complexity is over the limit, it prints a note to the model: `<name>: complexity <score>, limit <n>`. The limit is the repo's `maxComplexity` key, default 15. `Write` touches the whole file. `Edit` touches the lines where `new_string` sits in the saved file. `MultiEdit` touches the lines of each of its edits that it can place. Functions off those lines are not reported. Step id `post-edit-complexity` (area `standalone`; see [Turning steps off](#turning-steps-off)). It is feedback only. It never blocks and always exits 0.

C901 alone is not enough. On PR 47, McCabe and the Sonar cognitive score disagreed on four functions that Sonar flagged under S3776:

| McCabe | Sonar cognitive |
|---|---|
| 17 | 31 |
| 12 | 22 |
| 8 | 16 |
| 9 | 16 |

C901 at 15 catches 1 of the 4. The hook scores with its own scorer (`src/hooks/lib/complexity-ast.py`). It uses C901 only when that scorer fails.

The same hook reports the S5778 hit on touched lines. That is a `with pytest.raises(...)` whose body holds more than one call, in a file named `test_*.py` or `*_test.py`. The counting rules are in the helper's docstring. Edit them there:
- A chained call counts each call in the chain.
- A call with a nested call as an argument counts both.
- One call with arguments prepared beforehand is not reported.
- Only `pytest.raises(...)` and bare `raises(...)` open the check.
- Files that are not test files are not checked.

With `ruff` on PATH, the hook also runs `ruff check --select PT018,PT011` and reports hits on touched lines. It never calls `uvx`, because `uvx` can fetch from the network. Without `ruff` it prints one `ruff not found` line per session and goes on. The scorer and S5778 still run. The PT018, PT011 and C901 parts are skipped. Time limits: the scorer helper gets 5 s. The whole hook works to a 9 s budget. Ruff gets what is left of it (at least 1 s), under the 10 s hook timeout. When the scorer fails, the same ruff call also runs C901 at the repo's limit.

The commit-time check is the `ruff-sonar-class` hygiene check (see [`~/.claude/hygiene-repos.json`](#claudehygiene-reposjson)), not this hook.

At session start, in a repo listed in `hygiene-repos.json`, `session-start-instructions.js` adds a four-line "Code shape" note. It says four things:
- Every function stays at most 15 complexity.
- Split by named intent.
- At a score of 12 or more, extract a helper before adding a branch.
- The hook above reports over-limit functions after each save.

It prints only when the step `code-shape-guidance` is on. The numbers 15 and 12 are fixed in the text. They do not follow `maxComplexity`. The `session-instructions` step does not switch it.

Known gaps:
- An ambiguous edit makes the hook silent. That means a `new_string` that occurs more than once in the saved file, or an Edit with `replace_all`. For a `MultiEdit`, each ambiguous entry is skipped. A missed report is accepted. A false one is not.
- Lone-CR line endings are not handled.
- Not confirmed: the `additionalContext` output shape against the Claude Code docs.

### What counts as code

Four lists in `src/hooks/lib/source-files.js` decide how far the gates reach. They are not the same list.

`SOURCE_EXTENSIONS` is what the gates *look at*. `.sh` and `.ps1` are in it. They
were not, in any of the four copies. The result was specific: a diff touching only `install.sh` and
`uninstall.sh` yielded zero code files. Those two scripts delete paths under `~/.claude` and rewrite
your global `CLAUDE.md` and `settings.json`. The diff was
approved via `staged-no-code` with no review requested.

`CLASSIFIER_LANGUAGES` is what `lib/diff-classifier.js` can actually *read*. Adding shell to the first list without this second one made things worse. The classifier recognises Python/JS-family keywords, assignments and
calls. A shell command is a bare word list. So `rm -rf "$HOME/.claude"`,
`curl … | sh` and `chmod 777 /etc/passwd` all score zero semantic lines. The
silent approval moved from `staged-no-code` to the `trivial-diff` fast
path. That path writes a `PASS` marker, which credits a review that never ran. Now any staged
file outside `CLASSIFIER_LANGUAGES` skips both fast paths and gets
a real review.

`COVERAGE_LANGUAGES` does the same job for the coverage gate. Without it, a
shell-only commit made `coverage.xml` look stale. The hygiene cov
check runs only on staged Python, so nothing ever refreshed the file. The hook
waited out `COV_WAIT_TIMEOUT_MS` (two minutes by default). Then it blocked with
advice no one could act on.

`EXCLUDE_PATTERNS` is never reviewed, whatever the extension. The full list is
`.claude/`, `.vscode/`, `.idea/`, `node_modules/`, `__pycache__/`, `vendor/`,
`third_party/`, `.venv/` and `venv/`. Exclusions win over the extension, and that is
load-bearing. The pre-plugin installer copied hooks into `.claude/`, and
gating those would have made every install a reviewable change. `dist/` and `build/` are
left out on purpose. They were in the list briefly and un-gated
`build/scripts/release.sh`. Plenty of projects keep hand-written source in
both. An exclusion list is the one place where a wrong entry quietly
weakens the gate.

All four lists live in `src/hooks/lib/source-files.js` and nowhere else. They used
to be copied into four hooks, and the copies drifted. `.sh` was added to the review
gate alone. So `lib/feature-file.js` still read a shell-only commit as docs-only. It
let `install.sh` onto `main` with no branch and no feature file.
`src/hooks/test-source-files.js` carries a drift guard. The guard fails if any hook grows
its own copy again. `src/hooks/test-fast-path-languages.js` runs the real hook
against throwaway repositories. It asserts that a shell diff is neither approved nor
marked.


### The TDD mandate

The mandate is on by default, in every repository. `pre-commit-review.js` reads the session
transcript to see which file you edited first. It blocks two shapes: `code_first`
(implementation edited before its test) and `no_tests` (implementation staged with
no test in the diff). Sometimes the order cannot be determined: there is no transcript, or files were
staged in an earlier session. Then the order check is skipped, but a test must still be
present, because the index alone decides that. An unverifiable order is not
an excuse for a missing test.

A change can also go in as two commits, test first. An implementation commit with
no test passes when the commit immediately before it is test-only and adds test code. That commit is HEAD, or HEAD~1 for `--amend`. Until 2026-10-12 the docs promised this, and the gate
blocked the second commit as `no_tests` every time. Committing the test first is
also the way through a `code_first` block.

You can declare a refactor that tests already cover. Put
`Refactor: <reason>; covered by <test path>[::name], ...` in the message's last
paragraph. Trailer paragraphs such as `Co-Authored-By:` may follow it. The line is
read from the last paragraph that is not a pure trailer block. That paragraph may
hold only `Key: value` lines. So a subject line and a `Refactor:` line with no blank
line between them are not a declaration. The key is case-sensitive. The reason may
hold a semicolon, because it runs to the last `; covered by `. A line with two
`covered by` keeps only the last list of refs. Each ref must be a test file in HEAD, unchanged in this commit. A
`::name` must appear in HEAD's copy. Otherwise the commit is blocked as `no_tests`
with the failing ref named. When the review step is on, a declared refactor always gets the full review, never
the fast path. The block message adds a "This commit declares a refactor" line.
The reviewer runs the refs. It fails the review on a failing ref or a
behaviour change. With the review step off, the refs are checked and nothing runs them. The hook reads these:
- `-m` text.
- A `-F file`. A relative path is read from the hook's directory, as git does.
- A heredoc on `-F -`.
- `--trailer` values.

 It does this through `src/hooks/lib/commit-message.js`, the reader `enforce-co-author.js` shares. It does not read `-m "$(cat <<EOF ...)"`. That message is unknown until the shell runs, so the hook sees no declaration. Sometimes the hook cannot read a message (a `-F` file that is missing, say). If no `Refactor:` line was seen first, nothing changes and the commit stays `no_tests`. If a `Refactor:` line was seen first, the block names the read problem. A `-m` value that holds a `$` or a backtick counts as unknown, such as `-m "costs $5"`.
Turn it off with `"declared_refactor": false` in `~/.claude/tdd-mandate.json`.

A path convention decides what counts as a test. It is listed in
`src/hooks/lib/tdd-order.js`. These paths count:
- a `test/`, `tests/`, `spec/` or `__tests__/`
directory.
- a `test-` or `test_` prefix.
- a `_test.` or `.test.` or `.spec.` infix.
- `_spec.rb`.
- a `*Test.java`-style suffix **inside** a test directory.
- A .NET `Tests/`, `<Name>.Tests/` or `<Name>.Specs/` folder (any case, plural only).


That last restriction matters. A bare `*Spec.java` rule swept in
whole public APIs (JavaPoet's `TypeSpec`, KotlinPoet's `FileSpec`). Calling
production code a test is the fail-open direction.

A `features/` directory is Cucumber's, and its step definitions count as tests.
This project's own feature records may live there too. They are `.md`, so they are not code. They are exempt, not mistaken for tests.

The gate was written long before it ran. The opt-in was an allowlist at
`~/.claude/tdd-order-repos.json` that nobody had created. `loadTddOrderRepos`
returned `[]` on any read failure, so the gate was dormant everywhere. Switching it
on first meant fixing what it counted as a test. The recogniser matched
`test_foo.py` but not `test-foo.js`. So all 17 of this project's own test files
counted as implementation, and every commit here would have been blocked as
`no_tests`.

Exempt automatically: `.md`, `.json`, `.toml`, `.yaml`, `.yml`, `.lock`, dotfiles,
extensionless files. There is no exempt-directory list. `tmp/` and `.planning/`
had one and lost it, so code committed there needs a test like any other. A
docs-only commit is never gated. Any path that is not in `SOURCE_EXTENSIONS` is exempt. The rest is
implementation or test, shell included.

To exempt a repository, run `touch .claude/tdd-mandate.disabled`, or add its path to
`exempt_repos` in `~/.claude/tdd-mandate.json`. To exempt a path rather than a whole
repository, use `exempt_paths` in the same file. A trailing slash makes it a
directory prefix. There is no hardcoded directory list. There was one, and a
project-specific `features/` prefix in a shared library silently un-gated
every Cucumber suite, because that is where step definitions live. A config file that will not parse
does **not** disable the mandate. A typo must not silently switch off gating
everywhere.

The test convention is a path rule in `src/hooks/lib/tdd-order.js`. The
capitalised `*Test.java` / `*Spec.kt` suffix counts only **inside** a test
directory. That includes a .NET `Tests/`, `<Name>.Tests/` or `<Name>.Specs/` folder
in any case (`CCF.TESTS/`), plural only. A bare rule swept in whole public APIs: JavaPoet's `TypeSpec`,
KotlinPoet's `FileSpec`, `tensor_spec.py`. Calling production code a test is
the fail-open direction. It moves the file out of the implementation set
*and* into the test set, so a commit with no test stops being `no_tests`.

### The edit-time note

The TDD gate reads edit order from the session transcript. Once an implementation
file is edited before its test, a commit that holds both is `code_first`, and
nothing later in the session changes that. Told at the commit, Claude has built
the change and must split it.

`post-edit-tdd-note.js` says it at the edit. It runs PostToolUse on
`Edit|Write|MultiEdit`, with a timeout of 5 s. It prints one note when all of
these hold:

- The saved file is implementation: code, not a test, not an exempt path.
- No test file has an uncommitted change (`git status`, untracked files included).
  A test that is only deleted does not count.
- The `tdd-mandate` and `tdd-edit-note` steps are both on.
- It has not printed yet in this session at this HEAD.

The note names the file and gives both ways through: commit the test on its own
first, or declare a refactor. The marker is `.git/.claude-tdd-edit-note` (session
id and HEAD sha), so the note can print again after each commit. It is feedback
only. It never blocks and always exits 0. When `git status` cannot be read it
prints nothing.

Known gaps:
- It can print when the gate would pass. That happens when the test for this
  change was first edited earlier in the session and committed since.
- It does not print when an unrelated test already has an uncommitted change.
- Not measured: how many `tdd-order` blocks it prevents. Compare the count in
  `/sdlc:review-timing` before and after.

### Staging and committing are two commands

`lib/commit-command.js` classifies the Bash command before any index-based
gate runs. It blocks outright any command whose committed contents cannot be
known from the index at hook time. These shapes are blocked:
- a staging step chained onto the commit.
- `-a`/`-i`/`--patch`.
- a pathspec on the commit.
- a branch switch or reset in the same command.
- `-C otherdir`.
- a `cd` out of the repo.
- a commit wrapped in `bash -c`, `eval`, `$( )` or a heredoc.
- a program name or git subcommand computed at run time (`$VAR`, `$(...)`), in a
  command that mentions git. Write it out literally.

It fails closed by design.

Known boundary: the classifier cannot see inside a script or build target
(`bash deploy.sh`, `make commit`), so those are not gated. Type the commit
in its own Bash command.

Every git read fails closed (`lib/git-read.js`). A `git diff --cached` that
errors returns null, never an empty list. So a read failure blocks with
"could not be read" and does not pass as "nothing staged". No lock or
marker is written on such a block, so the retry re-reads the index.

Every PreToolUse block goes out through `lib/hook-output.js` as a
`permissionDecision: deny`. Claude sees `permissionDecisionReason` and nothing
else. `systemMessage` goes to the user. The legacy `reason` is dropped once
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

Its two hashes must match the index and `coverage.xml` *now*. A marker never hides
a TDD verdict that depends on the commit message. With the TDD mandate on, the
marker (and a replayed review-in-flight note) stands only when the TDD gate for the
current command says continue. A message that carries a `Refactor:` line is never
answered from the 30-second prior-block marker. The checks run again. Claude writes
the marker on `TDD_GATE: PASS`. It first runs `review-snapshot-cli.js`: the
`staged` hash it prints must equal the report's `REVIEWED_STAGED` line. If they
differ, the report has no such line, or the command fails, Claude writes no
marker and reruns the review. When they are equal, it runs the `printf` from the
block message verbatim. That command recomputes both hashes at write time. The
hook does not check the compare itself. Then Claude
stops. A completed review does not grant permission to commit.

The lock, `.git/.claude-review-in-progress`, means "a review was requested
for this diff and has not passed". It never approves. Delete it to force a
fresh review. Only the review-required block writes it. The TDD,
coverage-stale and gap-patch blocks ask for a code or coverage change, not
a review. So their retries go back through the gate that blocked them. On
the hygiene path, a retry waits for fresh coverage again, up to
`COV_WAIT_TIMEOUT_MS` (two minutes by default).

---

## Model steering

Prompt-cache TTL. Claude Code gives the main conversation a 1-hour prompt cache on a claude.ai subscription. It gives 5 minutes on an API key, a custom `ANTHROPIC_BASE_URL` gateway, Bedrock, Vertex or Foundry. On 5 minutes, every wait over 5 minutes (a sub-agent, a review, the owner) re-caches the whole context. A plugin cannot set the TTL through plugin settings. So `session-start-instructions.js` writes `"promptCacheTtl": "1h"` into the user settings file (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`). It does this at session start, when it finds a per-token backend on the 5-minute default. It keeps every other key. It first copies the old file to `settings.json.backup.<UTC timestamp>-pre-sdlc-cache-ttl`, and it tells the owner. The setting takes effect from the next session. The session that wrote it stays on 5 minutes. To opt out, run `touch ~/.claude/sdlc-cache-ttl.disabled` (in the config directory). The hook then only warns. If settings.json is not a JSON object or cannot be written, the hook warns. The manual fix is `export CLAUDE_CODE_PROMPT_CACHE_TTL=1h` in the shell profile that launches claude. The hook does nothing if you have already chosen a TTL. That means `CLAUDE_CODE_PROMPT_CACHE_TTL` set to `1h` or `5m` (in your shell or an `env` block), a `promptCacheTtl` setting, `ENABLE_PROMPT_CACHING_1H` or `FORCE_PROMPT_CACHING_5M`. Sub-agents stay on 5 minutes on purpose. A 1h cache write costs more, and sub-agents mostly run without pauses, so a longer cache rarely helps them. `/sdlc:fit` prices the 1h cache for the main session only, and only on a per-token backend.

Main-session model. `mainModel` (`haiku`, `sonnet` or `opus`) in `~/.claude/sdlc-review.json` keeps the main-session model when settings.json is reset on container start. It is opt-in. `defaults/sdlc-review.json` ships no `mainModel`, so installing the plugin never changes the `model` in settings.json. Run `/sdlc:main-model sonnet` (or `haiku`, `opus`) to turn it on. If the shipped file ever carries a `mainModel`, it applies whenever the user file has no `mainModel` key (or there is no user file). It overwrites an existing `model`. A plugin cannot set `model` through its own `settings.json` (Claude Code honours only `agent` and `subagentStatusLine` there), so the hook does it. `/sdlc:main-model off` stores `"mainModel": "off"` as an explicit opt-out. A malformed user file gets no default. At session start `session-start-instructions.js` writes the value into `model` in `<config dir>/settings.json` when they differ. It uses the same safe single-key writer and a `settings.json.backup.<UTC timestamp>-pre-sdlc-model` copy, and it tells the owner. The value applies from the next session. The hook reads it from the user file only (a repo file's `mainModel` is ignored with a warning, since settings.json is global). An invalid value does nothing. If `ANTHROPIC_MODEL` is set, it overrides settings, so the hook warns that `mainModel` has no effect. `/sdlc:main-model [haiku|sonnet|opus|off]` shows the effective model and whether it comes from the user file, the shipped default or an opt-out. It also changes the model. `/model` changes only the current session.

- **Goal.** The main session runs on Sonnet (`mainModel`). Volume work (building, reviewing, investigating) runs on Sonnet. Opus is used only where it is stated on purpose:
  - Writing new plans. Switch with `/model`. Editing an existing plan runs on Sonnet.
  - Plan source review.
  - Round-2 code review.
- **Keep the main context short.** Every call re-reads the whole conversation. A call at 300K tokens costs far more than one at 100K, and a long session pays that on every turn. When the context reaches about a fifth of the window, run `/sdlc:handoff`, then `/clear`, then resume from the handoff file. Several short sessions cost less than one long one. Orchestrator mode also helps. It keeps the work in sub-agents, so the main context grows slowly. `/sdlc:fit` shows how much of your cost is in calls over 300K.
- **`sdlc-review.json`** sets the models. Layers, weakest first: built-in defaults, `~/.claude/sdlc-review.json`, `<repo>/.claude/sdlc-review.json`, path rules, then a one-off `--model` on `/sdlc:code-review-pre-commit`. A rule is `{ "paths": [...], "round1": "<model>", "round2": "<model>" }`. Rules from both files apply, and the strongest matching model wins (opus, then sonnet, then haiku). Copy `.claude/sdlc-review.json.example`. Every key is optional.
- **Keys.** `round1` (default sonnet) and `round2` (default opus) are the models for the first review and for reruns. Round 1 always runs `code-reviewer`. Later rounds run `code-reviewer-deep`. Only the model is configurable. `maxRounds` (default 3) is enforced by the gate, which refuses a marker for a higher round. Show or set it in the user file with `/sdlc:max-rounds [n]` (CLI: `review-config-cli.js max-rounds show | set <n>`). `set` warns when the repo file sets its own `maxRounds`, which wins there. `planReview.source` (opus), `planReview.consistency` (sonnet) and `planReview.cap` (3) steer the `plan-spec` review rounds. `orchestrator.bashNudge` (8) is the nudge threshold below. `sonar.url`, `sonar.projectKey` and `sonar.tokenEnv` (default `SONAR_TOKEN`) steer `/sdlc:sonar-triage`. An empty url and project key fall back to `sonar.host.url` and `sonar.projectKey` in `<repo>/sonar-project.properties`. The token is read from the named environment variable (with the default name, `SONAR_API_KEY` is tried next), else from the one line `NAME=value` of `<repo>/.env` (optional `export `, optional quotes), else from the token stored by `set-token` in `~/.claude/sonar-token`. No other key is read. A `.env` that git tracks is refused with exit 2. Example for a repo that keeps the token in a git-ignored `.env`: `"sonar": { "url": "https://sonarqube.us", "projectKey": "<key>", "tokenEnv": "SONAR_API_KEY" }`, with the `tokenEnv` part in the user file. `node tools/sonar-triage.js mark <issue> --as falsepositive|accept [--comment "<text>"] --yes` posts `api/issues/add_comment` first, with a comment, and then `api/issues/do_transition`. Re-running a `mark --comment` that already fully worked posts the comment again and then exits 1, because Sonar rejects a second transition. So after an exit 1 on a re-run, check the issue in Sonar first. Without `--yes` it prints what it would send, exits 2 and sends nothing. Auth is a bearer token (SonarQube or SonarCloud recent enough for it). `sonar.tokenEnv` is read from the user file only (a repo value is ignored with a warning). A cloned repo must not choose which secret is sent to its URL. The gate message names the reviewer and model it expects.
- **Globs.** `**/*.md` does not match a root-level file such as `README.md`. List `*.md` too, as the example does.
- **A bad file never blocks**. Invalid JSON or an invalid value is ignored with a one-line warning, and the next layer applies.
- **`agent-tier-gate.js`** (PreToolUse on `Agent`). An Opus or Fable dispatch needs a `TIER: opus: <category>` line, or it is denied. The category is plan writing, plan source review, fail triage, or user asked (the last raises a confirm prompt). Plan writing is for new plans only. These runs go on Sonnet: folding findings into an existing plan, revising it, or adding to it. The gate checks the description and the first sentence of the prompt for edit wording. Any other reason is denied, and the dispatch goes on Sonnet. A `general-purpose`, `Explore`, `Plan`, `implementer` or `sdlc:implementer` dispatch with no model (or `inherit`) is rewritten to Sonnet. The same types get a short context-budget block appended to the prompt (`lib/context-budget.js`, once, in the same `updatedInput`). Other `sdlc:*` agents, `fork` and custom agents are untouched. A Fable dispatch also passes the Fable access check (next bullet).

- **Fable access** (`lib/fable-access.js`, called by `agent-tier-gate.js`). Checked: an `Agent` dispatch with an explicit Fable model, any `subagent_type`, while the `agent-tier-gate` step is on. Signal: the newest decisive record in the last 1 MB of the session transcript. A Fable reply or `inference_geo` of `"global"` means reachable. A failed Agent task-notification that quotes the 403, or `inference_geo` of `""`, means unreachable. Anything else is unknown. Evidence: `"global"` as reachable on the direct backend is CONFIRMED by two probe runs. `""` as the gateway is INFERRED, because no probe run went through the gateway. It is not proof (`docs/plans/fable-access-check/probe-findings.md`). Modes: `fableAccess` in `~/.claude/sdlc-review.json`, user file only: `auto` (default), `on` (skip the check), `off` (deny every Fable dispatch). A repo-file value is ignored with a warning. Cache: one verdict per session in `os.tmpdir()` under `sdlc-fable-access` (override with `SDLC_FABLE_ACCESS_DIR`), kept 10 minutes. `unknown` is never cached. Fails closed: an undecided or erroring check denies. The first Fable dispatch of a session can read unknown and is denied until an assistant record exists. Set `fableAccess` to `"on"` to skip the check. Fallback: the deny reason says to re-dispatch with `model: "opus"` and a `TIER: opus: <category>` line if the prompt has none. Not covered:
  - The main session's own model.
  - A Fable model set only in agent frontmatter.
  - Any handoff between sessions.
- **`read-trim.js`** (PostToolUse on `Read`). Inside a sub-agent, a whole-file text read over 12,000 chars is cut to whole lines, plus a note saying how to read the rest. Ranged reads (`offset` or `limit`), the main session and non-text results are untouched.
- **Orchestrator mode** (`orchestrator-mode.js`). It turns on in two cases. One: the main session reads a handoff or tracker file (a `.md` named `*handoff*`, or with `tracker` in its path). Two: it runs `plan-spec run`. While on, it denies Edit, Write, MultiEdit and NotebookEdit in the main session on code: the extensions in `lib/source-files.js` (`SOURCE_EXTENSIONS`) plus `.ipynb`. Every other file stays writable: docs, config, data, handoffs, trackers, reports, briefs, plans, feature records, memory and temp files. Code under `/tmp` and the handoff, tracker, report and brief paths stays writable too. After `bashNudge` inline Bash commands with no Agent dispatch in between, it adds a nudge to hand the work to a sub-agent. Commands such as `git add`, `git status`, `gh` and `printf` do not count. Sub-agents are never affected. `/sdlc:orchestrate on|off|status` is the owner's switch. After `off`, triggers do not turn it back on in that session.
- **`/sdlc:handoff [slug]`**. It writes `tmp/HANDOFF-<slug>-<timestamp>.md` in a fixed form (next action, state, in flight, decisions, verified facts). It prints the line to paste into a fresh session. Reading that file turns orchestrator mode on there.
- **`/sdlc:model-spend [--days N | --since ISO] [--until ISO] [--split ISO] [--json]`** reads `~/.claude/projects` transcripts. It reports:
  - The Opus and Sonnet share of cost.
  - Main-session work versus orchestration.
  - Opus sub-agents without a `TIER` line.
  - Sessions that reached review round 3.
  - (Section 9) orchestration signals per 10 implementer dispatches.
  - (Section 10) the PARTIAL rate by dispatch size: prompt bytes, tool calls, files edited, test files named.

  `--since` replaces `--days`. `--until` drops later messages in every section. `--split` splits section 9 into before and after groups. The figures are list-price estimates from local files only.
- **`/sdlc:fit [--days N] [--json]`** reads the same transcripts. For each week it prints how much main-session cost is in long-context calls, how often you reset, the model mix and the cache rebuild cost. It then prices four levers and a combined total:
  - `context-reset`: calls over 300K repriced at your under-100K cost per call. Exact arithmetic.
  - `sonnet-main`: 30 to 45 percent off the Opus and Fable work on the main session. An estimate.
  - `cache-1h-main`: about 70 percent of the main-session cache rebuild cost on a per-token backend. An estimate. Not applicable on a claude.ai login.
  - `cap-runaway-subagents`: the cost past call 40 of sub-agent runs over 100 calls. An upper bound, because a fresh agent redoes some of that work.

  Percentages are of total cost: main session plus sub-agents. The combined total applies the levers one after another, so overlapping savings are not counted twice. There is no sub-agent cache lever; see the cache note above. If you already use a lever, its saving is already in your history, so compare the default window with `--days 7`. All figures are what the levers would have saved on your own history at list prices. They are not forecasts. On a claude.ai subscription, read the shares, not the dollars. The tool only reads, and prints numbers and fixed labels only.

## Auto-handoff

When a session's context passes a threshold, the plugin writes a handoff, runs
`/clear` and resumes from the file. Background agents keep running. It is a
Claude Code hooks module (a "mod"), `hooks/auto-handoff.ts`.

### What it does

1. After each main turn the mod compares context use with `contextThreshold`.
2. At or over it, the mod waits for a quiet moment. It waits while the last turn
   was aborted or failed, the answer ends in a question mark, a dialog or
   permission prompt is up, the prompt box holds text, or a turn is running. A
   Claude Code build without `session.info` (2.1.318) cannot report a dialog or
   permission prompt; the other checks still apply.
3. It runs `/sdlc:handoff auto <session id>`. The handoff has one In flight entry
   per background agent.
4. It checks the file. With no valid handoff it shows a notice and does not
   clear. If a new turn starts after the handoff, it does not clear either.
5. It runs `/clear`, moves the agent list to the new session and submits
   `read <path>`. Reading the file turns orchestrator mode on.

It fires at most once per session. The handoff can raise permission prompts (in
manual permission mode it asked for one Bash command and the file write). The
mod waits until you answer.

Tested live once: handoff, clear and resume with one running background agent,
on Haiku with a `75k` threshold. Not tested: the `20%` default at 200k on a 1M model, a
second cycle in one session, and the logging in a live session.

### Enable it

Install or update the plugin, restart Claude Code and accept the workspace trust
prompt. The mod does not load until the workspace is trusted. A plugin update
also needs a restart. Tested for a fresh trust of an installed plugin. Not
tested: a workspace you trusted before the update, or another machine or
account.

### The threshold

`contextThreshold` in `sdlc-review.json` takes:

- a percent of the model window, `1%` to `99%`;
- a token count of at least 10000: `200000`, `200k` or `1.5m`;
- `off`.

The default is `20%`. A repo file wins over the user file. Show or set it with
`/sdlc:context-threshold [value]`. The command writes the user file.

The mod stays off for a session, with one notice, when its starting context
figure is at or over 75% of the threshold. The starting figure is the lowest one
seen up to the end of the first answered turn, because a figure from before a `/clear`
can arrive first. In the live test, sessions started at about
55k and resumed at about 57k. Other setups differ. So on a 200k-window model the
default `20%` (40k) does nothing in that setup. Set a higher one, for example
`/sdlc:context-threshold 100k`.

**Auto-compact.** The plugin does not change auto-compact. With auto-compact on,
the measured percent is still tokens over the model window, while compaction
fires at the smaller compaction window. A threshold below the compaction point
fires first, as with auto-compact off. A threshold at or above it should never
fire (inferred, not tested): compaction shrinks the context first. Nothing blocks or warns about such a
value. No real compaction was triggered in testing.

### Running agents and a half-typed draft

- **Agents.** Two background agents survived a `/clear`, and their reports
  arrived in the new session. The new session could message one and stop the
  other by id. That was two runs, each with two short Haiku agents: one for
  survival and reports, one for message and stop. Not tested:
  foreground agents, teammates, long runs or two clears in a row.
- **Background commands.** The mod does not wait for them or track them, and the
  list carried across a clear holds agents only. The `auto` handoff does not wait
  either: it is told to record each under In flight, with where its output goes.
  Not tested: whether a main-session background command survives `/clear`, or
  whether its completion reaches the new session.
- **Draft.** The mod does not act while the prompt box holds text. Text typed
  into the box stays there through a clear and is not sent. Not tested: a draft
  with a paste or an image, or an open slash-command menu.

Known gaps:

- An agent that ends its turn while its own background command runs reports a
  stop and drops off the list (probed on 2.1.358). The stop event does not say
  which agent owns a background command, so the ledger cannot tell. The agent
  prompts that run a full suite tell the agent to wait for it.
- Killed agents, and finished agents that were never messaged, are not carried
  across a clear. A messaged agent that then reported a stop is carried, flagged
  as may have finished.

### The log

`~/.claude/sdlc.log` (`SDLC_LOG_PATH` overrides) says why a handoff did or did
not fire. It holds ids, fixed reasons, counts and error messages, never prompt
or handoff text. `/sdlc:log [session id]` shows the last 50 lines. A clear
starts a new session id, so one id shows one side of a clear. Lines can be
slightly out of order.

### Turn it off

- `/sdlc:context_automation false` stops the handoff and `/clear`. `true`, the
  default, turns them back on. A repo whose own `.claude/sdlc-review.json` sets
  `contextAutomation` keeps its own value.
- `/sdlc:steps off auto-handoff` switches the whole step off. Add `repo` for one
  repo.
- `/sdlc:context-threshold off` stops it firing. It does not apply in a repo
  whose own `.claude/sdlc-review.json` sets `contextThreshold`.

## Configuration

### `~/.claude/sdlc-review.json`
Model steering keys: `round1`, `round2`, `maxRounds`, `planReview`, `branchReview` (`model`, `maxRounds`, `maxChangedLines`, `maxPassLines`, `maxPassFiles`, `excludePaths`), `orchestrator.bashNudge`, `verify.ignorePaths`, path `rules`, `mainModel`, `fableAccess`, `sonar` (`url`, `projectKey`, `tokenEnv`; see [`sonar-triage`](#sonar-triage)), `contextThreshold` and `contextAutomation` (see [Auto-handoff](#auto-handoff)), `steps` (which workflow steps are on; see [Turning steps off](#turning-steps-off)), `deferTestsOnlyReview` and `followupFixes` (both below). A repo file `<repo>/.claude/sdlc-review.json` layers over it. Four keys are read from the user file only: `mainModel`, `fableAccess`, `deferTestsOnlyReview` and `sonar.tokenEnv`. Template: `.claude/sdlc-review.json.example`. Details under [Model steering](#model-steering).

`followupFixes` tunes `/sdlc:followup-fixes`. Set a key with
`/sdlc:followup-fixes set <key> <value>`. In a repo, the repo file wins over the user file.

| Key | Default | Meaning |
|---|---|---|
| `windowDays` | 14 | A fix counts when it lands within this many days of the change. |
| `lookbackDays` | 90 | How far back the tool reads history. |
| `minSharedFiles` | 1 | A change is linked to a fix when it is the last commit to touch at least this many of the fix's files. |
| `hotFilePercent` | 30 | A file in more than this share of commits (1 to 100) is ignored when linking, so version files and lockfiles do not link everything. |
| `fixPattern` | `\b(fix\|fixes\|hotfix\|bugfix\|revert)\b` | Case-insensitive regex. It is matched on commit subjects to find fix commits. |
| `fixExcludePattern` | `sonar\|gitar\|review\|\bruff\b\|\blint\b\|fix round\|\bpr ?#?\d+\b` | Regex on subjects. A fix that matches is a gate fix. An empty value excludes nothing. |

`deferTestsOnlyReview` (default `true`) lets a tests-only commit pass the review gate with no review of its own.
A test-first change is two commits, the test and then the implementation, and each one used to get a full review.
Unless the key is `false`, `pre-commit-review.js` approves a commit when all of these hold:

- Its staged files hold at least one test file and no other source file. Docs and config files do not count.
  A rename counts as its old and new paths. A source file under the TDD `exempt_paths` still needs a review.
- The staged test diff adds test code.
- Every staged code file is in a language the trivial-diff classifier reads. A shell test is not.
- The TDD gate passed, and the command is not an `--amend`.

The gate logs it as `tests-only-deferred` and writes the marker. The review of the next commit then covers the tests:
when the commit before the staged one is tests-only, the review-required message names its sha and says to give the
reviewer `git show <sha>`. An `--amend` of a tests-only `HEAD` names `HEAD` too. The key is read from the user file
only. A repo file that sets it is ignored with a warning, because it moves a guard. To have tests-only commits reviewed, set it to `false` by hand in
`~/.claude/sdlc-review.json`. A value that is not `true` or `false`, or a user file that cannot be read or parsed,
also has them reviewed.

Known gaps:
- Only the commit directly before is named. Two tests-only commits in a row leave the first unread by the commit review.
- A tests-only commit followed by a commit that takes a fast path, or by no commit at all, is not read by a commit
  review. The branch review still reads the whole branch.
- Helper code in a test file passes with the tests. It is read at the next review, not before the commit.

Feature records and `.md` files never count as shared files. You can also pass `windowDays`, `lookbackDays` and
`hotFilePercent` to `tools/followup-fixes.js` as `--window-days`,
`--lookback-days` and `--hot-file-percent`.

### `~/.claude/hygiene-repos.json`
This file is the per-repo opt-in for the hygiene gate. It holds `setup` shell lines and a list of
`{ name, command }` checks. It is seeded from `.claude/hygiene-repos.json.example`,
which carries the canonical ruff-check → ruff-format → targeted pytest-cov →
diff-cover recipe. Copy that. Do not invent a variant. The pytest
check runs only the tests that match the staged modules
(`test_<basename>*.py`, found anywhere in the repo outside `.venv`,
`node_modules` and `archive`, plus any staged test file). With no match it runs the
`smoke` marker or warns. Then diff-cover is skipped, because no `coverage.xml`
was written. The full suite runs in `/sdlc:verify` and `/sdlc:commit-prep`.
`/sdlc:verify` skips it when `suite-stamp.js` shows it already passed on the same tree.
To have plan steps run only affected tests, with the full suite in the last step, set
`"affectedTestGates": true` in the repo's `.claude/sdlc-review.json`. Off by default.
Hygiene pytest cost 436 min/week on 19 Oct 2026. That was 22 min per commit in the
one large worktree, on the full suite.

The example also has an optional `ruff-sonar-class` check. It runs ruff with
`--no-fix` and reports only findings on staged lines. Old code in an edited file never blocks a
commit. A renamed file counts as new (`--no-renames` shows delete plus add). Its old findings show until you fix them or commit the rename alone. `tools/ruff-staged-lines.js` does the filtering; point the path at your
copy. The check maps ruff rules to Sonar findings:
- SIM117 to S9154 (nested `with`).
- C420 to S7519 (`dict.fromkeys`).
- C901 and PLR0911/PLR0912/PLR0915 approximate S3776 (the metrics differ).
- PT018 to S9073 (composite assert).
- PT011 (`pytest.raises` without `match`).

Limits: C901 is at 15. That is set by `--config 'lint.mccabe.max-complexity = 15'`, which is Sonar's limit. Ruff's default of 10 is stricter and would block commits Sonar
passes. PLR0911, PLR0912 and PLR0915 are at ruff's defaults (6 returns, 12 branches,
50 statements).

Put this check before the `--fix` check. Ruff reads the working tree, but the
ranges come from the index. A `--fix` that removes an unused import shifts rows and
drops a staged finding. A partially staged file is compared on working-tree rows. Linting the index blob is the exact fix; it is not done here. C901, PLR0911, PLR0912 and PLR0915
report on the `def` row. So a function made complex only by staged lines inside an
old `def` is not caught. The check is repo config, not core sdlc. It does not replace Sonar. Sonar's
own rules (S1940, S7517 ...) still run on the PR.

The example passes staged names to ruff through `tr` and `xargs -0`. A name
with a space or a quote reaches ruff whole. `STAGED_PY` holds one absolute path
per line, and `/sdlc:commit-prep` builds it in the same shape. The `pytest-cov`
check builds its test and package lists as NUL-separated bash arrays for the same
reason. That check needs bash 4.4 (for `mapfile -d`) and GNU `sort -z`.

The optional `maxComplexity` key (a number, default 15) sets the limit that
`post-edit-complexity` reports against for the repo. It does not change the
`ruff-sonar-class` check, which sets C901 at 15 on its own command line.

The optional `lockDrift` key warns when an installed package differs from `uv.lock`:
`"lockDrift": [{ "lock": "uv.lock", "venv": ".venv", "packages": ["qdspy"] }]`. Paths are
relative to the repo root. Only the listed packages are checked. The hook compares the
lock's version with the `*.dist-info` folder names in the venv (`lib/python*/site-packages`
or `Lib/site-packages`). No Python is run. It runs before the marker short-circuit, so a
cached PASS still warns. Drift never blocks. The commit goes through with this
``PRE_COMMIT_HYGIENE warning: qdspy: installed 0.2.57, uv.lock 0.2.68 (.venv). Run `uv sync`.``
message. An unreadable lock or venv gives one warning line. A failing check still blocks.

The recipe runs pytest with `-n auto --dist worksteal` when xdist imports. Otherwise it
warns and runs serially. Before a repo opts in, move any fixed-path fixture (`.db`,
`.sqlite`, `/tmp/<name>`) to a `tmp_path` fixture (function-scoped tests) or `tmp_path_factory` (shared fixtures only).

The hook runs `bash -c`, not a login shell. Conda must be sourced explicitly in `setup`.

A `ruff check --fix` or `ruff format` check that rewrites a staged file
leaves the rewrite unstaged. The coverage gate then skips its fast path and
names the file, because `coverage.xml` measured the rewrite rather than the
index. Stage the file and retry.

A Python repo that also uses the coverage gate needs a pytest-cov check
(any check whose name contains "cov" or whose command uses `--cov-*`). When the review hook finds `coverage.xml` older than a staged file, it does not run pytest-cov itself. It polls for the parallel hygiene hook to refresh
the file (120s default, `COV_WAIT_TIMEOUT_MS` to override). It blocks if no cov
check is configured or the wait times out.

### `~/.claude/verify-repos.json`
This file is the per-repo opt-in for `pre-pr-verify.js`, keyed by git toplevel:
`{ "version": 1, "repos": { "<toplevel>": { "mode": "advisory" } } }`.
It is seeded from `.claude/verify-repos.json.example`. A repo not listed is not
gated.

- `advisory` (the default, and what a missing `mode` means): `gh pr create`
  runs. When the verification is missing or stale, the user sees a notice.
  Claude does not see it. Claude learns the rule from the session
  instructions.
- `enforce`: the same states block `gh pr create` until `/sdlc:verify`
  passes. A config that cannot be read blocks too, because the mode cannot be
  known.

`/sdlc:verify` runs a preflight before it dispatches the verifier. The preflight stops on
a backticked path in a criterion that is neither in HEAD nor on disk. It also stops on a
dirty tree. It lists criteria that mention any of these: a deploy, upload, live, production,
staging, publish, `kubectl`, an `s3://` path, S3 buckets, a liveness or readiness
probe, probing a cluster, service or endpoint, or pods in a cluster. The owner can defer them. They move to a `## Deferred`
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
This file opts a repo in to `pre-pr-branch-review.js`. It is keyed by git toplevel:
`{ "version": 1, "repos": { "<toplevel>": { "mode": "advisory", "base": "origin/main" } } }`.
The `BRANCH_REVIEW_REPOS_CONFIG` environment variable overrides the path.
`/sdlc:branch-review on|off|status` edits the entry for the current repo.
A repo that is not listed is not gated.

- `mode`: `advisory` or `enforce`. `advisory` is the default, and a missing `mode` means `advisory`.
  In advisory mode, `gh pr create` runs. If the review is missing,
  stale, empty or unreadable, the user sees a notice. Claude does not see it;
  Claude learns the rule from the session instructions. In enforce mode, the same
  states block `gh pr create`, and the block names the fix.
- `base`: the ref the branch is compared with. A missing `base` means the ref
  `origin/HEAD` points at. If the base does not resolve to a commit, the state is `no-base`.
- Every mode fails closed on a config that cannot be read or parsed. It also fails closed on an
  invalid `mode` or `base` in the repo's own entry. The mode cannot be known,
  so the PR is blocked.

The marker is `.git/.claude-last-branch-review`. It has four lines: `PASS`,
the HEAD sha, a hash of the branch diff against the base, and a tag
(`code-reviewer-deep:round<n>`). The hook never runs the review and never
writes the marker. The block text carries a command that records it. A change
to the branch diff makes the marker stale. A change to `features/*.md` does
not, because the hash leaves those files out. Only `gh pr create` is gated.
`git push` is not gated. `gh pr merge` is not gated. A PR opened from the web is not gated.

### `~/.claude/review-policy.json`
This file tunes the fast path of `pre-commit-review.js`, per repo.
Its keys are `presentational_paths`, `trivial_line_threshold`, `diff_cover_threshold`,
`branch_cover_threshold` and `max_tests_per_commit`. Defaults apply where a repo or field is absent.

The review-required block message ends its file list with an advisory line:
`Tests added: <functions> functions, <rows> parametrised rows, <testLines>/<sourceLines> test/source lines (ceiling <max_tests_per_commit>).`
It counts the staged source diff the hook already read, through
`src/hooks/lib/added-tests.js`. The rows figure counts parametrise decorators.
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

When `mainModel` differs from the running model, the model segment adds
`→ <model> next session`.

The context segment is green below 20 percent used, amber from 20 to 29,
and red from 30.

```
/sdlc:statusline preview          # dry run, writes nothing (also the default)
/sdlc:statusline install          # install
/sdlc:statusline install force    # replace a statusLine that is already set
/sdlc:statusline remove           # remove it
```

The installer changes only the `statusLine` key in `settings.json`. Every other
key stays as it was. Your existing `statusLine` is kept unless you pass
`force`. Before any change, it writes a backup `settings.json.backup.<UTC>-pre-sdlc-statusline`
beside `settings.json`. It copies the scripts to the plugin
data directory, so the path survives plugin updates. That directory is
`CLAUDE_PLUGIN_DATA`. When that is unset, it is
`<config dir>/plugins/data/sdlc-sdlc-claude-skills`, where the config dir is
`CLAUDE_CONFIG_DIR` or `~/.claude`.
`remove` deletes the `statusLine` key and the `statusline` directory in the data
directory. The status line appears from the next session or refresh. It needs
Node. It uses `git` for the branch name when `git` is installed and shows
`no git` otherwise.

The installer exits 0 when done. It exits 2 when it refused and wrote nothing.
Examples are a `settings.json` that is not valid JSON, or a data directory path with
a quote, `$`, backtick or backslash. It exits 1 on an unexpected failure.

Two limits:

- The `day $X` figure is an estimate. It uses rates probed from the gateway, not
  published list prices. If yours differ, edit the rate table in `src/lib/day-cost.js`.
- A plugin cannot set `statusLine` on its own. Claude Code drops every plugin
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

Config-directory files live in `$CLAUDE_CONFIG_DIR`, else `~/.claude`. The exception is `hygiene-repos.json`. `post-edit-complexity.js`, `lib/complexity.js`, `pre-commit-hygiene.js` and `pre-commit-review.js` always read `~/.claude/hygiene-repos.json`, whatever `$CLAUDE_CONFIG_DIR` says. Each checks the `HYGIENE_REPOS_CONFIG` environment override first. Repo files live in `<repo>/.claude/`.

| Area | Guard | Steps | Alias (still works) |
|---|---|---|---|
| `orchestration` | no | `orchestrator-mode`, `enforce-review-implementer`, `agent-tier-gate`, `agent-default-model`, `context-budget`, `read-trim`, `auto-handoff` | `auto-handoff` has no alias; see [Auto-handoff](#auto-handoff). `orchestrator-mode`: `/sdlc:orchestrate off` for the current session. It turns on again when the session reads a handoff or tracker file or runs `plan-spec run`. The block is the permanent switch. Set model choices for the review rounds and plan review in `sdlc-review.json` (see [Model steering](#model-steering)). |
| `features` | no | `session-start-feature`, `pre-commit-feature`, `post-commit-feature` | Per repo: `touch .claude/feature-tracking.disabled`. One file switches off all three. |
| `tdd` | yes | `tdd-mandate` | Per repo: `touch .claude/tdd-mandate.disabled`, or add the repo to `exempt_repos` in `~/.claude/tdd-mandate.json`. Per path: `exempt_paths` in the same file. See [The TDD mandate](#the-tdd-mandate). |
| `review` | yes | `review-gate`, `pending-review-gate`, `plan-review`, `review-guard` | None. `pending-review-gate.js` is dormant. |
| `hygiene` | no | `pre-commit-hygiene` | Opt-in. Remove the repo from `~/.claude/hygiene-repos.json`. For one commit, use the emergency override above. |
| `verification` | no | `pre-pr-verify` | Opt-in. Remove the repo from `~/.claude/verify-repos.json`, or set its `mode` to `advisory` so it warns and never blocks. |
| `branch-review` | no | `pre-pr-branch-review` | Opt-in. Remove the repo from `~/.claude/branch-review-repos.json`, set its `mode` to `advisory`, or run `/sdlc:branch-review off` in the repo. `/sdlc:steps off branch-review` switches the step off. |
| `commit-conventions` | yes | `enforce-co-author`, `claude-attribution-note`, `post-commit-notify` | None. |
| `conduct` | no | `rule-stop-hook`, `rule-reminder` | `/sdlc:steps off rule-reminder`, or `off conduct`. |
| `standalone` | no | `main-model` | `/sdlc:main-model off`, which sets `"mainModel": "off"` in the user file. |
| `standalone` | no | `cache-ttl` | `touch ~/.claude/sdlc-cache-ttl.disabled`. The hook then only warns. |
| `standalone` | no | `marketplace-autoupdate` | `touch ~/.claude/sdlc-autoupdate.disabled`, or set `"autoUpdate": false` on the marketplace entry. See [Auto-update](#auto-update). |
| `standalone` | no | `session-instructions` | None. |
| `standalone` | no | `post-edit-complexity` | `/sdlc:steps off post-edit-complexity`. Opt-in: it runs only in repos listed in `~/.claude/hygiene-repos.json`, and prints a note for each over-limit function on the lines an edit touched. |
| `standalone` | no | `code-shape-guidance` | `/sdlc:steps off code-shape-guidance`. Opt-in: the session-start hook adds a four-line complexity note only in repos listed in `~/.claude/hygiene-repos.json`. |
| `standalone` | no | `tdd-edit-note` | `/sdlc:steps off tdd-edit-note`. Also off whenever `tdd-mandate` is off. It prints one note before each commit, after an implementation file is saved with no test change in the tree. |
| Status line | n/a | the installed `statusLine` key | `/sdlc:statusline remove`, or edit `statusLine` out of `settings.json`. Not a `steps` block entry. |
| Everything | n/a | the whole plugin | `/plugin disable sdlc@sdlc-claude-skills`. This switches off every hook, skill and command. |

The reporting commands (`/sdlc:model-spend`, `/sdlc:fit`,
`/sdlc:review-timing`) run only when you invoke them. They have no switch.

---

## Tests

```bash
bash tools/run-tests.sh [-j N]
```

`tools/run-tests.sh` runs the `src/` and `tools/` suites in parallel (`-j`
defaults to `nproc`), then `pytest skills/plan-spec` if pytest is installed. It
does not run the mod test `hooks/auto-handoff.test.ts`; run that with
`claude plugin test .`.
It points `TIMING_LOG_PATH` at a scratch file, so no suite writes fixture rows to
`~/.claude/code-review-timing.jsonl`. It prints one `rc=N file` line per file and
exits non-zero if any file did. To run one suite, use its own command, for
example `node src/hooks/test-X.js` or `bash src/hooks/test-X.sh`.

`src/test-claude-md-section.js` tests `src/lib/claude-md-section.js` directly.
It includes a block of assertions saying that these inputs are not matches at all now.
They are the inputs that broke the previous heading-matching design: fenced examples, prefix headings, mid-sentence
mentions, CRLF and tabs. Those assertions should fail if anyone brings back
pattern matching over the user's text.

Run these from a clone with history, not from this repo before its first
commit. `test-pre-commit-review.js` stages its fixtures with `git add -f`
against `$PWD`'s repo. In a repo with no commit it blocks before its
cleanup runs. That leaves `features/pre-commit-hook-test.md` and
`tmp/pre-commit-hook-test-fixture.xml` in your index.

`src/test-unmerge-hooks.js` and `src/test-unmerge-claude-md.js` build the
`settings.json` and `CLAUDE.md` that a legacy install wrote, using the frozen mergers in
`legacy/`. They then check that the unmergers in `uninstall.sh` reverse them exactly.

Every suite passes. Run them from a clone with history, not from this repo
before its first commit. See the note above.

`test-pre-commit-review.js` also reads this repository's HEAD. Its TDD-mandate
fixtures run with no transcript, so the hook's split rule asks whether HEAD is
a test-only commit. While HEAD holds test files and nothing else that is code,
10 of its cases fail. They pass again once HEAD carries implementation.

`test-stop-hook.sh` used to fail 3 of 14 and is now 14/14. The review
markers lived in `$HOME`. The suite backed up, deleted and restored the user's real
review state on every run, and fought itself. Moving the markers into each
repository's git dir fixed the hook and the tests together.

A third suite, `test-pre-commit-feature.sh`, fails if you run it with `$PWD` inside a
repository that has no commit yet. Two pass-through cases use the
ambient working directory instead of a temp repo, so an unborn `HEAD`
makes them block. It passes from any repo with history.

---

## Known issues

**`protect-user-dir.js` is not wired.** It sits in `src/unwired/` with its
passing test. `hooks/hooks.json` declares no `Edit`/`Write` entry for it, so
the guard against editing `~/.claude` directly is not active. It is off
on purpose. It blocks every edit under `~/.claude/` (including `settings.json`
and `CLAUDE.md`), which a plugin should not impose on its users. Its
message also still points at the retired `install-skills.sh`.

**Hook timeouts are seconds.** Claude Code reads `timeout` in `hooks/hooks.json`
as seconds. A hook that times out or crashes does not block the tool call, unless
the hook sets `"onFailure": "block"`. The two gates that can run long set it:
`pre-commit-review.js` (180 s) and `pre-commit-hygiene.js` (300 s, it runs ruff and
pytest). Both match every Bash command, not only commits. A timeout hits only
commits, because both gates exit early on any other command. A crash (missing
plugin directory, missing `node`, syntax error) blocks every Bash command. To
recover, run `/plugin disable sdlc@sdlc-claude-skills`, or restart Claude Code
after an update. The other hooks are short (5 to 15 s) and do not set it. A hung
one still fails open after its timeout. `onFailure` needs Claude Code v2.1.295 or
later. Not confirmed: what an older version does with the key. Assume it ignores
it and the two gates fail open there.

**The review gate outlasts its coverage wait.** `pre-commit-review.js` waits up to
120 s (`COV_WAIT_TIMEOUT_MS`) for the hygiene hook to refresh `coverage.xml`. Its
hook timeout is 180 s. `src/test-plugin-layout.js` fails if the timeout drops below
the wait plus 30 s. A `COV_WAIT_TIMEOUT_MS` set above 150 s can still outrun the
hook. The commit is then blocked with a `timed out` message, not let through.

**The hygiene checks share one deadline.** `pre-commit-hygiene.js` runs its checks
in sequence and gives all of them 270 s in total, under its 300 s hook timeout.
Each check gets its `timeoutMs` (180 s if unset, 240 s in the example) or the time
left, whichever is less. When the total runs out, the commit is blocked with the
name of the check and the time each check took. A retry runs every check again,
so checks that need more than 270 s together block every time.

**The Sonar URL can come from the repo.** `sonar.url` and `sonar.projectKey` come
from the repo's `.claude/sdlc-review.json` over the user file, and fall back to
`sonar-project.properties`. A cloned repo can name the server that receives the
token. Only `sonar.tokenEnv` is limited to the user file. That limits which secret
is sent, not where. Before you run
`/sdlc:sonar-triage` in a repo you do not trust, check the repo's `sonar` setting.

**The `pytest-cov` hygiene example needs bash 4.4 and GNU `sort -z`.** It uses
`mapfile -d` (bash 4.4) and `sort -zu`. Not confirmed: what it
does on an older bash or a `sort` without `-z`. It was not run
on either.

**A subject and a `Refactor:` line in one paragraph are not a declaration.** Put
a blank line between them. The shape counted before PR 50's last fix. Now the
commit is blocked as `no_tests`.

---

## Timing log

Both gates append JSONL to `~/.claude/code-review-timing.jsonl`. The events are:
`hook.start`/`hook.end` with per-gate durations, `regen.coverage` and
`diff_cover` phase timings, per-check `hygiene.check` events,
`review.completed`, recorded by the review skills, and
`review.completed_inferred` durations derived from the lock→retry delta. That delta
makes sub-agent review cost show up, even though hooks cannot observe the
sub-agent. The log rotates at 10k lines. Read it with `/sdlc:review-timing`.
