/**
 * Pure data-loading and -shaping functions for the Architect Journey View.
 *
 * Deliberately free of any `vscode` import so this file can be exercised by a
 * plain `node`/`ts-node` script against on-disk fixtures, outside the extension
 * host. `extension.ts` is the only file that touches the `vscode` API.
 *
 * Every loader degrades gracefully: a missing or unparsable file returns
 * `null`/`[]` plus a human-readable note, never throws. The caller
 * (`buildJourneyModel`) collects those notes so the webview can show *why*
 * something is empty instead of just being empty.
 */
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as https from "https";
import * as yaml from "js-yaml";
import { execFile } from "child_process";
import AdmZip from "adm-zip";

export interface FeaturePointer {
  feature_directory: string;
}

export interface ComplianceConfig {
  harness_path: string;
  harness_repo_url?: string;
  vertical: string;
  block_on_binding?: boolean;
  evidence_dir?: string;
}

export interface GuardrailIndexEntry {
  id: string;
  title: string;
  vertical: string;
  lifecycle_phase: string;
  binding_tier: "binding" | "advisory" | string;
  applicability_tags: string[];
  summary: string;
  path: string;
  /** Optional. Absent means "regulatory" — the pilot's original content.
   *  "engineering" marks cross-cutting/engineering-standards/ (coding
   *  standards, agent-behavior patterns) — the Dev view groups on this. */
  category?: "regulatory" | "engineering" | string;
  /** Optional. Ids of deterministic check scripts registered for this
   *  guardrail (see tooling/compliance-checks/run-checks.js) — declarative
   *  only, lets the view show "this guardrail is mechanically checkable"
   *  even before any evidence exists. Absent/empty = agent-judgment only. */
  automated_checks?: string[];
}

interface GuardrailIndexFile {
  guardrails: GuardrailIndexEntry[];
}

export interface FlightPlanNode {
  id: string;
  type: string;
  name: string;
  size?: string;
  risk?: "low" | "med" | "high" | string;
  deps: string[];
  reqs: string[];
  inputs?: string[];
  outputs?: string[];
  checks?: string[];
  done?: string;
  task?: string;
  sources?: string[];
}

export interface FlightPlanRequirement {
  id: string;
  text: string;
  type: string;
  ambiguity?: number;
  sources?: string[];
}

export interface FlightPlan {
  epic?: { code?: string; title?: string; summary?: string; approach?: string };
  brief?: string;
  flags?: { phi?: boolean; regulations?: string[] };
  requirements: FlightPlanRequirement[];
  questions?: unknown[];
  success?: string[];
  nodes: FlightPlanNode[];
}

export type EvidenceStatus = "passed" | "flagged" | "blocked";

export interface EvidenceEntry {
  id: string;
  title?: string;
  phase?: string;
  binding_tier?: string;
  applicability_tags?: string[];
  finding?: string;
  status: EvidenceStatus;
  timestamp?: string;
  /** Populated at after_tasks/after_implement when tasks.md exists. Often
   *  empty — a feature-wide guardrail has no specific task to point at. */
  related_tasks?: string[];
  /** Populated only at after_implement, once real files exist. */
  related_files?: string[];
  /** Optional. Paths (workspace-relative) or URLs backing `finding` beyond its
   *  own prose — a test log, a PR, the specific file/section that satisfies
   *  this guardrail. This is what makes a status reviewable, not just stated. */
  evidence_refs?: string[];
  /** Optional. "automated" when `status` was set/confirmed by a deterministic
   *  check script this run (see run-checks.js); "llm" (or absent, for
   *  evidence written before this field existed) means agent judgment alone.
   *  Never inferred client-side — only ever what the skill actually wrote. */
  verification?: "automated" | "llm" | string;
  /** Optional. Populated only when `verification` is "automated" — the raw
   *  per-script results run-checks.js produced for this guardrail, passed
   *  through unchanged so a reviewer sees exactly which mechanical check ran
   *  and what it found, not just a status dot. */
  check_results?: CheckResult[];
}

export interface CheckResult {
  check: string;
  script: string;
  result: "pass" | "fail" | "error" | string;
  message: string;
  files?: string[];
}

export type TestResultStatus = "passed" | "failed" | "not_verified" | "not_implemented";

export interface TestResultEntry {
  user_story: string;
  scenario_index: number;
  scenario_text: string;
  status: TestResultStatus;
  note?: string;
  timestamp?: string;
  /** Optional. Same idea as EvidenceEntry.evidence_refs — a test-run log, a
   *  screenshot, anything that backs the status beyond the note's prose. */
  evidence_refs?: string[];
}

/**
 * Mirrors the evidence written by tooling/agent-eval/run-trace.js — deterministic
 * tool-call/token process metrics mined from the Claude Code transcript for a
 * hook run's own time window. This is a different axis from guardrail evidence
 * above: "how did the agent work" rather than "did the result comply."
 */
export interface AgentTraceToolCall {
  turn_uuid: string;
  name: string;
  summary: string;
  timestamp_called: string | null;
  timestamp_result: string | null;
  duration_ms: number | null;
  is_error: boolean;
  permission_decision?: string | null;
  is_sidechain: boolean;
}

export interface AgentTraceRedundantGroup {
  name: string;
  input_summary: string;
  count: number;
  timestamps: string[];
}

export interface AgentTraceErrorEntry {
  name: string;
  summary: string;
  timestamp: string | null;
}

export interface AgentTraceTokens {
  total_input: number;
  total_output: number;
  total_cache_read: number;
  total_cache_creation: number;
  total_thinking: number;
  turns_counted: number;
}

export interface AgentTraceMetrics {
  total_tool_calls: number;
  unique_tools: number;
  by_tool: Record<string, number>;
  /** Exact-match only (same tool, byte-identical input, called again) —
   *  mechanical, same deliberate restraint as the compliance checks: no
   *  fuzzy/semantic redundancy guess, that belongs to a future LLM-judge pass. */
  redundant_calls: AgentTraceRedundantGroup[];
  redundant_call_count: number;
  errors: AgentTraceErrorEntry[];
  error_count: number;
  tokens: AgentTraceTokens;
  total_turns: number;
  avg_tool_calls_per_turn: number;
  duration_ms_total: number;
}

export interface AgentTrace {
  schema_version: string;
  transcript_source: string;
  session_id: string | null;
  window: {
    since: string | null;
    until: string | null;
    line_start: number | null;
    line_end: number | null;
    main_only: boolean;
  };
  generated_at: string;
  tool_calls: AgentTraceToolCall[];
  metrics: AgentTraceMetrics;
}

/**
 * Mirrors the evidence written by tooling/agent-eval/judge-prompt.md — an
 * LLM-judge pass over an agent-trace.json's `metrics` block (never the raw
 * transcript). Tier 2 on top of AgentTrace's tier-1 mechanical counts: "was
 * any of it the right call," not just "what happened."
 */
export interface AgentJudgmentRedundancyFinding {
  name: string;
  input_summary: string;
  count: number;
  verdict: "justified" | "wasteful" | "uncertain" | string;
  reasoning: string;
}

export interface AgentJudgmentErrorFinding {
  name: string;
  summary: string;
  timestamp: string | null;
  root_cause: "environment" | "approach" | "transient" | "unclear" | string;
  adapted_well: boolean | null;
  reasoning: string;
}

export interface AgentJudgmentTokenEfficiency {
  verdict: "proportional" | "high-for-scope" | "low-for-scope" | "insufficient-context-to-judge" | string;
  outcome_context_given: string | null;
  reasoning: string;
}

export interface AgentJudgmentRecommendation {
  issue: string;
  recommendation: string;
}

export interface AgentJudgment {
  schema_version: string;
  agent_trace_source: string;
  judged_at: string;
  judge: "llm" | string;
  judge_model?: string;
  redundancy_findings: AgentJudgmentRedundancyFinding[];
  error_findings: AgentJudgmentErrorFinding[];
  pattern_summary: string;
  token_efficiency: AgentJudgmentTokenEfficiency;
  recommendations: AgentJudgmentRecommendation[];
}

/** Which lifecycle phases each persona view cares about — see Step 2 of the
 *  Speckit compliance command for the phase names themselves. "skills" loads
 *  no guardrails at all (see buildJourneyModel), so its entry here is unused
 *  but required for the Record to type-check. */
export type ViewMode = "architect" | "dev" | "qa" | "skills";

export const PHASES_BY_VIEW_MODE: Record<ViewMode, string[]> = {
  architect: ["constitution", "development"],
  dev: ["development", "review"],
  qa: ["review"],
  skills: [],
};

/**
 * One project-level skill, scanned from `<root>/<id>/SKILL.md` under any
 * `.claude/skills` or `.devin/skills` folder found anywhere in the
 * workspace (see findSkillRoots) — the same on-disk convention Claude Code
 * itself reads (confirmed against this project's own installed skills),
 * which Devin's own `.devin/skills/` also happens to follow: a
 * `---`-delimited YAML frontmatter block, every field optional, `name`
 * defaulting to the directory name. This extension is deliberately
 * agent-agnostic here — it reads whatever skill folders a project actually
 * has, not just Claude Code's, and not just at the workspace root: a
 * monorepo or multi-app project commonly nests an agent's own folder (e.g.
 * `apps/shell/.devin/skills/`) well below the top level. Still project-level
 * only for v1 — not a user-home directory, not plugin-provided skills —
 * since those aren't resolvable relative to a workspace root the way
 * everything else this extension reads is.
 */
