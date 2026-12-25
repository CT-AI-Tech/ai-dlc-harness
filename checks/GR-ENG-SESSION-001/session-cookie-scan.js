#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-SESSION-001: "Session and authentication
 * cookies must be set with secure hardening flags."
 *
 * Conditional on cookie/session-setting code actually being detected — a
 * project with none passes trivially. When found, this requires httpOnly,
 * secure, and sameSite to each appear somewhere in the project; it is a
 * project-wide presence check, not per-call-site verification, so a mix of a
 * hardened and an unhardened cookie call would still pass.
 *
 * Usage: node session-cookie-scan.js <projectRoot>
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

const COOKIE_CODE_DETECTED = /\bres\.cookie\(|express-session|cookie-session/;

let cookieCodeFound = false;
let hasHttpOnly = false;
let hasSecure = false;
let hasSameSite = false;
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  if (COOKIE_CODE_DETECTED.test(src)) cookieCodeFound = true;
  if (/httpOnly\s*:\s*true/.test(src)) hasHttpOnly = true;
  if (/secure\s*:\s*true/.test(src)) hasSecure = true;
  if (/sameSite\s*:\s*["'`]/.test(src)) hasSameSite = true;
}

if (!cookieCodeFound) {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no cookie/session-setting code detected, nothing to check.`,
    files: [],
  });
  process.exit(0);
}

const missing = [];
if (!hasHttpOnly) missing.push("httpOnly");
if (!hasSecure) missing.push("secure");
if (!hasSameSite) missing.push("sameSite");

if (missing.length) {
  report({
    result: "fail",
    message: `Cookie/session-setting code was found but ${missing.join(", ")} flag(s) never appear anywhere in the project.`,
    files: [],
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: "Cookie/session-setting code was found and httpOnly, secure, and sameSite all appear in the project.",
    files: [],
  });
  process.exit(0);
}
