#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-COMMENT-001: "A comment explaining why a
 * shortcut was 'necessary' rationalizes not doing the right thing and gets
 * copied by the next agent as if it were sanctioned."
 *
 * A keyword scan over // and /* *\/ comment bodies, not a semantic read of
 * whether a given shortcut is actually justified — this check cannot tell a
 * genuinely-documented tradeoff from a rationalized one. Scope and limits,
 * honestly: it flags the phrasing this guardrail is about (comments that
 * excuse rather than explain), as a prompt for human review, not a verdict
 * that the surrounding code is wrong. Advisory tier — never blocks on its
 * own.
 *
 * Usage: node workaround-comment-scan.js <projectRoot>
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

const SKIP_DIRS = new Set(["node_modules", "dist", "dist-test", ".git", ".angular", "out", "coverage", "var", ".specify"]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx"]);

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

const COMMENT = /\/\/([^\n]*)|\/\*([\s\S]*?)\*\//g;
// Phrasing that rationalizes a shortcut rather than explaining a real
// constraint — the guardrail's own examples ("necessary"), plus common
// variants of the same move.
const RATIONALIZATION = /\b(necessary evil|hack(?:y)? (?:because|for|to work ?around)|workaround for|temporary fix|quick(?:\s|-)fix|not ideal,? but|bad practice,? but|shouldn't (?:do this|be here),? but|good enough for now|will fix later|todo:? fix (?:this )?properly)\b/i;

const offenders = [];
for (const file of files) {
  const rel = path.relative(projectRoot, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");
  let m;
  COMMENT.lastIndex = 0;
  while ((m = COMMENT.exec(src))) {
    const text = m[1] || m[2] || "";
    if (RATIONALIZATION.test(text)) {
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push(`${rel}:${line} — "${text.trim().slice(0, 80)}"`);
    }
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `Found ${offenders.length} comment(s) that read as rationalizing a shortcut rather than documenting a real constraint — human review needed, this is advisory, not proof the code is wrong.`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `Scanned ${files.length} source file(s); no comment matched known shortcut-rationalization phrasing.`,
    files: [],
  });
  process.exit(0);
}
