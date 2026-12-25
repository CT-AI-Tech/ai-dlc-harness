#!/usr/bin/env node
/**
 * Claude Code `PostToolUse` hook adapter — records every completed tool call
 * (name + full arguments + result, each PHI/PII-redacted before being
 * written to the evidence log — see ../lib/phi-scan.js's `redactValue`) and
 * scans the RESULT for sensitive content flowing back into the model's
 * context (e.g. a Read/Grep pulling real-looking patient data out of a
 * project file), blocking the turn when found so a human reviews before the
 * agent continues with that content in context.
 *
 * All actual scan/log logic lives in ../lib/hook-core.js (handlePostToolUse).
 *
 * Wired up by the AI-DLC Journey extension's "Configure" command into
 * .claude/settings.json as:
 *   node "<harnessPath>/tooling/agent-hooks/claude-code/post-tool-use.js"
 *
 * Contract (confirmed against https://code.claude.com/docs/en/hooks.md, 2026-12-25):
 *   stdin:  {"session_id", "cwd", "tool_name", "tool_input", "tool_response", "hook_event_name", ...}
 *   stdout: {"decision": "block", "reason": "<text>"} — only when the tool's
 *           result appears to contain a credential/card-shaped literal; never
 *           on an internal error.
 * Never throws, never blocks on an internal error or on a project with no
 * compliance-config.yml — a hook script's own failure must never be the
 * reason a developer's turn breaks.
 */
"use strict";
const fs = require("fs");
const { handlePostToolUse } = require("../lib/hook-core");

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
    return; // unparsable stdin — do nothing, never block the turn over this
  }

  const cwd = input.cwd || process.cwd();
  const sessionId = input.session_id || null;
  const toolName = typeof input.tool_name === "string" ? input.tool_name : "unknown";
  const toolInput = input.tool_input != null ? input.tool_input : null;
  const toolResponse = input.tool_response != null ? input.tool_response : null;

  const stdout = handlePostToolUse({ cwd, sessionId, toolLabel: "claude-code", toolName, toolInput, toolResponse });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never surface as a
  // broken turn.
}
process.exit(0);
