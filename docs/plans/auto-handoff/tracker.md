RUN: docs/plans/auto-handoff.md, revision 2. Branch: auto-handoff. Started: 24 Dec 2026.
BUDGET: eight steps (T1). Nothing spent on steps.
IN FLIGHT: S1, review round 2 of the fix
TREE: staged nothing; unstaged clean for steps. Worktrees open: none
DISPOSITIONS:

Source review (folded into revision 2)
1. Subagent turn events: accepted. S7 ignores events with `agentId`; two test rows. The
   `session.info` alternative is rejected: `isTurnRunning` is on `session.stop`, not `session.info`.
2. Queued clear: accepted in part. A queued `command.run` has no cancel, so "cancels the clear" cannot
   be built. S7 calls clear only when no main turn started since the handoff turn ended. Left: a turn
   that starts after the call and before the queued command runs.
3. Baseline: accepted. The probe log shows 34,879 tokens just after a clear. AC4 uses 60k, S7 arms
   only under 75%, S2 records the starting size. The optional S3 set warning is rejected: the S7
   notice covers it and S3 would need a measured constant.
4. Survivors: accepted. S2 records both facts, outcome rows P9 and P10, S4 handles old and new id.
5. Git-source install probe: accepted (S1, row P1, S8). Whether `file://` is accepted is for S1.
6. Test isolation: accepted, with the scope the source shows: `src/`, `src/hooks/` and `tools/`.
7. `<plugin>` line: accepted (S6 and its GATE).
8. "At most eight functions": dropped. `window`: removed from `overThreshold` instead of adding a flag.

Owner change: start no new agents
- Folded into S6 (auto mode opening, GATE), S7 (submitted prompt), S7b (Stop-hook text), seam row.
- Left: it is an instruction only. A turn between arming and the submit can still start an agent; the
  ledger lists it in the handoff. A turn after the handoff turn blocks the clear (S7). No PreToolUse
  deny added.

Cut job
- S1: pinned git-source layout (finding 5). Cut WHY NOW. Scratch layout and probe commands left to the
  implementer: the headings and GATE fix the result.
- S2: pinned what is timed and logged. Agent prompts and draft text left: any value serves.
- S3: pinned whole-number percent and the stored `text` form. Command wording left: decision 2 and
  `commands/max-rounds.md` fix it.
- S4: pinned "at or over", `--repo` default, empty-name matching, and an append-only ledger (two hooks
  writing at once would lose an entry with read-and-rewrite).
- S5: cut the `run_in_background` filter. Set difference drops finished agents, so no background field
  is needed. Left: an agent resumed after its stop is not listed again.
- S6: pinned the slug in auto mode and the ending when `ready` fails twice. Entry wording left.
- S7: pinned the guard re-check before clear and the baseline test through `check`. Notice mechanism
  and how the mod reads cwd left: the mod types fix them.
- S7b: pinned the Stop guard (`stop_hook_active`). Left: a resumed session over the threshold gets one
  nudge, and the owner clears by hand.
- S8: nothing to pin beyond its list.
- Round 2 (seam-scoped, cap reached): NOT YET, three findings, all folded; this text is unreviewed.
  R2-1 ledger race and resumed old session: folded in S4. R2-2 fallback never carried agents: folded in
  S7b. R2-3 agent resumed by SendMessage not listed: named as a gap in section 1, no probe added.

DECISIONS-OPEN:
AS BUILT:

STEP S1: FAILED ROUND 1 (fix applied, round 2 running)
  commit:  cb6ed85
  gate:    findings has 4 headings; no ids; no src/hooks/commands/tools changes; baseline rc 0
  reports: reports/S1-implementer-1.md, reports/S1-fix-1.md
  reviews: code-reviewer round 1 FAIL: opening claims untagged; one CONFIRMED claim cited no log. The tracker
           was also edited during that review, which the reviewer counts as a tree change.
  disagreements: file:// is rejected as a marketplace source, loopback smart HTTP used. A mod cannot
           submit a slash command; command.run runs it. commands/handoff.md reads `auto x` as a slug.
  decisions: docs-only commit passed the hook with no block, so the review runs after the commit.
           S7 will run the handoff with command.run from the timer (amend at the S2 break). Workspace
           trust is needed to load the module; S8 documents it.
  budget:  about 40 of 40 tool calls, one round

