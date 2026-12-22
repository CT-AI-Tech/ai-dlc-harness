#!/usr/bin/env node
/**
 * Claude Code `Stop` hook adapter — the (B) half of the objective: fires
 * automatically when Claude is about to end its turn, re-runs this
 * project's deterministic guardrail checks (the same
 * tooling/compliance-checks/run-checks.js the Speckit skill and the
 * extension's own Checks tab call), and blocks the turn with the specific
 * failing check's own message when a BINDING guardrail fails — forcing a
 * same-turn fix with no human re-prompting required.
 *
 * This is a thin host-specific wrapper: it only parses Claude Code's own
 * stdin shape and writes Claude Code's own stdout shape. All the actual
 * eval/retry-cap logic lives in ../lib/hook-core.js, shared with every other
 * host adapter (e.g. ../devin/stop.js) so they can never drift apart from
 * this one, and so the retry cap (lib/retry-state.js) is enforced uniformly
 * regardless of what each host's own Stop-loop guarantees separately.
 *
 * Contract (see research_notes/AI coding agent hook support/claude_code.md):
 *   stdin:  {"session_id", "cwd", "stop_hook_active", "hook_event_name", ...}
 *   stdout on block: {"decision": "block", "reason": "<text>"}
 *   stdout on allow: nothing (omitting "decision" lets Claude stop)
 * Never throws, never blocks on anything but a confirmed, specific binding
 * failure — an infra error (check script couldn't run) is logged but never
 * blocks, since that's not evidence the agent's work is actually wrong.
 */
"use strict";
const fs = require("fs");
const { handleStop } = require("../lib/hook-core");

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
    return;
  }

  const cwd = input.cwd || process.cwd();
  const sessionId = input.session_id || null;

  const stdout = handleStop({ cwd, sessionId, toolLabel: "claude-code" });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never block a turn it
  // can't actually evaluate correctly.
}
process.exit(0);
