---
name: plan-spec
description: Write an implementation plan that sub-agents can build unattended - one step per commit, one review per commit - or run a plan that already exists. Use when work is large enough to need a plan before code, when asked to plan or orchestrate a multi-step build, or when dispatching implementers and reviewers step by step. Carries the step form, the plan skeleton, the pre-run review loop and the four dispatch prompts. Not for search-shaped work (research, exploration, prototyping to find the design), where the step list cannot be fixed before dispatch.
argument-hint: "[write <slug> | run <plan path> | check <plan path>]"
---

# Plan specification

Everything below is condensed from `reference.md` in this directory, which is
the authority and cites the run each rule came from. Read the reference
section named beside a rule before applying it; do not re-derive a form from
memory.

## 0. First, does this work fit?

Two assumptions run under every rule. Check them before writing anything.

1. **Done can be written as a closed, checkable list before the first step.**
2. **The step list can be fixed before dispatch.**

- Deterministic artefacts (a file, a report, a figure) satisfy both. Strongest case.
- Services, libraries, hooks, CLIs: fit, with §3's substitute target.
- Behaviour-preserving refactors: fit, and need the characterisation set of §3 as step zero.
- User-facing work: fits where judgement calls are named-reader conditions batched at breaks (§16, §18.1, §20.3).
- **Search-shaped work does not fit.** Research, exploratory analysis,
  prototyping to find the design: step five is a function of step four's
  result. Say so rather than forcing it; what transfers is §3's ordering
  (freeze the evaluation before the first experiment), §6 and §13.

Then choose a tier. Coupling (shared interfaces and files) decides it, not
step count alone. This table replaces the old "three steps or fewer" sizing
paragraph and the reduced-form rule that stood here.

| Tier | Rule | Form |
|---|---|---|
| T0 | Three steps or fewer, no two steps sharing a file, one sitting, no frozen target | The §22 list: one page, no agent review, a status line under each step. Keep `check_citations.py`. |
| T1 | 10 steps or fewer, and the seam table fits in §20.4 | One plan, within the `check_size.py` caps. One Opus source round; a later one, seam-scoped, only if the last fold-in changed a seam. |
| T2 | More than 10 steps, or phases | An index plus self-contained phase plans, each a T1 plan. Plan text is never a pointer target: a phase plan states what it needs, it does not cite another plan's text. |

Search-shaped work fits no tier; it is sent away (above). The gates never
scale down; the paperwork does.

## 1. Mode: write a plan

1. **Ask the owner decisions first (§2, §20.3).** Every point only the owner
   can settle, each with its options priced and the step it blocks. Two
   recur on every plan and are easy to miss because they are about process.
   The review-loop cap is not one of them: it is `planReview.cap`, set in
   `sdlc-review.json`, and not put to the owner (§2a):
   - standing authorisation to stage, commit and dispatch fixes unattended,
     quoting the harness rules it overrides — otherwise the run stalls at
     the first commit;
   - which steps carry a named-reader condition, and at which breaks the
     owner clears them.
2. **Draft the ten sections (§20).** Sections 1, 2, 3, 4 and 7 are written
   and reviewed before any step is dispatched. Section 2 (working
   constraints) carries the class-level guards, the exact commit command, the
   single owners, the implementer's tier, the always-permitted paths, and
   the three harness facts in §20.2 — get these wrong and every step pays.
3. **Write each step to the §16 template.** Ten fields. The two that decide
   whether the step is buildable: **GATE** (conditions any reader settles
   the same way twice, by running something) and **REVIEW** (numbered
   questions plus a closed FAIL list — everything whose answer could differ
   between two competent readers goes here, never in GATE). TESTS FIRST
   follows the test rule in §16 and §21.1.
