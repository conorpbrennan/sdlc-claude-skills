# Sonar Env Api Key

**Requirement**: sonar-triage finds the Sonar token in SONAR_API_KEY or the project's .env, and lets the owner store one token for all projects with set-token and remove it with clear-token.

**Started**: 2026-12-21
**Last updated**: 2026-12-21
**Branch**: sonar-env-api-key

## Acceptance

1. Running `node tools/test-sonar-triage.js` exits 0 and prints no FAIL line.
2. Running `printf '%s' tok | SDLC_SONAR_TOKEN_FILE=<tmp> node tools/sonar-triage.js set-token` writes the file with mode 600 and prints no token, and `clear-token` then deletes it.
3. Running `fetch --pr 1` in a scratch repo with a `.env` holding only `SONAR_API_KEY` sends that token in the Authorization header, and the same run with no token anywhere exits 2 with a message that names `set-token`.

## Files involved

- .claude-plugin/plugin.json
- README.md
- skills/sonar-triage/SKILL.md
- tools/sonar-triage.js
- tools/test-sonar-triage.js

## History

- 2026-12-21 `344021e` — sonar-triage: read SONAR_API_KEY, add set-token and clear-token for a stored token
  - .claude-plugin/plugin.json
  - README.md
  - skills/sonar-triage/SKILL.md
  - tools/sonar-triage.js
  - tools/test-sonar-triage.js

## Verification — 2026-12-21 @ 344021e

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Running `node tools/test-sonar-triage.js` exits 0 and prints no FAIL line. | PASS | `node tools/test-sonar-triage.js` exited with rc=0, `grep -c FAIL` counted 0, and the last line was `Results: 101 passed, 0 failed`. The precondition `bash tools/run-tests.sh` printed `Files: 72  failed: 0`. |
| 2 | Running `printf '%s' tok \| SDLC_SONAR_TOKEN_FILE=<tmp> node tools/sonar-triage.js set-token` writes the file with mode 600 and prints no token, and `clear-token` then deletes it. | PASS | `printf '%s' tok \| SDLC_SONAR_TOKEN_FILE=$f node tools/sonar-triage.js set-token` printed `{"ok":true,"file":...}` with no token and rc=0. `stat -c %a` gave `600`. `clear-token` printed `"cleared":true`, and `ls` then showed the file gone. |
| 3 | Running `fetch --pr 1` in a scratch repo with a `.env` holding only `SONAR_API_KEY` sends that token in the Authorization header, and the same run with no token anywhere exits 2 with a message that names `set-token`. | PASS | In a scratch repo with an untracked `.env` holding `SONAR_API_KEY=envtok123`, `fetch --pr 1` returned rc=0. The fake server logged `Bearer envtok123 /api/issues/search?componentKeys=pk&pullRequest=1...`. After I deleted `.env`, the same run exited rc=2 with `...To store a token for every project, run: set-token (it reads the token from stdin)`. |

**Verdict**: PASS
