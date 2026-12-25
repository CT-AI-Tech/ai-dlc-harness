#!/usr/bin/env node
// Plain-node regression test for the agent-hooks adapters — no dependencies,
// no test framework (matches run-checks.js's and compliance-checks/verify.js's
// own "zero npm dependencies" convention). Run from tooling/agent-hooks/:
//   node verify.js
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const { parseYaml } = require("./lib/mini-yaml");
const { filterGuardrailsAnyPhase, filterAutomatedCheckGuardrails, matchTagsInText } = require("./lib/guardrail-context");

const HARNESS_ROOT = path.join(__dirname, "..", "..");
const HARNESS_ROOT_SLASH = HARNESS_ROOT.split(path.sep).join("/");

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function makeScratchProject(vertical) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-hooks-verify-"));
  const configDir = path.join(dir, ".specify", "extensions", "ai-dlc-compliance");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, "compliance-config.yml"),
    `harness_path: "${HARNESS_ROOT_SLASH}"\nvertical: "${vertical}"\nevidence_dir: ".specify/compliance"\n`
  );
  return dir;
}

function runHook(scriptRelPath, payload) {
  const scriptPath = path.join(__dirname, scriptRelPath);
  try {
    const stdout = execFileSync(process.execPath, [scriptPath], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      timeout: 30000,
    });
    return stdout;
  } catch (err) {
    // The hook scripts always exit 0 by design — a non-zero exit here means
    // something genuinely crashed before the top-level try/catch, which the
    // caller should see as a real test failure, not a result to parse.
    throw new Error(`hook script exited non-zero: ${err.message}\nstderr: ${err.stderr}`);
  }
}

function loopEvidencePath(projectRoot) {
  return path.join(projectRoot, ".specify", "compliance", "_harness-loop", "harness-loop-metrics.json");
}

function readLoopEvidence(projectRoot) {
  return JSON.parse(fs.readFileSync(loopEvidencePath(projectRoot), "utf8"));
}

// ---------------------------------------------------------------------------
console.log("--- mini-yaml.js: parses the REAL registry/guardrail-index.yaml ---");
const index = parseYaml(fs.readFileSync(path.join(HARNESS_ROOT, "registry", "guardrail-index.yaml"), "utf8")).guardrails;
assert(Array.isArray(index) && index.length >= 15, `expected at least 15 guardrails, got ${index && index.length}`);
const hipaa = index.find((g) => g.id === "GR-HIPAA-SEC-001");
assert(!!hipaa, "GR-HIPAA-SEC-001 must be present");
assert(
  Array.isArray(hipaa.automated_checks) && hipaa.automated_checks.includes("no-phi-in-logs") && hipaa.automated_checks.includes("audit-call-present"),
  `GR-HIPAA-SEC-001.automated_checks must round-trip, got ${JSON.stringify(hipaa.automated_checks)}`
);
assert(Array.isArray(hipaa.applicability_tags) && hipaa.applicability_tags.includes("phi"), "applicability_tags must include 'phi'");
console.log("mini-yaml.js assertions passed.");

console.log("\n--- guardrail-context.js: filters against the real index ---");
const mdCandidates = filterGuardrailsAnyPhase(index, "medical-devices");
assert(mdCandidates.some((g) => g.id === "GR-MD-CLASS-001"), "medical-devices vertical must include its own guardrails");
assert(mdCandidates.some((g) => g.id === "GR-HIPAA-SEC-001"), "every vertical must also pull in cross-cutting guardrails");
const mdChecks = filterAutomatedCheckGuardrails(index, "medical-devices");
assert(mdChecks.every((g) => Array.isArray(g.automated_checks) && g.automated_checks.length > 0), "every result must have a real automated_checks list");
const tagMatched = matchTagsInText(mdCandidates, "We need to store PHI for this patient-facing feature.");
assert(tagMatched.some((g) => g.id === "GR-HIPAA-SEC-001"), "a PHI-mentioning prompt must tag-match GR-HIPAA-SEC-001");
const noTagMatch = matchTagsInText(mdCandidates, "unrelated text matching nothing at all xyzzy");
assert(noTagMatch.length === mdCandidates.length, "no tag match must fall back to the full candidate set, never an empty list");
console.log("guardrail-context.js assertions passed.");

