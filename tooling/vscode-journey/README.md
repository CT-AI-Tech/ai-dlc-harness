# AI-DLC Journey (VS Code extension)

One sidebar view with three real tabs — **Journey**, **Skills**, **Eval** — on
top of a Speckit project, all reading the same underlying state the
`ai-dlc-compliance-check` skill already writes as a side effect of normal
Speckit commands — no separate tool, no server, nothing to remember to run.
Tab-switching is entirely client-side (one `WebviewView`, one combined
payload sent per refresh); the extension host doesn't know or care which tab
is showing.

The **Journey** tab itself has three persona sub-tabs:

- **Architect** — the design plan (rendered in Flight Plan's graph shape — a
  sibling tool in this same harness, under `tooling/flight-plan/`) annotated
  with which guardrails shaped it, plus a **"Constitution (project-level)"**
  rail above the per-feature guardrails: the constitution-phase guardrails
  checked before any feature existed (`before_constitution`), recovered even
  though the harness's own Step 6 instructions don't define a fixed evidence
  slug for "no feature yet" — see `loadProjectLevelEvidence` in
  `src/dataSources.ts` for how.
- **Dev / Lead** — the same guardrail evidence, split into **Engineering
  Standards** (coding/architecture practices — `cross-cutting/engineering-
  standards/`) and **Regulatory / Compliance** (everything else), each grouped
  by file/task instead of shown as one flat list — answering "what applied to
  the thing I'm touching" rather than "what applied to the feature overall."
- **QA** — `spec.md`'s Acceptance Scenarios cross-referenced with their actual
  verification status (`passed`/`failed`/`not_verified`/`not_implemented`),
  plus the review-phase guardrails relevant to testing.

Every view also opens with a one-line **scorecard** — a compact row of colored
counts (passed/flagged/blocked/not-yet-checked guardrails, plus
passed/failed/not-verified/not-implemented tests on the QA view only) right
under the header, deliberately small so it never competes with the content
below for space. It's a derived view over the same data the panels already
render (`computeScorecard` in `src/dataSources.ts`), not a new data source —
on the Architect view specifically, a constitution-phase guardrail checked
both at the project level and again for a specific feature is counted twice,
matching the two real cards a reviewer actually sees on screen.

All three persona sub-tabs live under the Journey tab, itself one of the
three top-level tabs (alongside **Skills** and **Eval** — see below) under the
single **AI-DLC Journey** icon in the Activity Bar. Real tabs, not VS Code's
stacked collapsible-section accordion (which is what this looked like before
— one `WebviewView` per section; see `git log` on this file for that version
if you need it).

