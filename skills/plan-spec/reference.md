# Plan specification: what a plan must contain to be built autonomously, one step at a time, with a review on every commit

Written 3 Sep 2026 from the Assay Phase 15 run (23 steps); amendments after that date say so in their own first line (history.md, Preamble).

Incidents stay in full only while a later run contradicts a rule; once a later run reproduces it, the earlier one compresses to a clause (history.md, Preamble).

**What this specifies, and what it does not.** Two assumptions run under
every rule below, and leaving them unsaid is how a reader for different work
follows the letter and builds the wrong plan: that the definition of done can
be written as a closed, checkable list before the first step, and that the
step list can be fixed before dispatch. Deterministic artefacts satisfy both
most strongly and are what this was measured on. Services, libraries, hooks
and behaviour-preserving refactors fit with the substitutions in §3 and
§20.4. User-facing work fits where its judgement calls are written as
named-reader conditions and batched at breaks (§16, §18.1, §20.3).
Search-shaped work — research, exploratory analysis, prototyping to find the
design — does not fit, because its second assumption fails outright: step
five is a function of step four's result, and §§1, 17 and 22 all forbid
discovering it. What transfers to that shape is §3's ordering (freeze the
evaluation before the first experiment), §6 and §13. A plan for it wants a
different document, not a waiver from this one.

Sections 1-15 are the rules, §2a, §2b and §7a among them. Sections 16-21 are the
forms those rules are written in: the step, its size, its close, the
implementer's report, the orchestrator's tracker, the plan's own skeleton, and
the four dispatch prompts. The Terms block below defines the words the rules
use that were house words in the run. If you are writing a plan from scratch,
read §20 first and §16 second; if you are running one, read §19a and §21. If
the change is small — three steps or fewer, one sitting, no two steps sharing
a file — read §22 first: it says which of these forms you carry and which you
do not, and it is a page.

Six review rounds on 3 Sep 2026 shaped §§16-21 and the scope statement above (history.md, Preamble).

## Terms used throughout

Five of these were house words in the run this came from, resolvable only by
reading the plan it came from. The rules below are unusable without them.

- **`[A]`**, in the run's step headings: a scheduling tag, not a tier. A plan gives its tags a legend in its working constraints (§20.2) or omits them (history.md, Terms).
- **Single owner** — the one module that may implement a given thing, which
  every other caller imports rather than reimplements. The plan lists them
  in §20.2, each with the search that found the candidates, so
  "reimplemented an owner" is a finding a reviewer can settle rather than an
  opinion.
- **Class-level guard** — a test whose subject set is discovered by scanning
  the repository rather than by import: it asserts a property over every
  module, fixture or artefact of a class, so a new member of that class is
  in scope the moment it lands and the guard covers it without being edited.
  These are the tests a step can break without touching their file, which is
  the §5 incident. Find a repository's by searching its suite for
  collection-time iteration over modules or paths (`iter_modules`, `walk`,
  `glob`, `rglob`) rather than for fixtures.
- **READY** — the verdict of an independent review of a *document* (the
  plan, the spec): it can be dispatched or signed as it stands. Distinct from
  PASS, which is a verdict on a diff.
- **STOP-AND-REPORT** — a finding the agent must not work around: it stops
  before committing and reports it (§18.2, §18.4).

Three more name this project's harness rather than a general one. A run on
different infrastructure substitutes its own, and must meet the contract
stated with each.

- **The marker command** — the `printf` line a blocking pre-commit hook
  prints, which binds a review PASS to the hash of the exact staged diff
  that was reviewed. Contract: a commit cannot land without a PASS bound to
  the index as it stands, and the binding is computed by the tool, never
  typed by an agent. Here it is `pre-commit-review.js`, and the verdict
  trailer it consumes is `TDD_GATE: PASS` or `TDD_GATE: FAIL` as a report's
  last line.
- **The timing-log CLI** — `node timing-log.js <event> key=value ...`
  (`src/hooks/timing-log.js`, shipped in the plugin), appending
  JSONL to `~/.claude/code-review-timing.jsonl`. A round is recorded as
  `review.completed agent=<name> round=<n> verdict=<PASS|FAIL> critical=<n>
  important=<n> advisory=<n> repo=<path>`. Note what that does not carry:
  elapsed time. The minutes exist only in the hook's own
  `review.completed_inferred`, derived from the lock-to-retry delta, so a
  run that wants a round's duration joined to its verdict logs it itself.
  The CLI takes arbitrary keys, so a run adds `step=<id>` — without it the
  record says a round happened and not what it reviewed. Contract: every
  review round leaves a durable record of agent, round, verdict and the step
  it belongs to, joinable to the commit afterwards. §8 and §18.1 mean that
  contract, not this file.
- **The feature record** — `features/<branch>.md`, which a pre-commit hook
  merges the touched-file list into and restages *during* the commit
  attempt, and a post-commit hook appends the sha to. Contract: a file the
  commit machinery rewrites underneath the agent, so it appears in a step's
  diff without being in the step's file set (§20.2).

## 1. The plan does the design; the implementer executes

The Assay plan went through eight independent review rounds before any code, so implementers found the design settled; the two places they still had to design were the places the plan was silent (history.md §1).

This is the rule with an exception, and it is the one named above: where the
work is a search, the step *is* the design and cannot precede it. §9's
"a step that looks as though it needs the heavy tier to build is a step the
plan under-specified" inverts for that shape. Everywhere else, a thinner plan
multiplies the calls below.

**Rule.** Every step states its function signatures, its input and output
shapes, and the single owners it must import rather than reimplement. A step
that says "add X" without saying what X's callers pass is a step that will be
designed by whoever picks it up. The form is §16; the test of whether a step
is small enough to be one commit is §17.

Amendment, 4 Sep 2026: a rule the implementer can check against ground truth is stated as a property, not an implementation (history.md §1).

**Rule.** Where a rule can be checked against ground truth, the plan states
the property and the measurement, not the implementation. A pattern written
into a plan is the least-executed text in the document: reviewers read it and
prompts quote it, but nothing runs it until a step is dispatched. State what
must hold, state the evidence it must satisfy, and require the implementer to
report the measurement (§19 MEASUREMENTS). This does not thin the step —
§16's signatures, shapes and single owners still bind. It moves one class of
detail out of prose that cannot fail and into a gate that can.

## 2. Owner decisions are resolved before the run starts

The Assay owner answered every decision in three question rounds before dispatch, and the run had zero wait states in twelve steps (history.md §2).

**Rule.** A section named "Owner decisions" listing every point only the
owner can settle, each with its options priced and the step it blocks. Ask
them all up front. Record the answers in the plan (Assay put them under §3 as
D2) so the record of why is in the same document as the work.

Some of those points are the same on every plan and are easy to forget
because they are about the process rather than the work. The pre-run review
loop cap is not one of them: it is `planReview.cap` and not an owner question (§2a).

The first is standing authorisation to run unattended: §7a.3 and §8 have the orchestrator stage and
commit without asking, and §18.3 has it dispatch a fix round the same way,
and the harness the run sits in may forbid exactly that — the one this
document was written in instructs its agent to stop once a review passes and
wait for the user. Where the two disagree the orchestrator can only break the
harness's rule at every commit or stall at every commit, and neither is a
run. So the authorisation is asked as a decision, with the rules it overrides
quoted, and answered before step one, the way §2 pre-authorised the signature
block. Unanswered, it is not a wait state that bites at step 14: it bites at
the first commit.

## 2a. The pre-run review loop

Added 3 Sep 2026 on the owner's instruction, after the fourth review of this document (history.md §2a).

**When it starts.** The plan and the spec are drafted and §2's owner
questions are asked and answered. Not before: a round spent on a document
with open owner decisions spends its budget rediscovering them, and the
answers change the text it is reviewing.

**One iteration.**

1. One independent reviewer, fresh context (tier per the amendment below:
   Opus for a source round, Sonnet for a consistency round), given the
   document and exactly one input to hold it against (§21.4). It is not told what the previous rounds found, what
   changed since, or that it is round n. A reviewer handed the prior findings
   reviews the fix list; a reviewer handed the document reviews the document.
2. Every finding is dispositioned as the round closes: folded into the
   document, or rejected with the reason. Both go to the plan's review-
   findings field in the tracker (DISPOSITIONS, §19a) — accepted and where it landed, rejected and
   why. A round whose findings are read and not recorded has bought nothing
   the next round will not have to buy again.
3. The next iteration starts on the revised document, with a fresh reviewer.

**When it stops.** Either condition ends it, whichever comes first.

- **No new criteria.** Every finding of the round names a defect class
  already dispositioned in the tracker's DISPOSITIONS field (§19a): restatements, re-finds of items already
  closed, or preferences already rejected with a reason. This is the real
  stopping rule, and note what it is not — it is not "no findings". A heavy
  reviewer given a large document will almost always find something; the
  question the loop asks is whether it found a *kind* of thing that is new.
- **The round cap.** The maximum number of iterations is `planReview.cap` in
  `sdlc-review.json`. It is not an owner question and it
  does not rise mid-run. `review-config-cli.js plan-review` reports the cap
  but does not stop a further round; the orchestrator holds it. No round
  past the cap, under any wording. Round 1 is the Opus source round on the whole document.
  Then the cut job (below). A later round runs only when the fold-in changed a seam
  table row or an ASSUMES LANDED line, scoped to those rows (§21.4). A T0
  plan runs no agent review. Evidence, 19 Oct 2026: plans of
  150-450 KB went 3-5 review rounds and never converged; the one 86 KB plan
  converged in 3. A NOT YET with material findings at the cap means the plan is
  too large or a design point is open. Split it by phase (`check_size.py`,
  §17) or return to the owner decisions; do not run another round.

**The cut job.** After round 1 and before the fold-in, a separate Sonnet
pass (not the round-1 reviewer) is asked one question: "for each step, what
could the implementer decide alone?" Each answer is either a decision to pin
in that step or a reason to leave it open. Both go to the tracker's DISPOSITIONS field (§19a) with the round's
findings, which is where a later round and the owner read them. The pass
cuts as well as adds. **Fold-in growth.** A fold-in may not grow a step except
in its INTERFACES and ACCEPTANCE fields. **A new rule must name the rule it
replaces.**

