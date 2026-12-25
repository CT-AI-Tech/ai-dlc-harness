#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-PATIENTACCESS-001: "Patient-facing data
 * access must implement the CMS Patient Access API without unreasonable
 * restriction."
 *
 * Conditional on a patient-facing "self access" route actually being
 * detected — a project with none passes trivially. When found, it checks for
 * a FHIR-resource-shaped path segment nearby. A route-naming heuristic — it
 * cannot verify FHIR conformance, only that something resembling a FHIR
 * endpoint exists.
 *
 * Usage: node patient-access-endpoint-scan.js <projectRoot>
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
const SOURCE_EXT = new Set([".ts", ".js"]);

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

// A route registration whose path mentions "patient" alongside a
// self-access-shaped word (me/my/self/records/everything).
const PATIENT_SELF_ACCESS_ROUTE = /\b(?:app|router)\.(get|post)\(\s*["'`][^"'`]*patient[^"'`]*(?:me|my|self|records|everything)[^"'`]*["'`]/i;
const FHIR_SHAPE = /\/fhir\/|Patient\/\$everything|\/Patient\//;

let routeFound = false;
let fhirShapeFound = false;
const offenders = [];
for (const file of allFiles) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");
  if (PATIENT_SELF_ACCESS_ROUTE.test(src)) {
    routeFound = true;
    if (!FHIR_SHAPE.test(src)) offenders.push(`${rel} (patient self-access route found, no FHIR-shaped path nearby)`);
    else fhirShapeFound = true;
  } else if (FHIR_SHAPE.test(src)) {
    fhirShapeFound = true;
  }
}

if (!routeFound) {
  report({
    result: "pass",
    message: `Scanned ${allFiles.length} file(s); no patient self-access route detected, nothing to check.`,
    files: [],
  });
  process.exit(0);
} else if (offenders.length && !fhirShapeFound) {
  report({
    result: "fail",
    message: `Found ${offenders.length} patient self-access route(s) with no FHIR-shaped endpoint found anywhere in the project.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: "A patient self-access route was found alongside a FHIR-shaped endpoint.",
    files: [],
  });
  process.exit(0);
}
