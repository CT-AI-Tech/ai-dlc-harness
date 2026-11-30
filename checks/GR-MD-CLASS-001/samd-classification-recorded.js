#!/usr/bin/env node
/**
 * Deterministic check for GR-MD-CLASS-001: "SaMD risk category must be
 * determined and recorded before feature specs are written."
 *
 * Checks that a classification was RECORDED with an actual IMDRF/FDA class
 * marker, not that the classification is the correct one — that call belongs
 * to regulatory affairs, not this script. As a second, stronger check beyond
 * text-matching: if the constitution cites a specific record file (e.g.
 * "docs/regulatory/samd-classification.md"), this verifies that file actually
 * exists — catching the specific, checkable failure mode of citing a record
 * that was never written.
 *
 * Usage: node samd-classification-recorded.js <projectRoot>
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

const constitutionPath = path.join(projectRoot, ".specify", "memory", "constitution.md");
if (!fs.existsSync(constitutionPath)) {
  report({ result: "fail", message: "No .specify/memory/constitution.md found — no SaMD classification can have been recorded.", files: [] });
  process.exit(1);
}

const text = fs.readFileSync(constitutionPath, "utf8");
const relConstitution = ".specify/memory/constitution.md";

// "SaMD classification" can legitimately be mentioned more than once (a
// principle describing the rule, then the actual recorded classification
// later) — check every occurrence's own window for a class marker rather
// than assuming the first mention found is the real record.
const HEADING_RE = /sa[mM]d classification/gi;
let section = null;
let classMatch = null;
let anyHeadingFound = false;
let m;
while ((m = HEADING_RE.exec(text))) {
  anyHeadingFound = true;
  const window = text.slice(m.index, m.index + 800);
  const match = window.match(/\bclass\s*(I{1,3}|[123])\b/i);
  if (match) {
    section = window;
    classMatch = match;
    break;
  }
}

if (!anyHeadingFound) {
  report({
    result: "fail",
    message: "constitution.md exists but contains no section mentioning a SaMD classification.",
    files: [relConstitution],
  });
  process.exit(1);
}
if (!classMatch) {
  report({
    result: "fail",
    message: "constitution.md mentions a SaMD classification but no recognizable class marker (e.g. 'Class II') was found near any mention of it.",
    files: [relConstitution],
  });
  process.exit(1);
}

const filesToVerify = [relConstitution];
const citedPathMatch = section.match(/`([\w./-]+\.md)`/);
if (citedPathMatch) {
  const citedRel = citedPathMatch[1];
  const citedAbs = path.join(projectRoot, citedRel);
  if (!fs.existsSync(citedAbs)) {
    report({
      result: "fail",
      message: `constitution.md cites a classification record at "${citedRel}" (Class ${classMatch[1]}) but that file does not exist.`,
      files: [relConstitution],
    });
    process.exit(1);
  }
  filesToVerify.push(citedRel);
}

report({
  result: "pass",
  message: `constitution.md records a SaMD classification (Class ${classMatch[1]})${citedPathMatch ? `, backed by an existing record at ${citedPathMatch[1]}` : ""}.`,
  files: filesToVerify,
});
process.exit(0);
