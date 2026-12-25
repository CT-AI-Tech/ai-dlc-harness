#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-DEPSEC-001: "New dependencies must not pin a
 * version with a well-known critical vulnerability."
 *
 * Deliberately NOT a real vulnerability database lookup (no network call, no
 * npm audit invocation — this must stay fast, offline, and deterministic,
 * same as every other check here). A small, hardcoded list of
 * package@version pairs with a well-known, widely publicized critical CVE. A
 * "pass" means "none of this short list matched," never "this project has no
 * vulnerable dependencies" — a real scanner (npm audit, Snyk, Dependabot) is
 * still required, per this guardrail's own Agent Guidance.
 *
 * Usage: node known-vulnerable-dep-scan.js <projectRoot>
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

function findPackageJsonFiles(dir, files, depth) {
  if (depth > 3) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (["node_modules", ".git", "dist", "out", ".specify"].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) findPackageJsonFiles(full, files, depth + 1);
    else if (e.name === "package.json") files.push(full);
  }
}

const packageJsonFiles = [];
findPackageJsonFiles(projectRoot, packageJsonFiles, 0);

if (packageJsonFiles.length === 0) {
  report({ result: "pass", message: "No package.json found in the project, nothing to check.", files: [] });
  process.exit(0);
}

// Exact-version matches, since this is a narrow tripwire, not a semver range
// resolver — a project pinning the exact flagged version is caught; a range
// that merely permits it (handled by a real scanner) is out of scope here.
const KNOWN_VULNERABLE = {
  "event-stream": ["3.3.6"],
  "flatmap-stream": ["0.1.1"],
  "node-ipc": ["10.1.1", "10.1.2", "10.1.3"],
  "ua-parser-js": ["0.7.29", "0.8.0", "1.0.0"],
  "coa": ["2.0.3", "2.0.4", "3.0.1", "3.1.3"],
};

function normalizeVersion(spec) {
  return String(spec).replace(/^[~^=vV]+/, "").trim();
}

const offenders = [];
for (const pkgFile of packageJsonFiles) {
  const rel = path.relative(projectRoot, pkgFile).replace(/\\/g, "/");
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  } catch {
    continue;
  }
  const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const [name, spec] of Object.entries(allDeps)) {
    const flaggedVersions = KNOWN_VULNERABLE[name];
    if (!flaggedVersions) continue;
    const version = normalizeVersion(spec);
    if (flaggedVersions.includes(version)) {
      offenders.push(`${rel}: ${name}@${version} has a well-known critical vulnerability`);
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} dependency pin(s) matching this check's known-vulnerable list.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${packageJsonFiles.length} package.json file(s); none matched this check's small known-vulnerable list (a real scanner is still required for full coverage).`,
    files: [],
  });
  process.exit(0);
}
