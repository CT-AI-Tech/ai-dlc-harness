# Skill Quality Judgment (LLM-judge layer)

**The installable, self-contained version of this is
`tooling/skill-quality-judge/SKILL.md`** — drop that into any project's
`.claude/skills/` (or let the AI-DLC Journey extension auto-install it) and
invoke it as `/skill-quality-judge` instead of following this doc by hand.
This file remains the design/rationale reference the skill's own rubric is
copied from; keep both in sync if the rubric changes.

A third tier alongside `judge-prompt.md` (judges agent *process*) and the
skill-evals scorer (judges whether a skill *triggers* correctly): this one
judges a skill's own **writing quality** — is `SKILL.md` itself well
constructed, independent of any particular prompt or trial. Not mechanically
checkable (this is a qualitative read), same honesty tier as
`agent-judgment.json`.

## Source of the rubric

**Philipp Schmid, "8 Tips for Writing Agent Skills"**
(https://www.philschmid.de/agent-skills-tips, April 2026) — the companion
article the talk *"Don't Ship Skills Without Evals"* (AI Engineer Europe
2026) itself cites as "Schmid's eight writing tips." Eight items, not ten —
checked directly against the article and the talk's own page; no genuine
"10 rules" document exists for this talk. Don't pad this to a rounder
number.

## Input

- The skill's `SKILL.md` (frontmatter + body), in full.
- Its `scripts/`/`evals/` subdirectories if present (tip 5 and tip 7 both
  need to know what's actually there, not just what the prose claims).

## The 8 criteria, each scored 0 / 1 / 2

- **0** — not addressed, or violates the tip.
- **1** — partially addressed.
- **2** — fully addressed.

Overall score is the sum (max 16). Every score's `reason` must cite or
closely paraphrase actual text from the skill being judged — a reason with
no grounding in the real file is a fabrication, not a judgment, same rule as
every other judge pass in this harness.

1. **`skill-type-clarity` — Know what kind of skill this is.** Is it
   unambiguous, from the file itself, whether this is a *capability* skill
   (compensates for something the model doesn't do consistently yet — and so
   is a candidate for retirement as models improve) or a *preference* skill
   (encodes this team's own workflow/standard — durable, but must stay in
   sync with actual practice)? Score 2 if the purpose and type are clear; 1
   if inferable but unstated; 0 if genuinely mixed or unclear.

2. **`description-trigger` — Nail the description.** The frontmatter
   `description` is the trigger — Schmid: *"I have seen 50% improvements
   just by improving the description."* Does it state both the **what** and
   the **when**? Score 2 if both are clear; 1 if only "what" is present with
   no trigger guidance; 0 if vague/generic.

3. **`instructions-not-essays` — Write instructions, not essays.**
   Directives ("Always use X," "Never do Y"), not background trivia. Led by
   concrete examples. Explains *why* a rule matters where it isn't obvious.
   Score 2 if directive and example-led; 1 if directive but example-free, or
   has real but non-essential exposition; 0 if mostly prose/trivia with no
   clear directives.

4. **`lean-body` — Keep it lean.** Body under ~500 lines. A skill covering
   more than one real sub-topic (e.g. two unrelated platforms/frameworks)
   splits them into separate reference files loaded on demand rather than
   cramming everything into one `SKILL.md`. Score 2 if lean and
   single-topic/well-split; 1 if a bit long but still coherent; 0 if bloated
   or multi-topic-crammed.

5. **`right-level-of-freedom` — Set the right level of freedom.** Describes
   the goal/constraints (lets the agent decide *how*) rather than a rigid
   step list — *unless* exact steps genuinely matter, in which case the
   right move is a **script**, with the skill instructing the agent to run
   it rather than re-deriving the steps itself. Score 2 if the freedom level
   actually matches what the task needs; 1 if slightly off but workable; 0
   if clearly mismatched (rigid steps for a judgment-call task, or vague
   goals for a task that needed precision and got none).

6. **`negative-cases` — Don't skip negative cases.** States explicitly when
   the skill should **not** fire, not just what it's for. Score 2 if clear
   negative guidance exists in the file; 1 if implied (e.g. a narrow
   description that rules things out by omission) but never stated outright;
   0 if entirely absent.

7. **`tested-before-ship` — Test it before you ship it.** Does this skill
   have a real eval case file (an `evals/cases.json`-shaped file, per this
   harness's own skill-evals convention) with both `should_trigger: true`
   and `should_trigger: false` cases? Score 2 if a real file with both
   exists; 1 if an eval file exists but is incomplete (e.g. positive cases
   only); 0 if no eval evidence exists at all.

8. **`retirement-awareness` — Know when to retire a skill.** For a
   capability skill, is there any sign (in the file, its version history, or
   its own framing) that its continued necessity is expected to be
   re-examined as models improve — or is it clearly argued instead to be a
   preference skill, where "retirement" isn't the right frame at all? Score
   2 if either is true; 1 if ambiguous; 0 if it's plainly a capability skill
   with zero acknowledgment that it might stop being necessary.

## Output: `skill-quality.json`

Written at `<project-root>/.specify/compliance/skill-quality.json` — one
array entry per skill judged:

```json
{
  "schema_version": "1.0",
  "judged_at": "<ISO 8601>",
  "judge": "llm",
  "judge_model": "<model id, e.g. claude-sonnet-5>",
  "rules_source": "\"8 Tips for Writing Agent Skills\", Philipp Schmid, philschmid.de, April 2026 (companion to \"Don't Ship Skills Without Evals,\" AI Engineer Europe 2026)",
  "skills": [
    {
      "skill_id": "<the .claude/skills/<id> directory name>",
      "overall_score": 0,
      "overall_max": 16,
      "criteria": [
        { "rule_id": "skill-type-clarity", "rule": "Know what kind of skill this is", "score": 0, "max": 2, "reason": "<grounded in the actual SKILL.md text>" },
        { "rule_id": "description-trigger", "rule": "Nail the description", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "instructions-not-essays", "rule": "Write instructions, not essays", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "lean-body", "rule": "Keep it lean", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "right-level-of-freedom", "rule": "Set the right level of freedom", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "negative-cases", "rule": "Don't skip negative cases", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "tested-before-ship", "rule": "Test it before you ship it", "score": 0, "max": 2, "reason": "..." },
        { "rule_id": "retirement-awareness", "rule": "Know when to retire a skill", "score": 0, "max": 2, "reason": "..." }
      ]
    }
  ]
}
```

## Honesty rules (non-negotiable — same spirit as GR-ENG-TESTHONESTY-001)

- Every `reason` cites or closely paraphrases real text from the skill being
  judged. Generic praise/criticism that would apply to any skill is a
  fabrication, not a judgment.
- A minimal or stub-like skill scores honestly low — this rubric is not
  grading on a curve, and a skill built as a fixture or placeholder should
  read as exactly that in its scores.
- `tested-before-ship` is checked against a real file on disk
  (`evals/cases.json` existing and containing the right shape), never
  assumed from the skill's own prose claiming it was tested.
- Score every one of the 8 criteria for every skill judged — never omit one
  because it felt inapplicable; use a low score with a reason explaining the
  mismatch instead (e.g. criterion 8 scored 1 with "preference-vs-capability
  framing not addressed either way" is honest; silently dropping the
  criterion is not).
