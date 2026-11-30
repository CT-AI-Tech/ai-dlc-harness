#!/usr/bin/env node
/**
 * Deterministic check for GR-HIPAA-SEC-001's audit-control clause:
 * "MUST: audit logging of access to PHI records" / "MUST NOT: generate a data
 * access path to PHI that bypasses the existing audit logging layer."
 *
 * Heuristic, not a real data-flow analysis. A file that registers the
 * `/api/patients` route either handles it inline (checked directly) or
 * delegates to an imported router/factory (common Express pattern — app.ts
 * mounts, a separate route file handles). This follows ONE hop of that
 * delegation before checking for an audit reference; a bypass buried two or
 * more hops deep, or routed through a dynamic (non-static) import, can still
 * slip past. Treat a "pass" as "no obvious bypass found," not a proof.
 *
 * Usage: node audit-call-present.js <projectRoot>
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
    } else if (/\.ts$/.test(e.name) && !/\.(spec|test)\.ts$/.test(e.name)) {
      // Skip test directories outright, not just *.spec/*.test.ts files — a
      // test helper (e.g. test/helpers.ts) can reference the literal route
      // path as a default/mock value without being a real access path.
      if (/[\\/](test|tests|__tests__)[\\/]/i.test(full)) continue;
      files.push(full);
    }
  }
}

const files = [];
walk(projectRoot, files);

// A file counts as "a patient-data access path" only if it actually
// REGISTERS an HTTP route for patient data (the literal path string) — not
// merely a file that imports or defines a patient-shaped type. Confirmed
// against ehr-demo-2's inline-handler router and ehr-demo-5's split
// mount/handler pair.
const TOUCHES_PATIENT_DATA = /['"`]\/api\/patients?(\/|['"`])/;
// `audit` used as a value — a direct method call (audit.record(...)) or
// passed as an argument to another function (recordRefusal(audit, ...)) —
// not merely imported as a type (`import type { AuditLog } from ...`).
const AUDIT_USED = /\b\w*audit\w*\s*(\.\s*\w+\s*\(|,|\))/i;
// `app.use('/api/patients', someFactory(...))` — delegates entirely to an
// imported router/factory rather than handling the route inline.
const DELEGATES_TO = /\.use\s*\(\s*['"`]\/api\/patients?['"`]\s*,\s*([A-Za-z_$][\w$]*)\s*\(/;

function resolveImportSource(src, fileDir, name) {
  const patterns = [
    new RegExp(`import\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*['"\`]([^'"\`]+)['"\`]`),
    new RegExp(`import\\s+${name}\\s+from\\s*['"\`]([^'"\`]+)['"\`]`),
  ];
  for (const re of patterns) {
    const m = re.exec(src);
    if (m) return m[1];
  }
  return null;
}

function resolveModuleFile(fileDir, importPath) {
  if (!importPath.startsWith(".")) return null; // skip package imports
  const base = path.resolve(fileDir, importPath);
  const candidates = [base + ".ts", path.join(base, "index.ts")];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const checked = [];
const offenders = [];
for (const file of files) {
  if (/[\\/]audit[\\/]/i.test(file)) continue; // the audit module itself

  const src = fs.readFileSync(file, "utf8");
  if (!TOUCHES_PATIENT_DATA.test(src)) continue;

  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");

  // If this file only mounts a delegate, follow one hop to the file that
  // actually handles the route before deciding — same reasoning as the
  // header comment: the mount point rarely carries the audit call itself.
  let checkSrc = src;
  let checkedRel = rel;
  const delegateMatch = DELEGATES_TO.exec(src);
  if (delegateMatch) {
    const importPath = resolveImportSource(src, path.dirname(file), delegateMatch[1]);
    const resolved = importPath ? resolveModuleFile(path.dirname(file), importPath) : null;
    if (resolved) {
      checkSrc = fs.readFileSync(resolved, "utf8");
      checkedRel = path.relative(projectRoot, resolved).replace(/\\/g, "/");
    }
  }

  checked.push(checkedRel);
  if (!AUDIT_USED.test(checkSrc)) {
    offenders.push(checkedRel);
  }
}

// De-dupe in case two mount points resolve to the same handler file.
const uniqueChecked = Array.from(new Set(checked));
const uniqueOffenders = Array.from(new Set(offenders));

if (uniqueChecked.length === 0) {
  report({
    result: "pass",
    message: "No patient-data access path found in this codebase yet — nothing to verify.",
    files: [],
  });
  process.exit(0);
} else if (uniqueOffenders.length) {
  report({
    result: "fail",
    message: `${uniqueOffenders.length} of ${uniqueChecked.length} patient-data file(s) never reference the audit writer.`,
    files: uniqueOffenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `All ${uniqueChecked.length} patient-data access file(s) reference the audit writer.`,
    files: uniqueChecked,
  });
  process.exit(0);
}
