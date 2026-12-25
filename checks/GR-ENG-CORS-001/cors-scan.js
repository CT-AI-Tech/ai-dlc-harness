#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-CORS-001: "CORS must never combine a
 * wildcard origin with credentialed requests."
 *
 * A pattern scan for a wildcard/reflected-origin CORS config appearing in the
 * same file as a credentials:true setting. Misses a configuration assembled
 * across multiple files/modules, or built dynamically from a variable whose
 * value isn't visible statically.
 *
 * Usage: node cors-scan.js <projectRoot>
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

const WILDCARD_ORIGIN = /origin\s*:\s*(["']\*["']|true)|Access-Control-Allow-Origin["'`\s:,]*\*/;
const CREDENTIALS_TRUE = /credentials\s*:\s*true|Access-Control-Allow-Credentials["'`\s:,]*true/i;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  if (WILDCARD_ORIGIN.test(src) && CREDENTIALS_TRUE.test(src)) {
    const line = src.slice(0, src.search(WILDCARD_ORIGIN)).split("\n").length;
    offenders.push(`${rel}:${line} (wildcard/reflected CORS origin combined with credentials:true)`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} file(s) combining a wildcard CORS origin with credentials:true.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no wildcard-origin + credentials:true combination found.`,
    files: [],
  });
  process.exit(0);
}
