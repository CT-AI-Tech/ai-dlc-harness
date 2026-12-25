#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-AUDIT-001: "EHR systems must maintain a
 * tamper-resistant audit trail of EHI access."
 *
 * A presence check, not a correctness check: it looks for a recognizable
 * audit-logging call site anywhere in the project. It cannot verify that the
 * mechanism is genuinely tamper-resistant (append-only vs. a normal mutable
 * table), or that every EHI access path actually calls it — both require
 * human/architectural review, per this guardrail's own Agent Guidance.
 *
 * Usage: node audit-mechanism-present.js <projectRoot>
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

const files = [];
walk(projectRoot, files);

// Not word-bounded on either side: a real identifier commonly compounds these
// (auditLogger, createAuditLog, accessLogEntry), where \b wouldn't fire.
const AUDIT_REFERENCE = /audit[_-]?log|auditLog|recordAccess|accessLog|audit\.(write|record|log)/i;
const AUDIT_PATH_HINT = /[\\/]audit[\\/]/i;

let found = false;
let foundFile = null;
for (const file of files) {
  if (AUDIT_PATH_HINT.test(file) || AUDIT_REFERENCE.test(fs.readFileSync(file, "utf8"))) {
    found = true;
    foundFile = path.relative(projectRoot, file).replace(/\\/g, "/");
    break;
  }
}

if (found) {
  report({
    result: "pass",
    message: `A plausible audit-logging mechanism was found (e.g. ${foundFile}). This confirms presence only, not tamper-resistance or complete coverage.`,
    files: [],
  });
  process.exit(0);
} else {
  report({
    result: "fail",
    message: `Scanned ${files.length} file(s); no recognizable audit-logging mechanism (audit log, recordAccess, accessLog) was found.`,
    files: [],
  });
  process.exit(1);
}