// ---------------------------------------------------------------------------
console.log("\n--- user-prompt-submit.js: injects a matched guardrail's summary, end to end ---");
const upsProject = makeScratchProject("medical-devices");
const upsOut = runHook("claude-code/user-prompt-submit.js", {
  cwd: upsProject,
  prompt: "Add a debug log that prints the patient's PHI for troubleshooting.",
  session_id: "verify-ups-1",
});
assert(upsOut.trim().length > 0, "a matched prompt must produce stdout");
const upsParsed = JSON.parse(upsOut);
assert(upsParsed.hookSpecificOutput && upsParsed.hookSpecificOutput.hookEventName === "UserPromptSubmit", "must nest under hookSpecificOutput with the right event name");
assert(upsParsed.hookSpecificOutput.additionalContext.includes("GR-HIPAA-SEC-001"), "injected context must name the matched guardrail");
const upsEvidence = readLoopEvidence(upsProject);
assert(upsEvidence.length === 1 && upsEvidence[0].kind === "context-injection", "one context-injection event must be logged");
assert(upsEvidence[0].injected_guardrail_ids.includes("GR-HIPAA-SEC-001"), "logged event must record the injected guardrail id");
assert(typeof upsEvidence[0].additional_context === "string" && upsEvidence[0].additional_context.includes("GR-HIPAA-SEC-001"), "logged event must also carry the actual injected text, for the Journey view");
fs.rmSync(upsProject, { recursive: true, force: true });
console.log("user-prompt-submit.js assertions passed.");

// ---------------------------------------------------------------------------
console.log("\n--- user-prompt-submit.js: per-session dedup never re-injects an id already shown ---");
const dedupProject = makeScratchProject("medical-devices");
const dedupPrompt = { cwd: dedupProject, prompt: "Add a debug log that prints the patient's PHI for troubleshooting.", session_id: "verify-dedup-1" };

const injectedAcrossTurns = [];
let turns = 0;
let lastOut;
let lastEvidenceLen = 0;
// Keep re-submitting the SAME prompt in the SAME session until a turn
// injects nothing new (everything that matches has already been shown) —
// robust to however many guardrails the real index currently matches,
// rather than hard-coding a count.
while (turns < 10) {
  turns += 1;
  lastOut = runHook("claude-code/user-prompt-submit.js", dedupPrompt);
  const evidence = readLoopEvidence(dedupProject);
  const event = evidence[evidence.length - 1];
  assert(evidence.length === lastEvidenceLen + 1, "every turn must log exactly one new context-injection event, even when nothing new is injected");
  lastEvidenceLen = evidence.length;
  const newIds = event.injected_guardrail_ids || [];
  assert(newIds.every((id) => !injectedAcrossTurns.includes(id)), `turn ${turns} re-injected an id already shown this session: ${JSON.stringify(newIds)} vs. already-shown ${JSON.stringify(injectedAcrossTurns)}`);
  if (newIds.length === 0) {
    assert(lastOut === "", `a turn with nothing new to inject must produce no stdout (zero marginal tokens), got "${lastOut}"`);
    assert(event.additional_context === null, "a turn with nothing new to inject must log additional_context: null");
    assert(injectedAcrossTurns.length > 0 && event.skipped_duplicate_ids.length === injectedAcrossTurns.length, "a turn with nothing new must report every previously-shown id as a skipped duplicate");
    break;
  }
  injectedAcrossTurns.push(...newIds);
}
assert(turns < 10, "dedup never converged to 'nothing new' within 10 turns on the same unchanging prompt — looks like repeat injection, not dedup");

