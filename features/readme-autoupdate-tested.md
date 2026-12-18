# Readme Autoupdate Tested

**Requirement**: Rewrite README.md in plain English with the english-prose rules, record the tested auto-update result, and list /sdlc:steps in the intro, without losing a fact.

**Started**: 2026-12-18
**Last updated**: 2026-12-18
**Branch**: readme-autoupdate-tested

## Acceptance

1. Running `bash tools/run-tests.sh` exits 0.
2. Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0.
3. For every file in `commands/*.md`, `README.md` has a commands-table row starting with `/sdlc:<name>` and the intro list under `## Using the plugin` names `/sdlc:<name>`, where <name> is the file name without .md.
4. The heading lines and the fenced code blocks of `README.md` are the same, in the same order, as in `git show origin/main:README.md`.

## Files involved

<!-- populated on commit -->

## History

<!-- populated on commit -->

## Verification — 2026-12-18 @ 6064485

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Running `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 71  failed: 0`, and the exit code was 0. |
| 2 | Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0. | PASS | `claude plugin validate .` printed `Validation passed with warnings` and exited 0. `node tools/plugin-version.js check` exited 0. |
| 3 | For every file in `commands/*.md`, `README.md` has a commands-table row starting with `/sdlc:<name>` and the intro list under `## Using the plugin` names `/sdlc:<name>`, where <name> is the file name without .md. | PASS | A loop over every `commands/*.md` checked for a README table row starting `/sdlc:<name>` and a mention in the `## Using the plugin` section. It printed no `NOROW` or `NOINTRO` lines. |
| 4 | The heading lines and the fenced code blocks of `README.md` are the same, in the same order, as in `git show origin/main:README.md`. | PASS | I compared README.md with `git show origin/main:README.md`. The heading and fence-line extraction diff was empty (`SAME`). The diff of the fenced block contents was also empty (`FENCESAME`). |

**Verdict**: PASS