**The bar for raising a finding.** Convergence is the goal and the cap is a
failure boundary, not a target: a loop that runs to its cap has usually spent
its last rounds finding better wording rather than new criteria. So the
reviewer is given the bar before it starts, and the bar is materiality. A
finding clears it if it changes a file set, a seam, the step order, or a
GATE. It fails if the answer to "and then what would be built
differently?" is nothing: a better sentence, a preference between two
workable forms, a section that would read better reordered, a rule that is
right and could be stated more strongly.

A material defect missed costs an amendment or a wrong step; a minor one raised costs every party a round and seeds the next round's seam, so converging with known blemishes beats removing them (history.md §2a).

**A round below the bar is a converged round.** If every finding of a round
fails the materiality test, the loop is finished: record them in the tracker's DISPOSITIONS field (§19a) as
noted and not actioned, stop, and dispatch step one. Do not fold them in and
run another round to see whether the fold-in was clean. That move is what the
cap exists to catch, and taking it deliberately is worse than hitting the cap
by accident.

**Rule.** The loop runs to one of those two conditions before the first step
is dispatched, one fresh independent reviewer per iteration, one input per
iteration, every finding dispositioned in the tracker's DISPOSITIONS field (§19a) before the next iteration
starts. The plan's loop closes on READY; the spec's closes on the signature
(§4). Log each round the way a diff review is logged (§8) — the run recorded
its plan rounds through the same CLI, with the agent field naming the tier
rather than a step's reviewer — so that "eight rounds" is a record rather
than a recollection.

**Amendment, 18 Oct 2026: the tier follows the input.** In the week of 11-18
Oct 2026 plan review ran 4-5 Opus rounds per plan, 44 runs in all, more than
all code review combined. Most of those rounds held the document against
itself, which does not need Opus. **Rule.** A *source* round holds the
document against source, spec, or code at HEAD. It runs on Opus and its prompt
carries `TIER: opus: plan source review`. An *internal-consistency* round
holds the document against itself. It runs on Sonnet. A consistency round is
still always followed by a source round (§2b). The two models and the default
cap come from `sdlc-review.json` (`planReview.source`, `planReview.consistency`,
`planReview.cap`; defaults opus, sonnet, 3). Read them with
`node <plugin>/src/hooks/review-config-cli.js plan-review`. The cap is not an
owner question and does not rise mid-run (see "The round cap" above).

Three failure modes were seen: churn, confirmation, and the unreviewed fix. No round reviews its
own fold-in: the next round reviews the document that contains it, and that holds only where its
input can see the kind of claim the fix wrote (§2b). A document still turning up new criteria one
round short of the cap is being rewritten, not reviewed (history.md §2a).

## 2b. The fold-in is the least-checked text in the document

Added 3 Sep 2026 from a four-round Assay plan, where the text a round added was twice the next round's defect (history.md §2b).

**The mechanism.** A finding is verified — that is what a round is for. The
fix is not. It writes a new claim that no round has seen: the round that asked
for it has already reported, and the next round reads a document where the
claim sits under a correction flag, which makes it look more checked than the
prose around it rather than less. A reader who trusts anything in a reviewed
document trusts its corrections most, and they are the only sentences in it
that nothing has read.

Round 3's input was internal consistency, which cannot see a factual claim about code, so its fixes survived until a source round by luck; the rules below make that a property (history.md §2b).

**Rules.**

1. **Run the checker before every round and before dispatch.**
   `check_citations.py` in this skill's base directory, run as
   `python3 <that path> <plan> <branch>`, resolves every citation against the branch the work will land on. It is
   mechanical, so it is a gate (§16), not a review criterion, and it costs
   seconds. Two fields exempt what a step has not written yet: a `NEW` file
   set exempts the paths and symbols in it, and a `TESTS FIRST` field exempts
   symbols only — the test file itself must still resolve, because a step
   writing a test into a file that is not there has a file-set defect worth
   catching. A citation reported that you believe is fine is usually in
   neither field: move it, rather than reading the gate as broken.
2. **Cite by symbol first, line second.** A symbol survives an edit above it
   and a line number does not. Where a plan is written on one branch and
   dispatched against another, give both.
3. **A fix that removes a claim beats one that adds a claim.** The finding
   already established that something was wrong, so deleting it is verified by
   the finding itself; replacing it introduces text nothing has read. A fix
   longer than the finding it closes is a smell.
4. **If a further round runs, the round after an internal-consistency round
   is a source round.** Generally: a round whose one input cannot see the
   class of claim the last round's fixes introduced is a round that lets them
   through, so choose the next input from what the last fold-in wrote rather
   than from a fixed rota. This selects the input of a round that was going to
   happen; it never adds one, and §2a's stopping rule still ends the loop —
   including on a fold-in nothing has re-read, which the checker in rule 1
   covers precisely because no round will.
5. **A correction flag means "reviewed, then rewritten".** Treat a flagged
   claim about code as unverified until a source round or the checker has seen
   it. The flag records that a sentence changed; it says nothing about whether
   the new one is true.

A resolving citation and a correct one are different properties and only the first is mechanical: these rules tighten the loop, none replaces a round (history.md §2b).

The mechanism above is from one run, and a second run that failed to reproduce it would be worth more than any argument here (history.md §2b).

Amendment, 4 Sep 2026: the orchestrator writing a step mid-run and a reviewer's supporting facts are unchecked text too, covered by rules 6 and 7 (history.md §2b).

**Rules, continued.**

6. **An inserted step's §16 block is dispatched unreviewed, so write it to be
   checked.** State its GATE as commands with expected output, and say in the
   dispatch that the block has had no review round: a disagreement with it is
   a DISAGREEMENTS entry (§19), not an error for the implementer to work
   around.
7. **A finding's supporting facts are as unchecked as a fix.** Verify the
   claims a FAIL rests on before acting on it, not only the defect it names —
   especially any claim about what the repository already contains, which is
   what decides whether the remedy is a fix or a remediation.

## 3. Freeze the target before building against it

The Assay scoring target (94 assertions) was frozen at step 82, before the first deriver existed, and every later step reproduced its slice byte for byte (history.md §3).

**Rule.** Where the deliverable is a deterministic artefact — a file, a
figure, a table reproducible byte for byte — the harness that checks the
output is written first and never imports the thing it checks. The target
freezes in its own commit. After that, a change to it is an amendment with a
date.

The import isolation is itself a committed test: one assertion that the
harness module's import graph excludes the package under test. Any form that
goes red when someone adds the import will do. It has to be committed rather
than observed, because in this run it had to be strengthened mid-session when
the generator's own tests began importing the generator.

**Where the deliverable has no such target.** A service, a UI, a model, a
hooks repository: nothing in them is reproducible byte for byte, and this
section does not transfer as written. What transfers is the ordering, and the
substitute is the acceptance-criteria set — written, independently reviewed
and frozen in its own commit before the implementation exists, with the thing
that checks it unable to import the thing it checks. What freezes is the
assertion set rather than the bytes; the amendment rule (§4) applies to it
unchanged. A plan whose deliverable has no frozen target says which artefact
plays this role, in §20.2. A plan that says nothing has quietly dropped the
strongest evidence this method produced.

**Where the deliverable is unchanged behaviour.** A migration, a large move,
any refactor whose whole claim is that nothing observable differs: the
acceptance criteria are "everything currently true stays true", which is not
a closed list, and an author who reaches for the paragraph above lands on the
suite baseline (§12) and has addressed nothing. The suite is what already
failed to cover the code being moved; that is why the code can be moved
wrongly and stay green. The frozen target for this shape is a characterisation
set: golden outputs and a snapshot of the public surface, captured at HEAD
over the code the plan will move, with its coverage *of that code* measured
and the command quoted (§6), frozen in its own commit before step one, and
named in every move step's GATE. It is step zero, and a refactor plan without
it has no gate on the risk that defines it.

One caveat on the sentence above about not importing what it checks. It is
literal for a byte-artefact harness and it is not literal here: a
characterisation test calls the moved function, and a component test mounts
the component. The property to keep is that the check observes the
deliverable through the interface the acceptance criteria are written in,
never through its internals.

## 4. The signed specification, and how amendments happen

The Assay spec was signed at step 79 and amended six times by step 93, none moving a fixture byte (history.md §4).

**Rule.** Sign the spec once, early, after an independent review. Expect
amendments; make them cheap by requiring only a dated line in the signature
section and a note of what moved. Never let an example in a signed document
disagree with the rule beside it: two of the first four amendments were
worked examples, and that is the single most common defect a signed document
has.

**What the spec is.** Three documents, three jobs, and the rules above lean
on all three while defining only one. The **spec** says what the deliverable
must be true of, in the deliverable's own terms. The **harness** checks the
spec's claims against an artefact and may not import what it checks (§3).
The **plan** says what to build, in what order, by whom (§20). A plan that
also defines correctness has no spec, and its amendments are indistinguishable
from its revisions — which is what makes the four amendments below auditable
and a plan revision not. One person signs the spec: the owner of §2.

The signature section, at the end of the spec:

```
SIGNED: <name>, <date>, against spec revision <n>, after independent
        review (READY, <reviewer>, <date>)

AMENDMENTS
- <date>: <what moved>. <why>. Fixtures moved: <none | the list>.
```

