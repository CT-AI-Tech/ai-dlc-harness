#!/usr/bin/env node
/**
 * Deterministic check for GR-ENG-TESTHONESTY-001: "A test-passing claim must
 * be backed by an observed test execution, never by code review alone."
 *
 * This does not re-run any tests or judge whether a claim is TRUE — it only
 * checks that every local evidence_ref an agent cited actually resolves to a
 * real, non-trivial file (not a missing path, not an empty placeholder), and
 * additionally — only for a test-results.json entry whose own status is
 * "passed" — that at least one of its cited refs actually looks like real
 * test-framework output. A guardrails-applied.json evidence_ref can
 * legitimately cite a design doc, a data model, or a PR rather than a test
 * log, so that weaker "exists and isn't empty" bar is all that's asked of it.
 * Scope and limits, honestly: a file that exists and contains plausible test
 * output could still have been hand-written rather than genuinely captured —
 * this check cannot tell the difference. It catches the specific, checkable
 * failure mode of "cited evidence that doesn't actually back anything."
 *
 * Usage: node evidence-execution-present.js <projectRoot>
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

function walkFiles(dir, matchName, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, matchName, out);
    else if (matchName.test(e.name)) out.push(full);
  }
}

const guardrailsFiles = [];
const testResultsFiles = [];
walkFiles(path.join(projectRoot, ".specify", "compliance"), /^guardrails-applied\.json$/, guardrailsFiles);
walkFiles(path.join(projectRoot, ".specify", "compliance"), /^test-results\.json$/, testResultsFiles);

function localRefsOf(file, requireTestOutputIf) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return []; // not this check's job to validate the evidence file's own JSON shape
  }
  const out = [];
  for (const entry of Array.isArray(data) ? data : []) {
    const refs = (entry.evidence_refs || []).filter((r) => typeof r === "string" && !/^https?:\/\//i.test(r));
    if (refs.length === 0) continue;
    out.push({ refs, from: path.relative(projectRoot, file).replace(/\\/g, "/"), mustLookLikeTestOutput: requireTestOutputIf(entry) });
  }
  return out;
}

const groups = [
  ...guardrailsFiles.flatMap((f) => localRefsOf(f, () => false)),
  ...testResultsFiles.flatMap((f) => localRefsOf(f, (entry) => entry.status === "passed")),
];

if (groups.length === 0) {
  report({
    result: "pass",
    message: "No local evidence_refs found in any guardrails-applied.json/test-results.json to verify — nothing claimed, nothing to check.",
    files: [],
  });
  process.exit(0);
}

// Deliberately broad — real frameworks' own pass/fail vocabulary varies a lot
// (Jest's "PASS"/✓, Node's test runner's ✔, Karma's "N SUCCESS"/"Executed X
// of Y", Mocha's "passing"), and the point is recognizing genuine tool
// output, not enforcing one framework's exact wording.
const TEST_OUTPUT_WORDS = /\b(pass(?:ed|ing)?|fail(?:ed|ing)?|success(?:ful)?|tests?:?\s*\d+|\d+\s+passing|\d+\s+failing|executed\s+\d+\s+of\s+\d+|total:\s*\d+)\b/i;
const TEST_OUTPUT_SYMBOLS = /[✓✔✗✘]/;
function looksLikeTestOutput(content) {
  return TEST_OUTPUT_WORDS.test(content) || TEST_OUTPUT_SYMBOLS.test(content);
}

const MIN_BYTES = 20;
const offenders = [];
let refsChecked = 0;

for (const group of groups) {
  let anyLooksLikeTestOutput = false;
  let anyExistenceFailure = false;
  for (const ref of group.refs) {
    refsChecked++;
    const resolved = path.resolve(projectRoot, ref);
    if (!fs.existsSync(resolved)) {
      offenders.push(`${ref} (cited in ${group.from}) — file does not exist`);
      anyExistenceFailure = true;
      continue;
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      offenders.push(`${ref} (cited in ${group.from}) — is a directory, not an evidence file`);
      anyExistenceFailure = true;
      continue;
    }
    if (stat.size < MIN_BYTES) {
      offenders.push(`${ref} (cited in ${group.from}) — exists but is empty or near-empty (${stat.size} bytes)`);
      anyExistenceFailure = true;
      continue;
    }
    if (looksLikeTestOutput(fs.readFileSync(resolved, "utf8"))) anyLooksLikeTestOutput = true;
  }
  // Skip the weaker "doesn't look like test output" message when a stronger,
  // more specific reason (missing/empty) already explains the same ref —
  // one root cause, one offender line, not two restating the same fact.
  if (group.mustLookLikeTestOutput && !anyLooksLikeTestOutput && !anyExistenceFailure) {
    offenders.push(`${group.refs.join(", ")} (cited in ${group.from}, status: passed) — none of the cited ref(s) contain a recognizable test-output marker`);
  }
}

if (offenders.length) {
  report({
    result: "fail",
    message: `${offenders.length} evidence citation issue(s) found across ${refsChecked} local evidence_ref(s).`,
    files: offenders,
  });
  process.exit(1);
} else {
  report({
    result: "pass",
    message: `All ${refsChecked} local evidence_ref(s) resolve to real, non-trivial files, and every "passed" test-results.json entry's citation includes recognizable test-output content.`,
    files: [],
  });
  process.exit(0);
}
