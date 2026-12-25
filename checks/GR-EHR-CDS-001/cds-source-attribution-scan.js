#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-CDS-001: "Clinical decision support
 * interventions must disclose their source and rationale."
 *
 * Conditional on CDS-shaped code actually being detected by naming
 * convention (cds/clinical-decision/alert/recommendation in the file path or
 * an exported function name) — a project with none passes trivially. When
 * found, this looks for a nearby source/rationale/reference/evidence field.
 * A naming-convention heuristic, not a semantic check of attribution quality.
 *
 * Usage: node cds-source-attribution-scan.js <projectRoot>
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

const CDS_PATH_HINT = /[\\/](cds|clinical-decision)[\\/-]/i;
const CDS_NAME_HINT = /\b(function|const|class)\s+\w*(cds|ClinicalDecision|Alert|Recommendation)\w*/i;
// No leading \b: a real field key may compound these (sourceRef:, evidenceBase:).
const ATTRIBUTION_FIELD = /(source|rationale|reference|evidence)\w*\s*:/i;

const cdsFiles = allFiles.filter((f) => {
  if (CDS_PATH_HINT.test(f)) return true;
  const src = fs.readFileSync(f, "utf8");
  return CDS_NAME_HINT.test(src);
});

if (cdsFiles.length === 0) {
  report({
    result: "pass",
    message: `Scanned ${allFiles.length} file(s); no CDS-shaped code detected by naming convention, nothing to check.`,
    files: [],
  });
  process.exit(0);
}

const offenders = [];
for (const file of cdsFiles) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");
  if (!ATTRIBUTION_FIELD.test(src)) {
    offenders.push(`${rel} (CDS-shaped code found, no source/rationale/reference/evidence field nearby)`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} CDS-shaped file(s) with no source attribution field.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Found ${cdsFiles.length} CDS-shaped file(s); each has a plausible source attribution field.`,
    files: [],
  });
  process.exit(0);
}