export interface SkillSummary {
  /** Directory name under its skills root — what the owning agent actually
   *  invokes as /<id> if `name` isn't set or doesn't match the dir name. */
  id: string;
  name: string;
  description: string;
  argumentHint: string | null;
  category: string;
  /** Workspace-relative path to the SKILL.md itself, forward-slashed. */
  path: string;
  /** From `user-invocable` in frontmatter; defaults to true (Claude Code's
   *  own default) when absent. false means it's a model-invoked-only skill,
   *  not something a person types `/name` for. */
  userInvocable: boolean;
  /** Which agent's skill folder this was found under (e.g. "Claude Code",
   *  "Devin") — see SKILL_ROOT_LEAVES. The same id can legitimately exist
   *  under two roots as two distinct skills; this is how the UI tells them
   *  apart instead of silently merging or dropping one. */
  source: string;
}

/**
 * Skill-folder conventions this extension understands, as the trailing path
 * segments that mark a skills root (e.g. a directory ending in
 * `.claude/skills`). Each is just a `<dir>/<id>/SKILL.md` layout with the
 * same frontmatter shape — adding support for another agent that follows
 * this convention is one line here, not a new parser. Order only affects
 * display grouping, never which entries get dropped.
 */
const SKILL_ROOT_LEAVES: Array<{ segments: string[]; source: string }> = [
  { segments: [".claude", "skills"], source: "Claude Code" },
  { segments: [".devin", "skills"], source: "Devin" },
];

/** Directory names never worth descending into while hunting for skill
 *  roots — dependency trees, build output, and VCS/editor internals. None of
 *  these legitimately holds a project-level skills folder, and several of
 *  them (node_modules especially) can be enormous. */
const SKILL_SCAN_SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", "coverage",
  ".next", ".nuxt", "target", "vendor", "bin", "obj", ".venv", "venv",
  "__pycache__", ".cache", ".turbo", ".parcel-cache", ".pytest_cache",
  ".idea", ".vscode", ".pnpm",
]);

// Bounds on the recursive skill-root scan below — generous enough for any
// real project layout, but enough to keep a huge/unusual tree from making
// this scan unbounded.
const SKILL_SCAN_MAX_DEPTH = 8;
const SKILL_SCAN_MAX_DIRS = 20000;

/**
 * Finds every `.claude/skills` and `.devin/skills` folder anywhere under
 * `workspaceRoot`, not just at the top level. A real project's agent folder
 * is often nested under a sub-app or package directory (e.g.
 * `care-orchestration-smart-shell/.devin/skills/`), not the workspace root
 * the extension happens to be opened on — a top-level-only scan silently
 * misses those. Skips common dependency/build/VCS directories (see
 * SKILL_SCAN_SKIP_DIRS) and stops recursing into a folder once it's
 * identified as a skills root itself (its contents are read by loadSkills,
 * not walked further here).
 */
export function findSkillRoots(workspaceRoot: string): Array<{ dir: string; source: string }> {
  const found: Array<{ dir: string; source: string }> = [];
  let dirsVisited = 0;

  function walk(absDir: string, relSegments: string[], depth: number) {
    if (dirsVisited >= SKILL_SCAN_MAX_DIRS || depth > SKILL_SCAN_MAX_DEPTH) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    dirsVisited++;

    for (const entry of entries) {
      if (!entry.isDirectory() || SKILL_SCAN_SKIP_DIRS.has(entry.name)) continue;
      const childRel = [...relSegments, entry.name];

      const matchedLeaf = SKILL_ROOT_LEAVES.find(
        (leaf) =>
          childRel.length >= leaf.segments.length &&
          childRel.slice(childRel.length - leaf.segments.length).join("/") === leaf.segments.join("/")
      );
      if (matchedLeaf) {
        found.push({ dir: childRel.join("/"), source: matchedLeaf.source });
        continue;
      }
      walk(path.join(absDir, entry.name), childRel, depth + 1);
    }
  }

  walk(workspaceRoot, [], 0);
  return found;
}

/**
 * One per-skill scorecard, produced by an LLM-judge pass over a skill's
 * SKILL.md against a fixed rubric (see
 * tooling/agent-eval/skill-quality-judge-prompt.md) — NOT mechanically
 * checkable, since "is this skill well-written" is a qualitative read, same
 * honesty tier as agent-judgment.json. `rule_id`/`rule` are carried on each
 * criterion (not just looked up by position) so a rubric that gets
 * reordered or partially re-run still displays correctly.
 */
export interface SkillQualityCriterion {
  rule_id: string;
  rule: string;
  score: number;
  max: number;
  reason: string;
}

export interface SkillQualityEntry {
  skill_id: string;
  overall_score: number;
  overall_max: number;
  criteria: SkillQualityCriterion[];
}

export interface SkillQualityReport {
  schema_version: string;
  judged_at: string;
  judge: "llm" | string;
  judge_model?: string;
  /** Where the rubric itself came from — this one is modeled on a specific
   *  talk's "10 rules," not an in-house standard, so the provenance matters
   *  enough to carry on the evidence itself, not just in a doc comment. */
  rules_source?: string;
  skills: SkillQualityEntry[];
}

export interface GuardrailWithEvidence extends GuardrailIndexEntry {
  evidence: EvidenceEntry | null; // null => "not yet checked"
}

export interface ArtifactLinks {
  constitution: string | null;
  spec: string | null;
  plan: string | null;
  tasks: string | null;
}

export interface FeatureSummary {
  directory: string; // e.g. "specs/001-cgm-companion-app" (forward slashes, always)
  slug: string;
  hasSpec: boolean;
  hasPlan: boolean;
  hasFlightPlan: boolean;
}

export interface GuardrailScorecard {
  passed: number;
  flagged: number;
  blocked: number;
  /** No evidence entry at all — never conflated with a real "passed". */
  notChecked: number;
  /** Of the above, how many carry `evidence.verification === "automated"` —
   *  backed by a deterministic check script, not agent judgment alone. Not a
   *  separate status: every one of these is already counted in passed/
   *  flagged/blocked above too; this is "how many of those are script-backed." */
  scriptVerified: number;
}

export interface TestScorecard {
  passed: number;
  failed: number;
  notVerified: number;
  notImplemented: number;
}

export interface JourneyScorecard {
  /** Counts every guardrail CARD this view actually renders — on the
   *  Architect view that's `guardrails` plus `projectLevelGuardrails`, so a
   *  constitution-phase guardrail checked at both the project level and
   *  (again) for this specific feature is counted twice, same as the two
   *  cards a reviewer would actually see on screen. Never deduplicated by id. */
  guardrails: GuardrailScorecard;
  /** Only the QA view loads test-results.json at all; everywhere else this is
   *  `null` rather than a misleading all-zero row. */
  tests: TestScorecard | null;
}

export interface JourneyModel {
  workspaceRoot: string;
  viewMode: ViewMode;
  featureDirectory: string | null;
  slug: string | null;
  /** True when featureDirectory matches .specify/feature.json's own pointer —
   *  false means the architect is browsing a different feature than the one
   *  Speckit commands would currently target. View-only; never written back. */
  isActiveFeature: boolean;
  availableFeatures: FeatureSummary[];
  compliance: ComplianceConfig | null;
  guardrails: GuardrailWithEvidence[];
  /** Constitution-phase guardrails checked before any feature existed (e.g. the
   *  `before_constitution` hook's own run) — Architect view only. The harness's
   *  own Step 6 instructions only define an evidence slug in terms of
   *  `.specify/feature.json`'s `feature_directory`, with no rule for "no feature
   *  yet," so this is recovered heuristically (see loadProjectLevelEvidence)
   *  rather than read from a fixed, documented path. */
  projectLevelGuardrails: GuardrailWithEvidence[];
  flightPlan: FlightPlan | null;
  testResults: TestResultEntry[];
  /** Deterministic agent-process metrics for this feature's hook-run window,
   *  or null if tooling/agent-eval/run-trace.js hasn't been run against it yet
   *  — independent of `compliance`/guardrails, so this can be populated even
   *  on a project with no compliance-config.yml installed at all. */
  agentTrace: AgentTrace | null;
  /** LLM-judge findings over agentTrace, or null if judge-prompt.md hasn't
   *  been run against this feature's agent-trace.json yet. Independent of
   *  agentTrace being present is not possible (there's nothing to judge
   *  without it), but the reverse is common — a trace with no judgment yet. */
  agentJudgment: AgentJudgment | null;
  /** Populated only on the "skills" view — same reasoning as flightPlan being
   *  architect-only: computing it elsewhere would just push an unrelated
   *  "no skills found" note onto every other view's footer. */
  skills: SkillSummary[];
  /** Populated only on the "skills" view, alongside `skills` itself — null
   *  when the quality-judge pass hasn't been run yet for this project. */
  skillQuality: SkillQualityReport | null;
  artifacts: ArtifactLinks;
  /** Compact counts for the top-of-view scorecard — derived from the fields
   *  above, not a separate data source. */
  scorecard: JourneyScorecard;
  notes: string[]; // human-readable notes on anything that degraded gracefully
}