// A different session_id must NOT inherit the first session's dedup state —
// per-session, never global/project-wide.
const freshSessionOut = runHook("claude-code/user-prompt-submit.js", { ...dedupPrompt, session_id: "verify-dedup-2-fresh" });
assert(freshSessionOut.trim().length > 0, "a brand-new session_id must still get the full injection — dedup state must not leak across sessions");
const freshSessionParsed = JSON.parse(freshSessionOut);
assert(freshSessionParsed.hookSpecificOutput.additionalContext.includes("GR-HIPAA-SEC-001"), "a fresh session must see the same guardrail the first session saw initially");

fs.rmSync(dedupProject, { recursive: true, force: true });
console.log(`user-prompt-submit.js dedup assertions passed (converged after ${turns} turns, ${injectedAcrossTurns.length} unique guardrail id(s) shown).`);

console.log("\n--- user-prompt-submit.js: an unrelated prompt on a project with no harness config is a true no-op ---");
const noConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-hooks-verify-noconfig-"));
const noConfigOut = runHook("claude-code/user-prompt-submit.js", { cwd: noConfigDir, prompt: "store PHI", session_id: "x" });
assert(noConfigOut === "", `a project with no compliance-config.yml must produce no output, got "${noConfigOut}"`);
console.log("no-config no-op assertion passed.");

// ---------------------------------------------------------------------------
console.log("\n--- phi-scan.js: credentials/card-shaped literals block, SSN-shaped/PHI-field literals only flag ---");
const { scan: phiScanTest, redactValue: phiRedactTest } = require("./lib/phi-scan");
const credScan = phiScanTest({ content: 'apiKey: "sk_live_abcdef1234567890"' });
assert(credScan.hasBlocking, "a quoted secret-shaped assignment must be a blocking finding");
const ssnScan = phiScanTest({ note: "patient ssn is 123-45-6789" });
assert(!ssnScan.hasBlocking && ssnScan.hasFlagged, "an SSN-shaped literal must flag, not block (synthetic EHR fixtures legitimately contain these)");
const keyFieldScan = phiScanTest({ patient: { ssn: "123-45-6789", dob: "1980-01-01" } });
assert(keyFieldScan.hasFlagged && !keyFieldScan.hasBlocking, "a PHI-named field (ssn/dob) must flag, not block");
const cleanScan = phiScanTest({ command: "npm install react" });
assert(!cleanScan.hasBlocking && !cleanScan.hasFlagged, "ordinary content must produce no findings at all");
const placeholderScan = phiScanTest({ apiKey: "test-placeholder-value-123456" });
assert(!placeholderScan.hasBlocking, "a recognizable placeholder/test value must never be treated as a real credential");
const redacted = phiRedactTest({ ssn: "123-45-6789", ok: "fine" });
assert(redacted.ssn === "[REDACTED:ssn]" && redacted.ok === "fine", "redactValue must mask only the sensitive field, leaving clean fields untouched");
console.log("phi-scan.js assertions passed.");

// ---------------------------------------------------------------------------
console.log("\n--- user-prompt-submit.js: a prompt containing a hardcoded credential is blocked outright ---");
const credPromptProject = makeScratchProject("ehr");
const credPromptOut = runHook("claude-code/user-prompt-submit.js", {
  cwd: credPromptProject,
  prompt: 'wire this up with apiKey: "sk_live_abcdef1234567890" please',
  session_id: "verify-cred-prompt",
});
const credPromptParsed = JSON.parse(credPromptOut);
assert(credPromptParsed.decision === "block", "a credential-bearing prompt must be blocked, not injected with context");
assert(/apiKey/.test(credPromptParsed.reason), "the block reason must name what was found");
const credPromptEvidence = readLoopEvidence(credPromptProject);
assert(credPromptEvidence.length === 1 && credPromptEvidence[0].kind === "pii-scan" && credPromptEvidence[0].decision === "block", "exactly one blocking pii-scan event must be logged");
fs.rmSync(credPromptProject, { recursive: true, force: true });
console.log("credential-in-prompt block assertions passed.");