The block is a reduced form of the run's own signature section, promoting `Fixtures moved:` to a field (history.md §4).
An amendment is that one line plus the edit it describes; nothing else is
required, which is what makes it cheap enough to actually do. "Fixtures
moved" is the field that makes it auditable: four amendments by step 87,
none moved a fixture byte, and that is the sentence that let the frozen
target stay trusted across all four. An amendment that moves a fixture byte
is a re-freeze (§3) and is reviewed as one — the run's spec states that
rule more strictly still ("amending any of the above after signature ...
re-freezes the fixture"), and where the two readings differ, take the
spec's.

## 5. Every step's gate includes every class-level guard in the repository

Step 83's gate ran only the review tests and left a class-level guard red for two commits (history.md §5).

**Rule.** The plan enumerates the repository's class-level guard tests once,
in its working-constraints section, and every step's GATE line includes them.
Not "the step's own test file" but "the step's own test file plus the guards".
A step that extends a module must be told which invariants the repository
already enforces on that module's shape.

## 6. Never write a count before the measurement exists

Assay's plan held this rule; the two counts it did quote were wrong and were caught by the implementer measuring again (history.md §6).

**Rule.** Gates name the property, not the number. Where a number is quoted
as a fact, the step says how it was measured so the implementer can re-run
it, and the implementer does.

## 7. Sequential, one sub-agent at a time

The owner ordered sequential steps after two agents were started in parallel; parallel steps on one tree collide, and two test suites on one box have killed the host before (history.md §7).

**Rule.** At most one implementer and at most one reviewer at any moment,
and never two of either. Strict alternation was the run's first twelve steps;
the single permitted overlap and the three rules that make it safe are §7a,
which supersedes the stricter reading of this sentence. The orchestrator holds
the state — the tracker, §19a — and reads every report in full before
dispatching the next.

**Amendment, 18 Oct 2026: running a plan is orchestrator mode.** In the week
of 11-18 Oct 2026 the main Opus session was 54% of spend, and 67% of its cost
was inline work (reading, running, editing), not orchestration. **Rule.**
Running a plan puts the main session in orchestrator mode, which the
`orchestrator-mode` hook enforces. It denies main-session edits outside
handoffs, trackers, reports, plans, briefs, feature records and memory, and it
nudges after 8 inline commands since the last dispatch. Investigation that
chases a failure or a difference is a dispatch, not an inline run. The owner's
switch is `/sdlc:orchestrate off`.

## 7a. Where parallelism is allowed, and the rule that keeps it safe

Decided mid-run, 3 Sep 2026, after twelve strictly sequential steps. The
question was whether the review of step N can run while step N+1 is being
implemented. It can, under three rules, and the third is the one that makes
the first two safe.

1. **Overlap only when the file sets are disjoint.** The next step's declared
   files are checked against the diff under review before dispatch. If they
   touch, the pair runs sequentially. In the Assay run, steps 89, 90 and 91
   all extend the same module and test file and stayed sequential; the
   overlap began at 92 (a scoring tool against the CLI and its reference),
   then 93 (corpus artefacts against the scorer), then the second cross-run
   pin's fixtures against the first.
2. **Reviewers always run in a throwaway worktree** at HEAD with the staged
   diff applied (`git worktree add <dir> HEAD`, then pipe `git diff --cached --binary`
   from the main tree into `git apply --index` in the worktree), and run their
   tests there. `--index` is not optional: without it the worktree's index
   still equals HEAD, and a reviewer that reads the diff the way the agent
   definition here does — `git diff --cached -U10` — sees nothing at all and
   reviews an empty change. The prompt says where the diff is anyway (§21.2),
   because a reviewer should not have to infer it. The main tree never sees
   the reviewer, and the reviewer never sees the next implementer's
   half-written code. This holds even when nothing is overlapping: it keeps
   every test result attributable to one diff, and it removes the option one
   reviewer once took of stashing a file in the main tree. A worktree serves
   one round and is destroyed with it — see the fix path below for what
   reusing one costs.
3. **Commits are strictly sequential, by construction.** Step N's commit is
   made from the index, which holds N's staged diff and nothing else. Step
   N+1's edits stay unstaged in the working tree until N has landed; only then
   is N+1 staged. Commit order therefore follows step order whatever the
   agents' finishing order.

**When an overlapped review fails.** The reviewer does not make the fix; it
cannot (§10). A fresh implementer sub-agent is dispatched into the reviewer's
worktree with the step, the original report and the findings (§21.3), fixes
it there and re-runs the step's whole GATE in that worktree. A plain diff leaves
out new files, and they are lost with the worktree. So first, in that worktree,
list them (`git status --porcelain --untracked-files=all`), mark the fix's own
with `git add -N -- <paths>`, and check `git diff --binary --name-only` against
the fix report's FILES field. A file the report names and the list lacks (an
ignored one, say) stops the export. The fix is then
exported with `git diff --binary` there and applied to the main tree twice:
`git apply --cached <patch>` for the index and `git apply <patch>` for the
working tree. It conflicts only if the next implementer edited the same
lines, in which case that pair falls back to sequential.

**A worktree serves one round.** The fixed worktree is destroyed with the
export, and the next round gets a fresh one from HEAD with the new
`git diff --cached` applied. This is not tidiness. A fix agent's edits land
in that worktree's *working tree*, unstaged, so its `git diff --cached` is
still the previous round's diff — and `git diff --cached` is how a reviewer reads a
diff. Reuse the worktree and the next round reviews the code that already failed,
then returns a PASS that binds, through the main tree's index, to a diff
nobody read. That is §12's incident again, arrived at through hygiene rather
than a buffer.

A fix agent is an implementer, so §7's "never two of either" binds it: the
overlap ends when a review fails. If step N+1's implementer is still running
when N's FAIL arrives, the fix waits for it to report; nothing else is
dispatched until N has landed. This is the entanglement cost §7a's last
paragraph prices, and it is why overlap is not worth reaching for on steps
that share a file.

Reviews took three to five minutes and implementations ten to twenty-five, so overlap saves about a sixth of wall clock, and not on steps that share a file (history.md §7a).

## 8. The commit protocol

Stage in one shell call, commit in the next. The pre-commit hooks classify
the shell command and refuse one-breath forms; they also read the index, so
staging and committing together shows them the wrong index. The feature
hook merges touched files into the feature record and restages it during the
commit attempt, which changes the staged diff; the review hook now hashes
past that file, but the recipe changed mid-run and cost one blocked commit.

**The first commit attempt is part of the protocol, not a mistake.** Nothing
else produces the marker command: the recipe, with the hash pipeline already
written out for this index, is printed by the hook's own block message, and
so is the lock recording that a review was asked for this diff. The sequence
is therefore stage, attempt the commit once and expect the block, take the
recipe from the message, dispatch the review, run the recipe verbatim on
PASS, attempt the commit again. A run that reviews first and then goes
looking for a marker command has to compose the hash by hand, which is the
one thing the rule below forbids.

**What is staged, and by whom.** The orchestrator stages, and the list is
longer than the step's own files: the step's file set, the plan file where an
amendment landed, the previous
step's tracker block and report files (§19, §19a — they run one step behind),
and whatever the commit machinery has already restaged on its own. All of it
goes in before the commit attempt that produces the marker, because anything
staged afterwards changes the hash the marker is bound to and the commit
blocks. §19a carries this as a STAGE line per step, so it is a list to read
rather than a thing to remember.

**The commit command itself** is written out in the plan (§20.2), in full,
checked once against every gate the harness runs. This repository's, for
one, refuses a commit whose message -- `-m`, the `-F` file, or a heredoc on
`-F -` -- has no `Co-Authored-By:` line, unless `--trailer` adds one; a `-F`
file must be written by an earlier command, and at an absolute path when the
commit runs behind a `cd` or `git -C`. One blocked commit per run
while someone works that out is cheap; one per step is not.

**Rule.** Use the marker command the hook's block message prints, verbatim,
with the fourth line naming the reviewer agent and round. Never compose the
hash by hand. Run it on a review PASS only after the staged-hash compare of
SKILL.md section 2, step 5. Record every review round through the timing-log CLI, with the
step id as a key on the record (`step=<id>`), so a round can be joined to the
step and the commit afterwards: agent, round and verdict alone do not say
what was reviewed.

## 9. Review on every commit, sized to the diff

Per-commit review caught three small local defects the step tests had passed: a census total that could disagree with its counts, a zero-median group suppressing a member that moved 400 percent, and a spec example quoting the wrong policy file, which a phase-level review would have buried (history.md §9).

**Rule.** Round one on the everyday reviewer (Sonnet), whatever the change.
Any rerun after a FAIL on the deep reviewer (Opus). After `maxRounds` FAILs, stop
and ask. The heavy tier
(Opus) is for the plan's source rounds and the signed spec, where a defect costs an
amendment; it earned its cost there twice, which is why it is the default
there and an escalation, not a default, on a 50-line diff. The loop it runs
in, before the first step is dispatched, is §2a.

**The implementer's tier.** This section prices reviewers and says nothing
about the other side, which is how the run's own choice went unrecorded. The
rule is that the plan records it, in §20.2, and the default is the everyday
tier: a step written to §16 is execution, because §1 has already made the
design. A step that looks as though it needs the heavy tier to build is a
step the plan under-specified — spend the tier on the plan, where §2a is
already spending it, not on the step.

**The dispatch states the tier and the budget.** 17 implementer runs and 10
investigations in the week of 11-18 Oct 2026 went to Opus, because plans named
Opus or the dispatch named `model: "opus"`. On 19 Oct, runs over 100 calls
were 8% of implementer runs and 77% of implementer spend. **Rule.** The
implementer is the `sdlc:implementer` agent: Sonnet, 80 turns, and the
dispatch says so: `subagent_type: "sdlc:implementer"`, `model: "sonnet"`
(§21.1). An Opus implementer needs the owner's OK recorded in §20.2 and a
`TIER: opus: user asked` line in the prompt (the hook raises a confirm prompt for it).
The `agent-tier-gate` hook accepts only the categories plan writing, plan source
review, fail triage and user asked, and denies any other Opus dispatch. Plan writing is for
new plans only: folding findings into, revising or adding to an existing plan runs on Sonnet.

Reviewers are handed: the repo, the staged diff, the step's intent in one
paragraph, the single owners it must not duplicate, the specific things to
check numbered, and the FAIL criteria stated as a closed list. A reviewer
asked to "review this" finds style; a reviewer asked "does the emission loop
drop a non-tie-out" finds the loop.

## 10. Reviewers are read-only, and the definition makes it so

One reviewer stashed and restored a file to inspect the pre-diff state,
harmlessly, and disclosed it. It should not have had the option.

**Rule.** The reviewer agent definition forbids stash, add, checkout and
edits; the pre-diff state is read with `git show HEAD:<path>`. The
orchestrator verifies the index after every review that touched git at all.