function scoreGuardrails(list: GuardrailWithEvidence[]): GuardrailScorecard {
  const sc: GuardrailScorecard = { passed: 0, flagged: 0, blocked: 0, notChecked: 0, scriptVerified: 0 };
  for (const g of list) {
    const status = g.evidence?.status;
    if (status === "passed") sc.passed++;
    else if (status === "flagged") sc.flagged++;
    else if (status === "blocked") sc.blocked++;
    else sc.notChecked++;
    if (g.evidence?.verification === "automated") sc.scriptVerified++;
  }
  return sc;
}

function scoreTests(list: TestResultEntry[]): TestScorecard {
  const sc: TestScorecard = { passed: 0, failed: 0, notVerified: 0, notImplemented: 0 };
  for (const t of list) {
    if (t.status === "passed") sc.passed++;
    else if (t.status === "failed") sc.failed++;
    else if (t.status === "not_verified") sc.notVerified++;
    else if (t.status === "not_implemented") sc.notImplemented++;
  }
  return sc;
}

/** Composes the scorecard from data already loaded elsewhere — never reads
 *  the filesystem itself. `tests` is `null` outside the QA view. */
export function computeScorecard(
  guardrails: GuardrailWithEvidence[],
  projectLevelGuardrails: GuardrailWithEvidence[],
  testResults: TestResultEntry[],
  viewMode: ViewMode
): JourneyScorecard {
  return {
    guardrails: scoreGuardrails([...projectLevelGuardrails, ...guardrails]),
    tests: viewMode === "qa" ? scoreTests(testResults) : null,
  };
}

/** Resolves the real Speckit artifact paths for this feature, only those that exist. */
export function resolveArtifactLinks(
  workspaceRoot: string,
  featureDirectory: string | null
): ArtifactLinks {
  const existsOrNull = (p: string) => (fs.existsSync(p) ? p : null);
  return {
    constitution: existsOrNull(
      path.join(workspaceRoot, ".specify", "memory", "constitution.md")
    ),
    spec: featureDirectory
      ? existsOrNull(path.join(workspaceRoot, featureDirectory, "spec.md"))
      : null,
    plan: featureDirectory
      ? existsOrNull(path.join(workspaceRoot, featureDirectory, "plan.md"))
      : null,
    tasks: featureDirectory
      ? existsOrNull(path.join(workspaceRoot, featureDirectory, "tasks.md"))
      : null,
  };
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function readYamlSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return yaml.load(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function parseFrontmatter(raw: string): Record<string, unknown> | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  try {
    return (yaml.load(match[1]) as Record<string, unknown>) || null;
  } catch {
    return null;
  }
}

function deriveSkillCategory(id: string, frontmatter: Record<string, unknown>): string {
  const metadata = frontmatter.metadata as Record<string, unknown> | undefined;
  const declared = metadata && typeof metadata.category === "string" ? metadata.category : null;
  if (declared) return declared;
  if (id.startsWith("speckit-")) return "Speckit Lifecycle";
  return "Harness Tools";
}

/**
 * Scans every `.claude/skills` / `.devin/skills` folder found anywhere under
 * the workspace (see findSkillRoots) for SKILL.md files — whichever agent's
 * project-level skills happen to exist here, at whatever depth, or both at
 * once. This extension cannot invoke or insert into any agent's chat
 * itself — there is no documented API for a third-party extension to do
 * that for Claude Code, Devin, or anything else — so this view is a
 * browsable catalog with copy-to-clipboard and open-file actions, not a
 * remote control.
 */
export function loadSkills(workspaceRoot: string, notes: string[] = []): SkillSummary[] {
  const skills: SkillSummary[] = [];
  const roots = findSkillRoots(workspaceRoot);

  for (const root of roots) {
    const skillsDir = path.join(workspaceRoot, ...root.dir.split("/"));
    let dirNames: string[];
    try {
      dirNames = fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      continue; // shouldn't happen — findSkillRoots just confirmed this directory exists
    }

    for (const id of dirNames) {
      const skillPath = path.join(skillsDir, id, "SKILL.md");
      let raw: string;
      try {
        raw = fs.readFileSync(skillPath, "utf8");
      } catch {
        continue; // a directory with no SKILL.md isn't a skill any agent would discover either
      }
      const frontmatter = parseFrontmatter(raw) || {};
      const name = typeof frontmatter.name === "string" && frontmatter.name ? frontmatter.name : id;
      skills.push({
        id,
        name,
        description: typeof frontmatter.description === "string" ? frontmatter.description : "",
        argumentHint: typeof frontmatter["argument-hint"] === "string" ? (frontmatter["argument-hint"] as string) : null,
        category: deriveSkillCategory(id, frontmatter),
        path: [...root.dir.split("/"), id, "SKILL.md"].join("/"),
        userInvocable: frontmatter["user-invocable"] !== false,
        source: root.source,
      });
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
  if (roots.length === 0) {
    notes.push(
      "No .claude/skills/ or .devin/skills/ folder found anywhere under this workspace (searched at any depth) — nothing to list on the Skills view yet."
    );
  } else if (skills.length === 0) {
    notes.push("No skills found under any known skills folder — nothing to list on the Skills view yet.");
  }
  return skills;
}

/**
 * Parses the LLM-judge skill-quality scorecard written per
 * tooling/agent-eval/skill-quality-judge-prompt.md. Absence is the common
 * case — this is a manual, standalone pass, not wired into any hook — so it
 * degrades the same way every other sidecar here does: a note, never a
 * failure.
 */
export function loadSkillQuality(workspaceRoot: string, notes: string[] = []): SkillQualityReport | null {
  const report = readJsonSafe<SkillQualityReport>(
    path.join(workspaceRoot, ".specify", "compliance", "skill-quality.json")
  );
  if (!report || !Array.isArray(report.skills)) {
    notes.push(
      "No skill-quality.json yet — run the skill-quality judge pass (tooling/agent-eval/skill-quality-judge-prompt.md) to see per-skill scorecards here."
    );
    return null;
  }
  return report;
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Dotted-number version compare (not full semver — this harness's own skill
// versions are plain "major.minor.patch"). Positive when `a` > `b`.
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function readSkillVersion(skillMdPath: string): string | null {
  try {
    const frontmatter = parseFrontmatter(fs.readFileSync(skillMdPath, "utf8"));
    const metadata = frontmatter?.metadata as Record<string, unknown> | undefined;
    return metadata && typeof metadata.version === "string" ? metadata.version : null;
  } catch {
    return null;
  }
}

export type BundledSkillInstallResult = "installed" | "updated" | "unchanged" | "bundle-missing";

/**
 * Installs a skill the extension ships with (bundledSkillDir, e.g.
 * resources/skills/code-context-builder/) into this workspace's
 * <skillsRootDir>/<skillId>/ -- so a person who installs the extension gets
 * the skill available as /<skillId> without a manual copy step. Defaults to
 * `.claude/skills` (Claude Code's own convention) when `skillsRootDir` is
 * omitted; the caller passes a different root (e.g. `.devin/skills`) to
 * install the same bundled skill for another agent that follows the same
 * SKILL.md convention.
 *
 * Deliberately conservative about overwriting: installs only when nothing is
 * there yet, and updates an existing copy only when the bundled SKILL.md's
 * own metadata.version frontmatter is strictly newer than what's on disk. No
 * version on either side (or the installed one is equal/newer) means leave
 * it alone -- it might be a person's own edited copy, and this is never the
 * place to guess that it's safe to clobber.
 */
export function installBundledSkillIfNeeded(
  workspaceRoot: string,
  bundledSkillDir: string,
  skillId: string,
  skillsRootDir: string = ".claude/skills"
): BundledSkillInstallResult {
  const bundledSkillMd = path.join(bundledSkillDir, "SKILL.md");
  if (!fs.existsSync(bundledSkillMd)) return "bundle-missing";

  const targetDir = path.join(workspaceRoot, ...skillsRootDir.split("/"), skillId);
  const targetSkillMd = path.join(targetDir, "SKILL.md");

  if (!fs.existsSync(targetSkillMd)) {
    copyDirRecursive(bundledSkillDir, targetDir);
    return "installed";
  }

  const bundledVersion = readSkillVersion(bundledSkillMd);
  const installedVersion = readSkillVersion(targetSkillMd);
  if (bundledVersion && installedVersion && compareVersions(bundledVersion, installedVersion) > 0) {
    copyDirRecursive(bundledSkillDir, targetDir);
    return "updated";
  }
  return "unchanged";
}

/** Reads `.specify/feature.json` — the live pointer to the active feature. */
export function loadFeatureDirectory(
  workspaceRoot: string,
  notes: string[] = []
): string | null {
  const p = readJsonSafe<FeaturePointer>(
    path.join(workspaceRoot, ".specify", "feature.json")
  );
  if (!p || !p.feature_directory) {
    notes.push(
      "No .specify/feature.json found — open a feature with Speckit first (e.g. run /speckit-specify), or this view has nothing to show yet."
    );
    return null;
  }
  return p.feature_directory;
}

/** Derives the feature slug (e.g. "001-cgm-companion-app") from its directory. */
export function slugFromFeatureDirectory(featureDirectory: string): string {
  return path.basename(featureDirectory);
}

/**
 * Lists every feature under specs/, for the Architect view's feature switcher.
 * Purely a directory scan — never touches .specify/feature.json. Newest
 * (highest numeric prefix) first, so a review queue reads top-to-bottom.
 */
export function listFeatures(workspaceRoot: string): FeatureSummary[] {
  const specsDir = path.join(workspaceRoot, "specs");
  let entries: string[];
  try {
    entries = fs
      .readdirSync(specsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }

  const summaries: FeatureSummary[] = entries.map((name) => {
    const dir = path.join(specsDir, name);
    return {
      directory: `specs/${name}`,
      slug: name,
      hasSpec: fs.existsSync(path.join(dir, "spec.md")),
      hasPlan: fs.existsSync(path.join(dir, "plan.md")),
      hasFlightPlan: fs.existsSync(path.join(dir, "flight-plan.json")),
    };
  });

  summaries.sort((a, b) => {
    const na = parseInt(a.slug, 10);
    const nb = parseInt(b.slug, 10);
    if (!isNaN(na) && !isNaN(nb) && na !== nb) return nb - na;
    return a.slug.localeCompare(b.slug);
  });
  return summaries;
}

/** Normalizes two feature-directory strings (which may mix / and \) for equality. */
function sameFeatureDirectory(
  workspaceRoot: string,
  a: string | null,
  b: string | null
): boolean {
  if (!a || !b) return false;
  return (
    path.resolve(workspaceRoot, a).toLowerCase() ===
    path.resolve(workspaceRoot, b).toLowerCase()
  );
}

/** Parses `.specify/extensions/ai-dlc-compliance/compliance-config.yml`. */
export function loadComplianceConfig(
  workspaceRoot: string,
  notes: string[] = []
): ComplianceConfig | null {
  const cfg = readYamlSafe<ComplianceConfig>(
    path.join(
      workspaceRoot,
      ".specify",
      "extensions",
      "ai-dlc-compliance",
      "compliance-config.yml"
    )
  );
  if (!cfg || !cfg.harness_path || !cfg.vertical) {
    notes.push(
      "No compliance-config.yml found (or it's missing harness_path/vertical) — install the ai-dlc-compliance Speckit extension to see guardrails here."
    );
    return null;
  }
  return cfg;
}

/** Resolves harness_path (relative to the project root, or absolute) to a real directory. */
export function resolveHarnessPath(
  workspaceRoot: string,
  harnessPath: string
): string {
  return path.isAbsolute(harnessPath)
    ? harnessPath
    : path.resolve(workspaceRoot, harnessPath);
}

/** Parses `<harnessPath>/registry/guardrail-index.yaml`. */
export function loadGuardrailIndex(
  harnessPathResolved: string,
  notes: string[] = []
): GuardrailIndexEntry[] {
  const idx = readYamlSafe<GuardrailIndexFile>(
    path.join(harnessPathResolved, "registry", "guardrail-index.yaml")
  );
  if (!idx || !Array.isArray(idx.guardrails)) {
    notes.push(
      `No registry/guardrail-index.yaml found at ${harnessPathResolved} — the harness checkout may not be fetched yet (Automated Checks and /compliance-check both auto-fetch it on first use, if it isn't there already).`
    );
    return [];
  }
  return idx.guardrails;
}

export const DEFAULT_HARNESS_REPO_URL = "https://github.com/CT-AI-Tech/ai-dlc-harness.git";

export type EnsureHarnessResult = "already-present" | "fetched-via-git" | "fetched-via-zip" | "fetch-failed";

/** Runs a command purely for its exit code — true on success, false on any
 *  spawn failure, non-zero exit, or timeout. Deliberately not `execFileAsync`
 *  above: that one infers success from stdout content, which fits
 *  run-checks.js's JSON-on-stdout contract but not git (which writes its own
 *  progress to stderr and may print nothing to stdout even on success). */
function runCommandOk(cmd: string, args: string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err) => resolve(!err));
  });
}

/** Downloads a URL to a local file, following at most one redirect (codeload
 *  doesn't normally issue one for this URL shape, but GitHub infrastructure
 *  sometimes does) — resolves false on any error rather than throwing, since
 *  "the network didn't cooperate" is an expected, common outcome here. */
function downloadToFile(url: string, destPath: string, timeoutMs: number, redirected = false): Promise<boolean> {
  return new Promise((resolve) => {
    const file = fs.createWriteStream(destPath);
    const cleanupAndResolve = (ok: boolean) => {
      file.close(() => {
        if (!ok) {
          try {
            fs.rmSync(destPath, { force: true });
          } catch {
            // best effort cleanup only
          }
        }
        resolve(ok);
      });
    };
    const req = https.get(url, { headers: { "User-Agent": "ai-dlc-journey-vscode-extension" } }, (res) => {
      if (!redirected && res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        cleanupAndResolve(false);
        downloadToFile(res.headers.location, destPath, timeoutMs, true).then(resolve);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        cleanupAndResolve(false);
        return;
      }
      res.pipe(file);
      file.on("finish", () => cleanupAndResolve(true));
    });
    req.on("error", () => cleanupAndResolve(false));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      cleanupAndResolve(false);
    });
  });
}

