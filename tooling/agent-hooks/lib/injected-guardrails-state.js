#!/usr/bin/env node
/**
 * Per-session "already shown" set for the UserPromptSubmit hook's context
 * injection — the token-optimization half of the loop (see retry-state.js
 * for the Stop/eval-retry half's own per-session state).
 *
 * Why this exists: without it, the same matched guardrail set gets
 * re-injected into additionalContext on every single turn of a session,
 * even when nothing about it changed — and once injected, a block stays in
 * the conversation transcript permanently (history is resent every turn),
 * so repeat injection is pure compounding waste, not a cost paid once. This
 * tracks which guardrail ids have already been shown to the model THIS
 * session and lets the hook skip re-showing them — a pure post-filter: it
 * never changes which guardrails match a prompt, only which of the matches
 * are worth spending tokens on again.
 *
 * Ephemeral, best-effort, never throws — same discipline, and the same
 * project-gitignored directory, as retry-state.js.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const STATE_FILE_REL = [".ai-dlc-harness", "injected-guardrails-state.json"];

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
    // best-effort only — a failed write just means this session re-injects
    // everything again next turn, never a reason to crash the hook itself.
  }
}

/** Guardrail ids already injected for this session_id (falls back to
 *  "_unknown-session", same convention as retry-state.js, so even a host
 *  that omits session_id still dedups within one process's lifetime). */
function getAlreadyInjected(projectRoot, sessionId) {
  const key = sessionId || "_unknown-session";
  const state = readState(projectRoot);
  return Array.isArray(state[key]) ? state[key] : [];
}

/** Merges newIds into the session's already-shown set and persists it.
 *  No-op (no write) when newIds is empty — nothing new to remember. */
function recordInjected(projectRoot, sessionId, newIds) {
  if (!Array.isArray(newIds) || newIds.length === 0) return;
  const key = sessionId || "_unknown-session";
  const state = readState(projectRoot);
  const existing = new Set(Array.isArray(state[key]) ? state[key] : []);
  newIds.forEach((id) => existing.add(id));
  state[key] = Array.from(existing);
  writeState(projectRoot, state);
}

module.exports = { getAlreadyInjected, recordInjected };
