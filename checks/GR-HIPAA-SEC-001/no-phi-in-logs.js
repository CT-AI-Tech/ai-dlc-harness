#!/usr/bin/env node
/**
 * Deterministic check for GR-HIPAA-SEC-001's "MUST NOT" clause:
 * "log PHI values themselves into general application logs."
 *
 * This is a mechanical, independent-of-the-agent re-check of the actual source
 * tree — it does not trust an LLM's self-report. Scope and limits, honestly:
 * a regex scan over console/logger call arguments, not a real data-flow
 * analysis. It catches the common, direct case (a PHI field passed straight
 * into a log call) and will miss indirection (a PHI value assigned to an
 * intermediate variable first, then logged). Treat a "pass" here as "no
 * obvious violation found," not a formal proof of absence.
 *
 * Usage: node no-phi-in-logs.js <projectRoot>
 * Prints one JSON line: {"result":"pass"|"fail"|"error","message":"...","files":[...]}
 */
"use strict";
const fs = require("fs");
const path = require("path");

function report(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

const projectRoot = process.argv[2];
if (!projectRoot || !fs.existsSync(projectRoot)) {
  report({ result: "error", message: `project root not found: ${projectRoot}`, files: [] });
  process.exit(2);
}

const SKIP_DIRS = new Set([
  "node_modules", "dist", "dist-test", ".git", ".angular", "out", "coverage", "var",
]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx"]);

function walk(dir, files) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(full, files);
    } else if (SOURCE_EXT.has(path.extname(e.name)) && !/\.(spec|test)\./.test(e.name)) {
      files.push(full);
    }
  }
}

const files = [];
walk(projectRoot, files);

// Two tiers, since a single regex can't be both broad and safe:
// - STRICT: field names specific enough to patient data (ssn/mrn/dob) that
//   they're flagged regardless of which variable holds them.
// - SCOPED: generic field names (name/address/given/family/identifier) that
//   are common on non-PHI objects too (error.name, file.name) — only flagged
//   when the receiver looks patient-shaped. Handles both dot access
//   (patient.name) and indexed access (patients[0].name, patients[i].name).
const PHI_FIELD_STRICT = /\.(dob|dateOfBirth|birthDate|ssn|mrn)\b/i;
const PHI_FIELD_SCOPED =
  /\bpatients?\s*(?:\[[^\]]*\]|\.\w+)*\s*\.\s*(name|given|family|address|identifier)\b/i;
const LOG_CALL = /\b(console\.(log|info|warn|error|debug)|logger\.\w+)\s*\(([\s\S]*?)\)\s*;/g;

function hasPhiAccessor(args) {
  return PHI_FIELD_STRICT.test(args) || PHI_FIELD_SCOPED.test(args);
}

const offenders = [];
for (const file of files) {
  // The audit module itself is the sanctioned path for recording *metadata*
  // about PHI access (who/what/when/outcome) — its own field names would
  // otherwise read as false positives for an unrelated reason.
  if (/[\\/]audit[\\/]/i.test(file)) continue;

  const src = fs.readFileSync(file, "utf8");
  let m;
  LOG_CALL.lastIndex = 0;
  while ((m = LOG_CALL.exec(src))) {
    const args = m[3];
    if (hasPhiAccessor(args)) {
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push(`${path.relative(projectRoot, file).replace(/\\/g, "/")}:${line}`);
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} log call(s) that pass a PHI-tagged field directly.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} source file(s); no general log call passes a PHI-tagged field directly.`,
    files: [],
  });
  process.exit(0);
}
