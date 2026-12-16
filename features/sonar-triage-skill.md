# Sonar Triage Skill

**Requirement**: A /sdlc:sonar-triage skill pulls a PR's Sonar issues with the token, groups them by rule, has one read-only reader give a verdict per finding with the code in front of it, and keeps a per-repo list of rules judged false positives so they are not re-triaged; writing to Sonar always asks first.

**Started**: 2026-12-16
**Last updated**: 2026-12-16
**Branch**: sonar-triage-skill

## Acceptance

1. `node tools/sonar-triage.js fetch --pr <n>` against a local fake Sonar server returns the PR's unresolved issues grouped by rule, each with file, line, message and a code snippet of at most 11 lines around the line read from HEAD, and sends the token only in the `Authorization` header, never in the URL or the output.
2. With no token set, `fetch` exits 2 and names the variable it looked for, without making a request.
3. A rule listed in the repo's false-positive file (sonar-false-positives.json in the repo's .claude directory, created by `record-fp`) is returned flagged `knownFalsePositive: true` with its recorded reason, and `record-fp <rule> --reason "<text>"` adds a rule to that file without losing existing entries.
4. `mark <issueKey> --yes` posts the `falsepositive` transition to the fake server, and `mark` without `--yes` exits 2 and makes no request.
5. `skills/sonar-triage/SKILL.md` has the steps fetch, group, one reader dispatch, verdict table, ask before any write to Sonar or to the false-positive list, and `claude plugin validate .` exits 0.
6. `bash tools/run-tests.sh` exits 0.

## Files involved

- .claude-plugin/plugin.json
- .claude/sdlc-review.json.example
- CLAUDE.md
- README.md
- agents/sonar-reader.md
- skills/sonar-triage/SKILL.md
- src/hooks/lib/review-config.js
- src/hooks/test-review-config.js
- src/test-plugin-layout.js
- tools/lib/sonar.js
- tools/sonar-triage.js
- tools/test-sonar-triage.js

## History

- 2026-12-16 `1f1384f` — sonar-triage: skill, reader agent and tool to triage a PR's Sonar issues; tokenEnv user-file-only
  - .claude-plugin/plugin.json
  - .claude/sdlc-review.json.example
  - CLAUDE.md
  - README.md
  - agents/sonar-reader.md
  - skills/sonar-triage/SKILL.md
  - src/hooks/lib/review-config.js
  - src/hooks/test-review-config.js
  - src/test-plugin-layout.js
  - tools/lib/sonar.js
  - tools/sonar-triage.js
  - tools/test-sonar-triage.js