Closed since: `agents/code-reviewer.md` forbids
`git stash/checkout/add/reset/restore` and any edit, so §15.4 is done rather
than pending. The consequence is the one this document used to leave open —
a reviewer that cannot edit cannot fix, so the fix path has to name someone
else, and does (§7a, §18.3, §21.3).

## 11. Red first, and say how

Every Assay step asked for red-first evidence on its refusal tests and got it, which is what separates a conservation check from a comment (history.md §11).

**Rule.** Every test that asserts a refusal is run red first: one failing run
of the named test before the implementation exists, and the report quotes the
failing assertion. Nothing more is asked of the implementer. A step block does
not ask for a mutation table, and the §19 report has no field for one.
Red is confirmed by the reviewer's spot check on one test (§21.2), or by a
once-per-phase step the plan names that runs mutation over the phase.
The reviewer is told the claimed red and confirms it from
the test body.

Evidence, 19 Oct 2026: 38 of 46 implementer reports in one run carried mutation tables (history.md §11).

## 12. The gating tools are part of the system under test

The Assay run's first commit skipped review: a 13 MB diff overflowed the hook's read buffer, an empty diff scored as trivial, and a PASS marker was written for code nobody had read (history.md §12).
Three passes on the hooks followed the same day; the incident is now a test.

**Rule.** Before a run of this kind, run the hooks' own test suites and read
their fail-open paths. A gate that fails open on large input is worse than no
gate, because it writes the marker.

Write the result down rather than merely reading it. Every suite red at HEAD
before step one goes in §20.4 with, for each, the step that turns it green or
the reason it is out of scope. Two things go wrong without that baseline: a
suite found red mid-run is indistinguishable from a suite this step broke,
and a GATE line naming a suite that was already red cannot be passed by the
step that names it — which is discovered by the implementer, mid-step, as a
plan defect (§18.2).

## 13. As-built is recorded as it happens, not reconstructed

In the Assay run each report ended with disagreements and open decisions, and the orchestrator appended about forty such lines to a tracker by step 88, so the closing documentation step will be assembled
from them, not from memory (history.md §13).

**Rule.** The report template asks for disagreements and open decisions by
name (§19). The orchestrator writes them down before dispatching the next
step. The plan's final step is the as-built record, and it is written from
the tracker.

## 15. What to change in the next plan

1. Put the class-level guard tests into every GATE line at plan-writing time
   (§5).
2. State every deriver's full signature and the convention shared across them
   (§1).
3. List the owner decisions in one section and ask them before dispatch (§2).
4. Make reviewer read-only-ness a property of the agent definition (§10).
   Done: the agent definition forbids it, and the fix path names a separate
   implementer (§18.3).
5. Run the hooks' own tests before the run and after any hook install (§12).
6. Budget by the measured cost: roughly one implementer plus two reviewer
   rounds per step, Sonnet for the gate, the heavy tier only for the plan's source
   rounds and the spec (§9).
7. Declare each step's file set in the plan, so the orchestrator can decide
   overlap by reading it rather than by guessing; reviewers in a worktree
   always; commits from the index only, in step order (§7a).
8. Write every step to the template in §16, including the fields the Assay
   run carried only by house style: the id, the file set, the owners, GATE
   and ROLLBACK. A step missing GATE cannot be closed; a step missing
   ROLLBACK cannot be undone by the next agent, which is the one that will
   have to.
9. Give the tracker a DECISIONS-OPEN field (§19a, §18.5) so a choice discovered at
   step 14 has somewhere to go that is not a stall and not a silent call.
10. Write the plan itself to the ten-section skeleton in §20. The Assay plan
    had those sections and this document did not name them, which is how a
    reader could follow every rule here and still produce a document with no
    working-constraints section and no definition of done.

## 16. The step, literally

Two of the ten fields, GATE and ROLLBACK, were observed in the Assay run; the other eight are promoted, each closing an incident named in §§1-15 (history.md §16).

A step that omits a field names the decision its implementer will have to
make instead. A field that genuinely does not apply says so in one word
("ROLLBACK: none, additive"), so that a reader can tell a considered
omission from a forgotten one.

```
**<id>. <one sentence: what exists after this step that did not before>**
<NEW|EXTEND> <every path this step may touch, exhaustively>. The plan file,
the feature record and the tracker are never listed and never counted
(§20.2). No tag on the id unless §20.2 gives it a legend (see Terms).

WHY NOW (optional, one paragraph): the defect or the gap, measured, with
the command that measured it. A number here says how it was measured (§6).

WHAT TO BUILD:
- <the decisions, already made>: signatures with argument and return
  shapes; the owners to import rather than reimplement, by path; the
  convention shared with sibling steps; what happens in the edge case
  the reviewer will ask about.

IMPORTS (single owners; reimplementing one is a FAIL):
- <path>: <what it owns>

ASSUMES LANDED: <step ids, or "nothing beyond HEAD">
MUST NOT TOUCH: <the declared file sets of the sibling steps this one
could plausibly be confused with, by step id and path; or "none". Not a
guess at what a reader might expect: the list is drawn from the other
steps' file sets, which is why they are declared — and which is why this
field is filled last, after every step has one.>

TESTS FIRST: <the test files and the assertions that must be red before
the implementation exists; red is one failing run of the named test, quoted
in the report (§11). Nothing beyond that run. At most eight test functions
for the step, table-driven where three or more cases share a shape: name the
table, its columns and its rows.>

GATE: <every condition, each mechanically checkable by a reader with a
shell, joined by "and". Includes the repository's class-level guards
(§5). Names properties, never counts (§6).>

REVIEW: <the reviewer's brief for this step (§9): the specific things to
check, numbered as questions a reviewer answers one by one, and the FAIL
criteria as a closed list. Everything whose answer could differ between
two competent readers belongs here rather than in GATE. This field is
pasted into the reviewer's prompt verbatim (§21.2), so it is written to be
read by the reviewer, not about it.>

ROLLBACK: <"a single `git revert` of this step's commit" where the step is
additive and self-contained — those words, not a sha, which does not exist
when the step is written — or, where a single revert is not enough, the
revert order, what must be reverted with it, and why a partial revert is
worse than none>

BUDGET: <the tool calls (about 40 or fewer, §17), the wall clock this step is expected to cost and the number of
reviewer rounds expected. The run's baseline: implementations ten to
twenty-five minutes, reviews three to five, one implementer pass and one
or a few rounds (§7a). The field earns its place on the steps that break
that baseline, so name any measurement, sweep or regeneration that will
take materially longer, with its expected duration and what it is waiting
on. A step that reads "1 + 2" like every other step has said nothing.>
```

**GATE, defined.** A GATE line is a conjunction of conditions, each of which
a reader can settle the same way twice. Most are settled by running
something and comparing: "the suite is green" is not a gate, `pytest -q
tests/test_x.py` exiting zero is; "coverage is good" is not, "the
named table tests pass and the hook's branch threshold holds on the
step's files" is.

A step whose output is prose or visual — the as-built record, a reference
page, a signed spec, a screen a person has to look at — cannot be gated that
way, and the run's closing step was exactly that. Its gate is a named reader
confirming a closed list of properties: "an independent reviewer confirms
that every entry in the tracker appears in the record, that every path named
resolves, and that no number appears without the command that produced it".
The list is the gate; "reads well" is not, and neither is "looks right". The
named reader may be the owner, and for user-facing work usually is. Where
such a step also has a mechanical half, both halves are in the GATE line, and
they close at different times: see §18.1.

What a named-reader condition must not become is a screenshot pinned as a
byte target. That converts the half of the work most likely to change into a
frozen artefact, and every later step then fails a gate for being an
improvement.

What does not belong in a gate is a condition whose answer could differ
between two competent readers. That is a review criterion, and it goes in
the step's REVIEW field, which *is* the reviewer's brief for that step: §9
says what a brief contains, §16's template holds it, and §21.2 is the prompt
it is pasted into. Before this had a field, "goes in the reviewer's brief"
named no artefact and the brief was whatever the orchestrator typed.

**Running the full suite.** A plan names one full-suite command, verbatim, in
its working constraints (§20.2). Where the repo has a verify command, it is
that one, with coverage.
Keep it on one line and join suites with `&&` only: nothing after the list, no suite in the background.
A full suite runs only through `suite-stamp.js run`, which lets one run per host
go at a time; the rest print `WAITING` and wait. Run it as a background command:
wait plus run can pass the 10 minute foreground limit. The orchestrator writes it to a file and puts that
path and the path of `suite-stamp.js` (`tools/`, two levels above this skill's
directory) in every implementer and reviewer prompt. It is run as
`suite-stamp.js run --cmd-file <file>` and reused with `check`: a green run
counts until the tree or the command changes, or an hour passes. `check` puts
back a `coverage.xml` the run wrote if it was changed or deleted since; one the
run did not write is not restored, and a change to it means the suite runs
again. Writing
`run/tracker.md` or a report under `run/reports/` (§19) does not change the
tree it compares; a tracker kept anywhere else does.

**Which tests a gate runs.** In a repo whose `.claude/sdlc-review.json` has
`"affectedTestGates": true`, a step's GATE names the tests affected by its file
set and the class-level guards (§5), not the full suite. The full suite is a
GATE condition of the last step only, and runs again before the PR. A failure
it finds there is fixed there. Without the key, gates are written as before.

**Rule.** Every step is written to this template. The eight promoted fields
are the point of it: each closes an incident named above, and the run that
carried only the other two is the run in which those incidents happened.

## 17. How big a step is

The Assay run's steps ranged from a twelve-line fix to a full day's re-pin sweep that said it was likely two commits (history.md §17).

**Rule.** One step is one reviewable diff: one commit, one GATE, one
implementer pass. The test an author applies before writing it:

- Its file set is declared and does not grow during implementation. A step
  that discovers a new file it must touch has found a missing prerequisite,
  and says so rather than absorbing it.
- Its GATE can be checked without running anything the step did not build or
  name.
- A reviewer can hold the whole diff in view. Count the implementation
  only: tests, fixtures and generated artefacts are excluded, because a
  hook and its suite in this repository routinely pass 500 changed lines
  together and are still one step. If the implementation alone approaches a
  few hundred lines, ask what the second step is. The other three tests
  decide more often than this one; where they disagree with the count, they
  win.
