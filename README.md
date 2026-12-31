# sdlc

sdlc is a Claude Code plugin that stops Claude committing code without a test and a review. Some commits are exempt, [listed below](#what-it-blocks). It adds hooks that block the commit, agents that do the work and the review, and commands that run the steps around them.

The hooks act on what Claude does. A commit you make in your own terminal is not checked. They catch honest mistakes. They are not a security boundary.

## How a change flows

1. **Say what you want.** Start a branch, then a session. sdlc creates `features/<branch>.md` and has Claude ask you for the requirement. Acceptance criteria go there too.
2. **Plan, if it's big.** `/sdlc:plan-spec` splits the work into steps, one commit each. This is your choice. No hook requires a plan.
3. **Build, test first.** Claude writes the failing test, then the code. In a plan, a fresh agent builds each step.
4. **Review.** When Claude tries to commit, the hook stops it and asks for a review. A separate agent reads the staged diff, runs the risky parts and answers PASS or FAIL.
5. **Commit.** A PASS lets that exact diff through for 10 minutes. Change the diff, or the coverage report, and it needs a new review. A PASS is not permission to commit. You give that, either each time or up front for a whole plan run.
6. **Verify.** `/sdlc:verify` runs the finished work against your acceptance criteria and records the result.
7. **Open the pull request.** `/sdlc:branch-review` first reads the whole branch for faults that only show across files.

After three FAILs, the review stops and you decide.

## What it blocks

These are on in every repo once you install:

| Blocked | Way through |
|---|---|
| Code with no test, or code edited before its test | Add the test to the commit, commit it first, or declare a refactor that existing tests cover |
| Code with no passing review | Run the review the hook asks for |
| Code committed on `main`, `master`, `develop` or `trunk` | Use a branch |
| Code on a branch with no written requirement | Fill in `features/<branch>.md` |
| A commit message with no `Co-Authored-By` line | Add the line |
| Edits to the tree while a review is running | Wait for the report |

Commits with no code in them skip the test, review and branch checks. A change that only touches comments skips the review. So does Python code when fresh test coverage already meets the thresholds. By default, a commit that only adds tests has no review of its own. It is read with the next one.

These are off until you list the repo:

- **Lint and tests at commit.** You choose the commands. The example config uses ruff, pytest and diff-cover. [Set it up](docs/reference.md#claudehygiene-reposjson).
- **Verification before a pull request.** It warns by default and can block. [Set it up](docs/reference.md#claudeverify-reposjson).
- **Branch review before a pull request.** Same choice. Run `/sdlc:branch-review on` in the repo.

## How it keeps cost down

Two things do most of the work: cheaper models for the bulk of it, and short sessions.

### Model management

Most of the work in a change is building, reading and checking. Sonnet does that for less than Opus. sdlc saves Opus for the places where a mistake costs more.

| Work | Model |
|---|---|
| Main session | Your choice. `/sdlc:main-model sonnet` makes Sonnet stick |
| Building plan steps, first review, verification | Sonnet |
| Review after a FAIL, whole-branch review, plan source review | Opus |
| General agents Claude starts with no model named | Sonnet |

A hook blocks a general agent on Opus or Fable unless the prompt gives an accepted reason, such as writing a new plan. You can change the review models in `sdlc-review.json`.

When a session reads a handoff or runs a plan, orchestrator mode turns on. The main session then can't edit code. It sends agents, so their file reads and test output stay out of its context. `/sdlc:orchestrate off` lifts that. [More on models](docs/reference.md#model-steering).

### Auto-handoff

Every call re-reads the whole conversation, so a long session pays more on every turn. Auto-handoff swaps one long session for several short ones:

1. Context use passes the threshold and Claude is idle.
2. Claude writes a handoff file: the next action, the state, the decisions and any agents still running.
3. sdlc checks the file, runs `/clear` and has the new session read it. With no valid file, it doesn't clear.
4. Work carries on. Background agents keep running and report to the new session.

It is on by default, in trusted workspaces, and fires at most once per session. **Check the threshold.** The default is 20% of the window. On a 200k model that can be too low to ever fire, so run `/sdlc:context-threshold 100k`. To stop it, run `/sdlc:context_automation false`. To do it by hand, run `/sdlc:handoff`. [More on auto-handoff](docs/reference.md#auto-handoff).

`/sdlc:model-spend` shows what each model cost you. `/sdlc:fit` estimates what these controls would have saved on your own history.

## What it changes on your machine

- **Your settings.** It edits `~/.claude/settings.json` and backs it up first. It turns on auto-update for this plugin. If you use an API key or a cloud provider and haven't chosen a prompt cache lifetime, it sets one hour. Turning the plugin off does not undo these.
- **Your repos.** It writes `features/<branch>.md` on feature branches.
- **Your sessions.** It can clear a long session and carry on, and it can stop the main session editing code. Both are [cost controls](#how-it-keeps-cost-down).

It never edits your `CLAUDE.md`. [More detail](docs/reference.md#what-gets-installed-where).

## Install

You need Claude Code, git and Node.js. `/sdlc:plan-spec` and `/sdlc:review-timing` also need Python 3.

```
/plugin marketplace add conorpbrennan/sdlc-claude-skills
/plugin install sdlc@sdlc-claude-skills
```

Restart Claude Code. Run `/sdlc:steps` to see what is on.

Updates arrive on their own. To update now, run these and restart:

```
/plugin marketplace update sdlc-claude-skills
/plugin update sdlc@sdlc-claude-skills
```

## Other commands worth knowing

| Command | Use it to |
|---|---|
| `/sdlc:steps off <step>` | Turn off a step or a group of steps |
| `/sdlc:commit-prep` | Run lint, tests and coverage before you stage |
| `/sdlc:review-timing` | See where the gates spend time |
| `/sdlc:sonar-triage` | Sort a pull request's Sonar findings into real and false |

In the steps config, test, review and commit-message steps switch off only in your user settings, not a repo's. A `.claude/tdd-mandate.disabled` file in a repo still turns off the whole test gate there. If an opt-out file has turned a step off, `/sdlc:steps on` can't turn it back on. [The rules](docs/reference.md#turning-steps-off).

## Where the detail is

- [Reference](docs/reference.md): every [command](docs/reference.md#the-commands), [skill](docs/reference.md#the-skills), [hook](docs/reference.md#the-hooks) and [setting](docs/reference.md#configuration), plus [known issues](docs/reference.md#known-issues).
- [What the reviewer checks](agents/code-reviewer.md).
- [CLAUDE.md](CLAUDE.md): how to change sdlc itself. Run `claude --plugin-dir .` to try a change and `bash tools/run-tests.sh` to test it.
