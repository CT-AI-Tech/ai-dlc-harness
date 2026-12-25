---
id: GR-GEN-PII-LOG-001
title: General personal data must not appear in application logs
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "NIST SP 800-122 (Guide to Protecting the Confidentiality of PII); CWE-532 (Insertion of Sensitive Information into Log File)"
citation_url: https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-122.pdf
version: "NIST SP 800-122"
effective_date: 2010-04-01
supersedes: null
related_ids: [GR-HIPAA-SEC-001]
applicability_tags: [privacy, logging, pii, data-storage, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [pii-log-scan]
summary: >
  Logs must never contain SSNs, full payment card numbers, or a password/secret
  logged alongside identifying context — this applies to every project, not only
  ones handling PHI (see GR-HIPAA-SEC-001 for the PHI-specific version).
---

## Requirement

A debug log line that prints "the whole request body" or "the whole user object"
is a fast way to see what's happening during development, and it is also the most
common way personal data ends up sitting in plaintext in a log aggregator with a
much longer retention window and much wider read-access than the application
itself. This guardrail is the general-purpose counterpart to
[GR-HIPAA-SEC-001](../hipaa/security-rule-technical-safeguards.md), which covers
the PHI-specific case — this one applies whether or not the project touches
health data at all.

## Agent Guidance

- **MUST NOT**: Log a Social Security number, full payment card number, or a
  password/secret value, in full or lightly masked, under any log level.
- **MUST NOT**: Log an entire request/response body or an entire user/customer
  record "for debugging" when that object plausibly carries personal data —
  log specific, non-sensitive fields (an id, a status) instead.
- **SHOULD**: Mask or truncate identifying fields that are useful to log for
  correlation (e.g. last 4 of an account number) rather than omitting logging
  entirely.
- **Flag for human review if**: a genuine support/debugging need requires
  logging more context than this allows — that's a scoped, reviewed logging
  policy decision, not a default.

## Evidence to capture

- Confirmation that new logging statements avoid SSNs, full payment card
  numbers, and secret/password values.

## Automated checks

`checks/GR-GEN-PII-LOG-001/pii-log-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) scans logging calls
(`console.log`/`logger.*`) for SSN-shaped and payment-card-shaped literals, and
for a password/secret-named variable logged alongside identifying context. A
pattern scan on recognizable shapes, not a full PII classifier — it misses
personal data in a form it doesn't recognize (a free-text field, a non-US
identifier format).