- Its ROLLBACK is a single revert, or the step declares the revert order and
  why a partial revert is worse than none. The run's re-pin step was the
  second kind: reverting the regeneration without the sweep leaves the
  re-pinned numbers asserting against the old bytes, which is a red suite
  rather than a rollback. That is permitted and it is also a signal, since
  that step said in its own text that it was likely two commits.

- Its TESTS FIRST needs at most eight test functions. A step that needs more
  is two steps.
- Near-limit rule, for the plan writer: when a step touches a function
  scoring 12 or more, the step's TESTS FIRST includes a pinning test that
  passes on the unchanged function, and the extraction happens inside the
  same step and commit. When the pin needs its own commit (it is large, or
  it must land before other work), write it as its own step ahead of the
  change. The implementer prompt never asks for two commits.
- An implementer finishes it in about 40 tool calls or fewer. Cost grows
  with every turn, because the whole context is re-read each time: runs over
  50 turns were 54% of implementer spend. A step expected to exceed 40 splits
  before dispatch. The plan review flags any step that does.

A step that fails any of these splits, and the split is written into the plan
before dispatch, not discovered by the implementer. A second commit from one
step is the signal only when the work needed a file outside the step's set or
a missing prerequisite (§18.6). A review finding inside the set is a fix round
on the same commit (§18.3), not a second commit.

**The plan has a cap too.** `check_size.py` owns the cap values; this
section quotes them by name. A line is at most MAX_LINE_CHARS characters and a
plan has at most MAX_STEPS step blocks; a breach of either exits 1 with one
line per breach. A step block over STEP_BUDGET_BYTES, or a plan over
PLAN_BUDGET_BASE plus STEP_BUDGET_BYTES per step, prints a NOTE and does not
change the exit code. The two byte budgets are advisory until the §16
template lands (phase 2 of the plan-spec redesign). Plans of 150-450 KB went 3-5 review rounds and never
converged; the one 86 KB plan converged in 3 (19 Oct 2026). A plan over a cap
is split by phase, each phase its own plan, not made longer.

## 18. Done, and what to do when it is not

### 18.1 Done

A step is complete when all of these hold. The orchestrator checks them
before dispatching the next step; the list is short enough to check.

1. GATE passes, every condition, run by the implementer and quoted in the
   report.
2. The review returned `TDD_GATE: PASS`, and the review round is recorded
   against this step's id (§8, the timing-log CLI).
3. The commit landed, made from the index alone, in step order (§7a.3).
4. The feature record carries the step's files. Its history line for this
   commit is not part of this check and cannot be: the sha does not exist
   until the commit does, so the line lands with the next commit — the same
   one step behind as the tracker block (§19a).
5. The report's disagreements and open decisions are in the tracker (§13).

Nothing here is "the owner has seen it" as a feeling. A closed list of
properties that a named reader confirms *is* checkable and is a gate (§16);
what is not checkable is unstated approval, which is why the Assay plan's own
definition of done says so explicitly rather than listing it.

**A named-reader condition does not hold up the commit.** The mechanical half
of the step's GATE closes the step and the commit lands on it; the reader's
half becomes an AWAITING READER entry in the tracker (§19a), cleared at the
break where §20.3 says those are batched. This is the one place where a step
is done for the purpose of §7a.3's commit order and not yet done for the
purpose of the plan, and the tracker is what holds the difference. Without
it, a step waiting on a person blocks every commit behind it, and an author
avoiding that pushes all judgement into a closing acceptance step — the
phase-level review §9 exists to argue against.

### 18.2 The GATE fails

The implementer reports, and does not commit. A failing gate is one of three
things, and the report says which: the implementation is wrong (fix and
re-run); the gate was wrong (a STOP-AND-REPORT finding, because a wrong gate
is a plan defect and the plan is amended, §18.5); or a prerequisite did not
land (the step was dispatched too early, and ordering is the orchestrator's
error to fix).

### 18.3 The review fails

Round one is the everyday reviewer, whatever the change. Any FAIL reruns on
the deep reviewer once the fix is in. After
`maxRounds` FAILs, stop: do not dispatch another review. Show the open items and ask
the owner to choose between fixing and accepting with the gap named in the
commit message (§9). The run has a bounded number of rounds per step by
construction, which is what stops a step consuming a day of reviewer time.

**A finding inside the step's file set is a fix round, not a new step.** If
the fix touches only files in the step's declared set, it is that round's fix
on the same commit: fresh fix agent, same review, same §18.3 path. An inserted
step (§18.6) is for a finding that needs a file outside the set or a
prerequisite the plan lacks.

**Who makes the fix.** Not the reviewer: it cannot edit (§10). Not the
original implementer: its context is gone by the time a review returns, and
re-establishing it costs more than the fix. A fresh implementer sub-agent is
dispatched with the step, the original report and the findings verbatim
(§21.3). It fixes, re-runs the step's *whole* GATE rather than the failing
condition, and reports to §19 with the round number. Under §7a it works in the
reviewer's worktree, which is destroyed when its fix is exported — a worktree
serves one round, and the next round gets a fresh one (§7a); otherwise it works in
the main tree, with the diff still staged. The orchestrator does not make the
fix itself: an edit with no report behind it is the unauditable move §18.4
exists to prevent, and it is worse here because a review round is attached to
it.

**What a later round reviews.** The whole staged diff, not the fix delta. A
reviewer shown only the delta cannot see what the fix broke, and the marker
binds a PASS to the hash of the entire staged diff in any case (see Terms),
so a PASS earned on a delta is a PASS bound to a diff nobody read — §12's
incident with the read buffer replaced by a choice. A later round is dispatched
with the same REVIEW field plus the previous round's findings and the fix report, so
the reviewer can check the specific claim that each finding is closed as well
as the diff as a whole.

**Committing an owner-accepted gap.** The other exit from `maxRounds` FAILs is the
owner accepting the gap, and nothing had said how that commit happens: after
a FAIL there is no PASS marker, and the gate blocks — correctly, because
nothing passed. An acceptance is therefore an override of the gate, and it is
written down three times or it is indistinguishable from a review that never
ran, which is §12's failure with a person where the read buffer was. The
owner authorises the marker; it is written by the same tool command as a
PASS, with the tag naming the acceptance rather than a pass
(`code-reviewer:round2:ACCEPTED`, the tag being free text on the marker's
last line); the gap is named in the commit message; and the tracker's step
block records ACCEPTED WITH GAP and quotes the finding verbatim (§19a). No
agent may take this exit on its own: an accepted gap with no owner behind it
is a gate that failed open.

### 18.4 The step turns out to be wrong

Not "the implementation is wrong" but "the step should not be built as
written". The implementer stops before committing, reports what it found
with the evidence, and proposes the amendment. It does not redesign the step
and build the redesign: that is the one move that makes a run unauditable,
because the plan and the tree then disagree with nobody recording it.

**The boundary with 18.5.** A choice inside the step's stated scope is 18.5:
take the conservative option, record it, continue. A choice that changes
what the step delivers, its file set, its signatures, or its gate is 18.4:
stop and report. The test is whether the step as written is still true after
the choice. If it is, you chose; if it is not, the plan did, and the plan
has to say so.

### 18.5 A decision surfaces mid-run

§2 resolves the owner's decisions before dispatch, and in the Assay run that
was worth twelve steps with no wait states. It will not catch every one.

**Rule.** The tracker carries a DECISIONS-OPEN field (§19a), empty at the start. An
implementer that hits a choice it cannot make from the plan writes the
question there, with the options and what it would cost to be wrong, takes
the conservative option, records the call in its report, and continues. The
orchestrator surfaces the question to the owner at the next natural break,
not mid-step. A decision that cannot be taken conservatively is a stop: those
are rare, and they are the only legitimate stall.

Amendments to the plan follow the spec's rule (§4): a dated line saying what
moved and why, in the plan, in the same commit as the code that depends on it
where there is such code.

### 18.6 A step is inserted mid-run

In three runs on 19 Oct 2026 inserted steps nearly doubled the commit count, mostly from findings that needed a fix round and not a step (history.md §18).

**When a finding is a fix round.** The fix stays inside the step's declared
file set. It is a fix round on the same commit (§18.3): a fresh fix agent, the
same review. No new id, no new §16 block.

**When a finding is an inserted step.** The fix needs a file outside the
step's set, or a prerequisite the plan lacks. Only then is a step inserted.
The signal in §17 (a second commit from one step) applies to this case alone.

**Advisories and should-fix items outside the set.** Do not insert a step for
each. List them in the tracker as they arrive and batch them into one
close-out step per phase, written into the plan before it is dispatched.

**Rule for an inserted step.** It is a step. It gets an id formed from its
predecessor's with a letter suffix, so that no existing cross-reference
moves; the run's plan already carries ids of that shape (78b, 94b, 96b). It
gets a full §16 block written into the plan *before* it is dispatched, a dated
line under §18.5 saying what asked for it, its own GATE, its own review, and
its own tracker block. It is not an enlarged predecessor: absorbing the work
into the step that provoked it is how a step's file set grows during
implementation, which §17 forbids. Its block is dispatched unreviewed (§2b,
rule 6), so write the GATE as commands with expected output.

## 19. The implementer's report

Every field below but BUDGET USED was in the Assay reports and each was read (history.md §19).

```
STEP: <id>
GATE: <each condition, the command run, the result>
RED FIRST: <the assertion, the failure text before the implementation>
FILES: <touched, against the declared set; any difference is a finding>
DISAGREEMENTS: <where the plan, the spec, the harness and the code
disagreed, each with a path and what was done>
DECISIONS THE PLAN LEFT OPEN: <each, the option taken, why it is the
conservative one>
MEASUREMENTS: <every number this step quotes, and the command that
produced it>
BUDGET USED: <against the step's stated budget>
NEXT: <anything the next step should know that the plan does not say>
```

**Rule.** The orchestrator reads every report in full before dispatching the
next step (§7), and appends DISAGREEMENTS and DECISIONS to the tracker
before it does (§13). A report that says only "done" has cost the run its
as-built record.

