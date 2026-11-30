#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-ARCHBOUNDARY-001: "A boundary that exists
 * only as a naming convention gets crossed the moment it's inconvenient —
 * enforce it with a dependency-graph or import-boundary rule."
 *
 * Scans relative import specifiers for edges that cross a declared boundary.
 * Default boundary pair, when a project declares none of its own: top-level
 * `frontend/` and `backend/` directories must never import from each other's
 * internals directly. A project can declare its own pairs in a root-level
 * `.ai-dlc-boundaries.json`:
 *   { "boundaries": [{ "from": "frontend", "mustNotImport": "backend" }, ...] }
 * (each pair is checked in both directions automatically). Scope and limits,
 * honestly: this is the same heuristic, regex-based import extraction as
 * tooling/code-context-builder — no type-checking, no resolution of path
 * aliases/tsconfig "paths" remapping, so an aliased import that evades the
 * literal "../backend/..." shape can slip past it.
 *
 * Usage: node boundary-violation-scan.js <projectRoot>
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

let boundaries = [{ from: "frontend", mustNotImport: "backend" }];
const configPath = path.join(projectRoot, ".ai-dlc-boundaries.json");
if (fs.existsSync(configPath)) {
  try {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    if (Array.isArray(config.boundaries) && config.boundaries.length > 0) {
      boundaries = config.boundaries;
    }
  } catch (err) {
    report({ result: "error", message: `.ai-dlc-boundaries.json exists but is not valid JSON: ${err.message}`, files: [] });
    process.exit(2);
  }
}

// Only check pairs where both named directories actually exist in this
// project — a medical-devices embedded project with no "frontend" dir at all
// shouldn't fail (or even run) this check, it just has nothing to check.
const activeBoundaries = boundaries.filter(
  (b) => fs.existsSync(path.join(projectRoot, b.from)) && fs.existsSync(path.join(projectRoot, b.mustNotImport))
);

if (activeBoundaries.length === 0) {
  report({
    result: "pass",
    message: `No configured boundary pair has both sides present in this project (checked: ${boundaries.map((b) => `${b.from}/${b.mustNotImport}`).join(", ")}) — nothing to check.`,
    files: [],
  });
  process.exit(0);
}

const SKIP_DIRS = new Set(["node_modules", "dist", "dist-test", ".git", ".angular", "out", "coverage", "var", ".specify"]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx"]);
const IMPORT_RE = /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const REQUIRE_RE = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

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
    // Same exclusion as the HIPAA checks, same reason: a test file commonly
    // embeds code-shaped string fixtures (e.g. to unit-test a boundary
    // checker itself) that read as a real cross-boundary import to a naive
    // text scan but aren't actual source dependencies.
    else if (SOURCE_EXT.has(path.extname(e.name)) && !/\.(spec|test)\./.test(e.name)) files.push(full);
  }
}

const files = [];
walk(projectRoot, files);

function topLevelDirOf(relPath) {
  return relPath.split("/")[0];
}

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const fileTop = topLevelDirOf(rel);

  const relevant = activeBoundaries.filter((b) => b.from === fileTop || b.mustNotImport === fileTop);
  if (relevant.length === 0) continue;

  const src = fs.readFileSync(file, "utf8");
  const specifiers = new Set();
  for (const re of [IMPORT_RE, REQUIRE_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) specifiers.add(m[1]);
  }

  for (const spec of specifiers) {
    if (!spec.startsWith(".")) continue; // bare/package import — not a boundary crossing
    const resolvedDir = path.resolve(path.dirname(file), spec);
    const resolvedRel = path.relative(projectRoot, resolvedDir).replace(/\\/g, "/");
    const targetTop = topLevelDirOf(resolvedRel);
    if (targetTop === fileTop) continue; // same side, not a crossing

    for (const b of relevant) {
      const crossesForward = fileTop === b.from && targetTop === b.mustNotImport;
      const crossesBackward = fileTop === b.mustNotImport && targetTop === b.from;
      if (crossesForward || crossesBackward) {
        offenders.push(`${rel} imports "${spec}" (crosses ${b.from}/${b.mustNotImport} boundary)`);
      }
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} import(s) crossing a declared architecture boundary.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} source file(s) against ${activeBoundaries.length} active boundary pair(s); no crossing import found.`,
    files: [],
  });
  process.exit(0);
}
