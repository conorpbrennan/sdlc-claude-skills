# Readme New Functionality

**Requirement**: Document PR 50 in README.md, write every plugin command as /sdlc:<name>, and add the plugin auto-update note.

**Started**: 2026-12-18
**Last updated**: 2026-12-18
**Branch**: readme-new-functionality

## Acceptance

1. Running `bash tools/run-tests.sh` exits 0.
2. Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0.
3. For every file in `commands/*.md`, `README.md` has a commands-table row starting with `/sdlc:<name>`, where <name> is the file name without .md.
4. `README.md` has no plugin command or skill invoked in slash form without the `sdlc:` prefix, outside file paths.

## Files involved

<!-- populated on commit -->

## History

<!-- populated on commit -->

## Verification — 2026-12-18 @ 3552dc1

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Running `bash tools/run-tests.sh` exits 0. | PASS | `bash tools/run-tests.sh` printed `Files: 71  failed: 0` and exited 0. |
| 2 | Running `claude plugin validate .` exits 0 and `node tools/plugin-version.js check` exits 0. | PASS | `claude plugin validate .` printed `Validation passed with warnings` and exited 0. `node tools/plugin-version.js check` exited 0. |
| 3 | For every file in `commands/*.md`, `README.md` has a commands-table row starting with `/sdlc:<name>`, where <name> is the file name without .md. | PASS | A loop over `commands/*.md` grepped README.md for a table row starting `/sdlc:<name>`. It printed no MISSING lines. |
| 4 | `README.md` has no plugin command or skill invoked in slash form without the `sdlc:` prefix, outside file paths. | PASS | I grepped README.md for `/word` tokens not preceded by a path character. The non-`/sdlc` hits were `/plugin`, `/reload-plugins`, the built-in `/code-review` and file paths. A second grep for plugin command and skill names without the `sdlc:` prefix found none. |

**Verdict**: PASS