Some guardrails additionally carry **deterministic checks** — scripts under the
harness's `checks/<guardrail-id>/` that re-verify a specific MUST/MUST NOT
clause against the actual codebase (e.g. "does a patient-data route reference
the audit writer"), independent of the agent's own reading of it. The compliance
check skill runs these at the `after_implement` hook via
`tooling/compliance-checks/run-checks.js` and records the result on the
guardrail's evidence entry (`verification: "automated"` + `check_results`).
This view surfaces the distinction at a glance: a **⚙ checkable** badge means a
guardrail has a registered check that hasn't run yet this pass; a solid **⚙
script-verified** badge (and a matching "Script-verified" count in the
scorecard) means its status was confirmed by that script, not agent judgment
alone — and the card shows the specific check's own pass/fail chip, not just
the aggregate status dot.

The **Eval** tab is a different axis again from guardrail compliance:
deterministic tool-call/token metrics mined from the Claude Code session
transcript itself (`tooling/agent-eval/run-trace.js`), not agent judgment or
codebase content. Its scorecard carries the "Agent Process" chip group (tool
calls / redundant calls / errors / tokens) — shown only on this tab, not on
Journey, so the two axes never blur together — and the tab body expands that
into a by-tool breakdown plus the specific exact-duplicate calls and tool
errors that occurred, each a collapsed one-line `<details>` summary (tool,
what, verdict) that expands to its full reasoning on click — e.g. a repeated
failed attempt to kill a stale process shows up here verbatim, not as a
summary. This reads `.specify/compliance/<slug>/agent-trace.json`, written by
running `run-trace.js` against the relevant portion of a session's transcript
(scoped with `--since`/`--until` to one hook's time window); it is not yet
wired into any Speckit hook automatically, so it currently has to be run by
hand. Absent entirely is the common case today and degrades the same way every
other sidecar here does — an explanatory empty state, never a crash — and
loading it never depends on `compliance-config.yml` existing at all, since
process metrics are a separate concern from guardrail substance.

On top of that, an optional **LLM-judge** pass (`tooling/agent-eval/judge-
prompt.md`, writing `agent-judgment.json` alongside `agent-trace.json`) adds
tier-2 judgment: a `justified`/`wasteful`/`uncertain` verdict on each redundant
call, a root-cause + "did it adapt" read on each error, a token-efficiency
verdict, and grounded recommendations — shown inline on the matching
tier-1 row (never by array position; matched by the same name/input/timestamp
the judge was given) plus a summary block below. Same honesty discipline as
the rest of this harness: an `insufficient-context-to-judge` or `uncertain`
verdict is a first-class, expected answer here, not a sign the judge failed.

`flight-plan.json` is written directly by the same agent, in the same run,
that already produces `plan.md` — no call to Flight Plan's server. Flight
Plan's own app (with its cost/time simulation) remains available separately
for anyone who wants that, but nothing here depends on it being installed or
running.

The **Skills** tab (a top-level tab, not a Journey persona) is a browsable
catalog of this project's `.claude/skills/*/SKILL.md` files (search box,
category chips, one card per skill with its description and
`argument-hint`). This is **not** a remote control for Claude Code's own
chat: there is no documented API for a third-party VS Code extension to
insert text into, or invoke a skill inside, Claude Code's chat from the
outside (confirmed against Claude Code's own docs — see `src/dataSources.ts`'s
`loadSkills` comment). Each card's "Copy `/name`" button writes `/<name>` to
the clipboard via `vscode.env.clipboard.writeText`; the person still pastes
it into Claude's chat themselves. Categories default from the skill id
(`speckit-*` → "Speckit Lifecycle", everything else → "Harness Tools")
unless the skill's own frontmatter sets `metadata.category`.

**Bundled skills, installed automatically.** This extension ships its own
skills under `resources/skills/` — `code-context-builder` (a self-contained
source knowledge-graph builder) and `skill-quality-judge` (scores every
installed skill against the 8-tip rubric behind the Eval > Skills tab and
writes `skill-quality.json` for it — the actual thing that populates that
tab, invoked as `/skill-quality-judge`). Neither needs a harness checkout.
Each installs into the opened workspace's `.claude/skills/<id>/` on
activation if it isn't there yet, so it shows up in the Skills view (and as
`/<id>` in Claude Code's own chat) without a manual copy step. It only ever
installs if missing, or updates if the bundled `SKILL.md`'s own
`metadata.version` is strictly newer than what's on disk — a person's own
edited copy, or a copy already as new or newer, is never overwritten. Turn
this off entirely with the `aidlcJourney.installBundledSkills` setting.

A BMAD pilot, and a Product Owner view (which needs real UI screenshots, not
yet wired to anything), are deliberately not built here.

## What each view needs to show real data

All three share:
- A Speckit project with `.specify/feature.json` pointing at an active feature
  (run `/speckit-specify` at least once)
- The `ai-dlc-compliance` Speckit extension installed (see the harness repo's
  `docs/QUICKSTART.md`) — for `compliance-config.yml` → `harness_path` / `vertical`
- A `guardrails-applied.json` evidence sidecar, written automatically by the
  compliance-check skill's Step 6 — optional; guardrails just show "not yet
  checked" without it. Every guardrail card renders `evidence.finding`
  directly (the answer to "why is this addressed/flagged/blocked," not just
  the status dot) and, when present, `evidence.evidence_refs` as clickable
  links/files — this is the whole point of recording evidence at all: a
  reviewer checks it themselves, in one click, instead of taking a status
  dot's word for it. `related_tasks` and `related_files`, also optional, are
  what the Dev view groups by — populated at `after_tasks`/`after_implement`
  respectively, often empty by design (a feature-wide guardrail has no
  specific file to point at). All four fields degrade gracefully when absent.

Architect only:
- A `flight-plan.json` in `specs/<feature>/` — written automatically by **Step
  6a**, at the `after_plan` hook (right after `/speckit-plan` produces
  `plan.md`).

QA only:
- A `test-results.json` sidecar — written automatically by **Step 6b**, at the
  `after_implement` hook, referencing `spec.md`'s Acceptance Scenarios by
  `user_story` + `scenario_index` (no invented IDs).

See `release-speckit/commands/speckit.ai-dlc-compliance.check.md` (Steps 6,
6a, 6b) for the exact schemas.

None of these are required for any view to open — every missing piece shows an
explanatory empty state instead of a blank panel or a crash.

## Build and run

```bash
npm install
npm run compile
```

### Verify the data plumbing (no VS Code needed)

```bash
npm run verify
```
Runs `dataSources.ts`'s `buildJourneyModel` against `test-fixtures/sample-project`
(a fixture mirroring a real Speckit project's layout, with a copy of Flight
Plan's own `sample-plan.json` as its `flight-plan.json`) and prints the merged
model plus a sanity-check summary — guardrails matched, their evidence status,
node count, resolved artifact links.

### Visually check the webview (no VS Code needed)

```bash
npm run dev-preview
```
Renders the actual `webview/` files against the same fixture into `dev-preview/`,
with a small shim so `app.js` runs outside a real webview (`acquireVsCodeApi`
just logs instead of posting to an extension host). Open `dev-preview/index.html`
with any static server, or pass a different fixture path:
```bash
node scripts/build-dev-preview.js path/to/other/project
```

### Try it while developing (F5 — a temporary debug window only)

1. Open this folder (`tooling/vscode-journey/`) in VS Code.
2. Open the **Run and Debug** panel, confirm **"Run Extension"** is selected, press **F5**.
3. In the new Extension Development Host window, open a real Speckit project
   and click the AI-DLC Journey icon in the Activity Bar.

This window only exists for developing the extension itself — it's not how a
real developer would use this day to day. See the next section for that.

### Install it for real — runs in your own, normal VS Code window

No separate instance, no F5, nothing different from any other installed
extension (GitLens, Prettier, etc.) once this is packaged and installed:

```bash
npm install
npm run compile
npx @vscode/vsce package --allow-missing-repository
code --install-extension aidlc-journey-<version>.vsix
```

If you're updating an already-installed copy, uninstall first
(`code --uninstall-extension ct-ai-tech.aidlc-journey`) rather than installing over
it — VS Code can silently skip reactivating the extension host when the version
string looks unchanged, which looks exactly like "nothing happens when I click
anything." Bump the `version` in `package.json` on every real change, for the same
reason.

Reload VS Code (or just reopen it). A new **AI-DLC Journey** icon appears in
the Activity Bar, in every workspace, from then on, with three sections —
Architect, Dev / Lead, QA — each collapsible independently. There's nothing to
"launch" each time.

### What's live and automatic once installed

Every view is a persistent sidebar panel, not a one-shot snapshot:
- Each renders the current state the moment you open it.
- Each **watches** `guardrails-applied.json`, `test-results.json`,
  `flight-plan.json`, `plan.md`, `tasks.md`, `spec.md`, and
  `.specify/feature.json` for changes (`vscode.workspace.createFileSystemWatcher`
  in `extension.ts`) and refreshes itself in place — no re-opening, no
  re-running a command — the moment any of them change. In practice: every
  time a Speckit hook fires and the coding agent runs the
  `ai-dlc-compliance-check` skill, Step 6 writes `guardrails-applied.json`
  (all three views), Step 6a writes `flight-plan.json` at `after_plan`
  (Architect), and Step 6b writes `test-results.json` at `after_implement`
  (QA); every view picks up its relevant files within ~300ms.
- A manual refresh button (⟳) sits in each view's title bar too, for the rare
  case nothing watched actually changed but you want a forced re-read.
- A **feature switcher** dropdown (under the title) lists every feature under
  `specs/`, with a status hint (`plan ready` / `spec only` / `no design graph
  yet`). Picking one re-renders **all three views** for that feature — this
  selection is shared across Architect/Dev/QA (see `FeatureSelector` in
  `extension.ts`), since they're different lenses on the same feature. It's
  **purely a view change**: it never writes `.specify/feature.json`. The point
  is that an architect (or anyone) reviewing several devs' plans after a
  planning sprint can browse all of them without ever redirecting what the
  next `/speckit-plan` a dev runs actually targets — that's still governed
  solely by `.specify/feature.json`, which only Speckit's own scripts write. A
  `viewing only — not the active planning feature` badge appears whenever
  you're looking at something other than the live pointer, so it's never
  ambiguous which one Speckit itself would plan next.

What I verified without a real VS Code instance: the data-loading logic
end-to-end against a realistic fixture for all three view modes (`npm run
verify` — includes explicit assertions that Dev shows development+review-phase
guardrails with `related_tasks`/`related_files`, QA shows review-phase
guardrails plus all four `test-results.json` statuses, the Architect view
correctly excludes both, and the Architect-only "Constitution (project-level)"
rail correctly picks up a non-feature evidence folder while never mistaking a
real feature's evidence folder for one), every graceful-degradation path (missing/corrupt
files), the live-update rendering path (simulated the exact
`postMessage({type:"model", ...})` the file watcher sends and confirmed each
webview re-renders in place without a reload), and a visual pass over all
three rendered views (`npm run dev-preview` writes `index-architect.html`,
`index-dev.html`, `index-qa.html`) confirming grouping, status colors, and
that the Architect view didn't regress from the shared-code refactor.
What only a real VS Code instance can confirm: the extension host's three
separate view registrations under one Activity Bar container, the feature
switcher actually keeping all three views in sync via the shared
`FeatureSelector`, the file watcher firing on a real file save and on a real
agent-written `flight-plan.json`/`guardrails-applied.json`/`test-results.json`,
and the `vscode.open` round-trip when you click a node/guardrail/artifact
link. There's an "AI-DLC Journey" Output channel
(`vscode.window.createOutputChannel` in `extension.ts`) logging every message
each webview sends and every step of model building, tagged by which view
sent it — check it first if something doesn't behave as expected, rather than
guessing from the UI alone.

## Files

- `src/dataSources.ts` — all data loading/shaping, zero `vscode` dependency,
  directly testable with plain `node`. `buildJourneyModel(root, featureOverride,
  viewMode)` is the one entry point all three views call; `PHASES_BY_VIEW_MODE`
  is the only thing that actually differs between personas — same guardrail
  data, filtered differently.
- `src/extension.ts` — the VS Code glue: one `JourneyViewProvider` class
  parameterized by `viewMode`, registered three times (Architect/Dev/QA)
  against three view ids under the same Activity Bar container; a shared
  `FeatureSelector` keeps the feature switcher in sync across all three;
  message handling for `openFile`/`ready`/`selectFeature`.
- `webview/` — one shared HTML/CSS/JS bundle for all three views (not three
  copies) — `app.js`'s `renderAll` sets `body[data-view]` from `model.viewMode`
  and branches to `renderGraph`+`renderGuardrails` (Architect),
  `renderDevContent`, or `renderQaContent`; `guardrailCardHtml`/
  `wireGuardrailTitleClicks` are shared by all three guardrail-card renderings.
  The graph layout/edge-drawing is adapted from Flight Plan's own
  `public/app.js` (`layout()`/`renderGraphShell()`/`drawEdges()`), trimmed to
  skip Flight Plan's pricing/gate-synthesis logic since this view maps
  `flight-plan.json`'s `nodes[]` directly, 1:1.
- `test-fixtures/sample-project/` — a fixture with the exact on-disk shape a
  real Speckit + ai-dlc-compliance project has (confirmed against a real
  generated project before building this), with two features (one with a full
  plan+evidence+test-results, one spec-only) and evidence entries covering
  every guardrail status and `related_tasks`/`related_files` combination.