/** Rewrites a plain `https://github.com/<owner>/<repo>(.git)` URL to its
 *  codeload zip-download form. Returns null for anything else (a private
 *  host, an SSH URL, a non-github.com mirror) — those just can't use this
 *  particular fallback, which is not an error in itself. */
export function githubCodeloadZipUrl(repoUrl: string, branch: string): string | null {
  const match = repoUrl.match(/^https:\/\/github\.com\/([^/]+)\/([^/.]+?)(?:\.git)?\/?$/i);
  if (!match) return null;
  const [, owner, repo] = match;
  return `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${branch}`;
}

/** GitHub's codeload zip always wraps everything in one top-level
 *  `<repo>-<branch>/` folder — unwraps that and moves the real contents into
 *  `targetDir`. Extracts to a throwaway sibling directory first so a
 *  half-finished move never leaves `targetDir` in a partially-populated
 *  state that `fs.existsSync(.../guardrail-index.yaml)` would mistake for a
 *  real, complete checkout. */
function extractZipMoveContents(zipPath: string, targetDir: string): boolean {
  const tmpExtractDir = `${targetDir}.extract-tmp-${Date.now()}`;
  try {
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpExtractDir, true);
    const topLevel = fs.readdirSync(tmpExtractDir, { withFileTypes: true }).filter((e) => e.isDirectory());
    if (topLevel.length !== 1) return false;
    const innerDir = path.join(tmpExtractDir, topLevel[0].name);
    fs.mkdirSync(targetDir, { recursive: true });
    for (const name of fs.readdirSync(innerDir)) {
      fs.renameSync(path.join(innerDir, name), path.join(targetDir, name));
    }
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(tmpExtractDir, { recursive: true, force: true });
  }
}

function writeAutoFetchMarker(harnessPathResolved: string, repoUrl: string, method: "git" | "zip") {
  try {
    fs.writeFileSync(
      path.join(harnessPathResolved, ".ai-dlc-harness-autofetched"),
      `fetched_at: ${new Date().toISOString()}\nsource: ${repoUrl}\nmethod: ${method}\n`
    );
  } catch {
    // best-effort marker only — never fail the actual fetch over this
  }
}

/**
 * Auto-fetches the harness from GitHub (or a configured fork/mirror) when
 * `harnessPathResolved` doesn't already resolve to a real checkout — the
 * exact same bootstrap the `/compliance-check` skill's own Step 1 performs,
 * just runnable from the extension host directly, with no agent/LLM session
 * involved at all. This is what lets deterministic checks work the moment
 * someone installs this extension, before they've ever run a skill, cloned
 * anything by hand, or even have a model subscription — the guardrail
 * registry and the check scripts come from here, not from the local machine.
 *
 * Tries `git clone --depth 1` first; falls back to a plain HTTPS zip download
 * from GitHub's codeload endpoint when git isn't installed or the clone
 * fails (observed in practice: some sandboxed network setups reset
 * github.com/raw.githubusercontent.com while still allowing
 * codeload.github.com). Never touches a path that already looks like a real
 * checkout — that might be a fork, a pinned commit, or a hand edit.
 */
