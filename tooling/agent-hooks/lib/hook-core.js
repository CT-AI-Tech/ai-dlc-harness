#!/usr/bin/env node
/**
 * Shared UserPromptSubmit/Stop hook logic, factored out of the Claude Code
 * adapters so the Devin adapters (and any future host) run the exact same
 * selection/dedup/eval-retry behavior rather than a hand-copied, slowly
 * drifting twin of it. Per-host adapter scripts stay thin: parse that host's
 * own stdin shape, resolve that host's own notion of the project root, call
 * in here, write whatever stdout string (if any) comes back.
 *
 * Every function here is best-effort: on any internal problem it returns
 * `null` (meaning "write nothing to stdout") rather than throwing — a hook
 * adapter's own bug must never be the reason a developer's turn breaks.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const {
  resolveProjectContext,
  filterGuardrailsAnyPhase,
  filterAutomatedCheckGuardrails,
  matchTagsInText,
  DEFAULT_EVIDENCE_DIR,
} = require("./guardrail-context");
const { appendLoopEvent } = require("./evidence");
const { getAlreadyInjected, recordInjected } = require("./injected-guardrails-state");
const { incrementRetryCount, resetRetryCount, MAX_RETRIES_DEFAULT } = require("./retry-state");

const MAX_INJECTED_GUARDRAILS = 5;

// Binding guardrails first — if the cap trims the list, advisory ones are
// the ones that get dropped, not the hard constraints.
function rankByBindingTier(list) {
  return [...list].sort((a, b) => (a.binding_tier === "binding" ? -1 : 1) - (b.binding_tier === "binding" ? -1 : 1));
}

function buildAdditionalContext(newOnes) {
  const lines = newOnes.map((g) => `- [${g.id}] (${g.binding_tier}) ${g.title} — ${g.summary}`);
  return (
    "AI-DLC harness guardrails relevant to this request:\n" +
    lines.join("\n") +
    "\n(Index-level summaries only — open the guardrail's own file under the harness checkout for full detail before treating any binding item as settled.)"
  );
}

/**
 * The (A) half: match guardrails to this prompt, drop anything already shown
 * this session, inject only what's new. Returns the exact string to write to
 * stdout (a `hookSpecificOutput.additionalContext` JSON payload), or `null`
 * when nothing should be written at all (not a harness-enabled project, no
 * candidates, no match, or every match already shown this session).
 */
function handleUserPromptSubmit({ cwd, prompt, sessionId, toolLabel }) {
  const { config, index } = resolveProjectContext(cwd);
  if (!config) return null; // not a harness-enabled project — true no-op

  const candidates = filterGuardrailsAnyPhase(index, config.vertical);
  if (candidates.length === 0) return null;

  const matched = matchTagsInText(candidates, prompt);
  if (matched.length === 0) return null;

  const ranked = rankByBindingTier(matched);
  const alreadyShown = new Set(getAlreadyInjected(cwd, sessionId));
  const newOnes = ranked.filter((g) => !alreadyShown.has(g.id)).slice(0, MAX_INJECTED_GUARDRAILS);
  const skippedDuplicateIds = ranked.filter((g) => alreadyShown.has(g.id)).map((g) => g.id);

  const evidenceDir = config.evidence_dir || DEFAULT_EVIDENCE_DIR;

  if (newOnes.length === 0) {
    appendLoopEvent(cwd, evidenceDir, {
      tool: toolLabel,
      hook_event: "UserPromptSubmit",
      kind: "context-injection",
      session_id: sessionId,
      vertical: config.vertical,
      matched_guardrail_count: matched.length,
      injected_guardrail_ids: [],
      skipped_duplicate_ids: skippedDuplicateIds,
      injected_chars: 0,
      additional_context: null,
    });
    return null;
  }

  const additionalContext = buildAdditionalContext(newOnes);
  const injectedIds = newOnes.map((g) => g.id);
  recordInjected(cwd, sessionId, injectedIds);

  appendLoopEvent(cwd, evidenceDir, {
    tool: toolLabel,
    hook_event: "UserPromptSubmit",
    kind: "context-injection",
    session_id: sessionId,
    vertical: config.vertical,
    matched_guardrail_count: matched.length,
    injected_guardrail_ids: injectedIds,
    skipped_duplicate_ids: skippedDuplicateIds,
    injected_chars: additionalContext.length,
    additional_context: additionalContext,
  });

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext,
    },
  });
}

