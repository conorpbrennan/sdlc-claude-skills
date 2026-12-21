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

<!-- populated on commit -->
