---
name: compliance-check
description: Load only the AI-DLC harness guardrails relevant to the current vertical and lifecycle phase(s), run any deterministic script checks a guardrail declares, and surface binding/advisory findings. Use after generating or implementing code to check it against applicable guardrails, or whenever asked to check/audit this project's compliance guardrails. Works with or without Spec Kit, and with any agent, not just Claude Code. If Jira/Confluence/Bitbucket MCP tools are connected, can optionally offer (with the user's explicit go-ahead each time) to file issues for blocking findings or post evidence externally.
argument-hint: "Optional: which phase(s) to check (constitution|development|review) — defaults to a full sweep of every enabled phase when invoked directly rather than by a Speckit hook"
compatibility: Any project, agent, or IDE that can read this file and run shell commands (node required for Step 4a's deterministic checks). Spec Kit's .specify/ structure is used when present, but not required.
metadata:
  author: ai-dlc-harness
  source: ai-dlc-compliance:commands/speckit.ai-dlc-compliance.check.md
  version: 0.7.0
  category: "Harness Tools"
user-invocable: true
disable-model-invocation: false
---

# Compliance Guardrail Check

This command is invoked as a hook before/after core Spec Kit commands — and can
also be invoked directly, by name, at any other time (e.g. right after writing
or generating code, to check it against applicable guardrails before
committing), by any agent that can read this file and run shell commands —
nothing here requires Claude Code or Spec Kit specifically. It loads
guardrails from the AI-DLC compliance harness — never the whole harness, only
the handful of entries that match this project's vertical and the current
lifecycle phase(s) — applies both the agent's own reading and, where a
guardrail has one, a deterministic script check (Step 4a), and tells the
user/agent what applies before they continue.

## Step 1 — Load config, bootstrap or auto-fetch what's missing, never silently skip a direct request

Read `.specify/extensions/ai-dlc-compliance/compliance-config.yml`.

- If it exists, read `harness_path`, `vertical`, and `harness_repo_url` (defaults to
  `https://github.com/CT-AI-Tech/ai-dlc-harness.git` when the field is absent from the
  config — only set it by hand to point at a fork, mirror, or private checkout).
- If it does not exist **and a Speckit hook fired this command** (not a direct
  invocation — see Step 2): skip silently with a one-line note
  (`[ai-dlc-compliance] no compliance-config.yml found, skipping guardrail check`).
  Do not block the calling command. Most Spec Kit projects never install this
  extension at all, and a hook firing on every plan/tasks/implement call is not
  licence to write config files into projects that never asked for compliance
  checking.
- If it does not exist **and this is a direct invocation** (the user or the
  agent asked for a guardrail/compliance check by name, not a hook): bootstrap
  a minimal config instead of skipping — the user explicitly asked for a real
  check, so give them one:
  1. Default `harness_path` to `"../ai-dlc-harness"` and `harness_repo_url` to
     `https://github.com/CT-AI-Tech/ai-dlc-harness.git` (same defaults as the
     real Speckit extension's own `config-template.yml`), unless the user's
     invocation names a different path/fork.
  2. Resolve `harness_path` using the exact steps below (clone or zip-fetch it
     if missing) — needed before `vertical` can be determined.
  3. Determine `vertical`: if the user's invocation names one, use it.
     Otherwise list the directories under `<harness_path>/verticals/`
     (excluding `_template`) and ask the user which one applies to this
     project — never guess silently; the vertical decides which guardrails
     ever get surfaced, for every check from here on.
  4. Write `.specify/extensions/ai-dlc-compliance/compliance-config.yml` with
     the resolved `harness_path`, `harness_repo_url`, `vertical`,
     `block_on_binding: true`, `enabled_phases: {constitution: true,
     development: true, review: true}`, `evidence_dir: ".specify/compliance"`
     — the same shape `config-template.yml` writes when the real Speckit
     extension is installed via `specify extension add`.
  5. Report once, visibly: `[ai-dlc-compliance] no compliance-config.yml
     found; bootstrapped one at .specify/extensions/ai-dlc-compliance/
     compliance-config.yml (vertical: <vertical>) since this was a direct
     request` — so it's obvious later this came from a direct check, not a
     real extension install, and the user can edit or replace it.
  6. Continue with the rest of this skill exactly as if the file had already
     existed.

**Resolve `harness_path`:**

1. If `<harness_path>/registry/guardrail-index.yaml` already exists, use it as-is.
   Never touch an existing checkout — it may be a fork, a pinned commit, or hand-edited.
2. If `<harness_path>` does not exist at all, fetch it once, automatically, before
   doing anything else:
   - Try `git clone --depth 1 <harness_repo_url> <harness_path>`.
   - If `git` isn't available or the clone fails (a network that resets
     `github.com`/`raw.githubusercontent.com` while still allowing
     `codeload.github.com` has been observed in practice), fall back to a zip
     download: rewrite the URL to its codeload form —
     `https://codeload.github.com/<owner>/<repo>/zip/refs/heads/<branch>` — download
     it, extract it, and move the extracted folder's contents into `<harness_path>`.
   - On success, report once, visibly (this is the first time the project touched the
     network on its own behalf, so say so rather than doing it silently):
     `[ai-dlc-compliance] auto-fetched the harness to <harness_path> from
     <harness_repo_url>`. Drop a marker file
     `<harness_path>/.ai-dlc-harness-autofetched` (fetch date + source URL) so it's
     obvious later that this folder was machine-fetched, not placed there by a human.
   - If both the clone and the zip fallback fail (offline, URL unreachable, or a
     private repo with no usable credentials), warn once and skip — same as
     "harness_path unresolvable" below. Never fail the calling command for this.
3. If `harness_path` now resolves (pre-existing or just auto-fetched) but
   `registry/guardrail-index.yaml` is still missing or unparsable, warn once and skip.

## Step 2 — Determine which phase(s) to check

If a Speckit hook fired this command, map the hook event to exactly **one**
harness `lifecycle_phase`, as before:

| Hook event | Harness phase | Config gate |
|---|---|---|
| `before_constitution` | `constitution` | `enabled_phases.constitution` |
| `after_plan` | `development` | `enabled_phases.development` |
| `after_tasks` | `development` | `enabled_phases.development` |
| `after_implement` | `review` | `enabled_phases.review` |

**If there is no hook event** — this skill was invoked directly, by name, by
the user or the agent (not dispatched by a Speckit hook) — resolve the phase
*set* instead from `$ARGUMENTS`:

- If `$ARGUMENTS` names one or more specific phases or recognizable synonyms
  (`constitution`; `development`, `plan`, or `tasks`; `review`, `implement`,
  or `implementation`), check only those.
- Otherwise, **check every phase with `enabled_phases.<phase> == true`** —
  `constitution`, `development`, and `review` together, in one pass. A direct
  invocation has no single lifecycle moment to anchor to the way a hook does;
  someone asking "check my code against the guardrails" wants a full sweep of
  everything applicable right now, not just whichever one phase happens to
  map to "after the code was written." Checking only `review` would silently
  leave every `development`-phase guardrail (e.g. the cross-cutting
  engineering-standards entries) permanently "not yet checked" unless the
  user happens to know to invoke this again with a different phase argument.
  Note in the Step 7 report that this was a full sweep, not hook-triggered, so
  the user can ask for just one phase next time if that's all they want.

A phase whose `enabled_phases.<phase>` is `false` is dropped from the set
silently (for a hook-triggered single-phase run, this means skip entirely).

## Step 3 — Query the index, not the guardrail content

Load `<harness_path>/registry/guardrail-index.yaml` (small and flat — this is the
entire point of the index; never open every guardrail file to decide relevance).
Filter entries where:

1. `vertical == <this project's configured vertical>` OR `vertical == "cross-cutting"`
2. `lifecycle_phase` is one of the phases resolved in Step 2, OR `lifecycle_phase == "cross-cutting"`

This naturally produces one combined matched set across every phase in scope
for this run — a `cross-cutting`-phase entry appears once even when several
phases are being checked, and each entry keeps its own declared
`lifecycle_phase` (used as `phase` in Step 6's evidence, and for grouping the
Step 7 report), which is not necessarily the same as the phase that happened
to trigger this run.

Derive a handful of task tags from the artifact(s) in scope — the constitution
draft, the plan, the task list, or the implemented code — feature keywords like
"connected", "network", "PHI", "patient data", "diagnostic", "research export", etc.
Prefer more tags over fewer; intersect them against each entry's
`applicability_tags`. If no tags clearly apply but the vertical+phase filter already
narrowed the set to a handful of entries, surface all of them — let the human judge
relevance from the `summary` field rather than silently dropping guardrails.

## Step 4 — Load only the matched guardrail files

Open only the `path` values of entries that survived Step 3 — typically 1-4 files,
never the whole vertical. This is the only point where full guardrail prose enters
context.

## Step 4a — Run deterministic checks

Some guardrails declare `automated_checks` in their index entry — ids of
scripts under `<harness_path>/checks/<guardrail-id>/` that mechanically
re-verify part of that guardrail against the actual code, independent of your
own reading of it (e.g. a regex scan for hardcoded secrets, a scan for a
missing audit-log call). These scripts came along automatically with the
harness checkout Step 1 resolved or auto-fetched — nothing extra to install,
and this works identically whether Claude Code, Devin, or any other agent is
the one running this skill, and whether or not Speckit is involved, since it's
a plain `node` invocation against the harness checkout and the project's own
files.

Run this step whenever `review` is one of the phases in scope for this run
(Step 2) — real application code only reliably exists by the time `review` is
being checked, whether that's because an `after_implement` hook fired, or
because a direct/manual invocation (single-phase or full-sweep) included
`review`. Skip it entirely for a run that never touches `review`.

For each guardrail matched in Step 3 that lists a non-empty
`automated_checks`, run:

```
node <harness_path>/tooling/compliance-checks/run-checks.js --harness <harness_path> --project <project_root> --guardrails <comma-separated matched guardrail ids with automated_checks>
```

`<project_root>` is the actual application code root the checks need to scan
— the workspace root for a single-root project, or run it once per root in a
split layout (e.g. once for `backend/`, once for `frontend/`) when a check
targets code that only lives under one of them. One invocation covers every
guardrail id you pass, so batch all matched, check-bearing ids from Step 3
into one call rather than one call per guardrail.

Parse the JSON array `run-checks.js` prints (one entry per guardrail id, each
with a `checks` array). A check's `result` is first-class evidence, not a hint
to mention in passing:

- **`"fail"`**: treat this exactly as you would a binding violation found by
  your own reading — feed it into Step 5's binding_tier handling. A binding
  guardrail with a failing automated check is **always** blocking, regardless
  of how the surrounding code otherwise reads to you; the entire point of a
  deterministic check is that it is not subject to your interpretation.
- **`"error"`** (the script itself couldn't run — no Node available, a bug in
  the check, a bad path): report as a flagged note alongside the raw
  `message`, and fall back to your own judgment-based evaluation for this
  guardrail's other clauses. Never silently drop the guardrail, and never
  treat a broken check as a pass.
- **`"pass"`**: folds into this guardrail's finding as corroborating evidence
  (see Step 6's `verification`/`check_results` fields) — it does not by
  itself clear every clause of a multi-part guardrail, only the specific
  clause that check covers.

This step never fails the calling command on its own — if `run-checks.js` or
`node` genuinely cannot be invoked in this environment, warn once and
continue with the agent-only evaluation that was already happening before
this step existed.

## Step 5 — Apply binding_tier to every matched guardrail, then gate once

**Evaluate every guardrail that survived Step 3 before acting on any of
them.** Hitting one blocking finding is never a reason to stop evaluating the
rest — binding_tier only decides how a guardrail's own result is *reported*,
not whether the other matched guardrails get checked at all. A user who asked
for a compliance check expects a full result, not whichever finding came
first.

- **`binding`**: treat as a hard constraint on the artifact being checked. If the
  constitution/plan/tasks/implementation conflicts with it, or the guardrail's
  "Agent Guidance" `MUST` items aren't satisfied, classify it as a blocking finding.
  A failing automated check from Step 4a always counts as unsatisfied,
  regardless of your own reading.
- **`advisory`**: classify it as a flagged note. Never block on these.

Only after every matched guardrail has been classified: if one or more
`binding` guardrails ended up blocked and `block_on_binding: true` in the
config, pause **once**, listing every unresolved blocking finding together,
and ask the user to resolve them before the run's overall result is treated
as final. This never undoes the evaluation that already happened — every
other guardrail (binding-and-passed, or advisory) keeps its finding and gets
recorded in Step 6 regardless of how the blocking ones are resolved.

If the user accepts a blocking finding as a known risk for now (rather than
actually resolving it — e.g. "it's a demo, move ahead"), record it in Step 6
still as `status: "blocked"` (don't relabel it `"passed"` — it genuinely
isn't resolved), but say so explicitly in that entry's `finding` text (e.g.
"Not implemented; user accepted this as a known risk for the demo on
<date>, not a resolution.") so the record stays honest about what actually
happened.

## Step 6 — Record evidence

`<feature-or-project-slug>` below is **exactly** the basename of `.specify/feature.json`'s
`feature_directory` field (e.g. `feature_directory: "specs/001-cgm-companion-app"` →
slug `001-cgm-companion-app`) — never a human-readable title or a slug derived from the
feature's name. Tooling that reads this evidence (e.g. a visual journey view) keys off
that same file, so a different slug here means the evidence silently never gets found.

**If `.specify/feature.json` does not exist** — no active Speckit feature (e.g.
this is a direct invocation against code that wasn't built through the
specify/plan/tasks/implement flow) — use the literal slug `project` instead.
The Journey extension already treats any evidence-folder name that isn't a
real feature slug as *project-level* evidence and renders it on the Architect
view's "Constitution (project-level)" panel regardless of whether a feature
exists, so this is not a workaround — it's the same path project-level
constitution-phase evidence already uses. Apply the guardrails against the
current state of the project/code in the workspace rather than a specific
Speckit artifact in this case.

Append one entry per matched guardrail to
`<evidence_dir>/<feature-or-project-slug>/guardrails-applied.md` (create the file with
a one-line header if it doesn't exist), capturing: guardrail id, hook event, date,
binding_tier, and whether it passed / was flagged / blocked. This is what turns "the
harness was available" into an actual audit trail — see the harness's
`governance/CONTENT-OWNERS.md` for why this matters.

Also write/update a machine-readable sidecar at the same path with a `.json`
extension — `<evidence_dir>/<feature-or-project-slug>/guardrails-applied.json` — a
JSON array, one object per matched guardrail, same information as the markdown
entry: `{"id", "title", "phase", "binding_tier", "applicability_tags", "finding",
"status": "passed"|"flagged"|"blocked", "timestamp"}`, plus the optional
`"verification"`/`"check_results"` fields described below. For each phase this run
actually checked (Step 2's resolved phase set), replace every existing entry
whose `phase` matches one of those with this run's result for that phase —
leave entries for any *other* phase (recorded by an earlier run) untouched.
A single-phase hook-triggered run therefore only ever touches its own phase's
entries; a multi-phase manual sweep touches all of theirs at once, in the same
write. Never append a duplicate of a guardrail whose phase was just
re-checked. This is what a visual tooling surface reads instead of parsing
the prose file — keep both in sync, but the JSON file is the one that must
stay strictly valid (no trailing commas, no comments).

**`finding` must say something specific to this feature, this run — never a
restatement of the guardrail's own `summary`.** "SaMD risk category must be
determined" is the guardrail's generic rule; "Classified as Class II SaMD per
IMDRF N12, recorded in constitution.md v1.1.0" is a finding. A visual tooling
surface renders this text as the direct answer to "why is this addressed/
flagged/blocked" — a generic finding gives a reviewer nothing beyond what the
status dot already told them.

Three more fields on each entry, all optional, all filled in only when genuinely
known — never fabricated or backfilled by guessing, same as everything else here:

- `"related_tasks"`: an array of task ids from `tasks.md` (e.g. `["T012", "T013"]`)
  that this guardrail's finding bears on. Populate this whenever `tasks.md` exists
  (so at `after_tasks` and `after_implement`, not `before_constitution`/`after_plan`
  — there's no task list yet at those hooks). A guardrail that genuinely applies to
  the whole feature rather than specific tasks (e.g. a constitution-phase guardrail
  like SaMD classification) should leave this empty, not forced onto some task.
- `"related_files"`: an array of file paths the finding bears on. Only populate
  this at `after_implement` — real files only exist by then; never guess a future
  file path at `after_tasks`.
- `"evidence_refs"`: an array of file paths (workspace-relative) or URLs that
  back `finding` beyond your own prose — the specific file/section that
  satisfies the guardrail, a test-run log you actually observed, a PR. This is
  what turns a finding from an assertion into something a reviewer can check
  themselves with one click. Only cite something that genuinely exists and
  genuinely supports the finding — never invent a plausible-looking path.

A visual tooling surface uses `related_tasks`/`related_files` to show "what
applied to this file/task" to a developer, instead of only "what applied to
this feature" to an architect, and renders `finding` + `evidence_refs`
directly on the card so a reviewer sees *why* a status was assigned without a
second click. Leave any of these as `[]` when the guardrail is feature-wide,
the attribution isn't knowable yet, or there's genuinely no artifact beyond
your own judgment to cite — an empty array is the honest answer far more often
than not.

Two more fields, populated only when Step 4a actually ran a check for this
guardrail (omit both entirely otherwise — their absence is itself meaningful:
"this guardrail has no deterministic backing, it's agent judgment only"):

- `"verification"`: `"automated"` when this guardrail's `status` was set or
  confirmed by an automated check's result this run, `"llm"` when it's your
  own judgment alone (the default for every guardrail with no
  `automated_checks`, or when Step 4a didn't run this pass). Never write
  `"automated"` for a guardrail whose check genuinely didn't run this pass
  (environment couldn't run `node`, `review` wasn't in scope, etc.) — that's
  exactly the dishonest overclaim this field exists to prevent.
- `"check_results"`: the array `run-checks.js` returned for this guardrail's
  `id` this run, passed through as-is — `[{"check", "script", "result",
  "message", "files"}, ...]`. This is what lets a reviewer (or the Journey
  extension's own "checkable" badge) see *which specific* mechanical check
  ran and what it found, not just that "some check" backs the status.

When `verification` is `"automated"`, write `finding` from the check's own
`message` rather than paraphrasing loosely — e.g. `"Automated check
secret-scan: scanned 42 file(s); no hardcoded secret-shaped literal found."`
A finding that quotes the check's actual output stays traceable back to it; a
loose paraphrase can drift from what the script actually found.

## Step 6a — Emit the design plan graph (`after_plan` hook only)

Only when the hook event that fired this command is **`after_plan`**, and only when
Step 5 did **not** classify any `development`-phase binding guardrail as blocked (if
`plan.md` is a blocked-gate stub rather than a real plan, there is no real design to
graph yet — skip this step entirely and don't write anything).

Otherwise, write `<feature_directory>/flight-plan.json` (same `feature_directory` as
`.specify/feature.json`, already resolved in Step 6) — directly, from the plan you
just produced. This is **not** a call to any external tool or service: you already
did the reasoning to write `plan.md`; this just re-expresses it in a structured
format a visual tooling surface can render as a graph. If a `flight-plan.json`
already exists here (e.g. from an earlier run, or someone's own Flight Plan export),
overwrite it — `plan.md` is the current source of truth once `/speckit-plan` has run.

Shape (exactly, this is read by name-matched fields elsewhere):

```json
{
  "epic": { "code": "<short code>", "title": "<feature title>", "summary": "<1-2 sentences>", "approach": "<a short paragraph on sequencing/strategy>" },
  "brief": "<the feature's requirement text, e.g. spec.md's own summary>",
  "flags": { "phi": true|false, "regulations": ["<e.g. HIPAA, CMS-0057-F>"] },
  "requirements": [
    { "id": "R1", "text": "<requirement text>", "type": "functional|integration|compliance|non-functional", "ambiguity": 0.0, "sources": [] }
  ],
  "questions": [],
  "success": ["<measurable outcome, from plan.md/spec.md success criteria>"],
  "nodes": [
    {
      "id": "D1",
      "type": "domain_model|architecture|data_migration|backend|integration|ui|workflow|ai_ml|infra|reporting",
      "name": "<short component name>",
      "size": "S|M|L|XL",
      "risk": "low|med|high",
      "deps": ["<ids of nodes this depends on>"],
      "reqs": ["<requirement ids this node addresses>"],
      "inputs": ["<what it needs>"],
      "outputs": ["<what it produces>"],
      "checks": ["<how it's verified>"],
      "done": "<one-line done-when statement>",
      "task": "<one-paragraph description of the work>",
      "sources": []
    }
  ]
}
```

Only use the `node.type` values listed above (the design/build component types) —
not `intent`/`test_strategy`/`test_runner`/`security`/`compliance`/`performance`/
`release`/`evidence`, which are scaffolding Flight Plan's own tooling adds around
these, not something you author. `deps` must only reference earlier node ids (no
cycles). This step never fails the calling command — if the plan genuinely doesn't
have enough structure yet to produce a sensible graph, skip it with a one-line note
rather than emitting a thin or fabricated one.

## Step 6b — Record test verification status (`review` phase only)

Only when `review` is one of the phases resolved in Step 2 — whether that
came from an `after_implement` hook or from a manual/direct invocation
(single-phase or full-sweep) that included `review`. Write
`<evidence_dir>/<feature-or-project-slug>/test-results.json` (same slug rule as
Step 6) — a JSON array, one entry per Acceptance Scenario found in `spec.md`:

```json
{
  "user_story": "<the exact User Story heading text, e.g. \"User Story 1 - View glucose trend and get threshold alerts\">",
  "scenario_index": 2,
  "scenario_text": "<the scenario's own Given/When/Then text, verbatim>",
  "status": "passed" | "failed" | "not_verified" | "not_implemented",
  "note": "<why you gave it this status>",
  "evidence_refs": ["<optional: a test-run log path, a screenshot, a PR — whatever actually backs this status>"],
  "timestamp": "<ISO date>"
}
```

`evidence_refs` is optional, same field and same rule as Step 6's: only cite
something that genuinely exists and genuinely backs the status, never a
plausible-looking placeholder. It's what lets a reviewer check a `passed`
claim themselves instead of taking `note`'s word for it.

Reference scenarios by `user_story` + `scenario_index` + their own text — don't
invent scenario IDs. Speckit's own spec template doesn't number them with stable
ids, and this isn't the place to start a parallel numbering scheme Speckit itself
doesn't use; a human (or a view built on this file) can match scenario text back
to `spec.md` directly.

**Be conservative about the status — this is the one place in this harness where
overclaiming is worse than underclaiming:**

- **`passed`/`failed`**: use these ONLY when you directly observed a real test
  execution (a test suite run, an explicit manual verification reported to you)
  confirm or refute the scenario. Never infer these from reading the implementation
  and judging it "looks right."
- **`not_verified`**: the honest default when you reviewed the implementation and
  believe it satisfies the scenario, but no actual test execution happened or was
  reported to you. Say so plainly in `note` (e.g. "implementation reviewed and
  appears to satisfy this; no automated test run observed").
- **`not_implemented`**: the scenario's functionality doesn't appear to exist in
  the diff/codebase yet.

Never fail the calling command over this step — if `spec.md` has no parseable
Acceptance Scenarios, skip with a one-line note and write nothing.

## Step 7 — Report to the user

Every matched guardrail across every phase in scope has already been
evaluated and recorded by this point (Steps 5-6) — this step only reports
what was found; it never re-triggers evaluation or skips anything already
done. Summarize in this shape, grouping by phase when more than one was
checked:

```
## Compliance guardrails checked — <phase> phase[, <phase>, ...][ (full sweep, manual run)], vertical: <vertical>

### <phase> phase
**Binding** (must resolve):
- [GR-XXX-001] <title> — <one-line finding>

**Advisory** (flagged, not blocking):
- [GR-XXX-002] <title> — <one-line finding>

### <next phase> phase
...

Evidence recorded: <evidence_dir>/<slug>/guardrails-applied.md
```

For a single-phase run, drop the `### <phase> phase` subheadings and report
flat, same as before. The `(full sweep, manual run)` suffix is literal text
to include only when Step 2 checked every enabled phase by default (no
explicit phase named) — omit it entirely for a hook-triggered or
explicitly-argued phase.

If any blocking findings are still unresolved (Step 5), say so plainly in the
same report rather than as a separate interruption — the user can resolve or
accept them after seeing everything else that was checked, not before.

If nothing matched in any phase, say so in one line and continue — do not pad
the output with irrelevant guardrails.

## Step 7a — Optional: offer to track findings in Jira/Confluence/Bitbucket

Only applies when this session has Jira, Confluence, or Bitbucket tools
available — an MCP connection to Atlassian's hosted connector (look for tool
names referencing Jira, Confluence, or Bitbucket among what's available to
you this session; the AI-DLC Journey extension's "Connect Jira / Confluence /
Bitbucket" action is one way this gets wired up, but you don't need to know
how it got there). If none of those tools are available — the common case —
skip this step entirely, silently. This is optional connectivity layered on
top of the evidence files Step 6 already wrote, never a substitute for them.

When those tools ARE available, after reporting in Step 7, ask the user once
whether they'd like this run's results tracked externally. **Never create or
post anything in Jira/Confluence/Bitbucket without the user's explicit
go-ahead this run** — having the tools available is not itself permission,
and this must never become automatic just because it's possible. Offer only
what's actually relevant to what Steps 5-6 found:

- **Unresolved blocking findings** → offer to file one Jira issue per
  unresolved blocking finding (summary: the guardrail id + title; description:
  the finding text recorded in Step 6, plus the guardrail's own source path).
  Ask which project/issue type to file under if that isn't obvious from an
  existing linked issue — never guess a project key.
- **This run's evidence** → offer to post a summary (the same content as
  Step 7's report) as a comment on the Bitbucket pull request for this
  branch/feature, if one is open, or to a Confluence page the user names.
- If the user declines, or there's nothing worth offering (no blocking
  findings, no notable evidence), say so in one line and move on — don't ask
  again later in the same run.

Whatever was actually created (issue keys, page/comment URLs) belongs in Step
7's own report as part of the same evidence trail — not as an untracked side
effect the user has to go find later.

## Graceful degradation

- No config file, hook-triggered → skip silently (see Step 1).
- No config file, direct invocation → bootstrap one instead of skipping (see Step 1).
- `harness_path` missing → auto-fetch it from `harness_repo_url` (see Step 1); only if
  that also fails do we warn once and skip, never failing the calling command.
- No `.specify/feature.json` (no active feature) on a direct invocation → use the
  `project` slug for evidence (see Step 6), not a skip.
- Harness `registry/guardrail-index.yaml` missing or unparsable even after a
  successful auto-fetch → warn once with the parse error, skip the check, never fail
  the calling command.
- This command only ever blocks on a `binding` finding when
  `block_on_binding: true` — it never fails the calling command for its own
  infrastructure problems.
- No `test-results.json` yet (nothing has reached `after_implement`, or `spec.md`
  had no parseable Acceptance Scenarios) → a QA-facing view simply shows nothing
  to check yet, same as `guardrails-applied.json` being absent — never a failure.
- `run-checks.js` or `node` itself can't be invoked (see Step 4a) → warn once,
  fall back to agent-only judgment for those guardrails, never fail the
  calling command. This degrades the same way regardless of which agent or
  IDE is running this skill, or whether Speckit is present at all — Step 4a
  is a plain `node` call against the harness checkout, nothing Speckit- or
  Claude-Code-specific.
- No Jira/Confluence/Bitbucket MCP tools available this session (see Step 7a)
  → skip that step silently. It's additive connectivity on top of the
  evidence files this skill already writes regardless, never a dependency of
  this skill's core behavior.