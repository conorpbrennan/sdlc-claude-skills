---
name: english-prose
description: Write or rewrite text in plain, simple English in Conor's tone (terse, direct, finding first). Use for anything another person will read - reports, DBA or infra messages, incident write-ups, emails, chat replies, and READMEs, overviews and summaries written for a reader. Trigger on "rewrite this in plain English", "tidy this message", "draft this for the DBA team", "make this shorter", "sound like me", "simplify this write-up", "summarise this for the README", or /english-prose with text or a file path. Not for internal working notes, code, or commit messages.
argument-hint: "[text or file path]"
---

# english-prose

Write plain, simple English in Conor's tone. Terse. Direct. Straight to the point.

## When to use
- Drafting or rewriting anything a person other than Conor will read.
- Input can be pasted text, a file path (read it, rewrite it), or a topic to draft from.
- Skip for internal working notes, code, and logs.

## Pick the mode
Ask first: who reads this, and what will they do with it?
- **REWRITE**: a message, report or write-up the reader acts on. Keep every fact, name, number and date.
- **SUMMARY**: a README, overview or intro. Keep what the reader needs to decide or act. Cut the rest. Say where the detail lives and link to it.

"Keep every fact" is for rewrite mode only. A summary that keeps every fact is a reference manual, not a summary. A summary may cut, but it may not invent. If the request does not say which mode, state the mode chosen in one line.

## Rules
- [ ] Lead with the finding. First sentence is the answer, not the background.
- [ ] Short sentences. One idea each.
- [ ] Short, common words. "Use", not "utilise". "Fix", not "remediate".
- [ ] Cut hedges: "it appears that", "it's possible that", "it seems", "might potentially".
- [ ] Cut fluff and filler: no "I hope this finds you well", no "please don't hesitate", no "going forward".
- [ ] Numbers and evidence over adjectives. "Query ran 705 s", not "very slow".
- [ ] Say what is confirmed and what is not, in plain words.
- [ ] No consultant words: "leverage", "align", "stakeholders", "caveats", "onboarded", "escalation path".
- [ ] Messages to colleagues: short paragraphs, contractions ("it's", "I'd"), casual asks. Not bullet-heavy.
- [ ] No run of "Label: value." openers inside a paragraph. Three or more in a row is a run. Labels belong in a table or a report. In prose, write sentences and ask the question a reader would ask ("How sure are we?"). "Confirmed / Not confirmed" labels are for reports, not the middle of a paragraph.
- [ ] A sentence carries at most three code spans. More is a table in disguise: make it a list or a table, or cut.
- [ ] Reports: bullets and tables are fine for facts. Keep the finding on top.
- [ ] Never add a fact the source does not state. Mark gaps as unknown.
- [ ] Rewrite mode only: keep every fact, name, number and date from the source.

## Example
Before:
> I hope you're well. It appears that there may potentially be an issue with the nightly load, which seems to have experienced some significant delays. It was due at 02:00 ET but only seems to have finished at 03:34 ET, so roughly 94 minutes late. I'm not sure what caused it. It might possibly be blocking on the staging table between 01:00 and 03:30 ET, but nobody has checked. We would appreciate it if you could kindly investigate at your earliest convenience.

After:
> The nightly load finished 94 minutes late. It was due 02:00 ET and finished 03:34 ET. The cause is not confirmed. Blocking on the staging table between 01:00 and 03:30 ET is not checked. Can you check it?

A README paragraph, summary mode. The before is a label run with every code span kept.

Before:
> - **Fable access** (`lib/fable-access.js`, called by `agent-tier-gate.js`). Checked: an `Agent` dispatch with an explicit Fable model, any `subagent_type`, while the `agent-tier-gate` step is on. Signal: the newest decisive record in the last 1 MB of the session transcript. A Fable reply or `inference_geo` of `"global"` means reachable. A failed Agent task-notification that quotes the 403, or `inference_geo` of `""`, means unreachable. Anything else is unknown. Evidence: `"global"` as reachable on the direct backend is CONFIRMED by two probe runs. `""` as the gateway is INFERRED, because no probe run went through the gateway. It is not proof (`docs/plans/fable-access-check/probe-findings.md`). Modes: `fableAccess` in `~/.claude/sdlc-review.json`, user file only: `auto` (default), `on` (skip the check), `off` (deny every Fable dispatch). A repo-file value is ignored with a warning. Cache: one verdict per session in `os.tmpdir()` under `sdlc-fable-access` (override with `SDLC_FABLE_ACCESS_DIR`), kept 10 minutes. `unknown` is never cached. Fails closed: an undecided or erroring check denies. The first Fable dispatch of a session can read unknown and is denied until an assistant record exists. Set `fableAccess` to `"on"` to skip the check. Fallback: the deny reason says to re-dispatch with `model: "opus"` and a `TIER: opus: <category>` line if the prompt has none.

After:
> Before a Fable dispatch, the gate checks that Fable is reachable. It reads the last 1 MB of the session transcript for the latest sign. A Fable reply or a `"global"` geo means it works. A 403 refusal or an empty geo means it does not. If there is no sign, the gate says no.
>
> How sure are we? Two probe runs saw `"global"` on a working direct backend. The empty geo meaning "blocked" is inferred, not proved. A denied dispatch is told to re-dispatch on `opus` with a TIER line.
>
> The verdict is kept 10 minutes per session. An unknown result is never kept. Set `fableAccess` in `~/.claude/sdlc-review.json`, user file only, to one of three modes.
>
> - `auto` runs the check. It is the default.
> - `on` skips the check.
> - `off` denies every Fable dispatch.
>
> Detail: `docs/plans/fable-access-check/probe-findings.md`.

## Self-check before returning
1. First sentence states the finding or the ask.
2. No sentence is longer than about 20 words.
3. No hedging words and no filler pleasantries left.
4. Every claim has a number, name or source, or is marked not confirmed.
5. Confirmed and unconfirmed items are separated, and not as a run of labels in a paragraph.
6. Rewrite mode: nothing added, dropped or changed against the source.
7. In summary mode: did I cut, and does it say where the detail lives? Nothing added or changed.
8. It reads like Conor talking to a colleague, not a consultant.
9. Could a colleague read this aloud without sounding like a spec sheet? If not, cut or turn labels into sentences.
10. Return only the text (plus one line on anything unknown, and the mode if it was not given). No preamble.
