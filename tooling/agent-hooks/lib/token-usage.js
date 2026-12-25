#!/usr/bin/env node
/**
 * Best-effort token usage reader for the live hook pipeline.
 *
 * NOT an officially documented capability. Confirmed against Claude Code's
 * own docs (https://code.claude.com/docs/en/hooks.md,
 * https://code.claude.com/docs/en/sessions.md, checked 2026-12-25):
 *  - No hook event receives the actual token count of what's being/was sent
 *    to the model on every turn. The one documented per-request token field
 *    (PreModelSwitch/PostModelSwitch's `context_tokens`) only fires on a
 *    model switch, not on ordinary turns.
 *  - `transcript_path` (present on most hook payloads) points at the
 *    session's JSONL transcript, which Claude Code's own docs say has an
 *    internal, version-fragile line format, and is written asynchronously —
 *    it can lag the in-memory conversation and may not include the final
 *    message yet at Stop time.
 *
 * This reads that transcript anyway, because every other piece of this
 * harness that already does this (tooling/agent-eval/lib/transcript-parser.js)
 * has worked in practice against real Claude Code sessions. But per-request
 * usage this way is an ESTIMATE that can be stale, missing, or broken by a
 * future Claude Code release — surfaced in the Journey extension labeled as
 * such, never presented as an authoritative count. `context_window_size`
 * (the context window's ceiling) IS a documented common hook input field —
 * callers should pass that straight through rather than deriving it here.
 */
"use strict";
const fs = require("fs");

// Tail-read cap: a best-effort read, not a guarantee of finding the latest
// entry in a pathologically large transcript — see this file's own header.
const MAX_TAIL_BYTES = 5 * 1024 * 1024;

/**
 * Returns the most recent assistant turn's token usage from a Claude Code
 * transcript JSONL file, or `null` on any failure/absence (never throws).
 */
function readLatestUsage(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== "string") return null;
  try {
    const stat = fs.statSync(transcriptPath);
    const start = Math.max(0, stat.size - MAX_TAIL_BYTES);
    const length = stat.size - start;
    if (length <= 0) return null;
    const fd = fs.openSync(transcriptPath, "r");
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, start);
    fs.closeSync(fd);

    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // likely a line truncated by the byte-offset tail read
      }
      if (entry && entry.type === "assistant" && entry.message && entry.message.usage) {
        const u = entry.message.usage;
        return {
          input_tokens: u.input_tokens || 0,
          output_tokens: u.output_tokens || 0,
          cache_read_input_tokens: u.cache_read_input_tokens || 0,
          cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
          estimated: true,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

module.exports = { readLatestUsage };
