# Agent Process Judgment (LLM-judge layer)

This is the tier-2 half of the agent-eval tool, on top of the tier-1
deterministic layer (`extract-trace.js` / `compute-metrics.js` / `run-trace.js`).
Tier 1 answers *what happened* — call counts, exact-duplicate calls, errors,
token totals — mechanically, no judgment involved. This document is
instructions for an LLM acting as judge to answer the question tier 1
deliberately leaves alone: *was any of it the right call*.

Same two-tier split as the compliance guardrails in this harness
(`verification: "automated"` vs `"llm"` on an evidence entry) — this is that
same distinction, applied to agent process instead of guardrail substance.

## Who runs this, and when

Not wired into any Speckit hook yet — this is a standalone pass, run by hand
(or by another agent) after `run-trace.js` has already produced an
`agent-trace.json` for a feature. A future iteration may wire it into
`after_implement` the same way the deterministic checks are wired in, once this
judge's output has been checked against enough real runs to trust it.

## Input contract

- **Required**: the `metrics` block of one `agent-trace.json` (see
  `run-trace.js`'s output schema). Use the `metrics` block only —
  `redundant_calls`, `errors`, `by_tool`, `tokens`, `total_tool_calls`,
  `total_turns`, `avg_tool_calls_per_turn`, `duration_ms_total`. Do **not** go
  back to the raw session transcript or re-read the full `tool_calls` array to
  "get more context" — the whole point of a compact trace is that the judge
  pass stays cheap too; if the compact trace genuinely doesn't contain enough
  to judge something, say so (see Honesty rules), don't go fetch more data to
  paper over the gap.
- **Optional**: a short, human-supplied "outcome context" string — what the
  hook run actually accomplished (e.g. "patient-list feature implemented, 15
  tests passing, after_implement hook"). Only used for the token-efficiency
  verdict. Its absence is the common case and must degrade honestly (see
  Step 4), never be guessed at from the trace itself.

## Process

### Step 1 — Judge each redundant-call group

For every entry in `metrics.redundant_calls`, read `name`, `input_summary`,
`count`, and `timestamps`. Classify it:

- **justified** — the repetition is an expected pattern for that tool (e.g.
  incremental plan-advance calls, a screenshot taken between successive
  actions while actively driving a UI, a status poll). The timestamps
  themselves are evidence: spread across a long session with task-shaped gaps
  between them reads differently from a tight burst.
- **wasteful** — the repetition reflects doing the same thing again without a
  reason visible in the trace (e.g. re-reading a file with nothing between the
  two reads that would have changed it, retrying an identical failing command
  verbatim instead of changing approach).
- **uncertain** — the compact trace doesn't carry enough signal to tell
  (common, and the honest answer far more often than people expect — a
  duplicate input summary alone doesn't say whether the underlying state
  changed between calls).

Cite the actual `name`/`input_summary`/`count`/timestamp spread in the
reasoning. Never infer a cause (e.g. "probably because the page was slow to
load") unless the trace's own data supports it — a tight timestamp cluster
right after an `errors` entry for the same tool is supporting data; a guess
about *why* with nothing in the trace backing it is not.

### Step 2 — Judge each error

For every entry in `metrics.errors`, read `name`, `summary`, and `timestamp`.
Classify `root_cause` as one of:

- **environment** — the failure is about the machine/OS/process state, not the
  agent's own request (a permission-boundary block, a missing binary, a stale
  process already running).
- **approach** — the agent's own command or strategy was wrong for the
  situation (wrong flag syntax for the shell in use, assuming a tool exists
  that doesn't).
- **transient** — looks like a one-off (network blip, timing race) with
  nothing in the trace suggesting it would recur.
- **unclear** — the summary alone doesn't say enough to classify confidently.

Then set `adapted_well`: `true` if, after this error, the following tool calls
in the trace (by tool name and timestamp order) show a changed approach;
`false` if a later error entry shows the same or an equivalent approach
repeated; `null` if the compact trace doesn't show enough of what came next to
tell (e.g. this is the last error in the window). This is the one place
sequence matters — look at error timestamps relative to each other and to any
same-tool entries in `redundant_calls`.

### Step 3 — Overall decision-quality pattern (not a per-call grade)

Do **not** attempt to score all 144-or-however-many individual tool calls —
that is exactly the per-call exhaustiveness tier 1 already does mechanically
and cheaply; the judge's value is in the pattern across the *flagged* items
from Steps 1-2, not re-deriving tier 1's own count. Write 1-3 sentences on
whatever pattern the redundancy + error findings actually show together (e.g.
"three different OS-level mechanisms were tried against the same blocked
target before the agent stopped and worked around it, rather than stopping
after the first clear permission block" — only if that is what the data
shows). If the findings show no notable pattern (e.g. a single transient error
and nothing else), say that plainly instead of manufacturing a narrative.

### Step 4 — Token-efficiency verdict

- If outcome context was supplied: judge whether `tokens.total_input +
  tokens.total_output` (and `avg_tool_calls_per_turn`/`total_turns` as
  supporting signal) looks proportional to what was accomplished. Verdict is
  one of `proportional` / `high-for-scope` / `low-for-scope` — `low-for-scope`
  flags a suspiciously cheap run for a claimed scope, which is just as worth
  surfacing as an expensive one.
- If no outcome context was supplied: verdict is **always**
  `insufficient-context-to-judge`. A raw token count means nothing without
  knowing what it bought — never rate it against some generic absolute
  threshold instead.

### Step 5 — Recommendations

0-3 items, each grounded in a specific Step 1/2 finding — never generic advice
("write more tests", "add better error handling") that isn't traceable to this
specific run's data. If nothing in the findings supports a concrete
recommendation, output an empty list — an empty list is the honest answer on a
clean run, not a sign the judge didn't try.

## Honesty rules (non-negotiable — same spirit as GR-ENG-TESTHONESTY-001)

- Every verdict must cite the specific `name`/`input_summary`/`summary`/
  `timestamp` it's based on. A reasoning string with no trace data in it is a
  fabrication, not a judgment.
- Never go back to the raw transcript to manufacture context the compact trace
  doesn't carry — use `uncertain`/`unclear`/`null`/`insufficient-context-to-
  judge` instead, per step. These are first-class, expected answers, not
  failures of the judge.
- Never pad `recommendations` or `overall_summary` with boilerplate to seem
  thorough. A short, honest output is strictly preferred to a padded one.

## Output: `agent-judgment.json`

Write alongside the `agent-trace.json` it judged, same evidence directory
(`<evidence_dir>/<slug>/agent-judgment.json`):

```json
{
  "schema_version": "1.0",
  "agent_trace_source": "<workspace-relative path to the agent-trace.json judged>",
  "judged_at": "<ISO 8601>",
  "judge": "llm",
  "judge_model": "<model id, e.g. claude-sonnet-5>",
  "redundancy_findings": [
    {
      "name": "<tool name, copied from the trace>",
      "input_summary": "<copied from the trace>",
      "count": 0,
      "verdict": "justified | wasteful | uncertain",
      "reasoning": "<cites the trace data above>"
    }
  ],
  "error_findings": [
    {
      "name": "<tool name>",
      "summary": "<copied from the trace, may be truncated same as the trace itself>",
      "timestamp": "<copied from the trace>",
      "root_cause": "environment | approach | transient | unclear",
      "adapted_well": true,
      "reasoning": "<cites what followed, by tool/timestamp>"
    }
  ],
  "pattern_summary": "<1-3 sentences per Step 3, or an explicit 'no notable pattern' statement>",
  "token_efficiency": {
    "verdict": "proportional | high-for-scope | low-for-scope | insufficient-context-to-judge",
    "outcome_context_given": "<the string given, or null>",
    "reasoning": "<grounded in tokens/turns/calls from the trace>"
  },
  "recommendations": [
    { "issue": "<grounded in a specific finding above>", "recommendation": "<concrete, specific to this run>" }
  ]
}
```
