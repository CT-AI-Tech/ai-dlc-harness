#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-TLS-001: "Sensitive data must never be sent
 * over plaintext HTTP."
 *
 * A literal-string scan for hardcoded http:// URLs whose host is not a
 * loopback/private address. Misses a URL assembled at runtime from a config
 * value or environment variable — this only catches the hardcoded case.
 *
 * Usage: node tls-scan.js <projectRoot>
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
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".yml", ".yaml", ".env"]);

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

const HTTP_URL = /http:\/\/([A-Za-z0-9.-]+)/g;
const SAFE_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|example\.(com|org)|w3\.org|schema\.org|xmlns)/i;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  HTTP_URL.lastIndex = 0;
  let m;
  while ((m = HTTP_URL.exec(src))) {
    const host = m[1];
    if (SAFE_HOST.test(host)) continue;
    const line = src.slice(0, m.index).split("\n").length;
    offenders.push(`${rel}:${line} (plaintext http:// URL to non-loopback host "${host}")`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} hardcoded http:// URL(s) to a non-loopback host.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no hardcoded plaintext http:// URL to a non-loopback host found.`,
    files: [],
  });
  process.exit(0);
}