export async function ensureHarnessCheckout(
  harnessPathResolved: string,
  harnessRepoUrl: string,
  notes: string[] = []
): Promise<EnsureHarnessResult> {
  if (fs.existsSync(path.join(harnessPathResolved, "registry", "guardrail-index.yaml"))) {
    return "already-present";
  }
  if (fs.existsSync(harnessPathResolved)) {
    notes.push(
      `${harnessPathResolved} already exists but has no registry/guardrail-index.yaml — not auto-fetching over an existing, non-empty path.`
    );
    return "fetch-failed";
  }

  const gitOk = await runCommandOk("git", ["clone", "--depth", "1", harnessRepoUrl, harnessPathResolved], 60000);
  if (gitOk && fs.existsSync(path.join(harnessPathResolved, "registry", "guardrail-index.yaml"))) {
    writeAutoFetchMarker(harnessPathResolved, harnessRepoUrl, "git");
    notes.push(`Auto-fetched the harness to ${harnessPathResolved} from ${harnessRepoUrl} (git clone).`);
    return "fetched-via-git";
  }
  fs.rmSync(harnessPathResolved, { recursive: true, force: true });

  const zipUrl = githubCodeloadZipUrl(harnessRepoUrl, "main");
  if (!zipUrl) {
    notes.push(
      `Could not auto-fetch the harness: git clone failed (or git isn't installed), and "${harnessRepoUrl}" isn't a plain github.com URL the zip fallback understands.`
    );
    return "fetch-failed";
  }
  const tmpZip = path.join(os.tmpdir(), `ai-dlc-harness-${Date.now()}.zip`);
  const downloaded = await downloadToFile(zipUrl, tmpZip, 60000);
  const extracted = downloaded && extractZipMoveContents(tmpZip, harnessPathResolved);
  fs.rmSync(tmpZip, { force: true });
  if (extracted && fs.existsSync(path.join(harnessPathResolved, "registry", "guardrail-index.yaml"))) {
    writeAutoFetchMarker(harnessPathResolved, harnessRepoUrl, "zip");
    notes.push(`Auto-fetched the harness to ${harnessPathResolved} from ${zipUrl} (zip fallback — git clone didn't work).`);
    return "fetched-via-zip";
  }
  fs.rmSync(harnessPathResolved, { recursive: true, force: true });
  notes.push(
    `Could not auto-fetch the harness from ${harnessRepoUrl} (git clone and the zip fallback both failed) — check network access, or clone it to ${harnessPathResolved} by hand.`
  );
  return "fetch-failed";
}

/**
 * Same filter as LOADING-PROTOCOL.md Step 2 / the Speckit command's Step 3,
 * narrowed to the phases the Architect view cares about (constitution +
 * development, not review).
 */
export function filterGuardrails(
  index: GuardrailIndexEntry[],
  vertical: string,
  phases: string[] = ["constitution", "development"]
): GuardrailIndexEntry[] {
  return index.filter(
    (g) =>
      (g.vertical === vertical || g.vertical === "cross-cutting") &&
      (phases.includes(g.lifecycle_phase) || g.lifecycle_phase === "cross-cutting")
  );
}

/** Looks for `flight-plan.json` inside the feature directory (manual export from Flight Plan). */
export function loadFlightPlan(
  workspaceRoot: string,
  featureDirectory: string,
  notes: string[] = []
): FlightPlan | null {
  const plan = readJsonSafe<FlightPlan>(
    path.join(workspaceRoot, featureDirectory, "flight-plan.json")
  );
  if (!plan || !Array.isArray(plan.nodes)) {
    notes.push(
      `No flight-plan.json in ${featureDirectory} yet — it's written automatically by the compliance-check skill right after /speckit-plan runs. Run that if you haven't yet.`
    );
    return null;
  }
  return plan;
}

/** Parses the evidence sidecar written by the compliance-check skill's Step 6. */
export function loadEvidence(
  workspaceRoot: string,
  evidenceDir: string,
  slug: string,
  notes: string[] = []
): EvidenceEntry[] {
  const entries = readJsonSafe<EvidenceEntry[]>(
    path.join(workspaceRoot, evidenceDir, slug, "guardrails-applied.json")
  );
  if (!entries || !Array.isArray(entries)) {
    notes.push(
      "No guardrails-applied.json evidence yet for this feature — guardrails below show as 'not yet checked' until a compliance check runs."
    );
    return [];
  }
  return entries;
}

/**
 * Finds evidence folders under `<evidenceDir>` that do NOT correspond to any
 * real `specs/<slug>/` feature directory — by construction, the harness's Step
 * 6 instructions key every feature's evidence by the basename of
 * `.specify/feature.json`'s `feature_directory`, which always resolves to a
 * real `specs/<slug>/` folder. Anything else under `<evidenceDir>` must be
 * evidence from a run before any feature existed yet (e.g. the constitution
 * phase) — the agent has to pick *some* folder name there since the harness
 * doesn't define one, so this detects whatever it picked rather than assuming
 * a fixed name.
 */
