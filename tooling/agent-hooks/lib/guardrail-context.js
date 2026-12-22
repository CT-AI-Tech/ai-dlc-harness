#!/usr/bin/env node
/**
 * Shared "brain" for the agent-hooks adapters: resolves this project's
 * compliance-config.yml + the harness's guardrail-index.yaml, and filters
 * down to the handful of guardrails actually relevant here — the exact same
 * lookup pattern tooling/vscode-journey/src/dataSources.ts and the
 * speckit-ai-dlc-compliance-check skill both already use, just invoked from
 * a host-level hook (Claude Code/Codex/Devin/Cursor) instead of from a
 * Speckit command or the extension host. One implementation, several
 * callers, so "what's relevant here" can never silently drift between them.
 *
 * Zero npm dependencies on purpose — see mini-yaml.js's own header.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { parseYaml } = require("./mini-yaml");

const DEFAULT_EVIDENCE_DIR = ".specify/compliance";

function readYamlSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return parseYaml(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/** Mirrors dataSources.ts's loadComplianceConfig — null when missing or
 *  incomplete (no harness_path/vertical), never throws. */
function loadComplianceConfig(projectRoot) {
  const cfg = readYamlSafe(
    path.join(projectRoot, ".specify", "extensions", "ai-dlc-compliance", "compliance-config.yml")
  );
  if (!cfg || !cfg.harness_path || !cfg.vertical) return null;
  return cfg;
}

function resolveHarnessPath(projectRoot, harnessPath) {
  return path.isAbsolute(harnessPath) ? harnessPath : path.resolve(projectRoot, harnessPath);
}

/** Mirrors dataSources.ts's loadGuardrailIndex — [] when missing/unparsable. */
function loadGuardrailIndex(harnessPathResolved) {
  const idx = readYamlSafe(path.join(harnessPathResolved, "registry", "guardrail-index.yaml"));
  if (!idx || !Array.isArray(idx.guardrails)) return [];
  return idx.guardrails;
}

/**
 * Filters by vertical only (or cross-cutting), ignoring lifecycle_phase.
 * Unlike the Speckit skill's hooks — which fire at known points
 * (before_constitution/after_plan/after_tasks/after_implement) and so know
 * which phase they're in — a bare host-level hook (UserPromptSubmit, Stop)
 * fires on every single turn with no phase signal at all. Narrowing by phase
 * here would mean guessing; surfacing every phase for this vertical is the
 * honest default until there's a real signal to narrow on (a documented,
 * intentional simplification for this first slice).
 */
function filterGuardrailsAnyPhase(index, vertical) {
  return index.filter((g) => g.vertical === vertical || g.vertical === "cross-cutting");
}

/** Same automated_checks-only filter dataSources.ts uses for the Checks tab. */
function filterAutomatedCheckGuardrails(index, vertical) {
  return index.filter(
    (g) =>
      (g.vertical === vertical || g.vertical === "cross-cutting") &&
      Array.isArray(g.automated_checks) &&
      g.automated_checks.length > 0
  );
}

/**
 * Narrows `entries` to the ones whose applicability_tags intersect with
 * `text` (case-insensitive substring match — a tag like "phi" matches a
 * prompt mentioning "PHI" or "patient data" only if "patient data" happens
 * to literally be a tag; this is deliberately mechanical, not semantic).
 * Mirrors the Speckit skill's own stated fallback: when nothing tags-matches
 * but the vertical filter already narrowed to a small set, surface all of
 * them rather than silently dropping everything — a human (or the model
 * reading the injected context) can judge relevance from the summary.
 */
function matchTagsInText(entries, text) {
  const haystack = String(text || "").toLowerCase();
  const tagged = entries.filter(
    (g) => Array.isArray(g.applicability_tags) && g.applicability_tags.some((t) => haystack.includes(String(t).toLowerCase()))
  );
  return tagged.length > 0 ? tagged : entries;
}

/**
 * One-shot resolution used by every hook adapter: load config + index, and
 * hand back everything a caller needs, or `null` fields when any step
 * degrades — never throws, so a hook script can always fall back to "inject
 * nothing" / "don't block" instead of breaking the agent's turn.
 */
function resolveProjectContext(projectRoot) {
  const config = loadComplianceConfig(projectRoot);
  if (!config) return { config: null, harnessPathResolved: null, index: [] };
  const harnessPathResolved = resolveHarnessPath(projectRoot, config.harness_path);
  const index = loadGuardrailIndex(harnessPathResolved);
  return { config, harnessPathResolved, index };
}

module.exports = {
  DEFAULT_EVIDENCE_DIR,
  loadComplianceConfig,
  resolveHarnessPath,
  loadGuardrailIndex,
  filterGuardrailsAnyPhase,
  filterAutomatedCheckGuardrails,
  matchTagsInText,
  resolveProjectContext,
};
