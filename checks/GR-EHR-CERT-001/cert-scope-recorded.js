#!/usr/bin/env node
/**
 * Deterministic check for GR-EHR-CERT-001: "Certification scope (platform vs.
 * interoperability shape) must be determined and recorded before feature
 * specs are written."
 *
 * This checks that a determination was RECORDED with the required fields —
 * it cannot and does not check that the determination itself is correct.
 * The guardrail's own constitution text is explicit that this is a human
 * call agents must not make; this check only verifies the human call left a
 * real paper trail, not that the paper trail says the right thing.
 *
 * Usage: node cert-scope-recorded.js <projectRoot>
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
  report({ result: "fail", message: "No .specify/memory/constitution.md found — no certification-scope determination can have been recorded.", files: [] });
  process.exit(1);
}

const text = fs.readFileSync(constitutionPath, "utf8");
const relConstitution = ".specify/memory/constitution.md";

// "certification-scope" can legitimately appear several times (a principle
// describing the RULE, then the actual recorded determination later) — check
// every occurrence's own window rather than assuming the first one found is
// the real record, so an earlier passing mention of the phrase can't stand
// in for the record itself.
const requiredFields = [
  { label: "a recorded determination", re: /determination\s*:/i },
  { label: "a stated basis/rationale", re: /basis\s*:/i },
  { label: "who made the call or an assurance level", re: /(made by|assurance|self-assessed|reviewer[- ]confirmed)/i },
];

const HEADING_RE = /certification[- ]scope/gi;
let bestMissing = requiredFields.map((f) => f.label);
let anyHeadingFound = false;
let m;
while ((m = HEADING_RE.exec(text))) {
  anyHeadingFound = true;
  const window = text.slice(m.index, m.index + 1200);
  const missing = requiredFields.filter((f) => !f.re.test(window)).map((f) => f.label);
  if (missing.length === 0) {
    bestMissing = [];
    break;
  }
  if (missing.length < bestMissing.length) bestMissing = missing;
}

if (!anyHeadingFound) {
  report({
    result: "fail",
    message: "constitution.md exists but contains no section mentioning a certification-scope determination.",
    files: [relConstitution],
  });
  process.exit(1);
}

if (bestMissing.length) {
  report({
    result: "fail",
    message: `A certification-scope section exists but is missing: ${bestMissing.join("; ")}.`,
    files: [relConstitution],
  });
  process.exit(1);
}

report({
  result: "pass",
  message: "constitution.md records a certification-scope determination with a stated determination, basis, and ownership/assurance field.",
  files: [relConstitution],
});
process.exit(0);