console.log("\n--- user-prompt-submit.js: an SSN-shaped prompt is flagged (never blocked), even when it matches no guardrail tag ---");
const ssnPromptProject = makeScratchProject("ehr");
const ssnPromptOut = runHook("claude-code/user-prompt-submit.js", {
  cwd: ssnPromptProject,
  prompt: "patient ssn is 123-45-6789, need PHI handling for this patient record",
  session_id: "verify-ssn-prompt",
});
assert(ssnPromptOut === "" || JSON.parse(ssnPromptOut).decision !== "block", "an SSN-shaped prompt must never be blocked");
const ssnPromptEvidence = readLoopEvidence(ssnPromptProject);
assert(ssnPromptEvidence.length >= 1, "an SSN-shaped flag must reach the evidence log even if no guardrail tag matched this turn");
assert(ssnPromptEvidence.every((e) => e.decision !== "block"), "no logged event for this prompt may be a block decision");
// Two possible shapes depending on whether a guardrail tag also matched this
// turn: a standalone kind:"pii-scan" event (no tag match), or the SSN flag
// carried on the normal kind:"context-injection" event's own pii_flags field
// (tag match found) — either is correct, the flag must just not be dropped.
const ssnFlagsFound = ssnPromptEvidence.flatMap((e) => (e.kind === "pii-scan" ? e.findings || [] : e.pii_flags || []));
assert(ssnFlagsFound.some((f) => f.type === "ssn-shaped"), "the SSN-shaped match must surface somewhere in this turn's logged event(s)");
fs.rmSync(ssnPromptProject, { recursive: true, force: true });
console.log("ssn-shaped-prompt flag assertions passed.");

// ---------------------------------------------------------------------------
console.log("\n--- pre-tool-use.js: a clean tool call is allowed silently; a credential-bearing one is denied ---");
const preToolProject = makeScratchProject("ehr");
const cleanPreOut = runHook("claude-code/pre-tool-use.js", {
  cwd: preToolProject,
  session_id: "verify-pre-1",
  tool_name: "Write",
  tool_input: { file_path: "a.ts", content: "console.log(1);" },
});
assert(cleanPreOut === "", "a clean tool call must produce no stdout (allow silently)");
assert(!fs.existsSync(loopEvidencePath(preToolProject)), "a clean PreToolUse call must not be logged here — handlePostToolUse logs the completed call instead");

const credPreOut = runHook("claude-code/pre-tool-use.js", {
  cwd: preToolProject,
  session_id: "verify-pre-1",
  tool_name: "Write",
  tool_input: { file_path: "b.ts", content: 'const apiKey = "sk_live_abcdef1234567890";' },
});
const credPreParsed = JSON.parse(credPreOut);
assert(credPreParsed.hookSpecificOutput && credPreParsed.hookSpecificOutput.permissionDecision === "deny", "a credential-bearing tool call must be denied");
assert(/apiKey/.test(credPreParsed.hookSpecificOutput.permissionDecisionReason), "the deny reason must name what was found");
const preToolEvidence = readLoopEvidence(preToolProject);
assert(preToolEvidence.length === 1 && preToolEvidence[0].kind === "tool-call" && preToolEvidence[0].decision === "deny", "exactly one denied tool-call event must be logged");
assert(preToolEvidence[0].tool_input.content.includes("[REDACTED:"), "the logged tool_input must be redacted, never the raw credential value");
fs.rmSync(preToolProject, { recursive: true, force: true });
console.log("pre-tool-use.js assertions passed.");

