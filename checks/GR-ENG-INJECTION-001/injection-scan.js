#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-INJECTION-001: "Database and shell commands
 * must never be built by concatenating untrusted input."
 *
 * A pattern scan for the textually recognizable unsafe shapes — SQL-keyword
 * strings built with `+`/template interpolation, and `exec`/`execSync` calls
 * given an interpolated string instead of an args array. Not a data-flow
 * analysis: it will miss injection assembled across multiple variables or
 * routed through a helper function. Treat a "pass" as "no obviously unsafe
 * query/command construction found," not a guarantee.
 *
 * Usage: node injection-scan.js <projectRoot>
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
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".py"]);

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

// A SQL keyword immediately followed by string concatenation or template
// interpolation that clearly carries a variable, not a fixed literal.
const SQL_CONCAT = /\b(SELECT|INSERT|UPDATE|DELETE)\b[^;"'`]{0,200}["'`]\s*\+\s*[A-Za-z_$]/i;
const SQL_TEMPLATE = /`[^`]*\b(SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}[^`]*`/i;
// child_process.exec()/execSync() (NOT execFile/execFileSync, which take an
// args array and are the safe form) given a template-interpolated or
// concatenated string.
const SHELL_EXEC_UNSAFE = /\bexecSync?\(\s*(`[^`]*\$\{|[^,)]*\+\s*[A-Za-z_$])/;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  if (SQL_CONCAT.test(src)) {
    const line = src.slice(0, src.search(SQL_CONCAT)).split("\n").length;
    offenders.push(`${rel}:${line} (SQL built with string concatenation)`);
  }
  if (SQL_TEMPLATE.test(src)) {
    const line = src.slice(0, src.search(SQL_TEMPLATE)).split("\n").length;
    offenders.push(`${rel}:${line} (SQL built with template interpolation)`);
  }
  if (SHELL_EXEC_UNSAFE.test(src)) {
    const line = src.slice(0, src.search(SHELL_EXEC_UNSAFE)).split("\n").length;
    offenders.push(`${rel}:${line} (exec()/execSync() given an interpolated string instead of execFile with an args array)`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} unsafe query/command construction site(s).`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no unparameterized SQL query or unsafe shell exec() call found.`,
    files: [],
  });
  process.exit(0);
}
