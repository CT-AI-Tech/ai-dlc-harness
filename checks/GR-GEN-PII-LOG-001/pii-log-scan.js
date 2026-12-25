#!/usr/bin/env node
/**
 * Deterministic check for GR-GEN-PII-LOG-001: "General personal data must not
 * appear in application logs."
 *
 * Distinct from checks/GR-HIPAA-SEC-001/no-phi-in-logs.js, which flags
 * PHI-shaped field *accessors* (patient.name, .dob, etc.) — this one flags
 * SSN/payment-card-SHAPED literal values and password/secret variables passed
 * into a log call, independent of any patient-data context. A regex scan, not
 * a full PII classifier — it misses personal data in a form it doesn't
 * recognize (free text, a non-US identifier format).
 *
 * Usage: node pii-log-scan.js <projectRoot>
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
    if (e.isDirectory()) walk(full, files);
    else if (SOURCE_EXT.has(path.extname(e.name)) && !/\.(spec|test)\./.test(e.name)) files.push(full);
  }
}

const files = [];
walk(projectRoot, files);

const LOG_CALL = /\b(console\.(log|info|warn|error|debug)|logger\.\w+)\s*\(([\s\S]*?)\)\s*;/g;
// SSN-shaped literal (###-##-####) or a 15-16 digit payment-card-shaped
// literal, inside the logged arguments.
const SSN_SHAPED = /\b\d{3}-\d{2}-\d{4}\b/;
const CARD_SHAPED = /\b(?:\d[ -]?){15,16}\b/;
// A password/secret-named accessor or variable passed into the log call.
// No trailing \b: a real identifier often compounds these (passwordHash,
// secretValue), where \b wouldn't fire between two word characters.
const SECRET_ACCESSOR = /\b(password|passwd|secret|apiKey|privateKey)/i;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  LOG_CALL.lastIndex = 0;
  let m;
  while ((m = LOG_CALL.exec(src))) {
    const args = m[3];
    let reason = null;
    if (SSN_SHAPED.test(args)) reason = "SSN-shaped literal";
    else if (CARD_SHAPED.test(args)) reason = "payment-card-shaped literal";
    else if (SECRET_ACCESSOR.test(args)) reason = "password/secret value";
    if (reason) {
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push(`${rel}:${line} (${reason})`);
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} log call(s) with a general-PII-shaped value.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no log call found with an SSN/card-shaped literal or a secret value.`,
    files: [],
  });
  process.exit(0);
}