4. **Size each step against §17's six tests.** One step is one reviewable
   diff, one commit, one GATE, one implementer pass. A step that fails a
   test splits, and the split is written into the plan before dispatch.
   That includes a step an implementer could not finish in about 40 tool
   calls (§17); the plan review flags it.
   Size the plan too. `check_size.py` blocks a line over `MAX_LINE_CHARS`
   (fenced code and table rows exempt) and more than `MAX_STEPS` steps; a
   plan that breaches is split by phase, each phase its own plan (§17).
   `STEP_BUDGET_BYTES` and `PLAN_BUDGET_BASE` are advisory (`NOTE:`). This
   replaces the old byte, step and block-line caps.
5. **Run the review loop (§2a).** See below.

### The pre-run review loop (§2a)

The loop is capped at **`planReview.cap` rounds**. Stop earlier on no new criteria, then
dispatch step one. A T0 plan (§0) runs no agent review: it gets
`check_citations.py` and no round.

- Round 1 is the Opus source round, on the whole document.
- **The cut job** runs after round 1 and before the fold-in, as a separate
  Sonnet pass, not the round-1 reviewer. Its prompt: "for each step, what
  could the implementer decide alone?" Each answer is a decision to pin in
  that step or a reason to leave it; both are recorded in the tracker's DISPOSITIONS field (§19a), which is
  where a later round and the owner read it. It cuts as well as adds: a
  step that survives it is shorter or the same.
