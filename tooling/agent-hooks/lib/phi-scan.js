#!/usr/bin/env node
/**
 * Shared PHI/PII-shaped content scanner for the live hook pipeline (PreToolUse,
 * PostToolUse, UserPromptSubmit) — a runtime counterpart to the on-disk,
 * source-file checks under checks/GR-ENG-SECRETS-001 and checks/GR-GEN-PII-LOG-001:
 * same regex heuristics, applied to a live JS value (a prompt string, a tool's
 * input object, a tool's result) instead of walking source files.
 *
 * Deliberately NOT a general PII classifier — a regex scan over shapes, same
 * disclosed limitation as every other check in this harness. Two severities,
 * on purpose:
 *
 *  - "block": credentials/secrets and payment-card-shaped literals. These have
 *    no legitimate reason to appear in any project, synthetic-data or not, so
 *    blocking them has near-zero false-positive cost.
 *  - "flag": SSN-shaped literals and PHI-named fields (ssn/mrn/dob/...). NOT
 *    auto-blocked, deliberately: this harness's own target EHR demo projects
 *    (see their constitutions' "Synthetic Data Only" principle) legitimately
 *    and routinely contain fixture data of exactly this shape — hard-blocking
 *    every SSN-shaped literal would make the harness hostile to the workflow
 *    it exists to support. A regex can't tell a fabricated SSN from a real
 *    one; only a human can. "flag" surfaces it for review instead of silently
 *    passing it through or wrongly treating shape-matching fixture data as a
 *    violation.
 */
"use strict";

const KNOWN_KEY_FORMATS = [
  { name: "AWS access key ID", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "private key block", re: /-----BEGIN (RSA|EC|OPENSSH|DSA|PGP) PRIVATE KEY-----/ },
  { name: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
];

// Same generic "name = literal" / "name: literal" assignment shape as
// checks/GR-ENG-SECRETS-001/secret-scan.js, reused verbatim for consistency.
const ASSIGNMENT_SRC =
  '([A-Za-z0-9_.]*(?:api[_-]?key|apikey|secret|password|passwd|token|client[_-]?secret)[A-Za-z0-9_]*)\\s*[:=]\\s*["\']([^"\'\\s]{12,})["\']';
const PLACEHOLDER =
  /^(\$\{.*\}|changeme|change_me|placeholder|example|dummy|fake|xxx+|your[_-].*|<.*>|process\.env.*|os\.environ.*|\.{3,}|null|undefined|none|redacted|replace[_-]?me|wrong[_-].*|invalid[_-].*|incorrect[_-].*|bad[_-].*|test[_-].*|mock[_-].*|sample[_-].*)$/i;

const SSN_SHAPED = /\b\d{3}-\d{2}-\d{4}\b/;
const CARD_SHAPED = /\b(?:\d[ -]?){15,16}\b/;
const SENSITIVE_KEY_NAME =
  /^(ssn|social[_-]?security(?:[_-]?number)?|mrn|medical[_-]?record(?:[_-]?number)?|dob|date[_-]?of[_-]?birth|birth[_-]?date)$/i;

function isPlaceholder(value) {
  return PLACEHOLDER.test(value);
}

/** Findings for one string value, independent of where it came from. */
function scanString(str) {
  const findings = [];
  if (typeof str !== "string" || !str) return findings;

  for (const { name, re } of KNOWN_KEY_FORMATS) {
    if (re.test(str)) findings.push({ type: "credential", label: name, severity: "block" });
  }

  const assignRe = new RegExp(ASSIGNMENT_SRC, "gi");
  let m;
  while ((m = assignRe.exec(str))) {
    if (!isPlaceholder(m[2])) {
      findings.push({ type: "credential", label: `${m[1]} value`, severity: "block" });
    }
  }

  if (CARD_SHAPED.test(str)) findings.push({ type: "payment-card-shaped", label: "payment-card-shaped literal", severity: "block" });
  if (SSN_SHAPED.test(str)) findings.push({ type: "ssn-shaped", label: "SSN-shaped literal", severity: "flag" });

  return findings;
}

/** Recursively scans any JSON-serializable value, tracking the field name a
 *  string was found under (so a key named "ssn"/"dob"/etc. is itself a
 *  signal, independent of the value's own shape). */
function scanValue(value, keyName, findings, seen) {
  if (value == null) return;
  if (typeof value === "string") {
    for (const f of scanString(value)) findings.push({ ...f, path: keyName || "(root)" });
    if (keyName && SENSITIVE_KEY_NAME.test(keyName) && value.trim() && !isPlaceholder(value)) {
      findings.push({ type: "phi-field", label: `${keyName} field`, severity: "flag", path: keyName });
    }
    return;
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return; // cycle guard
  seen.add(value);
  if (Array.isArray(value)) {
    for (const v of value) scanValue(v, keyName, findings, seen);
  } else {
    for (const [k, v] of Object.entries(value)) scanValue(v, k, findings, seen);
  }
}

/**
 * Scans any value (a prompt string, a tool_input object, a tool_response).
 * Returns { findings, hasBlocking, hasFlagged }.
 */
function scan(value) {
  const findings = [];
  scanValue(value, null, findings, new Set());
  return {
    findings,
    hasBlocking: findings.some((f) => f.severity === "block"),
    hasFlagged: findings.some((f) => f.severity === "flag"),
  };
}

function redactString(str) {
  let out = str;
  for (const { name, re } of KNOWN_KEY_FORMATS) {
    const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
    out = out.replace(new RegExp(re.source, flags), `[REDACTED:${name}]`);
  }
  out = out.replace(new RegExp(ASSIGNMENT_SRC, "gi"), (full, key, value) => (isPlaceholder(value) ? full : `${key}=[REDACTED:credential]`));
  out = out.replace(new RegExp(CARD_SHAPED.source, "g"), "[REDACTED:card-shaped]");
  out = out.replace(new RegExp(SSN_SHAPED.source, "g"), "[REDACTED:ssn-shaped]");
  return out;
}

/** Deep-clones `value`, replacing anything scanString()/SENSITIVE_KEY_NAME
 *  would flag with a `[REDACTED:...]` placeholder — this is the form that's
 *  safe to persist to the evidence log even when real findings exist. */
function redactValue(value, keyName, seen) {
  if (value == null) return value;
  if (typeof value === "string") {
    if (keyName && SENSITIVE_KEY_NAME.test(keyName) && value.trim() && !isPlaceholder(value)) {
      return `[REDACTED:${keyName}]`;
    }
    return redactString(value);
  }
  if (typeof value !== "object") return value;
  seen = seen || new Set();
  if (seen.has(value)) return "[REDACTED:circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, keyName, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = redactValue(v, k, seen);
  return out;
}

module.exports = { scan, redactValue, scanString };