**Where reports live.** A report that exists only in a sub-agent's final
message is gone the moment the orchestrator's context turns over, and three
prompts paste from it after that point: the reviewer is given RED FIRST
(§21.2), a fix round is given the whole report and the findings (§21.3), and
the next implementer is given NEXT (§21.1). So reports are files in the
repository, beside the tracker, one directory for the run:

```
run/tracker.md                                  (§19a)
run/reports/<step id>-implementer-<round>.md    (this template; the implementer writes it)
run/reports/<step id>-fix-<round>.md            (a fix round's report, same template)
run/reports/<step id>-review-<round>.md         (the reviewer's report; the orchestrator writes it)
```

**Amendment, 18 Oct 2026: the implementer writes its own report.** The
orchestrator was copying implementer reports into files itself, paying Opus
output rates for a copy. Now the implementer writes its report to
`run/reports/<step id>-implementer-<round>.md` (a fix agent, to
`<step id>-fix-<round>.md`) with the file tool, and returns the path plus a
five-line summary (§21.1). The orchestrator reads that file in full and does
not rewrite it. A reviewer is read-only (§10), so the orchestrator still
writes `<step id>-review-<round>.md` from the reviewer's final message, before
dispatching anything else. The files land with the tracker, one step behind
(§19a). The tracker's step block names the files rather than
repeating them, which is why it carries no RED FIRST, MEASUREMENTS or NEXT
of its own. A prompt that says "verbatim" means from these files.

## 19a. The orchestrator's tracker

The run kept its state in a scratch file nothing backed up, so a fresh orchestrator given the plan alone could not have said which step was in flight (history.md §19a).

One header block for the run, one block per step appended as the step closes:

```
RUN: <plan path>, revision <n>. Branch: <branch>. Started: <date>.
BUDGET: <the plan's total (§20.7), and what is spent>
IN FLIGHT: <step id and what is dispatched — implementer, reviewer, fix
  round n — or "nothing">
TREE: staged <step id | nothing>; unstaged <step id | clean>. Worktrees
  open: <path, whose step, whose round | none> (§7a.2)
DISPOSITIONS: <per review round, including the cut job's output: each finding,
  accepted and where it landed, or rejected and why; a round is named by its
  kind (source round 1, cut job, seam-scoped round n, document review)>
DECISIONS-OPEN: <empty at the start; each choice an implementer made
  mid-run, with the option taken and why it is conservative (§18.5)>
AS BUILT: <written last, from the STEP blocks below, never from memory (§13)>

STEP <id>: <state, from the list below>
  commit:  <sha, once it exists>
  gate:    <each condition and the report's quoted result>
  reviews: <agent, round, verdict, minutes> per round (§8; the log carries
           no minutes, so these come from the orchestrator's own clock —
           see Terms)
  reports: <the report file per round> (§19)
  stage:   <everything the orchestrator stages for this commit: the file
           set, the plan if it was written to, the previous step's tracker
           block and reports, whatever the machinery restaged> (§8)
  files:   <touched, against declared; any difference and what was done>
  disagreements: <each, with a path and what was done> (§13)
  decisions:     <each, the option taken, why it is conservative> (§18.5)
  budget:  <used against stated>
```

The three run-level fields after TREE (DISPOSITIONS, DECISIONS-OPEN, AS BUILT)
are what a T1 or T2 plan's §20.8, §20.9 and §20.10 used to hold. A plan no
longer carries those sections; §20.8-10 remain below as pointer stubs so old
references resolve. A review or a decision lands in one file the orchestrator
already rewrites, not in a plan that is under review.

The states are exactly the exits §18 produces, and no others: IN FLIGHT;
GATE FAILED (§18.2, not yet reviewed); STOPPED — PLAN (§18.4, awaiting the
owner); FAILED ROUND n (§18.3, in the fix loop); ACCEPTED WITH GAP (§18.3,
the owner's override, with the finding quoted); AWAITING READER (§18.1, the
mechanical half landed, the named-reader condition open, with the break it is
batched to); PASS; SUPERSEDED (the plan was amended and the step reissued,
§18.5, naming the id that replaced it).
A state not on that list is a state no rule in §18 can produce, which means
either the run has left the method or §18 owes it an exit.

**Rule.** The tracker is sufficient to resume the run from cold. A fresh
orchestrator given the plan and the tracker and nothing else knows which step
is in flight, what is staged, which worktrees are open, which review round it
is on, and what every landed step decided — without reading a transcript.
Anything an orchestrator knows that is not in the tracker is state the run
will lose, and a 21-step run outlives any single orchestrator's context, so
it will lose it.

**It is committed, and it lands one step behind.** The tracker is written
into the repository, not scratch, so the as-built record (§13, the AS BUILT field) grows
in the history rather than in a temporary directory. But a step's block
cannot ship in that step's own commit, and the reason is the marker: `commit:`
and `reviews:` are only known once the review has passed and the commit
exists, and staging anything after the marker is written changes the staged
diff the marker's hash is bound to — the commit then blocks, which is §8's
feature-record incident with a different file. So step N's block is appended
once N has landed and ships with N+1's commit, exactly as the feature
record's own history line does (§18.1.4); the last step's block ships with
the as-built commit. The header block is not subject to this — the
orchestrator rewrites it before each dispatch, while nothing of the next
step is staged — which is not the same as nothing being staged at all, since
the machinery's own files are routinely sitting in the index by then.

Excluding the tracker from the marker's hash would also work but needs a fixed path and a hook change, so one step behind is the rule (history.md §19a).

Like the plan file and the feature record, the tracker is never listed in a
step's file set and never counted against it (§20.2). On a small change there
is no separate tracker at all: the plan file carries a status line per step
(§22).

## 20. The plan's own skeleton

The Assay plan had nine numbered sections and an unnumbered as-built section; this list names what each had to do, with DECISIONS-OPEN promoted (history.md §20).

Which sections a plan carries depends on its tier (SKILL.md section 0):

| Tier | Sections carried |
|---|---|
| T0 | 1, 2, 7, and the status lines (§22) |
| T1 | 1, 2, 3, 4 with the seam table, 5, 6 (optional), 7 |
| T2 | The index: 1, 2, 4 and the landed commits. Each phase plan: the T1 list, 6 optional |

Sections 8, 9 and 10 are not carried by any tier: they live in the tracker
(§19a), and their entries below are pointer stubs only. Section 6 (What NOT to
do) is optional: a T1 plan or T2 phase plan keeps it as a short list of named
wrong turns where there are any, and omits it otherwise. The numbering below
does not change with the tier; a plan that omits a section leaves the number
unused.

1. **What this delivers, and what it does not.** The second half is the one
   that gets skipped and the one that stops scope drift at step 12.
2. **Working constraints — read before the first step, they apply to every
   step.** The repository's class-level guard tests (§5), the commit
   protocol (§8) written out as the exact commit command that passes every
   gate this harness runs, the single owners nothing may reimplement, the
   implementer's tier (§9; the line defaults to "Sonnet (§9)", and an Opus
   implementer needs the owner's OK recorded on that line), and anything true of
   every step. A step repeating a working constraint is a step that will
   drift from it.
   Four facts about the harness belong here too, because a step is
   dispatched into a harness and not into a vacuum. Which file extensions
   the gates actually see: a step whose whole diff is invisible to them gets
   no review at all, and a step is not written where the gate cannot see it.
   That the gates read every Bash command in the session, a sub-agent's
   included: so an agent writes files with a file tool rather than a
   heredoc, and keeps `$(` out of any command that also names a commit.
   And that a sub-agent's working directory resets between commands, so
   every command outside the repository root carries its own `cd`. Each of
   these otherwise costs one blocked command and one puzzled reading of a
   hook message, per agent, for the length of the run.

   The fourth costs more than a blocked command, which is why it ships as
   code rather than as advice: a script that applies several anchored edits
   by reading, substituting and writing one file at a time leaves the
   earlier edits on disk when a later anchor misses, and exits reporting
   only the anchor that failed. The document is half-edited and nothing says
   which half. Use `edit_doc.py` in this skill's base directory, which validates
   every anchor before writing anything: `apply_edits` for one file, and
   `apply_edits_multi` when the change touches several, because the
   single-file form decides one file at a time and two calls to it can still
   half-apply a change. An implementer writing to the tracker's DECISIONS-OPEN field, an
   orchestrator writing the tracker and every review fold-in all edit
   documents this way, and under an unattended authorisation nobody is
   watching when one goes wrong.
   Four paths belong here by name, as always permitted, never listed in a
   step's file set and never counted against it: the plan itself (an
   amendment lands there), the feature record (the
   commit machinery rewrites it mid-commit, see Terms), the tracker (an
   implementer writes to its DECISIONS-OPEN field, §18.5), and the
   run's report directory (the orchestrator writes the tracker and the
   review reports, one step behind; an implementer writes its own report
   there; §19 and §19a). Each appears in some step's diff without being any step's
   work — nothing "rewrites" the tracker but the orchestrator, which is
   exactly why it needs naming here — and without this line every step's
   FILES field is a finding against itself (§19). If the plan tags its step
   ids, the legend goes here, or the tag goes (see Terms).
3. **Owner decisions — named, with where each bites.** Every point only the
   owner can settle, each with its options priced and the step it blocks
   (§2). Answered before dispatch; the answers recorded here, in this
   document, so the record of why sits beside the work. One answer is
   recorded here on every plan: the standing authorisation to stage, commit and dispatch
   fixes unattended, quoting the harness rules it overrides (§2). The review-loop
   cap is not asked (it is `planReview.cap`, §2a); a round past it is never
   allowed, and the later-round trigger and what it examined are recorded in the tracker's
   DISPOSITIONS field (§19a), not here. Where any step carries a named-reader condition (§16), a second: which steps those
   are and at which breaks the owner clears them. Unbatched, they are read
   one at a time and the run waits on a person per step; unnamed, they are
   discovered at the end, which is the acceptance-step failure §18.1
   describes.