export function listProjectLevelEvidenceSlugs(
  workspaceRoot: string,
  evidenceDir: string
): string[] {
  const dir = path.join(workspaceRoot, evidenceDir);
  let entries: string[];
  try {
    entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
  const featureSlugs = new Set(listFeatures(workspaceRoot).map((f) => f.slug));
  return entries.filter((name) => !featureSlugs.has(name));
}

/**
 * Loads evidence recorded before any feature existed (see
 * listProjectLevelEvidenceSlugs). Merges entries across every non-feature slug
 * found, in case more than one fallback name was ever used across runs —
 * last-slug-wins on a duplicate guardrail id, which is good enough for an
 * edge case this rare.
 */
export function loadProjectLevelEvidence(
  workspaceRoot: string,
  evidenceDir: string,
  notes: string[] = []
): EvidenceEntry[] {
  const slugs = listProjectLevelEvidenceSlugs(workspaceRoot, evidenceDir);
  if (slugs.length === 0) {
    notes.push(
      "No project-level (pre-feature) compliance evidence found — this appears after a constitution-phase compliance check runs, before any feature exists."
    );
    return [];
  }
  const byId = new Map<string, EvidenceEntry>();
  for (const slug of slugs) {
    const found = readJsonSafe<EvidenceEntry[]>(
      path.join(workspaceRoot, evidenceDir, slug, "guardrails-applied.json")
    );
    if (Array.isArray(found)) {
      found.forEach((e) => byId.set(e.id, e));
    }
  }
  if (slugs.length > 1) {
    notes.push(
      `Found more than one project-level evidence folder (${slugs.join(", ")}) — merged their entries.`
    );
  }
  return Array.from(byId.values());
}

/**
 * Parses the agent-process evidence written by tooling/agent-eval/run-trace.js.
 * Absence is the common case today — this is a separately-run tool, not yet
 * wired into any hook — so it degrades exactly like every other sidecar here:
 * a note, never a failure, and the view shows "not yet captured" instead.
 */
export function loadAgentTrace(
  workspaceRoot: string,
  evidenceDir: string,
  slug: string,
  notes: string[] = []
): AgentTrace | null {
  const trace = readJsonSafe<AgentTrace>(
    path.join(workspaceRoot, evidenceDir, slug, "agent-trace.json")
  );
  if (!trace || !trace.metrics) {
    notes.push(
      "No agent-trace.json yet for this feature — run tooling/agent-eval/run-trace.js against the hook's transcript window to see agent process metrics here."
    );
    return null;
  }
  return trace;
}

/**
 * Parses the LLM-judge evidence written per tooling/agent-eval/judge-prompt.md.
 * Absence is the common case — this is a manual, standalone pass, run after
 * agent-trace.json already exists — so it degrades the same way every other
 * sidecar here does: a note, never a failure.
 */
export function loadAgentJudgment(
  workspaceRoot: string,
  evidenceDir: string,
  slug: string,
  notes: string[] = []
): AgentJudgment | null {
  const judgment = readJsonSafe<AgentJudgment>(
    path.join(workspaceRoot, evidenceDir, slug, "agent-judgment.json")
  );
  if (!judgment || !judgment.token_efficiency) {
    notes.push(
      "No agent-judgment.json yet for this feature — run tooling/agent-eval/judge-prompt.md's LLM-judge pass against agent-trace.json to see judgment findings here."
    );
    return null;
  }
  return judgment;
}

/** Parses the test-verification sidecar written by the compliance-check skill's Step 6b. */
export function loadTestResults(
  workspaceRoot: string,
  evidenceDir: string,
  slug: string,
  notes: string[] = []
): TestResultEntry[] {
  const entries = readJsonSafe<TestResultEntry[]>(
    path.join(workspaceRoot, evidenceDir, slug, "test-results.json")
  );
  if (!entries || !Array.isArray(entries)) {
    notes.push(
      "No test-results.json yet for this feature — it's written automatically at the after_implement hook, once /speckit-implement has run."
    );
    return [];
  }
  return entries;
}

/**
 * Composes every loader above into one model for the webview.
 *
 * `featureOverride`, when given, picks which feature to VIEW — independent of
 * `.specify/feature.json`. This is how each persona view's feature switcher
 * works: browsing several devs' plans never mutates the project's actual
 * active-feature pointer, which would silently redirect whichever dev next
 * runs a Speckit command. Omit it to follow `.specify/feature.json` as before.
 *
 * `viewMode` picks which lifecycle phases' guardrails are relevant (see
 * `PHASES_BY_VIEW_MODE`) — the same guardrail data, filtered differently per
 * persona, not three separate data sources.
 */
export function buildJourneyModel(
  workspaceRoot: string,
  featureOverride?: string | null,
  viewMode: ViewMode = "architect"
): JourneyModel {
  const notes: string[] = [];

  // Resolve the real pointer quietly when viewing a specific feature by choice
  // — "no feature.json found" would be a confusing note while deliberately
  // browsing a feature the architect picked from the switcher.
  const activeFeatureDirectory = loadFeatureDirectory(
    workspaceRoot,
    featureOverride ? [] : notes
  );
  const featureDirectory = featureOverride || activeFeatureDirectory;
  const isActiveFeature = sameFeatureDirectory(
    workspaceRoot,
    featureDirectory,
    activeFeatureDirectory
  );
  const availableFeatures = listFeatures(workspaceRoot);
  const slug = featureDirectory ? slugFromFeatureDirectory(featureDirectory) : null;
  const compliance = loadComplianceConfig(workspaceRoot, notes);
  // Resolved independent of whether compliance-config.yml exists at all —
  // agent-process metrics are a separate concern from guardrail evidence and
  // shouldn't require the compliance extension to be installed to show up.
  const evidenceDirResolved = compliance?.evidence_dir || ".specify/compliance";
  const agentTrace =
    slug && viewMode !== "skills" ? loadAgentTrace(workspaceRoot, evidenceDirResolved, slug, notes) : null;
  const agentJudgment =
    slug && agentTrace && viewMode !== "skills"
      ? loadAgentJudgment(workspaceRoot, evidenceDirResolved, slug, notes)
      : null;

  // The skills browser is project-wide, not feature- or guardrail-specific —
  // same reasoning as flightPlan/testResults being view-specific loads below.
  const skills = viewMode === "skills" ? loadSkills(workspaceRoot, notes) : [];
  const skillQuality = viewMode === "skills" ? loadSkillQuality(workspaceRoot, notes) : null;

  let guardrails: GuardrailWithEvidence[] = [];
  let projectLevelGuardrails: GuardrailWithEvidence[] = [];
  let testResults: TestResultEntry[] = [];
  if (compliance && viewMode !== "skills") {
    const harnessPathResolved = resolveHarnessPath(
      workspaceRoot,
      compliance.harness_path
    );
    const index = loadGuardrailIndex(harnessPathResolved, notes);
    const matched = filterGuardrails(index, compliance.vertical, PHASES_BY_VIEW_MODE[viewMode]);

    const evidenceDir = evidenceDirResolved;
    const evidence = slug ? loadEvidence(workspaceRoot, evidenceDir, slug, notes) : [];
    const evidenceById = new Map(evidence.map((e) => [e.id, e]));

    guardrails = matched.map((g) => ({
      ...g,
      evidence: evidenceById.get(g.id) || null,
    }));

    if (viewMode === "qa" && slug) {
      testResults = loadTestResults(workspaceRoot, evidenceDir, slug, notes);
    }

    // Only the Architect view shows the pre-feature (constitution-phase) rail
    // — same reasoning as the flight-plan load below, this would be noise on
    // Dev/QA, which only ever care about a specific feature's guardrails.
    if (viewMode === "architect") {
      const projectLevelMatched = filterGuardrails(index, compliance.vertical, ["constitution"]);
      const projectLevelEvidence = loadProjectLevelEvidence(workspaceRoot, evidenceDir, notes);
      const projectLevelEvidenceById = new Map(projectLevelEvidence.map((e) => [e.id, e]));
      projectLevelGuardrails = projectLevelMatched.map((g) => ({
        ...g,
        evidence: projectLevelEvidenceById.get(g.id) || null,
      }));
    }
  }

  // Only the Architect view renders a design graph — skip the load (and its
  // "no flight-plan.json yet" note) entirely for Dev/QA, where it's noise.
  const flightPlan =
    viewMode === "architect" && featureDirectory
      ? loadFlightPlan(workspaceRoot, featureDirectory, notes)
      : null;

  const artifacts = resolveArtifactLinks(workspaceRoot, featureDirectory);
  const scorecard = computeScorecard(guardrails, projectLevelGuardrails, testResults, viewMode);

  return {
    workspaceRoot,
    viewMode,
    featureDirectory,
    slug,
    isActiveFeature,
    availableFeatures,
    compliance,
    guardrails,
    projectLevelGuardrails,
    flightPlan,
    testResults,
    agentTrace,
    agentJudgment,
    skills,
    skillQuality,
    artifacts,
    scorecard,
    notes,
  };
}

/**
 * Automated Checks — the non-LLM-driven tier. Runs
 * `tooling/compliance-checks/run-checks.js` (the exact same script
 * `/compliance-check`'s Step 4a invokes) directly from the extension host,
 * on a file-save/activation trigger rather than waiting for a hook, a
 * Speckit phase, or anyone remembering to ask an agent. Zero tokens, zero
 * model involvement — this is pure mechanical re-verification, and the
 * whole reason it exists as a separate tier from Journey/Eval's
 * LLM-judgment guardrail evidence, which this never writes to or reads from.
 */
export interface AutomatedCheckGuardrail {
  id: string;
  title: string;
  binding_tier: string;
  /** Harness-relative path to the guardrail's own definition file — same
   *  field GuardrailIndexEntry carries, kept here so the webview can open it
   *  on click without needing the full index back. */
  path: string;
  checks: CheckResult[];
}

export interface AutomatedChecksReport {
  schema_version: string;
  generated_at: string;
  /** "activation" | "file-watch" | "manual-run" | "git-hook" | "ci" | string —
   *  open-ended on purpose: a future git-hook/CI runner can write this same
   *  file with its own trigger name and this view renders it identically. */
  triggered_by: string;
  project_root: string;
  vertical: string;
  guardrails: AutomatedCheckGuardrail[];
}

/** Guardrails that can be mechanically re-verified at all, for this vertical —
 *  independent of lifecycle phase, since a secret scan or a boundary check
 *  doesn't stop applying just because no one is "in" a particular phase. */
export function filterAutomatedCheckGuardrails(
  index: GuardrailIndexEntry[],
  vertical: string
): GuardrailIndexEntry[] {
  return index.filter(
    (g) =>
      (g.vertical === vertical || g.vertical === "cross-cutting") &&
      Array.isArray(g.automated_checks) &&
      g.automated_checks.length > 0
  );
}

function execFileAsync(
  cmd: string,
  args: string[],
  timeoutMs: number
): Promise<{ stdout: string; failed: boolean }> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { encoding: "utf8", timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        // run-checks.js exits non-zero whenever any check failed/errored —
        // that's expected, informative output, not a broken invocation. Only
        // the complete absence of parseable stdout means the call itself
        // didn't work (bad path, no node, etc.).
        resolve({ stdout: stdout || "", failed: !stdout && !!err });
      }
    );
  });
}

/**
 * Runs every automated check matching this project's vertical, against one
 * project root, by shelling out to the harness's own `run-checks.js` — never
 * re-implementing its per-script invocation contract here. Returns `null`
 * (with a note, never a throw) when the harness/runner isn't resolvable yet,
 * or nothing matched — both honest, common, non-error states.
 */
export async function runAutomatedChecks(
  workspaceRoot: string,
  compliance: ComplianceConfig,
  projectRoot: string,
  triggeredBy: string,
  notes: string[] = []
): Promise<AutomatedChecksReport | null> {
  const harnessPathResolved = resolveHarnessPath(workspaceRoot, compliance.harness_path);
  const runnerScript = path.join(harnessPathResolved, "tooling", "compliance-checks", "run-checks.js");
  if (!fs.existsSync(runnerScript)) {
    await ensureHarnessCheckout(harnessPathResolved, compliance.harness_repo_url || DEFAULT_HARNESS_REPO_URL, notes);
  }
  if (!fs.existsSync(runnerScript)) {
    notes.push(
      `Automated-checks runner not found at ${runnerScript} — the harness couldn't be auto-fetched (see notes above) and wasn't found locally either.`
    );
    return null;
  }

  const index = loadGuardrailIndex(harnessPathResolved, notes);
  const matched = filterAutomatedCheckGuardrails(index, compliance.vertical);
  if (matched.length === 0) {
    notes.push(
      `No guardrails with automated_checks matched vertical "${compliance.vertical}" — nothing for this tier to run yet.`
    );
    return null;
  }

  const projectAbs = path.resolve(workspaceRoot, projectRoot);
  const ids = matched.map((g) => g.id).join(",");
  const { stdout, failed } = await execFileAsync(
    process.execPath,
    [runnerScript, "--harness", harnessPathResolved, "--project", projectAbs, "--guardrails", ids],
    60000
  );
  if (failed) {
    notes.push("run-checks.js could not be invoked (no stdout at all) — skipping this automated-checks pass.");
    return null;
  }

  let parsed: Array<{ id: string; checks: CheckResult[] }>;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    notes.push("run-checks.js produced unparsable output — skipping this automated-checks pass.");
    return null;
  }

  const checksById = new Map(parsed.map((p) => [p.id, p.checks]));
  const guardrails: AutomatedCheckGuardrail[] = matched.map((g) => ({
    id: g.id,
    title: g.title,
    binding_tier: g.binding_tier,
    path: g.path,
    checks: checksById.get(g.id) || [],
  }));

  return {
    schema_version: "1.0",
    generated_at: new Date().toISOString(),
    triggered_by: triggeredBy,
    project_root: projectRoot,
    vertical: compliance.vertical,
    guardrails,
  };
}

export function writeAutomatedChecksReport(
  workspaceRoot: string,
  evidenceDir: string,
  report: AutomatedChecksReport
): void {
  const dir = path.join(workspaceRoot, evidenceDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "automated-checks.json"), JSON.stringify(report, null, 2));
}

/** Loads whatever automated-checks.json was last written — by this
 *  extension's own watcher today, or by a git hook/CI runner tomorrow, since
 *  they'd all write the same shape (see AutomatedChecksReport). */
export function loadAutomatedChecksReport(
  workspaceRoot: string,
  evidenceDir: string
): AutomatedChecksReport | null {
  return readJsonSafe<AutomatedChecksReport>(path.join(workspaceRoot, evidenceDir, "automated-checks.json"));
}

