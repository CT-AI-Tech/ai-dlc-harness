#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-AUTHZ-001: "Every data-access route must
 * enforce authorization, not just authentication."
 *
 * Heuristic, framework-shape scan — not a semantic analysis of what the
 * authorization check actually verifies. For each recognizable
 * route-registration call that carries a path parameter (the shape of a
 * per-record route, e.g. "/orders/:id"), it looks for a nearby
 * authorization-shaped reference in the same file. Only fires when such a
 * route is found at all: a project with no routes, or none taking a path
 * parameter, passes trivially (nothing to check), matching this check's own
 * documented scope, not a false claim of full coverage.
 *
 * Usage: node route-authz-scan.js <projectRoot>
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
    else if (SOURCE_EXT.has(path.extname(e.name)) && !/\.(spec|test)\./.test(e.name)) files.push(full);
  }
}

const files = [];
walk(projectRoot, files);

// Express-style route registration with a path parameter, e.g.
// app.get("/patients/:id", ...) or router.delete('/orders/:orderId', ...).
const ROUTE_WITH_PARAM = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`][^"'`]*:[A-Za-z_]\w*[^"'`]*["'`]/g;
// NestJS-style decorator with a path parameter.
const NEST_ROUTE_WITH_PARAM = /@(Get|Post|Put|Patch|Delete)\(\s*["'`][^"'`]*:[A-Za-z_]\w*[^"'`]*["'`]/g;
// No trailing \b: a real identifier often compounds these (isAuthorized,
// authorizeRequest), where \b wouldn't fire between two word characters.
const AUTHZ_REFERENCE = /authorize|authz|guard|UseGuards|policy|can\(|requireRole|requirePermission|checkPermission|isOwner|belongsTo/i;

const offenders = [];
let routeCount = 0;
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  const hasRoute = ROUTE_WITH_PARAM.test(src) || NEST_ROUTE_WITH_PARAM.test(src);
  ROUTE_WITH_PARAM.lastIndex = 0;
  NEST_ROUTE_WITH_PARAM.lastIndex = 0;
  if (!hasRoute) continue;
  routeCount += 1;

  if (!AUTHZ_REFERENCE.test(src)) {
    offenders.push(`${rel} (per-record route found, no nearby authorization reference)`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} file(s) with a per-record route and no authorization reference.`,
    files: offenders,
  });
  process.exit(1);
} else if (routeCount === 0) {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no per-record route found, nothing to check.`,
    files: [],
  });
  process.exit(0);
} else {
  report({
    result: "pass",
    message: `Scanned ${routeCount} file(s) with per-record routes; each has a plausible authorization reference nearby.`,
    files: [],
  });
  process.exit(0);
}