4. **Order and seams.** What must exist before step one, and the
   order the steps run in with the reason where it is not obvious. This is
   where a step's ASSUMES LANDED is checked against reality. Where the
   deliverable has a frozen target (§3), the first three steps are named
   here in order — the spec signed (§4), the harness written with its
   import-isolation test committed, the target frozen in its own commit —
   and every later step's ASSUMES LANDED names the freeze. Where it has no
   such target, this section names what plays that role instead (§3) — and
   where the deliverable is unchanged behaviour, that role is played by the
   characterisation set of §3, captured and frozen as step zero before any
   move, with its measured coverage of the code to be moved quoted here. It
   also carries the suite baseline (§12), which is a different thing and
   does not substitute for it: every test suite red at HEAD
   before step one, each with the step that turns it green or a note that it
   is out of scope. §20.7 then excludes the out-of-scope ones by name, so
   the definition of done does not rest on a suite nobody intended to fix.

   **The seam table** is defined here once, and every other section quotes it
   rather than restating it. One row per artefact that crosses between steps
   (a file, a function signature, a schema, a constant); columns exactly:
   `artefact, producer, consumer, shape`. Producer and consumer are step ids;
   shape is the signature, format or keys, precise enough that the consumer's
   step can be written without opening the producer's. A seam with no consumer
   is dead; a consumer with no producer is a missing step. A later round of the
   review (§2a) is scoped to the rows the previous fold-in changed.
5. **The steps.** Each to the §16 template.
6. **What NOT to do.** The plausible wrong turns, named, with why each is
   wrong. Cheaper here than in a review of the diff that took one.
7. **Definition of done.** For the plan as a whole, in the same style as a
   step's GATE: literal commands and their expected results, grouped if the
   plan lands in stages, with the one full-suite run named and placed. The
   run's plan put its three blocks in reading order and said which held the
   single full-suite run.
8. **Review findings — disposition.** *Pointer stub: a plan does not carry
   this section. It lives in the tracker's DISPOSITIONS field (§19a); the
   heading remains so references to §20.8 resolve.* Each finding from each
   plan review, and what was done: accepted and where it landed, rejected and why,
   grouped by round. This is what makes the eight review rounds of §1
   auditable rather than folklore, and it is also the loop's own stopping
   rule: §2a ends when a round's findings all name classes already in this
   section, which is a question this section answers and memory does not.
9. **DECISIONS-OPEN.** *Pointer stub: a plan does not carry this section. It
   lives in the tracker's DECISIONS-OPEN field (§19a).*
   Empty at the start; §18.5 fills it mid-run.
10. **As built.** *Pointer stub: a plan does not carry this section. It lives
    in the tracker's AS BUILT field (§19a).* Written
    last, from the tracker, never from memory (§13).

**Rule.** A plan carries the sections its tier lists in the table above, and no
others; sections 8, 9 and 10 are pointer stubs, not plan sections. Of the tier's
sections, 1, 2, 3, 4 and 7 (where the tier carries them) are written and
independently reviewed before the first step is dispatched. The records that
sections 8, 9 and 10 describe grow in the tracker (§19a): dispositions with
each review round, DECISIONS-OPEN and AS BUILT during and after the run. A plan
missing section 2 will have its constraints rediscovered per step, which is the
§5 incident; a plan missing section 7 cannot be finished, only abandoned.

**Size.** The skeleton holds one phase. A plan that breaches MAX_LINE_CHARS or
MAX_STEPS is split by phase (T2), each phase its own plan with its own tier's
sections (§17; `check_size.py`). The byte budgets, STEP_BUDGET_BYTES and
PLAN_BUDGET_BASE, are advisory NOTE lines and do not force a split. Plans of
150-450 KB never converged in review; the one 86 KB plan did, in 3 rounds
(19 Oct 2026).

## 21. The four dispatch prompts

§9 says what a reviewer is handed and §16 says a step names the decision its
implementer must make, which together imply that the step text is the prompt.
It is not, and treating it as one left this run's prompts as whatever the
orchestrator typed that time — the one artefact of the run with no form at
all, and dispatched at least twice per step for every step of the run. These
are the forms. Each names what is
pasted and from where: an orchestrator filling one in is copying, not
composing, and anything an agent needs that is not in its prompt is state the
run is carrying in someone's memory (§19a).

### 21.1 The implementer

Dispatch: `subagent_type: "sdlc:implementer"`, `model: "sonnet"` (§9). The
Agent call states both; the prompt below is what goes in its `prompt` field.
An Opus implementer adds a `TIER: opus: user asked` line to the prompt (the gate
prompts the owner to confirm), and only with the owner's OK recorded in §20.2.

