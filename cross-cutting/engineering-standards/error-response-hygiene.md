---
id: GR-ENG-ERRHANDLING-001
title: API error responses must never leak stack traces or internal details to clients
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Top 10 (A05:2021 — Security Misconfiguration); CWE-209 (Generation of Error Message Containing Sensitive Information)"
citation_url: https://owasp.org/Top10/A05_2021-Security_Misconfiguration/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, error-handling, api-design, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [error-response-scan]
summary: >
  A caught exception's stack trace, file paths, or internal error object must
  never be sent back in an HTTP response body — log it server-side and return a
  generic client-safe message instead.
---

## Requirement

Returning `err.message`/`err.stack` directly in an API response is the fastest
way to get a working error path during development — the agent sees the real
error immediately — but it also hands an attacker the application's internal
file structure, stack, and sometimes query fragments or credentials embedded in
an error message, and it tends to survive into production because it "works."

## Agent Guidance

- **MUST**: Catch errors at the API boundary, log the full error server-side,
  and return a generic, client-safe message and an appropriate status code —
  never the raw error object, message, or stack trace in the response body.
- **MUST NOT**: Gate this behind an environment check that's easy to leave
  misconfigured (e.g. `NODE_ENV !== 'production'` defaulting to verbose errors
  when the variable is simply unset) — default to safe, opt into verbose.
- **Flag for human review if**: a specific endpoint genuinely needs to return
  structured validation detail to the client (e.g. "field X is required") — that
  is a deliberate, scoped exception, not raw internal error passthrough.

## Evidence to capture

- Confirmation that new error-handling code returns a generic client message,
  not the raw error/stack.

## Automated checks

`checks/GR-ENG-ERRHANDLING-001/error-response-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) scans for response-sending calls
(`res.send`/`res.json`/`response.write`, etc.) whose argument includes the
caught error's own `.stack`/`.message`/the bare error object. A pattern scan — it
misses an error forwarded through an intermediate variable with a different
name, and will not flag a deliberately scoped validation-detail response that
doesn't reference the raw error.