/**
 * One entry from `_harness-loop/harness-loop-metrics.json` — written by the
 * tooling/agent-hooks adapters (see that folder's own header comments), not
 * by this extension. Two distinct `kind`s share one log: a context-injection
 * event (UserPromptSubmit-style, tool-agnostic) and an eval-retry event
 * (Stop-style). Deliberately loose/partial-optional here rather than two
 * separate interfaces — the Eval tab renders whichever fields a given kind
 * actually set, same tolerance as every other sidecar type in this file.
 */
/** One phi-scan.js finding, as logged on a context-injection/pii-scan/tool-call event. */
export interface HarnessPiiFinding {
  type: string; // "credential" | "payment-card-shaped" | "ssn-shaped" | "phi-field"
  label: string;
  severity: "block" | "flag";
  path?: string;
}

/** Best-effort token usage for the turn this event was logged on — see
 *  tooling/agent-hooks/lib/token-usage.js's own header for why this is an
 *  estimate (not a documented Claude Code field), never a guarantee. */
export interface HarnessTokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  estimated: true;
}

export interface HarnessLoopEvent {
  schema_version: string;
  timestamp: string;
  tool: string; // "claude-code" | "codex" | "devin" | "cursor", open-ended on purpose
  hook_event: string;
  kind: "context-injection" | "eval-retry" | "tool-call" | "pii-scan" | string;
  session_id: string | null;
  vertical?: string;
  matched_guardrail_count?: number;
  injected_guardrail_ids?: string[];
  // Guardrail ids that matched this turn but were NOT re-injected because
  // they were already shown earlier this same session_id (per-session
  // dedup — see tooling/agent-hooks/lib/injected-guardrails-state.js).
  skipped_duplicate_ids?: string[];
  injected_chars?: number;
  // The actual additionalContext text sent to the model this turn (null
  // when nothing new was injected) — kept so the Journey view can show
  // exactly how the prompt's context was updated, not just which ids.
  additional_context?: string | null;
  decision?: "allow" | "block" | "allow-after-cap" | "deny" | string;
  attempt?: number;
  // The retry cap this attempt is being checked against (see
  // tooling/agent-hooks/lib/retry-state.js's MAX_RETRIES_DEFAULT) — carried
  // on the event itself so the Journey view never hard-codes the number.
  max_retries?: number;
  checked_guardrail_ids?: string[];
  failing_checks?: Array<{ guardrail_id: string; check: string; message: string }>;
  // kind:"tool-call" (PreToolUse deny, or PostToolUse allow/block) — the
  // full call, PHI/PII-redacted (see tooling/agent-hooks/lib/phi-scan.js's
  // redactValue) before ever being written here, so this log can't itself
  // become a new leak.
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  findings?: HarnessPiiFinding[];
  // kind:"pii-scan" (prompt-level, logged only when no context-injection
  // event already carries this turn's pii_flags) — which surface the scan
  // ran against.
  surface?: "prompt" | string;
  // Present on context-injection events: PHI-shaped matches found in the
  // prompt that were flagged, not blocked (see phi-scan.js's header for why
  // SSN-shaped literals/PHI-named fields never auto-block).
  pii_flags?: HarnessPiiFinding[];
  tokens?: HarnessTokenUsage | null;
  context_window_size?: number | null;
}

/**
 * Parses the loop-metrics sidecar the agent-hooks adapters write on every
 * invocation. Absence is the common case until a hook has actually fired at
 * least once — degrades the same way every other sidecar here does: a note,
 * never a failure. Project-wide, not feature-scoped (these hooks fire
 * outside any Speckit feature context), so unlike loadEvidence this takes no
 * `slug`.
 */
export function loadHarnessLoopMetrics(
  workspaceRoot: string,
  evidenceDir: string,
  notes: string[] = []
): HarnessLoopEvent[] {
  const entries = readJsonSafe<HarnessLoopEvent[]>(
    path.join(workspaceRoot, evidenceDir, "_harness-loop", "harness-loop-metrics.json")
  );
  if (!entries || !Array.isArray(entries)) {
    notes.push(
      "No harness-loop-metrics.json yet — it's written automatically once a configured host-level hook (Claude Code, Codex, Devin, Cursor) actually fires. Run \"Set up Claude Code hooks\" on the Checks tab, then use Claude Code in this project."
    );
    return [];
  }
  return entries;
}

export type ClaudeCodeHooksSetupStatus = "configured" | "already-configured" | "unparsable-existing-file";

export interface ClaudeCodeHooksSetupResult {
  status: ClaudeCodeHooksSetupStatus;
  path: string;
}

/**
 * Root-cause fix for a real, confirmed bug: `path.resolve()`/`path.join()`
 * on Windows preserve whatever drive-letter case the input happened to
 * have — so a workspace opened via a path with a lowercase drive letter
 * (e.g. VS Code's own "recently opened" list, which doesn't always
 * normalize this) produces a hook `command` string like `node
 * "c:/Projects/..."`, while a workspace opened via an uppercase-drive path
 * produces `node "C:/Projects/..."`. Confirmed via `claude -d hooks` against
 * two otherwise-identical projects (2026-12-22): the lowercase-drive command
 * silently never fired — no hook debug output, no evidence log entries, no
 * error anywhere — while the byte-for-byte same command with an uppercase
 * drive letter fired correctly end to end (context injection, block,
 * retry-cap). Claude Code's hook dispatch is evidently doing a
 * case-sensitive comparison somewhere in its own matching/trust logic, so
 * this normalizes every hook command's drive letter to uppercase — the
 * convention every other Windows path in this codebase and in Claude Code's
 * own working project already happens to use — rather than leaving it to
 * chance which case a given workspace folder resolves to.
 */
function normalizeDriveLetter(p: string): string {
  return /^[a-z]:[\\/]/.test(p) ? p[0].toUpperCase() + p.slice(1) : p;
}

/**
 * Upserts the four tooling/agent-hooks/claude-code adapter scripts into
 * .claude/settings.json's UserPromptSubmit, Stop, PreToolUse and
 * PostToolUse hook arrays — same "read, parse, add only what's missing,
 * never clobber an unparsable existing file" discipline as
 * ensureAtlassianMcpConfig below. A hook group for any OTHER event this
 * function doesn't manage is always left untouched. Within the four events
 * above, this recognizes "our" entry by the adapter script's basename
 * (user-prompt-submit.js / stop.js / pre-tool-use.js / post-tool-use.js)
 * rather than its full path, so re-running after Configure points at a
 * different harness checkout updates that entry's command in place instead
 * of leaving a stale duplicate alongside the new one. Idempotent: re-running
 * when every entry already points at the current harnessPathResolved
 * reports "already-configured" and touches nothing.
 */
export function ensureClaudeCodeHooksConfigured(
  workspaceRoot: string,
  harnessPathResolved: string
): ClaudeCodeHooksSetupResult {
  const settingsPath = path.join(workspaceRoot, ".claude", "settings.json");
  let settings: any = {};
  if (fs.existsSync(settingsPath)) {
    const raw = fs.readFileSync(settingsPath, "utf8");
    try {
      settings = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return { status: "unparsable-existing-file", path: settingsPath };
    }
  }
  if (!settings || typeof settings !== "object") settings = {};
  if (!settings.hooks || typeof settings.hooks !== "object") settings.hooks = {};

  const scriptsDir = normalizeDriveLetter(path.join(harnessPathResolved, "tooling", "agent-hooks", "claude-code").split(path.sep).join("/"));
  const scriptFor: Record<string, string> = {
    UserPromptSubmit: `${scriptsDir}/user-prompt-submit.js`,
    Stop: `${scriptsDir}/stop.js`,
    // PreToolUse/PostToolUse: the tool-call + PHI/PII observability layer —
    // see ../agent-hooks/lib/phi-scan.js. Matcher "" (every tool), same
    // "match everything, let the handler itself decide relevance" choice
    // already made for UserPromptSubmit/Stop above.
    PreToolUse: `${scriptsDir}/pre-tool-use.js`,
    PostToolUse: `${scriptsDir}/post-tool-use.js`,
  };

  // This has flipped twice, confirmed the hard way each time, because
  // Claude Code's CLI and its VS Code extension run hooks through two
  // different engines that disagree about this field:
  // - The CLI (`claude -d hooks -p ...`, tested against v2.1.92) appears to
  //   drop the `args` array entirely — command:"node" + args:[scriptPath]
  //   ran "node" with no positional argument while still piping the hook's
  //   JSON payload to its stdin, and Node fell back to evaluating stdin as
  //   a script, throwing a SyntaxError on the JSON's first `:`
  //   (`node:internal/main/eval_stdin`). That pushed this function toward
  //   cramming the whole invocation into `command` as one string.
  // - The VS Code extension's own hook engine (confirmed via its own log,
  //   `%APPDATA%/Code/logs/.../exthost/Anthropic.claude-code/Claude
  //   VSCode.log`, against the extension-bundled engine as of 2026-12-23)
  //   spawns `command` directly via `uv_spawn` with no shell — so the
  //   crammed-string form fails with `ENOENT: ... uv_spawn 'node
  //   "<path>"'`, because the whole string (quotes included) is treated as
  //   one literal executable name. This engine wants `command` and `args`
  //   genuinely split, and the fix above visibly works once it is: the
  //   hook spawns cleanly and the project's evidence log gets real entries
  //   (verified end to end against a real ehr-demo-* project).
  // Since the VS Code extension is this harness's primary surface, this
  // function targets that engine's contract. A future fix in the CLI's own
  // args handling could make this moot; if the CLI-only path regresses
  // again, that's the tradeoff being made here, not an oversight.
  const commandFor = (scriptPath: string) => "node";
  const argsFor = (scriptPath: string) => [scriptPath];
  const basenameFor: Record<string, string> = {
    UserPromptSubmit: "user-prompt-submit.js",
    Stop: "stop.js",
    PreToolUse: "pre-tool-use.js",
    PostToolUse: "post-tool-use.js",
  };

  const findOurHook = (groups: unknown, basename: string): { command: string; args?: unknown } | null => {
    if (!Array.isArray(groups)) return null;
    for (const g of groups) {
      if (!Array.isArray(g?.hooks)) continue;
      for (const h of g.hooks) {
        if (typeof h?.command === "string" && h.command.includes(basename)) return h;
        if (Array.isArray(h?.args) && h.args.some((a: unknown) => typeof a === "string" && a.includes(basename))) return h;
      }
    }
    return null;
  };

  let changed = false;
  for (const eventName of Object.keys(scriptFor)) {
    const scriptPath = scriptFor[eventName];
    const desiredCommand = commandFor(scriptPath);
    const desiredArgs = argsFor(scriptPath);
    if (!Array.isArray(settings.hooks[eventName])) settings.hooks[eventName] = [];
    const existingHook = findOurHook(settings.hooks[eventName], basenameFor[eventName]);
    if (!existingHook) {
      settings.hooks[eventName].push({
        matcher: "",
        hooks: [{ type: "command", command: desiredCommand, args: desiredArgs, timeout: 30 }],
      });
      changed = true;
    } else if (existingHook.command !== desiredCommand || JSON.stringify(existingHook.args) !== JSON.stringify(desiredArgs)) {
      existingHook.command = desiredCommand;
      (existingHook as { args?: unknown }).args = desiredArgs;
      changed = true;
    }
  }

  if (!changed) return { status: "already-configured", path: settingsPath };

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  ensureGitignoreEntry(workspaceRoot, ".ai-dlc-harness/");
  return { status: "configured", path: settingsPath };
}

