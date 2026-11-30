# Skill Evals

Tier-3 on top of this harness's agent-eval tooling: not "what did the agent do"
(`run-trace.js`) or "was that a good call" (`judge-prompt.md`), but **"does this
specific skill actually work"** — does it trigger when it should, stay silent
when it shouldn't, and produce the right result when it does fire. Modeled on
*"Don't Ship Skills Without Evals"* (Philipp Schmid, AI Engineer Europe 2026):
skills are nondeterministic the same way code isn't, so eyeballing one
transcript tells you little — you need a small case set, run repeatedly,
scored on two separate axes.

## The two axes, never collapsed into one

- **`trigger_pass`** — did the skill fire when `should_trigger: true`, and
  stay silent when `should_trigger: false`? Read straight off a compact
  `agent-trace.json`'s own `tool_calls` (a `Skill` entry whose summary starts
  with the skill's id) — no LLM judgment, no re-reading the transcript.
- **`output_pass`** — did the result check out? A best-effort regex scan of
  the trace's own (already-truncated) tool summaries, optionally backed by a
  real **artifact check** (a deterministic script, same `{result, message,
  files}` contract as `tooling/compliance-checks`) for skills whose output is
  a file, not prose.

A case can trigger correctly and still fail (wrong output), or produce a
correct-looking output that doesn't count because the skill never should have
fired at all (a false positive on `forbidden` patterns). Both are real,
separate failure modes — this is why the talk's methodology keeps them apart.

## 1. Write the case file

One per skill, shipped alongside it: `<skill-dir>/evals/cases.json` (see
`tooling/code-context-builder/evals/cases.json` for a real one — 2 positive,
2 negative cases).

```json
{
  "schema_version": "1.0",
  "skill_id": "<skill-id>",
  "cases": [
    {
      "id": "some-case-id",
      "prompt": "the exact prompt to test",
      "should_trigger": true,
      "expected_checks": {
        "required": ["regex pattern that must appear somewhere in the trace"],
        "forbidden": ["regex pattern that must NOT appear"],
        "artifact_check": { "script": "checks/some-check.js" }
      },
      "notes": "why this case exists"
    }
  ]
}
```

`artifact_check.script` is resolved relative to `cases.json`'s own directory
(the skill's `evals/` folder), not the project being evaluated — the check
script ships with the skill. It's called as
`node <script> <project-root> [...args]`, same invocation shape as
`compliance-checks`' guardrail scripts, and must print exactly one
`{"result":"pass"|"fail"|"error","message":"...","files":[...]}` line.

## 2. Record a trial

Pick one prompt from the case file, ask it in a **fresh, isolated session**
(a clean workspace — no earlier chat history that could leak the answer —
per the talk's own methodology), in a project where the skill is installed.
Then turn that session's transcript into a compact trace:

```
node run-trace.js --transcript <path-to-session.jsonl> --out <case-id>.json
```

## 3. Score it

One case, one trial:
```
node score-skill-eval.js --cases <skill-dir>/evals/cases.json --case-id <case-id> --trace <case-id>.json --project <project-root>
```

Several trials for several cases at once (file naming:
`<case-id>.json` or `<case-id>.trial<N>.json` per case, several trials being
the talk's own "3-6 repeats per case, because a first-run success may not
recur"):
```
node run-skill-eval.js --cases <skill-dir>/evals/cases.json --traces-dir <dir-of-trial-files> --project <project-root> --out skill-eval-report.json
```
Aggregates a `pass_rate` per case. A case with zero trial files is reported
as `"status": "no-trials-found"` — never silently skipped, never scored as a
pass by omission.

## What this does NOT do yet (the honest gap)

This is the mechanical, after-the-fact half: score a trial you already
recorded. It does **not**:
- Drive fresh sessions itself (you still have to actually ask the prompt
  somewhere and capture the transcript).
- Run the **ablation** the talk also recommends — same cases, with the skill
  present vs. removed, to prove the skill is worth keeping at all. That needs
  an orchestration layer that can launch paired sessions programmatically,
  which is a separate, bigger piece of work, not built here.
- Test across multiple harnesses/models automatically (Claude Code vs. Devin,
  etc.) — directly relevant given this session's own findings on
  cross-tool skill behavior, but still a manual "record a trial on each
  harness" exercise today.

## Validated so far

`test-fixtures/verify.js` proves the scorer's logic against hand-built trace
fixtures: a correctly-triggered positive case with a real artifact produced
(passes both axes), the same case with the skill never firing (fails on
`trigger_pass` alone), the same case triggering but with no real artifact
produced (fails on `output_pass` alone, despite triggering correctly), a
correctly-silent negative case (passes), and a negative case where the skill
wrongly fired (fails on *both* axes independently) — plus `run-skill-eval.js`'s
multi-trial aggregation and its "no trials recorded" path. It has **not** yet
been proven against a real, live session asking one of `code-context-builder`'s
own eval prompts — that's a real next step, not a claimed one.
