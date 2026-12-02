---
name: "skill-quality-judge"
description: "Score every installed Claude Code skill in this project (every .claude/skills/*/SKILL.md) against a fixed 8-tip writing-quality rubric, with a grounded reason per criterion, and write the result as skill-quality.json so the AI-DLC Journey extension's Eval > Skills tab can show a per-skill scorecard. Use when asked to evaluate, audit, score, or review the quality of this project's skills."
argument-hint: "Optional: a specific skill id to (re-)judge instead of all of them"
compatibility: "Any project with a .claude/skills/ directory — self-contained, no harness checkout required"
metadata:
  author: "ai-dlc-harness"
  source: "tooling/skill-quality-judge"
  version: "1.0.0"
  category: "Harness Tools"
user-invocable: true
disable-model-invocation: false
---

# Skill Quality Judge

Judges each installed skill's own **writing quality** — is its `SKILL.md` well
constructed, independent of any particular prompt or trial. This is a
different question from whether a skill *triggers* correctly (that's a
separate eval-cases concern) or whether the *agent's process* was good (a
separate agent-trace concern) — this one is purely "is this skill
well-written," judged against a fixed external rubric, not house opinion.

Self-contained: everything needed to run this is in this file. No harness
checkout, no network call, no other project required.

## Rubric source

**Philipp Schmid, "8 Tips for Writing Agent Skills"**
(https://www.philschmid.de/agent-skills-tips, April 2026) — the companion
article the talk *"Don't Ship Skills Without Evals"* (AI Engineer Europe
2026) itself cites as "Schmid's eight writing tips." Eight items, not ten —
don't pad this to a rounder number if asked for "10 rules"; no genuine
10-rule document exists for this talk.

## When invoked

1. **Find the project root.** Use the current working directory, or the
   workspace root if one is otherwise evident. Look for `.claude/skills/`
   there.
2. **List the skills to judge.** Every subdirectory of `.claude/skills/`
   that contains a `SKILL.md` is one skill, keyed by its directory name
   (the same id Claude Code itself uses for `/<id>`). If `$ARGUMENTS` names
   one specific skill id, judge only that one and merge the result into any
   existing `skill-quality.json` (leave every other skill's entry
   untouched). With no argument, judge all of them and replace the whole
   file with a fresh full pass. Judge this skill (`skill-quality-judge`)
   itself too if it's present — no exemption for your own tooling.
3. **Read each skill's `SKILL.md` in full**, plus its `scripts/`/`evals/`
   subdirectories if present (Tip 5 and Tip 7 both need to know what's
   actually there, not just what the prose claims).
4. **Score each of the 8 criteria below, 0/1/2 each** (max 16 per skill).
   Every score's `reason` must cite or closely paraphrase actual text from
   the skill being judged — a reason with no grounding in the real file is a
   fabrication, not a judgment. A minimal or stub-like skill scores honestly
   low; this is not graded on a curve.
5. **Write the result** to `<project-root>/.specify/compliance/skill-quality.json`
   (create the `.specify/compliance/` directory if it doesn't exist), in the
   exact schema below.
6. **Report a short summary table** to the user: skill id, overall score,
   and the single lowest-scoring criterion for each (the most actionable
   line per skill), plus the path written.

## The 8 criteria

- **0** — not addressed, or violates the tip.
- **1** — partially addressed.
- **2** — fully addressed.

1. **`skill-type-clarity` — Know what kind of skill this is.** Is it
   unambiguous, from the file itself, whether this is a *capability* skill
   (compensates for something the model doesn't do consistently yet — and so
   is a candidate for retirement as models improve) or a *preference* skill
   (encodes this team's own workflow/standard — durable, but must stay in
   sync with actual practice)? 2 = clear; 1 = inferable but unstated; 0 =
   genuinely mixed or unclear.

2. **`description-trigger` — Nail the description.** The frontmatter
   `description` is the trigger — Schmid: *"I have seen 50% improvements
   just by improving the description."* Does it state both the **what** and
   the **when**? 2 = both clear; 1 = only "what," no trigger guidance; 0 =
   vague/generic.

3. **`instructions-not-essays` — Write instructions, not essays.**
   Directives ("Always use X," "Never do Y"), not background trivia. Led by
   concrete examples. Explains *why* a rule matters where it isn't obvious.
   2 = directive and example-led; 1 = directive but example-free, or has
   real but non-essential exposition; 0 = mostly prose/trivia with no clear
   directives.

4. **`lean-body` — Keep it lean.** Body under ~500 lines. A skill covering
   more than one real sub-topic splits them into separate reference files
   loaded on demand rather than cramming everything into one `SKILL.md`. 2 =
   lean and well-split; 1 = a bit long but still coherent; 0 = bloated or
   multi-topic-crammed.

5. **`right-level-of-freedom` — Set the right level of freedom.** Describes
   the goal/constraints (lets the agent decide *how*) rather than a rigid
   step list — *unless* exact steps genuinely matter, in which case the
   right move is a **script**, with the skill instructing the agent to run
   it. 2 = freedom level matches what the task needs; 1 = slightly off but
   workable; 0 = clearly mismatched.

6. **`negative-cases` — Don't skip negative cases.** States explicitly when
   the skill should **not** fire, not just what it's for. 2 = clear
   negative guidance exists; 1 = implied but never stated outright; 0 =
   entirely absent.

7. **`tested-before-ship` — Test it before you ship it.** Does this skill
   have a real eval case file (an `evals/cases.json`-shaped file) in its own
   installed directory, with both `should_trigger: true` and
   `should_trigger: false` cases? Check the real file on disk, never assume
   from the skill's own prose claiming it was tested. 2 = a real file with
   both exists; 1 = an eval file exists but is incomplete (e.g. positive
   cases only); 0 = no eval evidence exists at all in this skill's own
   installed directory.

8. **`retirement-awareness` — Know when to retire a skill.** For a
   capability skill, is there any sign that its continued necessity is
   expected to be re-examined as models improve — or is it clearly argued
   instead to be a preference skill, where "retirement" isn't the right
   frame? 2 = either is true; 1 = ambiguous/not addressed either way; 0 =
   plainly a capability skill with zero acknowledgment that it might stop
   being necessary.

## Output schema: `.specify/compliance/skill-quality.json`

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

`overall_score` is the sum of its 8 criteria scores (max 16). Score every
one of the 8 criteria for every skill judged — never omit one because it
felt inapplicable; use a low score with a reason explaining the mismatch
instead.

## Honesty rules (non-negotiable)

- Every `reason` cites or closely paraphrases real text from the skill being
  judged. Generic praise/criticism that would apply to any skill is a
  fabrication, not a judgment.
- `tested-before-ship` is checked against a real file on disk, never
  assumed from a skill's own claims.
- If `.claude/skills/` doesn't exist, or has no `SKILL.md` files in it, say
  so plainly and don't write a file with zero skills in it — report "no
  skills found to judge" instead.
