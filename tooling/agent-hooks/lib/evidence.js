#!/usr/bin/env node
/**
 * Append-only evidence log for the context-injection / eval-retry hooks —
 * same evidence-sidecar pattern as guardrails-applied.json and
 * automated-checks.json elsewhere in this harness, so the Journey
 * extension's Eval tab can read it with the same "a file, or a clear note
 * explaining its absence" contract every other sidecar here already uses.
 *
 * Lives under `<evidenceDir>/_harness-loop/` — a folder name that can never
 * collide with a real Speckit feature slug (those are `NNN-slug`, never
 * starting with `_`), the same convention loadProjectLevelEvidence already
 * relies on in dataSources.ts for pre-feature evidence folders.
 *
 * Every function here is best-effort and never throws: a hook script's own
 * logging must never be the reason a developer's turn breaks.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const LOOP_EVIDENCE_SUBDIR = "_harness-loop";
const LOOP_EVIDENCE_FILE = "harness-loop-metrics.json";
const MAX_EVENTS = 500;

function loopEvidencePath(projectRoot, evidenceDir) {
  return path.join(projectRoot, evidenceDir, LOOP_EVIDENCE_SUBDIR, LOOP_EVIDENCE_FILE);
}

function readLoopEvidence(projectRoot, evidenceDir) {
  try {
    const raw = fs.readFileSync(loopEvidencePath(projectRoot, evidenceDir), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Appends one record (filling `schema_version`/`timestamp` if absent) and
 * caps the log to the most recent MAX_EVENTS entries — this is a rolling
 * operational log for the Eval tab, not a permanent audit trail (that's what
 * guardrails-applied.json is for), so unbounded growth isn't worth it.
 * Returns true on success, false on any failure (caller should not treat a
 * logging failure as a reason to change its own hook decision).
 */
function appendLoopEvent(projectRoot, evidenceDir, record) {
  try {
    const events = readLoopEvidence(projectRoot, evidenceDir);
    events.push({
      schema_version: "1.0",
      timestamp: new Date().toISOString(),
      ...record,
    });
    const trimmed = events.length > MAX_EVENTS ? events.slice(events.length - MAX_EVENTS) : events;
    const filePath = loopEvidencePath(projectRoot, evidenceDir);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(trimmed, null, 2));
    return true;
  } catch {
    return false;
  }
}

module.exports = { loopEvidencePath, readLoopEvidence, appendLoopEvent, LOOP_EVIDENCE_SUBDIR, LOOP_EVIDENCE_FILE };
