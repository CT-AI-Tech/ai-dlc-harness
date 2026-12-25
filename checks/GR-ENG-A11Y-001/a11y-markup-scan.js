#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-A11Y-001: "User-facing markup must meet
 * baseline accessibility requirements."
 *
 * Conditional on HTML/template markup actually being present — a project
 * with none (a pure backend/API project) passes trivially, nothing to check.
 * A structural scan for missing alt/label associations, not a real
 * screen-reader test, and it says nothing about color contrast, keyboard
 * navigation, or focus order.
 *
 * Usage: node a11y-markup-scan.js <projectRoot>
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
const MARKUP_EXT = new Set([".html", ".htm"]);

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
    else if (MARKUP_EXT.has(path.extname(e.name))) files.push(full);
  }
}

const files = [];
walk(projectRoot, files);

if (files.length === 0) {
  report({ result: "pass", message: "No HTML/template markup found in the project, nothing to check.", files: [] });
  process.exit(0);
}

const IMG_TAG = /<img\b([^>]*)>/gi;
const HAS_ALT = /\balt\s*=/i;
const FORM_FIELD_TAG = /<(input|select|textarea)\b([^>]*)>/gi;
const SELF_LABELED = /\b(id|aria-label|aria-labelledby)\s*=/i;
const HIDDEN_TYPE = /\btype\s*=\s*["']hidden["']/i;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  IMG_TAG.lastIndex = 0;
  let m;
  while ((m = IMG_TAG.exec(src))) {
    if (!HAS_ALT.test(m[1])) {
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push(`${rel}:${line} (<img> with no alt attribute)`);
    }
  }

  FORM_FIELD_TAG.lastIndex = 0;
  while ((m = FORM_FIELD_TAG.exec(src))) {
    if (HIDDEN_TYPE.test(m[2])) continue;
    if (!SELF_LABELED.test(m[2])) {
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push(`${rel}:${line} (<${m[1]}> with no id/aria-label/aria-labelledby for a <label> to reference)`);
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} markup element(s) missing baseline accessibility attributes.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} markup file(s); every <img> has alt text and every form field is labelable.`,
    files: [],
  });
  process.exit(0);
}