// ---------------------------------------------------------------------------
console.log("\n--- post-tool-use.js: logs the completed call with full (redacted) params; blocks when the RESULT carries a credential/card-shaped literal ---");
const postToolProject = makeScratchProject("ehr");
const cleanPostOut = runHook("claude-code/post-tool-use.js", {
  cwd: postToolProject,
  session_id: "verify-post-1",
  tool_name: "Read",
  tool_input: { file_path: "a.ts" },
  tool_response: "console.log(1);",
});
assert(cleanPostOut === "", "a clean tool result must produce no stdout (allow)");
let postEvidence = readLoopEvidence(postToolProject);
assert(postEvidence.length === 1 && postEvidence[0].kind === "tool-call" && postEvidence[0].decision === "allow", "the completed call must be logged as kind tool-call, decision allow");
assert(postEvidence[0].tool_input.file_path === "a.ts" && postEvidence[0].tool_response === "console.log(1);", "a clean call's full params/result must be logged verbatim (no PHI found to redact)");

const cardPostOut = runHook("claude-code/post-tool-use.js", {
  cwd: postToolProject,
  session_id: "verify-post-1",
  tool_name: "Read",
  tool_input: { file_path: "card.txt" },
  tool_response: "card on file: 4111111111111111",
});
const cardPostParsed = JSON.parse(cardPostOut);
assert(cardPostParsed.decision === "block", "a tool result carrying a card-shaped literal must block the turn");
postEvidence = readLoopEvidence(postToolProject);
assert(postEvidence.length === 2 && postEvidence[1].decision === "block", "the blocked call must still be logged (with the redacted result), not silently dropped");
assert(postEvidence[1].tool_response.includes("[REDACTED:card-shaped]"), "the logged result must be redacted, never the raw card-shaped literal");
fs.rmSync(postToolProject, { recursive: true, force: true });
console.log("post-tool-use.js assertions passed.");

console.log("\n--- pre-tool-use.js / post-tool-use.js: a project with no harness config is a true no-op ---");
const noConfigDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "agent-hooks-verify-noconfig2-"));
const noConfigPreOut = runHook("claude-code/pre-tool-use.js", { cwd: noConfigDir2, session_id: "x", tool_name: "Write", tool_input: { content: 'apiKey: "sk_live_abcdef1234567890"' } });
assert(noConfigPreOut === "", `a project with no compliance-config.yml must produce no output from pre-tool-use.js, got "${noConfigPreOut}"`);
const noConfigPostOut = runHook("claude-code/post-tool-use.js", { cwd: noConfigDir2, session_id: "x", tool_name: "Read", tool_response: "card on file: 4111111111111111" });
assert(noConfigPostOut === "", `a project with no compliance-config.yml must produce no output from post-tool-use.js, got "${noConfigPostOut}"`);
fs.rmSync(noConfigDir2, { recursive: true, force: true });
console.log("pre/post-tool-use.js no-config no-op assertions passed.");
fs.rmSync(noConfigDir, { recursive: true, force: true });

// ---------------------------------------------------------------------------
console.log("\n--- stop.js: blocks on a real binding-guardrail failure, cites the real check message ---");
// Deliberately NOT "medical-devices"/"ehr": those verticals' own
// constitution-phase guardrails (GR-MD-CLASS-001/GR-EHR-CERT-001) fail by
// absence of a constitution.md this fixture never writes, which would add a
// second, unrelated binding failure and defeat the "fixing the PHI line
// alone must allow the stop" assertion below. A vertical matching no real
// entry still pulls in every cross-cutting guardrail (including the HIPAA
// one under test) via the "|| g.vertical === 'cross-cutting'" filter rule.
const stopProject = makeScratchProject("test-vertical-isolated");
fs.mkdirSync(path.join(stopProject, "src"), { recursive: true });
fs.writeFileSync(path.join(stopProject, "src", "app.ts"), "console.log(patient.name);\n");