/**
 * Same upsert-by-basename discipline as ensureClaudeCodeHooksConfigured,
 * targeting Devin CLI's own hooks file instead: `.devin/hooks.v1.json`.
 * Confirmed against https://docs.devin.ai/cli/extensibility/hooks
 * (fetched 2026-12-22) that this file's structure differs from Claude
 * Code's settings.json in one real way — its root IS the event map
 * directly ({"UserPromptSubmit": [...], "Stop": [...]}), with no "hooks"
 * wrapper key — docs: "In .devin/hooks.v1.json, the hooks object is the
 * entire file (no wrapper key needed). In all other locations, hooks are
 * nested under the "hooks" key in a settings file." Each hook entry's
 * shape ({"matcher", "hooks": [{"type": "command", "command"}]}) is
 * otherwise identical to Claude Code's, and the docs show no "args" field
 * at all for Devin's command hooks, so the adapter script's whole
 * invocation goes in `command`, same as the Claude Code side's own fix.
 */
export function ensureDevinHooksConfigured(
  workspaceRoot: string,
  harnessPathResolved: string
): ClaudeCodeHooksSetupResult {
  const hooksPath = path.join(workspaceRoot, ".devin", "hooks.v1.json");
  let hooksFile: any = {};
  if (fs.existsSync(hooksPath)) {
    const raw = fs.readFileSync(hooksPath, "utf8");
    try {
      hooksFile = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return { status: "unparsable-existing-file", path: hooksPath };
    }
  }
  if (!hooksFile || typeof hooksFile !== "object") hooksFile = {};

  const scriptsDir = normalizeDriveLetter(path.join(harnessPathResolved, "tooling", "agent-hooks", "devin").split(path.sep).join("/"));
  const scriptFor: Record<string, string> = {
    UserPromptSubmit: `${scriptsDir}/user-prompt-submit.js`,
    Stop: `${scriptsDir}/stop.js`,
  };
  const commandFor = (scriptPath: string) => `node "${scriptPath}"`;
  const basenameFor: Record<string, string> = {
    UserPromptSubmit: "user-prompt-submit.js",
    Stop: "stop.js",
  };

  const findOurHook = (groups: unknown, basename: string): { command: string } | null => {
    if (!Array.isArray(groups)) return null;
    for (const g of groups) {
      if (!Array.isArray(g?.hooks)) continue;
      for (const h of g.hooks) {
        if (typeof h?.command === "string" && h.command.includes(basename)) return h;
      }
    }
    return null;
  };

  let changed = false;
  for (const eventName of Object.keys(scriptFor)) {
    const scriptPath = scriptFor[eventName];
    const desiredCommand = commandFor(scriptPath);
    if (!Array.isArray(hooksFile[eventName])) hooksFile[eventName] = [];
    const existingHook = findOurHook(hooksFile[eventName], basenameFor[eventName]);
    if (!existingHook) {
      hooksFile[eventName].push({
        matcher: "",
        hooks: [{ type: "command", command: desiredCommand, timeout: 30 }],
      });
      changed = true;
    } else if (existingHook.command !== desiredCommand) {
      existingHook.command = desiredCommand;
      changed = true;
    }
  }

  if (!changed) return { status: "already-configured", path: hooksPath };

  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  fs.writeFileSync(hooksPath, JSON.stringify(hooksFile, null, 2) + "\n");
  ensureGitignoreEntry(workspaceRoot, ".ai-dlc-harness/");
  return { status: "configured", path: hooksPath };
}

/**
 * Appends one line to the project's .gitignore if it isn't already covered —
 * used here for `.ai-dlc-harness/`, the ephemeral per-session retry-count
 * state the Stop hook writes (see tooling/agent-hooks/lib/retry-state.js's
 * own header comment for why it exists and why it's purely local state).
 * Never overwrites or reorders the existing file; a missing .gitignore is
 * created with just this one line.
 */
function ensureGitignoreEntry(workspaceRoot: string, entry: string): void {
  const gitignorePath = path.join(workspaceRoot, ".gitignore");
  let existing = "";
  if (fs.existsSync(gitignorePath)) {
    try {
      existing = fs.readFileSync(gitignorePath, "utf8");
    } catch {
      return; // leave an unreadable .gitignore untouched rather than risk clobbering it
    }
  }
  const alreadyCovered = existing
    .split(/\r?\n/)
    .some((line) => line.trim() === entry || line.trim() === entry.replace(/\/$/, ""));
  if (alreadyCovered) return;
  const needsLeadingNewline = existing.length > 0 && !existing.endsWith("\n");
  fs.writeFileSync(gitignorePath, existing + (needsLeadingNewline ? "\n" : "") + entry + "\n");
}

/**
 * External-tool connectivity (Jira/Confluence/Bitbucket) — deliberately just
 * project-level MCP config, not a credential store or an API client this
 * extension maintains itself. Claude Code (or any other MCP-capable agent)
 * is the actual MCP client; this only writes the `.mcp.json` entry so an
 * agent running a skill in this project CAN reach those tools, the same way
 * a human would via `claude mcp add --scope project`. Atlassian ships one
 * official hosted MCP server covering Jira, Confluence, and Bitbucket Cloud
 * together (OAuth 2.1, no token to collect from the user) — see
 * https://www.atlassian.com/platform/remote-mcp-server.
 */
const ATLASSIAN_MCP_SERVER_NAME = "atlassian";
const ATLASSIAN_MCP_URL = "https://mcp.atlassian.com/v1/mcp";

export type McpConfigStatus = "added" | "already-configured" | "unparsable-existing-file";

export interface McpConfigResult {
  status: McpConfigStatus;
  path: string;
}

/** Additive by design: never touches any other `mcpServers` entry a human or
 *  another tool already configured, and never overwrites a `.mcp.json` it
 *  can't parse (that file may be a deliberate, if broken, hand edit — not
 *  this function's place to silently replace it). */
export function ensureAtlassianMcpConfig(workspaceRoot: string): McpConfigResult {
  const mcpPath = path.join(workspaceRoot, ".mcp.json");
  let config: any = {};
  if (fs.existsSync(mcpPath)) {
    const raw = fs.readFileSync(mcpPath, "utf8");
    try {
      config = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return { status: "unparsable-existing-file", path: mcpPath };
    }
  }
  if (!config || typeof config !== "object") config = {};
  if (!config.mcpServers || typeof config.mcpServers !== "object") config.mcpServers = {};

  const existing = config.mcpServers[ATLASSIAN_MCP_SERVER_NAME];
  if (existing && existing.type === "http" && existing.url === ATLASSIAN_MCP_URL) {
    return { status: "already-configured", path: mcpPath };
  }

  config.mcpServers[ATLASSIAN_MCP_SERVER_NAME] = { type: "http", url: ATLASSIAN_MCP_URL };
  fs.writeFileSync(mcpPath, JSON.stringify(config, null, 2) + "\n");
  return { status: "added", path: mcpPath };
}
