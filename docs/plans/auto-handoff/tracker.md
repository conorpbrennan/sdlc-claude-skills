RUN: docs/plans/auto-handoff.md, revision 2. Branch: auto-handoff. Started: 24 Dec 2026.
BUDGET: eight steps (T1). Nothing spent on steps.
IN FLIGHT: nothing. All steps built.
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

STEP S1: PASS (cb6ed85, 1389ca0); round 2 code-reviewer-deep PASS, three citation advisories not applied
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

STEP S2: PASS (3e43f06)
  gate:    greps 5 and 1; id grep empty; no src/hooks/commands/tools changes; baseline rc 0
  reports: reports/S2-implementer-1.md
  disagreements: P5's table row asks the model to run the skill; command.run runs it directly (S7).
           SendMessage to a busy agent gave an interim SubagentStop then a final one; a TaskStop'd agent
           logged no SubagentStop (one case each). S4-S6 need amending at the owner break.
  decisions: P1 scored "yes, after consent" (workspace trust). S8 documents it.
  budget:  about 25 of 40 tool calls, one round
  reviews: code-reviewer round 1 PASS. A first attempt died on the API key budget cap, no verdict.
  open:    should-fix not yet in the findings: after an interim agent report, status read idle while that
           agent's background command still ran (mod-run2.log, one case). So idle does not mean agents done.
           Three advisories on tags and citations, not applied.

AMENDMENT at the owner break, 24 Dec 2026 (no plan review round left; per-commit review still applies)
  1. S7 runs sdlc:handoff with command.run, not a prompt.
  2. Owner: the handoff gives the new session context on every running agent and what it was asked.
     Ledger gains prompt excerpt, outputFile, messaged and killed lines; S5 also hooks SendMessage and
     TaskStop. SendMessage tool_input key `to` is from the tool schema, not probed: S5 checks it.
  3. Findings: status can read idle while an agent still has work pending (mod-run2.log, one case).
  S7b is not built: Mod enabled: yes.

STEP S3: PASS (d7bc538)
  gate:    review-config 253/0, steps 67/0, steps-cli 105/0, layout 197/0, isolation 73/0, validate rc 0
  reviews: code-reviewer round 1 PASS
  reports: reports/S3-implementer-1.md
  disagreements: resolveContextThreshold returns a flat shape, not the seam row's nested one. Seam row amended.
  decisions: boundary rows for the threshold table move to S4. README entry is S8.

STEP S4: PASS (3531df6)
  reviews: code-reviewer round 1 FAIL: a refused ready kept the old pointer; a kill by name dropped a later
           agent; an unreadable ledger read as empty. Root causes: unordered matching by reusable names; the
           check failed open.
  reports: reports/S4-implementer-1.md, S4-fix-1.md, S4-fix-2.md, S4-fix-3.md
  decisions: messages keep their text. Handoffs must name agents by id.
  open:    a torn ledger line is skipped; stopped agents are not carried across a clear; the default state
           dir is shared by all users of a host.
  round 2: code-reviewer-deep PASS. Three should-fix items moved to S5: take after a later dispatch, carry
           hiding an unreadable ledger, check(null).

STEP S5: PASS (64a72ec)
  reviews: code-reviewer round 1 PASS
  reports: reports/S5-implementer-1.md
  open:    an unmessaged agent that reports a stop while its own background work is pending would drop from
           the list (not probed). A failed SendMessage relists a finished agent. S8 documents the first.

STEP S6: PASS (efc4885)
  reviews: code-reviewer round 1 PASS; one should-fix (agents missing from the ledger) fixed in the same
           commit, that fix not re-reviewed.

STEP S7c: PASS (e0546d5), code-reviewer round 1
STEP S8: PASS (f415f66), round 1 FAIL (two wrong behaviour claims in README), round 2 code-reviewer-deep PASS

AS BUILT: S1-S8 and S7c. S7b not built (the mod loads). Live smoke run 1: full loop worked at 75k on Haiku.
Left: run /sdlc:verify (AC4 live), branch review before a PR, push. Not proven live: 20% at 200k on 1M,
a second cycle in one session, the log.

