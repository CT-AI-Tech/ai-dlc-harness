#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-TERMINOLOGY-001: "Coded clinical data fields
 * must use standard terminologies, not ad hoc codes."
 *
 * Only evaluates files that both (a) mention a clinical concept keyword
 * (condition, medication, diagnosis, observation, procedure, lab, drug) and
 * (b) declare a code/coding field — a project with neither passes trivially.
 * It flags a code/coding field with no system field within a small nearby
 * line window. A structural pattern scan: it cannot judge whether the system
 * URI used is clinically correct, only that a code-system pairing exists, and
 * it may flag an unrelated code field (e.g. an HTTP status code) that happens
 * to share a file with clinical-concept text.
 *
 * Usage: node coded-field-terminology-scan.js <projectRoot>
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
const SOURCE_EXT = new Set([".ts", ".py"]);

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

// Not word-bounded: a real FHIR-shaped identifier commonly compounds these as
// camelCase/PascalCase (MedicationRequest, ConditionCode, labResult), where a
// \b boundary wouldn't exist on either side.
const CLINICAL_KEYWORD = /condition|medication|diagnosis|observation|procedure|lab(oratory)?|drug|allerg(y|ies)/i;
const CODE_FIELD = /^\s*["']?(code|coding)["']?\s*[:=]/;
const SYSTEM_FIELD = /\bsystem\s*[:=]/;
const WINDOW = 5;

let evaluatedFiles = 0;
const offenders = [];
for (const file of allFiles) {
  const src = fs.readFileSync(file, "utf8");
  if (!CLINICAL_KEYWORD.test(src)) continue;
  const lines = src.split("\n");
  let hasCodeField = false;
  for (let i = 0; i < lines.length; i++) {
    if (!CODE_FIELD.test(lines[i])) continue;
    hasCodeField = true;
    const windowStart = Math.max(0, i - WINDOW);
    const windowEnd = Math.min(lines.length, i + WINDOW + 1);
    const nearby = lines.slice(windowStart, windowEnd).join("\n");
    if (!SYSTEM_FIELD.test(nearby)) {
      const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
      offenders.push(`${rel}:${i + 1} (code/coding field with no nearby system field)`);
    }
  }
  if (hasCodeField) evaluatedFiles += 1;
}

if (evaluatedFiles === 0) {
  report({
    result: "pass",
    message: `Scanned ${allFiles.length} file(s); no clinical-concept file with a code/coding field found, nothing to check.`,
    files: [],
  });
  process.exit(0);
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} coded clinical field(s) with no terminology system binding.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${evaluatedFiles} clinical-concept file(s) with coded fields; each has a nearby system binding.`,
    files: [],
  });
  process.exit(0);
}
