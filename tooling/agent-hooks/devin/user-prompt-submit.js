#!/usr/bin/env node
/**
 * Devin CLI `UserPromptSubmit` hook adapter — same (A) context-optimization
 * objective as ../claude-code/user-prompt-submit.js, running the exact same
 * shared logic in ../lib/hook-core.js so the two hosts can never silently
 * drift apart on what gets matched, deduped, or injected.
 *
 * Two real differences from the Claude Code adapter, both confirmed against
 * https://docs.devin.ai/cli/extensibility/hooks (fetched 2026-12-22):
 *  1. Devin's documented UserPromptSubmit stdin fields are only
 *     `session_id`, `prompt_id`, `prompt` — no `cwd`. The project root
 *     instead comes from the `DEVIN_PROJECT_DIR` environment variable Devin
 *     sets automatically for every hook invocation.
 *  2. The additionalContext injection shape is identical to Claude Code's:
 *     {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "..."}}
 *     — the docs' own example uses these exact field names.
 *
 * Wired up by the AI-DLC Journey extension's "Configure" command into
 * .devin/hooks.v1.json (root is the event map directly — no "hooks"
 * wrapper key, unlike Claude Code's settings.json) as:
 *   {"UserPromptSubmit": [{"matcher": "", "hooks": [{"type": "command",
 *     "command": "node \"<harnessPath>/tooling/agent-hooks/devin/user-prompt-submit.js\""}]}]}
 *
 * Never throws, never blocks the prompt, never prints anything on any
 * internal error or on a project with no compliance-config.yml — a hook
 * script's own failure must never be the reason a developer's prompt breaks.
 */
"use strict";
const fs = require("fs");
const { handleUserPromptSubmit } = require("../lib/hook-core");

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
    return; // unparsable stdin — do nothing, never block the prompt over this
  }

  // DEVIN_PROJECT_DIR is Devin's own documented mechanism for this (stdin
  // carries no cwd field); input.cwd is kept only as a fallback for this
  // adapter's own tests, which pipe a scratch project path in directly.
  const cwd = process.env.DEVIN_PROJECT_DIR || input.cwd || process.cwd();
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  const sessionId = input.session_id || null;

  const stdout = handleUserPromptSubmit({ cwd, prompt, sessionId, toolLabel: "devin" });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never surface as a
  // broken prompt submission.
}
process.exit(0);