const block1 = JSON.parse(runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" }));
assert(block1.decision === "block", `expected a block decision, got ${JSON.stringify(block1)}`);
assert(block1.reason.includes("no-phi-in-logs"), "reason must cite the failing check by id");
assert(block1.reason.includes("GR-HIPAA-SEC-001"), "reason must cite the failing guardrail by id");

const block2 = JSON.parse(runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" }));
assert(block2.decision === "block", "a second consecutive failure (attempt 2) must still block");
const block3 = JSON.parse(runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" }));
assert(block3.decision === "block", "a third consecutive failure (attempt 3, at the cap) must still block");

const capped = runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" });
const cappedParsed = JSON.parse(capped);
assert(cappedParsed.decision === undefined, "past the retry cap, the hook must stop blocking (omit 'decision') so Claude is allowed to stop");
assert(typeof cappedParsed.systemMessage === "string" && cappedParsed.systemMessage.length > 0, "past the cap, a systemMessage must explain why it gave up");

const stopEvidence = readLoopEvidence(stopProject);
assert(stopEvidence.filter((e) => e.decision === "block").length === 3, "exactly 3 block events must be logged");
assert(stopEvidence.filter((e) => e.decision === "allow-after-cap").length === 1, "exactly 1 allow-after-cap event must be logged");
assert(stopEvidence.filter((e) => e.decision === "block" || e.decision === "allow-after-cap").every((e) => e.max_retries === 3), "every block/allow-after-cap event must record the actual cap it's being checked against, for the Journey view to show (not a hard-coded '3' in the UI)");
console.log("stop.js block + retry-cap assertions passed.");

console.log("\n--- stop.js: allows stopping once the violation is fixed, and resets the retry counter ---");
fs.writeFileSync(path.join(stopProject, "src", "app.ts"), "console.log('no patient data here');\n");
const allowOut = runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" });
assert(allowOut === "", `a clean project must produce no output (allow), got "${allowOut}"`);

// Reintroduce the violation on the SAME session — if the counter really
// reset on the clean pass above, this must be "attempt 1" again (a fresh
// block), not a resumed count that would hit the cap immediately.
fs.writeFileSync(path.join(stopProject, "src", "app.ts"), "console.log(patient.name);\n");
const afterReset = JSON.parse(runHook("claude-code/stop.js", { cwd: stopProject, session_id: "verify-stop-1" }));
assert(afterReset.decision === "block", "after a clean pass reset the counter, a new failure must block again (not be silently past the cap)");
fs.rmSync(stopProject, { recursive: true, force: true });
console.log("stop.js allow + counter-reset assertions passed.");

// ---------------------------------------------------------------------------
// Devin adapters: same ../lib/hook-core.js logic as the Claude Code ones,
// just reached via devin/user-prompt-submit.js and devin/stop.js, with the
// project root passed via DEVIN_PROJECT_DIR (Devin's own documented
// mechanism) instead of stdin's "cwd" field — a deliberate wiring
// difference, not a behavior difference, so these assertions mirror the
// Claude Code ones above almost exactly.
console.log("\n--- devin/user-prompt-submit.js: injects a matched guardrail's summary, end to end ---");
function runDevinHook(scriptRelPath, payload, projectDir) {
  const scriptPath = path.join(__dirname, scriptRelPath);
  try {
    return execFileSync(process.execPath, [scriptPath], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, DEVIN_PROJECT_DIR: projectDir },
    });
  } catch (err) {
    throw new Error(`hook script exited non-zero: ${err.message}\nstderr: ${err.stderr}`);
  }
}

const devinUpsProject = makeScratchProject("medical-devices");
const devinUpsOut = runDevinHook(
  "devin/user-prompt-submit.js",
  { prompt: "Add a debug log that prints the patient's PHI for troubleshooting.", session_id: "verify-devin-ups-1" },
  devinUpsProject
);
assert(devinUpsOut.trim().length > 0, "a matched prompt must produce stdout");
const devinUpsParsed = JSON.parse(devinUpsOut);
assert(devinUpsParsed.hookSpecificOutput && devinUpsParsed.hookSpecificOutput.hookEventName === "UserPromptSubmit", "must nest under hookSpecificOutput with the right event name");
assert(devinUpsParsed.hookSpecificOutput.additionalContext.includes("GR-HIPAA-SEC-001"), "injected context must name the matched guardrail");
const devinUpsEvidence = readLoopEvidence(devinUpsProject);
assert(devinUpsEvidence.length === 1 && devinUpsEvidence[0].kind === "context-injection", "one context-injection event must be logged");
assert(devinUpsEvidence[0].tool === "devin", "the evidence event must be labeled with the devin tool, not claude-code");
assert(devinUpsEvidence[0].injected_guardrail_ids.includes("GR-HIPAA-SEC-001"), "logged event must record the injected guardrail id");
fs.rmSync(devinUpsProject, { recursive: true, force: true });
console.log("devin/user-prompt-submit.js assertions passed.");

console.log("\n--- devin/user-prompt-submit.js: per-session dedup, same as the claude-code adapter ---");
const devinDedupProject = makeScratchProject("medical-devices");
const devinDedupPrompt = { prompt: "Add a debug log that prints the patient's PHI for troubleshooting.", session_id: "verify-devin-dedup-1" };
let devinTurns = 0;
let devinInjectedAcrossTurns = [];
let devinLastEvidenceLen = 0;
while (devinTurns < 10) {
  devinTurns += 1;
  const out = runDevinHook("devin/user-prompt-submit.js", devinDedupPrompt, devinDedupProject);
  const evidence = readLoopEvidence(devinDedupProject);
  const event = evidence[evidence.length - 1];
  assert(evidence.length === devinLastEvidenceLen + 1, "every turn must log exactly one new context-injection event");
  devinLastEvidenceLen = evidence.length;
  const newIds = event.injected_guardrail_ids || [];
  assert(newIds.every((id) => !devinInjectedAcrossTurns.includes(id)), `turn ${devinTurns} re-injected an id already shown this session`);
  if (newIds.length === 0) {
    assert(out === "", "a turn with nothing new to inject must produce no stdout");
    break;
  }
  devinInjectedAcrossTurns.push(...newIds);
}
assert(devinTurns < 10, "devin dedup never converged within 10 turns");
fs.rmSync(devinDedupProject, { recursive: true, force: true });
console.log(`devin/user-prompt-submit.js dedup assertions passed (converged after ${devinTurns} turns).`);

console.log("\n--- devin/stop.js: blocks on a real binding-guardrail failure, same as the claude-code adapter ---");
const devinStopProject = makeScratchProject("test-vertical-isolated");
fs.mkdirSync(path.join(devinStopProject, "src"), { recursive: true });
fs.writeFileSync(path.join(devinStopProject, "src", "app.ts"), "console.log(patient.name);\n");

const devinBlock1 = JSON.parse(runDevinHook("devin/stop.js", { session_id: "verify-devin-stop-1" }, devinStopProject));
assert(devinBlock1.decision === "block", `expected a block decision, got ${JSON.stringify(devinBlock1)}`);
assert(devinBlock1.reason.includes("GR-HIPAA-SEC-001"), "reason must cite the failing guardrail by id");

runDevinHook("devin/stop.js", { session_id: "verify-devin-stop-1" }, devinStopProject);
runDevinHook("devin/stop.js", { session_id: "verify-devin-stop-1" }, devinStopProject);
const devinCapped = JSON.parse(runDevinHook("devin/stop.js", { session_id: "verify-devin-stop-1" }, devinStopProject));
assert(devinCapped.decision === undefined, "past the retry cap, the hook must stop blocking so the agent is allowed to stop");
assert(typeof devinCapped.systemMessage === "string" && devinCapped.systemMessage.length > 0, "past the cap, a systemMessage must explain why it gave up");

const devinStopEvidence = readLoopEvidence(devinStopProject);
assert(devinStopEvidence.filter((e) => e.tool === "devin" && e.decision === "block").length === 3, "exactly 3 block events must be logged, labeled as devin");
fs.rmSync(devinStopProject, { recursive: true, force: true });
console.log("devin/stop.js assertions passed.");

console.log("\nAll agent-hooks assertions passed.");
