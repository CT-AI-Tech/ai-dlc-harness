#!/usr/bin/env node
/**
 * Per-session retry-attempt counter for the Stop/eval hook's own safety cap.
 *
 * Why a hook-owned cap exists at all: Claude Code enforces its own hard cap
 * on consecutive Stop-hook blocks (8, tunable), and Cursor/Grok Build caps
 * `followup_message` via `loop_limit` (default 5) — but Codex and Devin's
 * own `Stop` hooks document no enforced cap at all (Devin's docs only warn
 * "blocking stop hooks can cause the agent to loop if the condition is
 * never satisfied"). This hook can't rely on every host to save it from its
 * own judge script, so it enforces a conservative cap itself, uniformly
 * across all four tools, regardless of what each host separately promises.
 *
 * Ephemeral, best-effort, never throws — state lives in a dotfile a project
 * should gitignore (it's per-developer working state, not evidence).
 */
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_RETRIES_DEFAULT = 3;
const STATE_FILE_REL = [".ai-dlc-harness", "hook-retry-state.json"];

function statePath(projectRoot) {
  return path.join(projectRoot, ...STATE_FILE_REL);
}

function readState(projectRoot) {
  try {
    const raw = fs.readFileSync(statePath(projectRoot), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeState(projectRoot, state) {
  try {
    const p = statePath(projectRoot);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(state, null, 2));
  } catch {
    // best-effort only — a failed write just means the next call also
    // starts from count 0, never a reason to crash the hook itself.
  }
}

/** Returns the attempt count AFTER incrementing (so the first call for a
 *  session returns 1), keyed by session_id (falls back to "_unknown-session"
 *  when the host didn't supply one, which still bounds runaway retries
 *  within a single process's lifetime even without a real session id). */
function incrementRetryCount(projectRoot, sessionId) {
  const key = sessionId || "_unknown-session";
  const state = readState(projectRoot);
  state[key] = (state[key] || 0) + 1;
  writeState(projectRoot, state);
  return state[key];
}

/** Called once a Stop check comes back clean — resets so a later, unrelated
 *  failure in the same session starts counting from 0 again rather than
 *  inheriting an unrelated earlier streak. */
function resetRetryCount(projectRoot, sessionId) {
  const key = sessionId || "_unknown-session";
  const state = readState(projectRoot);
  if (key in state) {
    delete state[key];
    writeState(projectRoot, state);
  }
}

module.exports = { MAX_RETRIES_DEFAULT, incrementRetryCount, resetRetryCount };
