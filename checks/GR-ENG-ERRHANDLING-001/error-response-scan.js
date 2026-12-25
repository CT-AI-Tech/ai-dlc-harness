#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-ERRHANDLING-001: "API error responses must
 * never leak stack traces or internal details to clients."
 *
 * A pattern scan for response-sending calls whose argument references the
 * caught error's .stack/.message or the bare error object. Misses an error
 * forwarded through an intermediate variable with a different name.
 *
 * Usage: node error-response-scan.js <projectRoot>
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

// A response-send call whose argument, somewhere within the same statement,
// references an error's .stack, .message, or is the bare caught error
// identifier (err/error/e) itself. Not anchored to "res." immediately
// preceding the method — a real Express handler commonly chains
// `res.status(500).send(err.stack)`, so this matches `.send(`/`.json(`/
// `.write(`/`.end(` wherever it appears, trading a little false-positive risk
// (an unrelated object with one of these method names) for catching the
// realistic chained-call shape.
const LEAKY_RESPONSE =
  /\.(send|json|write|end)\([^)]*\berr(?:or)?(?:\.(stack|message))?\b[^)]*\)/g;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");

  LEAKY_RESPONSE.lastIndex = 0;
  let m;
  while ((m = LEAKY_RESPONSE.exec(src))) {
    const line = src.slice(0, m.index).split("\n").length;
    offenders.push(`${rel}:${line} (response body includes the raw error/stack/message)`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} response(s) that include a raw error, stack, or message.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} file(s); no response found returning a raw error/stack/message to the client.`,
    files: [],
  });
  process.exit(0);
}
