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
  loadComplianceConfig,
  filterGuardrailsAnyPhase,
  filterAutomatedCheckGuardrails,
  matchTagsInText,
  DEFAULT_EVIDENCE_DIR,
} = require("./guardrail-context");
const { appendLoopEvent } = require("./evidence");
const { getAlreadyInjected, recordInjected } = require("./injected-guardrails-state");
const { incrementRetryCount, resetRetryCount, MAX_RETRIES_DEFAULT } = require("./retry-state");
const { scan: scanForSensitiveData, redactValue } = require("./phi-scan");
const { readLatestUsage } = require("./token-usage");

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
function handleUserPromptSubmit({ cwd, prompt, sessionId, toolLabel, transcriptPath, contextWindowSize }) {
  const { config, index } = resolveProjectContext(cwd);
  if (!config) return null; // not a harness-enabled project — true no-op

  const evidenceDir = config.evidence_dir || DEFAULT_EVIDENCE_DIR;
  // Best-effort only — see lib/token-usage.js's own header for why this can
  // be stale, missing, or wrong, and never a documented Claude Code field.
  const tokens = readLatestUsage(transcriptPath);

  // PHI/PII check runs BEFORE guardrail matching/injection: a prompt that
  // contains a hardcoded credential or card number is blocked outright
  // (Claude Code's UserPromptSubmit hook can only block or add context, it
  // cannot rewrite the prompt text itself — see lib/phi-scan.js's header for
  // why SSN-shaped literals are flagged, not blocked, here).
  const promptScan = scanForSensitiveData(prompt);
  if (promptScan.hasBlocking) {
    appendLoopEvent(cwd, evidenceDir, {
      tool: toolLabel,
      hook_event: "UserPromptSubmit",
      kind: "pii-scan",
      surface: "prompt",
      session_id: sessionId,
      decision: "block",
      findings: promptScan.findings,
      tokens,
      context_window_size: contextWindowSize || null,
    });
    const blocking = promptScan.findings.filter((f) => f.severity === "block");
    const reason =
      "AI-DLC harness: this prompt appears to contain a hardcoded credential or payment-card-shaped value — remove it before continuing:\n" +
      blocking.map((f) => `- ${f.label}`).join("\n");
    return JSON.stringify({ decision: "block", reason });
  }
  const piiFlags = promptScan.findings.filter((f) => f.severity === "flag");
  // A flagged (not blocking) PHI-shaped match must never be silently dropped
  // just because no guardrail tag happened to match this same turn — these
  // are two independent signals, and the no-candidates/no-tag-match paths
  // below would otherwise return null before anything gets logged.
  function logPiiFlagsOnlyIfAny() {
    if (piiFlags.length === 0) return;
    appendLoopEvent(cwd, evidenceDir, {
      tool: toolLabel,
      hook_event: "UserPromptSubmit",
      kind: "pii-scan",
      surface: "prompt",
      session_id: sessionId,
      decision: "allow",
      findings: piiFlags,
      tokens,
      context_window_size: contextWindowSize || null,
    });
  }

  const candidates = filterGuardrailsAnyPhase(index, config.vertical);
  if (candidates.length === 0) {
    logPiiFlagsOnlyIfAny();
    return null;
  }

  const matched = matchTagsInText(candidates, prompt);
  if (matched.length === 0) {
    logPiiFlagsOnlyIfAny();
    return null;
  }

  const ranked = rankByBindingTier(matched);
  const alreadyShown = new Set(getAlreadyInjected(cwd, sessionId));
  const newOnes = ranked.filter((g) => !alreadyShown.has(g.id)).slice(0, MAX_INJECTED_GUARDRAILS);
  const skippedDuplicateIds = ranked.filter((g) => alreadyShown.has(g.id)).map((g) => g.id);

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
      tokens,
      context_window_size: contextWindowSize || null,
      pii_flags: piiFlags,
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
    tokens,
    context_window_size: contextWindowSize || null,
    pii_flags: piiFlags,
  });

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext,
    },
  });
}

/**
 * The (C) half: PreToolUse — scan a tool's arguments before it executes.
 * Credentials/payment-card-shaped literals are denied outright (Claude
 * Code's PreToolUse hook supports `updatedInput` to rewrite arguments
 * in-place, but this harness deliberately blocks instead of silently
 * rewriting — see lib/phi-scan.js's header on why). SSN-shaped literals and
 * PHI-named fields are logged but allowed (same synthetic-fixture rationale
 * as the prompt-level check above). Full call logging (input + result
 * together) happens in handlePostToolUse, not here, so a clean call produces
 * one evidence row, not two.
 */
function handlePreToolUse({ cwd, sessionId, toolLabel, toolName, toolInput }) {
  const config = loadComplianceConfig(cwd);
  if (!config) return null; // not a harness-enabled project — true no-op

  const result = scanForSensitiveData(toolInput);
  if (!result.hasBlocking) return null; // allow silently; handlePostToolUse logs the completed call

  const evidenceDir = config.evidence_dir || DEFAULT_EVIDENCE_DIR;
  const safeInput = redactValue(toolInput);
  appendLoopEvent(cwd, evidenceDir, {
    tool: toolLabel,
    hook_event: "PreToolUse",
    kind: "tool-call",
    session_id: sessionId,
    tool_name: toolName,
    tool_input: safeInput,
    decision: "deny",
    findings: result.findings,
  });

  const blocking = result.findings.filter((f) => f.severity === "block");
  const reason =
    `AI-DLC harness: blocked ${toolName} — its arguments appear to contain ` +
    blocking.map((f) => f.label).join(", ") +
    ". Remove the sensitive value and retry.";
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  });
}

/**
 * The (C) half, continued — PostToolUse: records the completed call (name +
 * full arguments + result, each PHI/PII-redacted before being written to the
 * evidence log, so the log itself can never become a new leak) and scans the
 * RESULT for sensitive content flowing back INTO the model's context (e.g. a
 * Read/Grep pulling real-looking patient data out of a project file) — a
 * different risk than PreToolUse's, since the tool has already run by now,
 * so the only remaining control is whether this result is allowed to reach
 * the model at all.
 */
function handlePostToolUse({ cwd, sessionId, toolLabel, toolName, toolInput, toolResponse }) {
  const config = loadComplianceConfig(cwd);
  if (!config) return null; // not a harness-enabled project — true no-op

  const evidenceDir = config.evidence_dir || DEFAULT_EVIDENCE_DIR;
  const result = scanForSensitiveData(toolResponse);
  const safeInput = redactValue(toolInput);
  const safeResponse = redactValue(toolResponse);
  const decision = result.hasBlocking ? "block" : "allow";

  appendLoopEvent(cwd, evidenceDir, {
    tool: toolLabel,
    hook_event: "PostToolUse",
    kind: "tool-call",
    session_id: sessionId,
    tool_name: toolName,
    tool_input: safeInput,
    tool_response: safeResponse,
    decision,
    findings: result.findings,
  });

  if (!result.hasBlocking) return null;

  const blocking = result.findings.filter((f) => f.severity === "block");
  const reason =
    `AI-DLC harness: ${toolName}'s result appears to contain ` +
    blocking.map((f) => f.label).join(", ") +
    " — stopping here rather than letting it reach the model. Review manually before continuing.";
  return JSON.stringify({ decision: "block", reason });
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

module.exports = {
  handleUserPromptSubmit,
  handleStop,
  handlePreToolUse,
  handlePostToolUse,
  MAX_INJECTED_GUARDRAILS,
  MAX_RETRIES_DEFAULT,
};