- **A later round runs only when the fold-in changed a seam table row or an
  ASSUMES LANDED line.** The test is a diff of the seam table (§20.4) and of
  those lines between the revision the last round reviewed and its fold-in:
  no changed row or line, no further round. Its **single input** is those rows
  and lines, not the whole
  document (§21.4's prompt).
- One **fresh** independent reviewer per round, given the document and
  **exactly one input** to hold it against (§21.4's prompt). Do not tell it
  what earlier rounds found or which round it is.
- **The tier follows the input.** A source round (the document held against
  source, spec, or code at HEAD) runs on Opus and its prompt carries
  `TIER: opus: plan source review`. An internal-consistency round runs on
  Sonnet. Models and default cap come from `sdlc-review.json`
  (`planReview.source`, `planReview.consistency`, `planReview.cap`; defaults
  opus, sonnet, 3), read with
  `node <plugin>/src/hooks/review-config-cli.js plan-review`. The cap is not
  an owner question and does not rise mid-run. `review-config-cli.js
  plan-review` reports the cap; it does not stop a further round, so the
  orchestrator holds it. No round past the cap, under any wording.
  When that command prints `enabled: false`, skip the review loop and record
  the skip in §20.3.
- **A NOT YET with material findings at the cap** means the plan is too large
  or a design point is open. Split it by phase (`check_size.py`, §17) or
  return to the owner decisions. Do not run another round to chase it.
  Evidence, 19 Oct 2026: plans of 150-450 KB ran 3-5 review rounds and never
  converged; the one 86 KB plan converged in 3.
- Disposition every finding as the round closes — folded in, or rejected
  with the reason — into the tracker's DISPOSITIONS field (§19a), before the next round starts.
- **Stop on: no new criteria** (every finding names a defect class already
  dispositioned) **or `planReview.cap`.**

**The fold-in is the least-checked text (§2b).** The finding was verified;
the fix that closes it is new text no round has read, and a correction flag
makes it look more checked, not less.

- Run `check_citations.py` in this skill's base directory, as
  `python3 <that path> <plan> <branch>`, before every round and before dispatch — it is a gate, not a criterion. Run `check_size.py` the same way (`python3 <that path> [--tier t0|t1] <plan>`) at the same points. A
  line starting `OVER:` or `BREACH:` is a breach and means phases, each phase its own plan, not a longer plan;
  a line starting `NOTE:` is advisory. A
  `NEW` file set exempts paths and symbols; a `TESTS FIRST` field exempts
  symbols only, so the test's file must still resolve.
- Apply a batch of edits with `edit_doc.py` in this skill's base directory — `apply_edits` for one file,
  `apply_edits_multi` across several — never a read-substitute-write loop: a
  loop leaves earlier edits on disk when a later anchor misses and reports
  only the miss (§20.2).
- Cite by symbol first, line second; give both branches where a plan spans two.
- Prefer a fix that removes a claim over one that adds one. A fix longer than
  its finding is a smell.
- A fold-in may not grow a step, except in its INTERFACES and ACCEPTANCE
  fields (a shape line the finding showed missing). Growth anywhere else
  goes back to the finding.
- A new rule must name the rule it replaces. A rule that replaces nothing
  is added to a document that is already over its caps.
- The round after an internal-consistency round is always a source round —
  generally, never follow a fold-in with an input blind to what it wrote.
- Treat a flagged claim about code as unverified until a source round or the
  checker has seen it.

**The materiality bar.** Raise a finding only if it would change what gets
built: a step's file set, a seam, the step order, or a GATE. Ask "and then what would be built
differently?" — if the answer is nothing, it is not a finding. A round whose
findings all fall below the bar **is a converged round**: record them as
noted-not-actioned, stop, dispatch. Do not fold them in and run another
round to check the fold-in.

## 2. Mode: run a plan

Hold the state in the tracker (§19a) — committed, one step behind, and
sufficient for a fresh orchestrator holding only the plan and the tracker to
resume from cold. Anything you know that is not in it is state the run will
lose.

Per step:

1. **Dispatch the implementer** with §21.1's prompt: a
   self-contained prompt: the step verbatim, a working-constraints page of
   at most 60 lines, the preceding step's NEXT and at most one prior report
   path. Never "read lines a-b of the plan", a list of DECISIONS notes or
   appendices; a step that needs more goes back to the plan. Red-first is
   one failing run of the named test, quoted in the report; the step block
   asks for no mutation table (19 Oct 2026: 38 of 46 implementer reports
   carried one, one step ran 109 mutants, and runs over 100 calls were 8%
   of runs and 77% of implementer spend). It does not stage and does not commit. It runs on Sonnet
   (§9) and the dispatch says so: `subagent_type: "sdlc:implementer"`,
   `model: "sonnet"`. Its tests follow the §21.1 rule. It carries an 80-turn budget (a step that cannot
   finish reports PARTIAL and you split it). An Opus implementer needs the owner's OK recorded in
   §20.2 and a `TIER: opus: user asked` line in the prompt (it raises a confirm prompt); the
   `agent-tier-gate` hook denies an Opus dispatch whose reason is not plan writing,
   plan source review, fail triage or user asked. Plan writing is for new plans only: folding
   findings into, revising or adding to an existing plan runs on Sonnet.
2. **Read the report in full** (§19). The implementer wrote it to
   `run/reports/<step>-implementer-<round>.md` (a fix agent, to
   `<step>-fix-<round>.md`) and returned the path plus a five-line summary;
   you do not write it. Append DISAGREEMENTS and DECISIONS to the tracker
   before dispatching anything else.
3. **Stage everything** — the step's files, the tracker (with any DECISIONS-OPEN
   entry), the previous step's tracker block and reports — then **attempt
   the commit once and expect the block.** That block message is the only
   source of the marker recipe. Nothing staged after the marker is written
   can be in the commit.
4. **Dispatch the reviewer** with §21.2's prompt, into a throwaway worktree:
   `git worktree add <dir> HEAD`, then pipe `git diff --cached --binary` into
   `git apply --index` there. `--index` is not optional. Tell it which paths
   in the diff are not the step's work.
5. **On PASS:** first run
   `node "<path from the block message>/review-snapshot-cli.js"` in the main
   tree and compare its `staged` hash with the report's `REVIEWED_STAGED`
   line. If they differ, the report has no such line, or the command fails,
   do not write the marker: show both values and rerun the review. When they
   are equal, run the printf recipe from the block message verbatim, log the
   round with `step=<id>`, retry the commit.
6. **On FAIL:** §18.3. Check what the finding *rests on* before choosing the
   remedy — a claim about what the repository already contains is what
   decides between a fix and a remediation, and it is as unchecked as a
   fold-in (§2b). A fresh implementer fixes — never the reviewer, never you.
   Its worktree is destroyed with the export; **a worktree serves one
   round.** Each later round reviews the whole staged diff, not the delta. After
   `maxRounds` FAILs stop and ask the owner.
7. **A finding inside the step's file set is a fix round, not a step**
   (§18.3, §18.6): fresh fix agent, same commit, same review. Inserted steps
   nearly doubled commit counts in three runs (24+20, 20+18, 32+14; 19 Oct
   2026). Insert a step only for a finding that needs a file outside the set
   or a missing prerequisite: its predecessor's id with a letter suffix and a
   full §16 block written into the plan *before* dispatch. That block is the
   one piece of the plan no review round will ever see (§2b), so state its
   GATE as commands with expected output, and tell the implementer the block
   is unreviewed: a disagreement with it is a DISAGREEMENTS entry (§19), not
   an error to work around. Advisories and should-fix items outside the set
   are listed in the tracker as they arrive and batched into one close-out
   step per phase. Never absorb the work into the step that provoked it
   (§17).
8. **Close the step against §18.1's five conditions**, then the next.
9. **Do not rerun a green suite.** Before running the plan's full-suite
   command yourself, run `node <suite-stamp> check --cmd-file <file>`
   (§16, "Running the full suite"). Exit 0 is the result: quote its line and
   do not run the suite. Exit 2 from `run` with a `suite-stamp:` line that says
   the suite was not run means it did not run: not a red gate, so dispatch no
   fix for it. Run it again when the lock is free, or once the error the line
   names is fixed. A report that says a suite did not finish is not a pass either.
   A review whose only FAIL reason is a suite that did not run or finish gets
   no fix round: dispatch the review again. The failed review still counts
   toward `maxRounds`: it ended `TDD_GATE: FAIL`, so the next dispatch is the
   next round. At the cap, do not dispatch; ask the owner.

Running a plan puts the main session in **orchestrator mode** (the
`orchestrator-mode` hook; §7). It denies main-session edits outside handoffs,
trackers, reports, plans, briefs, feature records and memory, and nudges
after 8 inline commands since the last dispatch. Investigation that chases a
failure is a dispatch, not an inline run. `/sdlc:orchestrate off` is the
owner's switch. Run the orchestrator session on Sonnet (`/model sonnet`);
Opus is for writing new plans, plan source review and FAIL triage (the 19 Oct 2026
analysis found Opus orchestrator turns a large share of spend, commit reviews
about 9%). The hook prints this once when the mode turns on; nothing enforces
it.

Overlap the review of step N with the implementation of N+1 only when their
file sets are disjoint (§7a), and never two implementers or two reviewers at
once. A fix round ends the overlap.

## 3. What never scales down

At any size, on any shape:

1. The design is settled before dispatch (§1).
2. Every step has a mechanically checkable GATE (§16).
3. Every commit is reviewed (§9) — small local defects are what per-commit
   review catches, so this is the size it is *for*.
4. The file set is declared and does not grow (§16, §17).
5. The gate tooling fails closed (§12) — run its own tests first, and write
   the red baseline into §20.4.
6. Decisions taken and disagreements found are written down (§13, §18.5),
   even when the record is three lines.

## 4. Where to look in `reference.md`

| Need | Section |
|---|---|
| Terms (single owner, class-level guard, READY, the marker) | Terms |
| Why the plan does the design | §1 |
| Owner decisions; the review loop | §2, §2a |
| Why a review fix is the least-checked text | §2b |
| Frozen targets, substitutes, characterisation sets | §3 |
| The signed spec and amendments | §4 |
| Parallelism, worktrees, commit order | §7, §7a |
| The commit protocol, staging, the first attempt | §8 |
| Review tiers, rounds policy, implementer tier | §9 |
| The step template, GATE vs REVIEW | §16 |
| How big a step is | §17 |
| Done; gate fails; review fails; step wrong; decision mid-run; step inserted | §18.1-18.6 |
| The implementer's report; where reports live | §19 |
| The orchestrator's tracker | §19a |
| The plan's ten sections | §20 |
| The four dispatch prompts | §21 |
| The T0 form for small changes | §22 |
| Why a rule exists; the incidents | history.md |
