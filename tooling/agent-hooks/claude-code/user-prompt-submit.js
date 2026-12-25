#!/usr/bin/env node
/**
 * Claude Code `UserPromptSubmit` hook adapter — the (A) half of the
 * context-optimization objective: fires automatically on every prompt, with
 * no skill/slash-command involved, and injects only the guardrail summaries
 * that actually match this project's vertical and this prompt's own text —
 * never the full guardrail .md bodies (same "index first, full file only on
 * a real match" discipline the harness uses everywhere else), deduped per
 * session so an already-shown guardrail is never re-injected.
 *
 * This is a thin host-specific wrapper: it only parses Claude Code's own
 * stdin shape and writes Claude Code's own stdout shape. All the actual
 * selection/dedup logic lives in ../lib/hook-core.js, shared with every
 * other host adapter (e.g. ../devin/user-prompt-submit.js) so they can never
 * drift apart from this one.
 *
 * Wired up by the AI-DLC Journey extension's "Configure" command into
 * .claude/settings.json as:
 *   node "<harnessPath>/tooling/agent-hooks/claude-code/user-prompt-submit.js"
 *
 * Contract (see research_notes/AI coding agent hook support/claude_code.md):
 *   stdin:  {"session_id", "cwd", "prompt", "transcript_path", "context_window": {"context_window_size"}, "hook_event_name", ...}
 *   stdout: {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "<text>"}}
 *        or {"decision": "block", "reason": "<text>"} — only when the prompt itself
 *           appears to contain a hardcoded credential/card number (see
 *           ../lib/phi-scan.js); never on an internal error.
 * Never throws, never prints anything on any internal error or on a project
 * with no compliance-config.yml — a hook script's own failure must never be
 * the reason a developer's prompt breaks.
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

  const cwd = input.cwd || process.cwd();
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  const sessionId = input.session_id || null;
  const transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : null;
  const contextWindowSize = input.context_window && input.context_window.context_window_size;

  const stdout = handleUserPromptSubmit({
    cwd,
    prompt,
    sessionId,
    toolLabel: "claude-code",
    transcriptPath,
    contextWindowSize,
  });
  if (stdout) process.stdout.write(stdout);
}

try {
  main();
} catch {
  // Swallow everything — a bug in this adapter must never surface as a
  // broken prompt submission.
}
process.exit(0);