/** Same defensive parse as run-checks.js's own caller (dataSources.ts):
 *  run-checks.js exits non-zero whenever any check failed/errored, which is
 *  expected, well-formed output on stdout, not an invocation failure. */
function runChecks(harnessPathResolved, projectRoot, guardrailIds) {
  const runnerScript = path.join(harnessPathResolved, "tooling", "compliance-checks", "run-checks.js");
  if (!fs.existsSync(runnerScript)) return null;
  const args = [runnerScript, "--harness", harnessPathResolved, "--project", projectRoot, "--guardrails", guardrailIds.join(",")];
  let stdout;
  try {
    stdout = execFileSync(process.execPath, args, { encoding: "utf8", timeout: 60000 });
  } catch (err) {
    stdout = err.stdout ? err.stdout.toString() : null;
    if (!stdout) return null; // genuine invocation failure — nothing usable
  }
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

/**
 * The (B) half: re-run this project's deterministic guardrail checks, block
 * with the specific failing check's message when a BINDING guardrail fails,
 * capped at MAX_RETRIES_DEFAULT regardless of what the host itself promises
 * (see retry-state.js's own header for why no host's cap can be trusted
 * uniformly). Returns the stdout string to write, or `null` to write nothing
 * (which lets the agent stop).
 */
function handleStop({ cwd, sessionId, toolLabel }) {
  const { config, harnessPathResolved, index } = resolveProjectContext(cwd);
  if (!config) return null; // not a harness-enabled project — true no-op

  const applicable = filterAutomatedCheckGuardrails(index, config.vertical);
  if (applicable.length === 0) return null; // nothing mechanically checkable for this vertical

  const guardrailIds = applicable.map((g) => g.id);
  const byId = new Map(applicable.map((g) => [g.id, g]));
  const results = runChecks(harnessPathResolved, cwd, guardrailIds);
  if (!results) return null; // couldn't run checks at all — don't block on an infra problem

  const bindingFailures = [];
  for (const entry of results) {
    const guardrail = byId.get(entry.id);
    if (!guardrail || guardrail.binding_tier !== "binding") continue;
    for (const check of entry.checks || []) {
      if (check.result === "fail") {
        bindingFailures.push({ guardrail_id: entry.id, check: check.check, message: check.message });
      }
    }
  }

  const evidenceDir = config.evidence_dir || DEFAULT_EVIDENCE_DIR;

  if (bindingFailures.length === 0) {
    resetRetryCount(cwd, sessionId);
    appendLoopEvent(cwd, evidenceDir, {
      tool: toolLabel,
      hook_event: "Stop",
      kind: "eval-retry",
      session_id: sessionId,
      decision: "allow",
      checked_guardrail_ids: guardrailIds,
    });
    return null; // no "decision" field => the agent is allowed to stop
  }

  const attempt = incrementRetryCount(cwd, sessionId);
  if (attempt > MAX_RETRIES_DEFAULT) {
    appendLoopEvent(cwd, evidenceDir, {
      tool: toolLabel,
      hook_event: "Stop",
      kind: "eval-retry",
      session_id: sessionId,
      decision: "allow-after-cap",
      attempt,
      max_retries: MAX_RETRIES_DEFAULT,
      failing_checks: bindingFailures,
    });
    return JSON.stringify({
      systemMessage: `AI-DLC harness: ${bindingFailures.length} binding guardrail check(s) still failing after ${MAX_RETRIES_DEFAULT} automatic retries — stopping anyway to avoid looping. Review before merging: ${bindingFailures.map((f) => f.guardrail_id).join(", ")}.`,
    });
  }

  const reason =
    "AI-DLC harness: binding guardrail check(s) failed — fix these before finishing:\n" +
    bindingFailures.map((f) => `- [${f.guardrail_id}] ${f.check}: ${f.message}`).join("\n");

  appendLoopEvent(cwd, evidenceDir, {
    tool: toolLabel,
    hook_event: "Stop",
    kind: "eval-retry",
    session_id: sessionId,
    decision: "block",
    attempt,
    max_retries: MAX_RETRIES_DEFAULT,
    failing_checks: bindingFailures,
  });

  return JSON.stringify({ decision: "block", reason });
}

module.exports = { handleUserPromptSubmit, handleStop, MAX_INJECTED_GUARDRAILS, MAX_RETRIES_DEFAULT };
