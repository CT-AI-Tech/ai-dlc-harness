#!/usr/bin/env node
/**
 * Devin CLI `Stop` hook adapter — same (B) eval-retry objective as
 * ../claude-code/stop.js, running the exact same shared logic in
 * ../lib/hook-core.js. Devin's own docs describe this event as able to
 * "prevent premature stopping" via {"decision":"block","reason":"..."} —
 * the identical stdout shape Claude Code's Stop hook uses — and explicitly
 * document NO enforced retry cap of their own, only a prose warning that
 * "blocking stop hooks can cause the agent to loop if the condition is
 * never satisfied." That's exactly why lib/retry-state.js's own cap exists
 * and is enforced here regardless of Devin's own behavior.
 *
 * Real difference from the Claude Code adapter, confirmed against
 * https://docs.devin.ai/cli/extensibility/hooks (fetched 2026-12-22): the
 * documented Stop stdin fields are only `session_id`, `prompt_id`,
 * `stop_hook_active` — no `cwd`. The project root comes from the
 * `DEVIN_PROJECT_DIR` environment variable Devin sets automatically.
 *
 * Wired up by the AI-DLC Journey extension's "Configure" command into
 * .devin/hooks.v1.json as:
 *   {"Stop": [{"matcher": "", "hooks": [{"type": "command",
 *     "command": "node \"<harnessPath>/tooling/agent-hooks/devin/stop.js\""}]}]}
 *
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

  const cwd = process.env.DEVIN_PROJECT_DIR || input.cwd || process.cwd();
  const sessionId = input.session_id || null;

  const stdout = handleStop({ cwd, sessionId, toolLabel: "devin" });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never block a turn it
  // can't actually evaluate correctly.
}
process.exit(0);