```
You are implementing one step of <plan path>, revision <n>. You implement
this step and nothing else.

THE STEP, verbatim:
<the step's §16 block, every field, unedited>

WORKING CONSTRAINTS, verbatim:
<the plan's §20.2, a page of at most 60 lines>

WHAT THE PRECEDING STEP LEFT YOU:
<the NEXT field of the preceding step's report, verbatim (§19), or
"nothing">

PRIOR REPORT (only if the step needs it, at most one):
<one path under run/reports/, or omit the line>

Rules for you specifically:
- Touch only the paths in the step's file set. It does not grow during
  implementation (§17). A file you must touch that is not listed is a
  missing prerequisite or a step the plan owes the run: stop and report it
  (§18.4, and §18.6 if the answer is a new step). Do not absorb it.
- Do not stage and do not commit. Leave the work in the working tree; the
  orchestrator stages and commits, in step order (§7a.3, §8).
- Write files with the file tool, not a heredoc, and keep `$(` out of any
  command that also names a commit: this harness's gates read your Bash
  commands and refuse those shapes (§20.2).
- Write program names literally in shell commands. No `$VAR` or `$(...)` as
  the command word. The commit gate blocks it when the command also mentions
  git.
- Every loop ends on bad data. It has a bound, or it raises on the value that
  would stop it advancing. Test one bad input.
- A message states only what the code checked. Give the values seen. Mark a
  cause as "likely" unless it was checked.
- Your working directory resets between commands. Every command outside the
  repository root carries its own `cd`.
- Run the named TESTS FIRST test once, red, before the implementation
  exists, and quote the failure text (§11). Nothing beyond that run.
- Run the whole GATE yourself and quote each condition's command and result.
- Full suite: `node <suite-stamp> run --cmd-file <file>`, only if your GATE
  names it (§16, "Running the full suite"). Run it as a background command;
  it may wait for another run. Wait for it to finish before you end your turn.
  If the suite is still running after 6 wait calls of about 9 minutes, it did
  not finish: not a pass and not a red gate. Report it as did not finish. This
  is the one exception to waiting: end your turn, and say in the report that the
  suite may still be running and holding the host lock.
  Exit 2 with a `suite-stamp:` line that says the suite was not run means it did
  not run, not a red gate.
- Tests follow `agents/code-reviewer.md` 2.2-2.7; at most eight functions;
  a case is a row.
- Test-writing rules (Sonar S5778, S9073, S9002, S8993, S8999):
  one call inside `pytest.raises`, arguments set up first; always `match=`;
  one condition per `assert`; `tmp_path` in function-scoped tests (not
  `tmp_path_factory`); fixtures passed as parameters (not
  `request.getfixturevalue`); `pytest_plugins` only in `conftest.py`.
- Every function stays at most 15 complexity. Split by named intent, not by
  line count.
- Near-limit rule: when the step touches a function already scoring 12 or
  more, work in this order inside the one step, without a commit. First
  write a pinning test for the function and run it green on the unchanged
  function. Then extract a helper with no behaviour change and run the pin
  again. Then make the step's change. The orchestrator makes the one commit
  for the whole step. If the step cannot be done this way, stop and report
  (§18.4); do not commit.
- A choice inside the step's stated scope: take the conservative option,
  record it in your report, continue (§18.5). A choice that changes what the step delivers, its file set, its
  signatures or its gate: stop before committing and propose the amendment
  (§18.4). The test is whether the step as written is still true after the
  choice.
- End the report with the exact test command you ran, its pass/fail summary
  line, and `git diff --stat` of what you changed (working tree).
  The orchestrator trusts these and does not re-run them.
- Write your report to `run/reports/<step id>-implementer-<round>.md` with
  the file tool, to this template, every field. Return the path plus a
  five-line summary, not the report (§19).
<the §19 block>
```

**The prompt is self-contained.** It is the step block verbatim, a working-
constraints page of at most 60 lines, the previous step's NEXT, and at most one
prior report path. It never says "read lines a-b of the plan", never lists
DECISIONS notes and never attaches appendices. The step's file set (§16)
names every file the implementer touches, so it has no reason to open the
plan. If the step needs more than the prompt carries, the step is
under-specified: it goes back to the plan (§18.4), not into a longer prompt.

### 21.2 The reviewer

```
You are reviewing one commit's staged diff against the step it implements.

You are read-only. No edits, and no stash, add, checkout, reset or restore
(§10). Read the pre-diff state with `git show HEAD:<path>`.

Work in the worktree at <path>: it is HEAD with this step's staged diff
applied to both its tree and its index, so the diff under review is
`git diff --cached` there. Run every test in that worktree, never in the
main tree (§7a.2). Your working directory resets between commands, so every
command carries its own `cd <path> &&`.
A full suite, if the GATE below is one, runs only as
`node <suite-stamp> run --cmd-file <file>`, as a background command with
`; printf '\nsuite-rc=%s\n' "$?"` appended. Do not end your turn while it runs: wait in
foreground calls of
`for i in $(seq 55); do grep -q '^suite-rc=' <output file> && break; sleep 10; done`
(timeout 600000, at most 6 calls). If the suite is still running after 6
calls, it did not finish: not a pass and not a red gate. Report it as did not
finish. This is the one exception to "do not end your turn while it runs": end
it, and say in the report that the suite may still be running and holding the
host lock. Exit 2 with a `suite-stamp:` line that says the suite was not run means
it did not run: report that the same way. In either case end with `TDD_GATE: FAIL`
and name that as the reason.
Waiting for the suite lock and running the full suite count toward neither your
minutes nor your probe commands.

SNAPSHOT CLI: <absolute path of review-snapshot-cli.js, in the folder the
block message names>. Run it for your snapshot check.

PATHS IN THIS DIFF THAT ARE NOT THE STEP'S WORK:
<the always-permitted paths from §20.2 that appear in this diff — the
feature record, the tracker, the previous step's reports, the plan. The
commit machinery and the orchestrator put them there. They are not scope
creep and finding them is not a FAIL.>

THE STEP'S INTENT, one paragraph:
<the step's id line, its WHY NOW if it has one, and one sentence from the
orchestrator if it has not>

WHAT THE STEP WAS TOLD TO BUILD:
<the step's WHAT TO BUILD field — the signatures and conventions this diff
is supposed to have, which is what makes "it works" and "it is what was
asked for" separable>

ITS GATE, which the implementer claims passes:
<the step's GATE field, and the report's quoted result for each condition>

SINGLE OWNERS THIS DIFF MUST NOT DUPLICATE:
<the step's IMPORTS field, plus the owners in §20.2>

WHAT TO CHECK — answer each, numbered:
<the numbered questions from the step's REVIEW field, verbatim>

FAIL CRITERIA FOR THIS STEP — a closed list; nothing outside it is a
step-specific FAIL:
<the closed list from the step's REVIEW field>

That list is in addition to the FAIL rule in your own agent definition and
does not override it: any CRITICAL finding still forces FAIL whether or not
it appears above. The closed list exists to stop a reviewer inventing
step-specific criteria, never to license passing a critical defect.

TEST-WRITING RULES, check each in any test the diff adds (Sonar S5778,
S9073, S9002, S8993, S8999): one call inside `pytest.raises`, arguments set
up first; always `match=`; one condition per `assert`; `tmp_path` in
function-scoped tests (not `tmp_path_factory`); fixtures passed as
parameters (not `request.getfixturevalue`); `pytest_plugins` only in
`conftest.py`.

THE CLAIMED RED: <the report's RED FIRST field>. Confirm it from the test
body or by mutation on one test; do not take it on the report's word
(§11).

End with the verdict trailer the commit gate consumes (see Terms).
```

The reviewer's tier is chosen by §9, not by this prompt, and the prompt does
not tell the reviewer which tier it is: a reviewer told it is the cheap pass
reviews like one.

### 21.3 The fix

Dispatched after a review FAIL (§18.3), including an overlapped one (§7a).
Dispatch: `subagent_type: "sdlc:implementer"`, `model: "sonnet"`, as §21.1. It
is §21.1 with three substitutions and nothing else new:

1. The tree is the one the review failed in — the reviewer's worktree under
   §7a, otherwise the main tree with the diff still staged.
2. The prompt carries, verbatim, the original implementer's report and the
   review's findings. Its own report ends as §21.1 says: test command,
   summary line, `git diff --stat`.
3. The instruction replaces "implement this step" with: close these
   findings and nothing else. Re-run the step's whole GATE, not the failing
   condition. A fix that changes what the step delivers is §18.4 — stop and
   report rather than redesign.

Its worktree is destroyed once the fix is exported, and the next round is
dispatched into a fresh one (§7a). A fix agent leaves its edits unstaged in
the worktree it was given, so a reused worktree would show the next round the
diff that failed.

It reports to §19 with the round number, writing the report to
`run/reports/<step id>-fix-<round>.md` and returning the path plus a five-line
summary, as §21.1 says. The whole staged diff goes back for review, not the
delta (§18.3).

### 21.4 The document review

§1's eight rounds before a line of code, §4's review before the signature and
the DISPOSITIONS field's (§19a) record all require a review of a *document*, and the three
prompts above are all reviews of a diff. This is the fourth. Its verdict is
READY or NOT YET with findings (see Terms), never PASS: there is no diff for a
PASS to bind to.

Dispatch: the model comes from the round's input (§2a). A source round runs on
`model: "opus"` and its prompt carries a `TIER: opus: plan source review`
line. An internal-consistency round runs on `model: "sonnet"`. Read both with
`node <plugin>/src/hooks/review-config-cli.js plan-review`; the cap it prints
is 3 by default. Round 1 is a source round on the whole document. A later
round runs only when the fold-in changed a seam table row or an ASSUMES LANDED
line; its input is those rows (the prompt below). No round past the cap.

```
You are reviewing <document path>, revision <n>, as a document. You are
read-only.

WHAT IS BUILT FROM IT: <one paragraph: what this document is dispatched to,
and by whom>

THE ONE INPUT YOU HOLD IT AGAINST:
<exactly one of: the source material it claims to describe; the document
itself, for internal consistency; a run artefact; the policy or spec
register; the rules it claims to satisfy; for a later round, only the seam table
rows and ASSUMES LANDED lines the fold-in changed, pasted, and not the whole
document>

WHAT TO CHECK — answer each, numbered:
<this round's questions>
Always include: for every artefact written, name its reader; do the shapes agree?

THE BAR FOR RAISING ANYTHING. Raise a finding only if it would change what
gets built: a step's file set, a seam, the step order, or a GATE. Ask of each one "and then what
would be built differently?" — if the answer is nothing, it is not a
finding. A better sentence, a preference between two workable forms, a rule
that could be stated more strongly: say the section is sound and move on.
Reaching a settled document is worth more than a complete list, because the
next round pays for every item on it.

Verdict: READY, or NOT YET with every finding as — where, what is wrong,
why it matters, and the smallest change that closes it. Rank them. Say
which sections are sound rather than manufacturing findings to fill a
list. If nothing you found clears the bar, the verdict is READY: say what
you noticed, name it as below the bar, and let it go.
```

This prompt is dispatched once per iteration of §2a's loop to a fresh reviewer; one input per round is the whole method, because a round asked to check everything
checks nothing. Every finding and disposition goes to the tracker's DISPOSITIONS field (§19a), which
makes the rounds auditable rather than folklore (history.md §21).

**Rule.** These four prompts are the orchestrator's only interface to a
sub-agent, and every field in them is a paste from the plan, the step, a
report or the tracker. An orchestrator that has to write prose to dispatch a
step has found a field the plan owes it.

## 22. Scaling down: what a small change carries

Added 3 Sep 2026 on the owner's instruction: the full forms cost more than a small change and would be dropped entire unless the trim is specified (history.md §22).

**What "small" means.** All four hold, or the change is not small:

- Three steps or fewer.
- No two steps share a file, so §7a's overlap question never arises and
  every step runs sequentially.
- One sitting: the run finishes inside the orchestrator's own context, so
  nothing has to survive a cold start.
- No frozen target and no signed spec (§3, §4): the acceptance criteria fit
  in the plan.

A change failing any of the four carries the full form. A small run that
grows past the threshold mid-flight adopts the full form at the step where it
crossed — the temptation to finish a nine-step run on the three-step subset
is the one this section creates, and the one it forbids.

**What never scales down.** These are not paperwork, and a small change is
where they are cheapest to keep:

1. The design is settled before dispatch (§1). Three steps with an unsettled
   signature are three steps designed by whoever picks them up.
2. Every step has a GATE, mechanically checkable (§16).
3. Every commit is reviewed (§9). The four defects §9 lists were all small
   and all local — this is the size of change per-commit review was invented
   for, not the size at which it can be skipped.
4. The file set is declared and does not grow (§16, §17).
5. The gate tooling fails closed (§12).
6. Decisions taken and disagreements found are written down (§13, §18.5),
   even when the record is three lines.

**The T0 form.** A small change is written as a T0 plan. It has sections 1, 2
and 7 and nothing else at level 2: what this delivers and what it does not,
the working constraints, and the definition of done. A status line under the
title reads `Status: ready. Tier T0.` Each step block carries the current four
fields of §16 and a status line, no more: the file set (`NEW` or `EXTEND`
and every path), WHAT TO BUILD, GATE and REVIEW. A section 3 register is not
written: an unanswered owner question is still a wait state, so it is asked
before dispatch, but three answers do not need a section. Sections 4, 6, 8, 9
and 10 fold into the step blocks and the definition of done.
`skills/plan-spec/fixtures/t0-clean.md` is the model, and
`check_size.py --tier t0` is the gate. T0_SECTIONS in `check_size.py` owns
the section list. Any other level-2 heading is a breach, apart from a step
heading such as `## S1`.

*No agent review of the plan.* A T0 plan gets no §2a round. The checks are
mechanical: `check_size.py --tier t0` and `check_citations.py` both run and
both must exit 0. The review that stays is the review of every commit (§9).
A change that needs a plan review is not T0.

*The report (§19).* GATE results, FILES, DISAGREEMENTS, DECISIONS. RED FIRST
where the step asserts a refusal, MEASUREMENTS where the step quotes a
number. NEXT and BUDGET USED are dropped.

*The tracker (§19a).* The plan file is the tracker. A status line under each
step block holds state, sha, review verdict, and the decisions and
disagreements as they arrive, with no separate file and no report directory:
at three steps the reports fit inline under the step they belong to. "One
step behind" becomes "the next commit carries the previous step's line", which
is what the feature hook does with its own history line anyway (§18.1.4).

*The prompts (§21).* §21.1 and §21.2 unchanged, and §21.3 unchanged if a
review fails. They are pastes, so they cost nothing to fill, and they are
what keeps a dispatch from becoming a conversation. There is no §21.4 round.

The whole of it, for a two-step change:

```
# <title>

Status: ready. Tier T0.

## 1. What this delivers, and what it does not

<what it delivers>. <what it does not>.

## 2. Working constraints

- <the class-level guards; the single owners; the commit protocol>

**1. <what exists after this step that did not before>**
<NEW|EXTEND> <every path this step may touch>.
WHAT TO BUILD: <the decisions, already made: signatures, shapes, owners>
GATE: <conditions, each settled by running something>
REVIEW: <numbered questions; the FAIL criteria as a closed list>
-- status: <state (§19a)> <sha> <agent:round:verdict> <decisions,
   disagreements, as they arrive>

**2. ...**

## 7. Definition of done

<the commands and their expected results>
```

**Rule.** A small change carries a one-page plan (§20.1, §20.2, §20.7), no
agent review of it, a step block of four fields per step, a review on every
commit, and its whole record in the plan file. Everything else in §§16-21
exists for runs that outlive a context or share a file. What scales with the
work is the paperwork; the gates are the same at every size.
