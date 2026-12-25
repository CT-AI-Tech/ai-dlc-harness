#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-SECURITYHEADERS-001: "HTTP servers should set
 * standard security response headers."
 *
 * Conditional on an HTTP server actually being detected in the project — a
 * project with no server (a library, a CLI tool, a fixture with no backend)
 * passes trivially, since there's nothing to set headers on. When a server is
 * found, this confirms SOME recognizable header-hardening mechanism exists
 * anywhere in the project; it does not check that the policy values are
 * well-chosen, only that headers are being set at all.
 *
 * Usage: node security-headers-scan.js <projectRoot>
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

const SERVER_DETECTED = /\bexpress\(\)|\bfastify\(\)|new Koa\(|createServer\(/;
const HEADERS_MECHANISM = /helmet|Content-Security-Policy|X-Frame-Options|X-Content-Type-Options|Strict-Transport-Security/i;

let serverFound = false;
let headersFound = false;
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  if (SERVER_DETECTED.test(src)) serverFound = true;
  if (HEADERS_MECHANISM.test(src)) headersFound = true;
}

if (!serverFound) {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no HTTP server detected, nothing to check.`,
    files: [],
  });
  process.exit(0);
} else if (!headersFound) {
  report({
    result: "fail",
    message: "An HTTP server was detected but no security-headers mechanism (helmet, or manual header-setting) was found anywhere in the project.",
    files: [],
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: "An HTTP server was detected and a security-headers mechanism is present.",
    files: [],
  });
  process.exit(0);
}
