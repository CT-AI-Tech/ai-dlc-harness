#!/usr/bin/env node
// Plain-node regression test for run-checks.js — no dependencies, no test
// framework (matches run-checks.js's own "zero npm dependencies" design).
// Run from tooling/compliance-checks/: node verify.js
//
// Guards against a real bug found in production use: execFileSync throws on
// ANY non-zero exit from a check script, but every check script here
// deliberately exits non-zero (1 for "fail", 2 for "error") as part of its
// own CI-gate contract — so a check reporting a perfectly legitimate "fail"
// must still come through as "fail" with its real message, not get
// collapsed into a generic "error".
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const harness = path.join(__dirname, "..", "..");
const runnerScript = path.join(__dirname, "run-checks.js");

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function runChecks(projectRoot, guardrails) {
  try {
    const output = execFileSync(
      process.execPath,
      [runnerScript, "--harness", harness, "--project", projectRoot, "--guardrails", guardrails],
      { encoding: "utf8" }
    );
    return JSON.parse(output);
  } catch (err) {
    // run-checks.js itself exits non-zero whenever any check failed/errored
    // (its own documented, intentional CI-gate contract) — its stdout is
    // still the real JSON result, same reasoning this whole fix is about.
    return JSON.parse(err.stdout);
  }
}

function findCheck(report, guardrailId, checkId) {
  const group = report.find((g) => g.id === guardrailId);
  return group && group.checks.find((c) => c.check === checkId);
}

console.log("--- run-checks.js: a check script's legitimate exit(1) \"fail\" must surface as \"fail\", not \"error\" ---");
const failScratch = fs.mkdtempSync(path.join(os.tmpdir(), "run-checks-verify-fail-"));
fs.mkdirSync(path.join(failScratch, "src"), { recursive: true });
fs.writeFileSync(path.join(failScratch, "src", "app.ts"), "console.log(patient.name);\n");

const failReport = runChecks(failScratch, "GR-HIPAA-SEC-001");
const failCheck = findCheck(failReport, "GR-HIPAA-SEC-001", "no-phi-in-logs");
assert(!!failCheck, "no-phi-in-logs must appear in the report");
assert(
  failCheck.result === "fail",
  `a check script's deliberate exit(1) "fail" must report result "fail", got "${failCheck.result}"`
);
assert(
  failCheck.message.includes("PHI-tagged field"),
  `the real, specific fail message must survive, got "${failCheck.message}"`
);
assert(
  !failCheck.message.startsWith("check script failed to run"),
  "a legitimate fail must never be mislabeled as an invocation failure"
);
fs.rmSync(failScratch, { recursive: true, force: true });
console.log("All no-phi-in-logs \"fail\" assertions passed.");

console.log("\n--- run-checks.js: a check script's legitimate exit(1) \"fail\" (missing file) must also surface as \"fail\" ---");
const certFailScratch = fs.mkdtempSync(path.join(os.tmpdir(), "run-checks-verify-cert-"));
const certReport = runChecks(certFailScratch, "GR-EHR-CERT-001");
const certCheck = findCheck(certReport, "GR-EHR-CERT-001", "cert-scope-recorded");
assert(!!certCheck, "cert-scope-recorded must appear in the report");
assert(certCheck.result === "fail", `expected "fail", got "${certCheck.result}"`);
assert(
  certCheck.message.includes("No .specify/memory/constitution.md found"),
  `the real, specific fail message must survive, got "${certCheck.message}"`
);
fs.rmSync(certFailScratch, { recursive: true, force: true });
console.log("All cert-scope-recorded \"fail\" assertions passed.");

console.log("\n--- run-checks.js: a genuinely nonexistent project root must still surface as \"error\" with a specific message ---");
const missingProjectRoot = path.join(os.tmpdir(), "run-checks-verify-does-not-exist-" + Date.now());
const errorReport = runChecks(missingProjectRoot, "GR-HIPAA-SEC-001");
const errorCheck = findCheck(errorReport, "GR-HIPAA-SEC-001", "audit-call-present");
assert(!!errorCheck, "audit-call-present must appear in the report");
assert(errorCheck.result === "error", `expected "error" for a nonexistent project root, got "${errorCheck.result}"`);
assert(
  errorCheck.message.includes("project root not found"),
  `expected the check script's own specific message, got "${errorCheck.message}"`
);
console.log("All nonexistent-project-root \"error\" assertions passed.");

console.log("\nAll run-checks.js assertions passed.");
