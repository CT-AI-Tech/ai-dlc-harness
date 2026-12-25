#!/usr/bin/env node
/**
 * Claude Code `PreToolUse` hook adapter — the (C) half of the observability/
 * guardrail objective: fires automatically before every tool call, scanning
 * its arguments for a hardcoded credential or payment-card-shaped literal
 * (see ../lib/phi-scan.js) and denying the call outright when found. SSN-
 * shaped literals and PHI-named fields are logged, not denied here — see
 * phi-scan.js's header for why a blanket block on PHI-shaped data would be
 * hostile to this harness's own synthetic-fixture EHR demo projects.
 *
 * All actual scan/log logic lives in ../lib/hook-core.js (handlePreToolUse),
 * shared with any future host adapter the same way user-prompt-submit.js's
 * logic is shared today.
 *
 * Wired up by the AI-DLC Journey extension's "Configure" command into
 * .claude/settings.json as:
 *   node "<harnessPath>/tooling/agent-hooks/claude-code/pre-tool-use.js"
 *
 * Contract (confirmed against https://code.claude.com/docs/en/hooks.md, 2026-12-25):
 *   stdin:  {"session_id", "cwd", "tool_name", "tool_input", "tool_use_id", "hook_event_name", ...}
 *   stdout: {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "<text>"}}
 *        or nothing at all (allow silently — the completed call is logged by post-tool-use.js instead)
 * Never throws, never denies a call on an internal error or on a project
 * with no compliance-config.yml — a hook script's own failure must never be
 * the reason a tool call breaks.
 */
"use strict";
const fs = require("fs");
const { handlePreToolUse } = require("../lib/hook-core");

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(readStdin() || "{}");
  } catch {
    return; // unparsable stdin — do nothing, never deny the call over this
  }

  const cwd = input.cwd || process.cwd();
  const sessionId = input.session_id || null;
  const toolName = typeof input.tool_name === "string" ? input.tool_name : "unknown";
  const toolInput = input.tool_input != null ? input.tool_input : null;

  const stdout = handlePreToolUse({ cwd, sessionId, toolLabel: "claude-code", toolName, toolInput });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never surface as a
  // broken tool call.
}
process.exit(0);
