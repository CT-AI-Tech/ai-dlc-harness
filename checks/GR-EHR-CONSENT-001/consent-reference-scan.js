#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-CONSENT-001: "Sharing patient data with a
 * third party requires a tracked consent/authorization record."
 *
 * Conditional on an external-sharing/export-shaped pattern actually being
 * detected — a project with none passes trivially. When found, it checks for
 * a nearby consent/authorization reference in the same file. A naming/
 * proximity heuristic — it cannot verify the consent check is correctly
 * enforced or scoped to the right recipient, only that some reference exists.
 *
 * Usage: node consent-reference-scan.js <projectRoot>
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
  "node_modules", "dist", "dist-test", ".git", ".angular", "out", "coverage", "var", ".specify", "test", "tests", "__tests__", "spec",
]);
const SOURCE_EXT = new Set([".ts", ".js", ".py"]);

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
    if (e.isDirectory()) walk(full, files);
    else if (SOURCE_EXT.has(path.extname(e.name))) files.push(full);
  }
}

const allFiles = [];
walk(projectRoot, allFiles);

const EXPORT_SHARE_HINT = /\b(function|const|class|def)\s+\w*(export|share|sendTo|release|disclose)\w*/i;
// Not word-bounded on both sides: a real identifier naming this concept is
// at least as often camelCase (exportPatientRecord) as a standalone word.
const PATIENT_DATA_HINT = /patients?/i;
// No boundaries: a real identifier often compounds these (ConsentRecord,
// hasAuthorization), where \b wouldn't fire between two word characters.
const CONSENT_REFERENCE = /consent|authorization|authorisation|Part2|part_2/i;

const offenders = [];
let evaluatedCount = 0;
for (const file of allFiles) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");
  if (!EXPORT_SHARE_HINT.test(src) || !PATIENT_DATA_HINT.test(src)) continue;
  evaluatedCount += 1;
  if (!CONSENT_REFERENCE.test(src)) {
    offenders.push(`${rel} (patient data export/share code found, no consent/authorization reference nearby)`);
  }
}

if (evaluatedCount === 0) {
  report({
    result: "pass",
    message: `Scanned ${allFiles.length} file(s); no patient-data export/share code detected, nothing to check.`,
    files: [],
  });
  process.exit(0);
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} patient-data export/share site(s) with no consent/authorization reference.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${evaluatedCount} patient-data export/share file(s); each has a plausible consent/authorization reference.`,
    files: [],
  });
  process.exit(0);
}
