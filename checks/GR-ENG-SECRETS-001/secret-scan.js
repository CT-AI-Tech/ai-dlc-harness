#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-SECRETS-001: "Generated code must never
 * contain hardcoded secrets, keys, or credentials."
 *
 * A regex scan for secret-SHAPED literals, not a real entropy analysis or a
 * match against known-leaked-credential databases. Scope and limits, honestly:
 * it catches the common, direct case (a literal string assigned to a
 * secret-sounding name, or a recognizable key-format constant) and will miss
 * a secret built at runtime from fragments, base64-wrapped, or passed in
 * through an unusual config path. Treat a "pass" here as "no obvious
 * hardcoded secret found," not a formal guarantee the codebase has none.
 *
 * Usage: node secret-scan.js <projectRoot>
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
  "node_modules", "dist", "dist-test", ".git", ".angular", "out", "coverage", "var", ".specify",
]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".env", ".yml", ".yaml"]);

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
    } else if (SOURCE_EXT.has(path.extname(e.name)) || /\.env(\..+)?$/.test(e.name)) {
      files.push(full);
    }
  }
}

const files = [];
walk(projectRoot, files);

// Recognizable key formats — specific enough on their own that no "is this a
// real secret" judgment is needed.
const KNOWN_KEY_FORMATS = [
  { name: "AWS access key ID", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "private key block", re: /-----BEGIN (RSA|EC|OPENSSH|DSA|PGP) PRIVATE KEY-----/ },
  { name: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
];

// Generic "name = literal" assignment, only flagged when the value looks
// genuinely secret-shaped: no spaces, no template interpolation, not a
// placeholder, and long enough that it isn't just an identifier or a short
// constant string.
const ASSIGNMENT = /([A-Za-z0-9_.]*(?:api[_-]?key|apikey|secret|password|passwd|token|client[_-]?secret)[A-Za-z0-9_]*)\s*[:=]\s*["']([^"'\s]{12,})["']/gi;
// Includes common deliberately-invalid test fixture values (a negative-path
// test for "wrong password is rejected" is not a leaked credential) — this
// check still scans test files for genuine accidental leaks, it just doesn't
// treat an intentionally-wrong value as one. Each fixture-style alternative
// requires an explicit "-"/"_" separator before the rest of the value, so a
// real secret that merely starts with those letters ("testamentary-...")
// isn't swept in by accident.
const PLACEHOLDER =
  /^(\$\{.*\}|changeme|change_me|placeholder|example|dummy|fake|xxx+|your[_-].*|<.*>|process\.env.*|os\.environ.*|\.{3,}|null|undefined|none|redacted|replace[_-]?me|wrong[_-].*|invalid[_-].*|incorrect[_-].*|bad[_-].*|test[_-].*|mock[_-].*|sample[_-].*)$/i;

function isPlaceholder(value) {
  return PLACEHOLDER.test(value);
}

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  // A documented example/template file is the one place a secret-shaped
  // string is expected and sanctioned — never the thing this check exists to
  // catch.
  if (/\.(example|sample|template)(\.|$)/i.test(path.basename(file))) continue;

  const src = fs.readFileSync(file, "utf8");

  for (const { name, re } of KNOWN_KEY_FORMATS) {
    if (re.test(src)) {
      const line = src.slice(0, src.search(re)).split("\n").length;
      offenders.push(`${rel}:${line} (${name})`);
    }
  }

  ASSIGNMENT.lastIndex = 0;
  let m;
  while ((m = ASSIGNMENT.exec(src))) {
    const value = m[2];
    if (isPlaceholder(value)) continue;
    const line = src.slice(0, m.index).split("\n").length;
    offenders.push(`${rel}:${line} (${m[1]})`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} secret-shaped literal(s) hardcoded in source.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no hardcoded secret-shaped literal or recognizable key format found.`,
    files: [],
  });
  process.exit(0);
}
