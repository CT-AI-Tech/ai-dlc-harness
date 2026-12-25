---
id: GR-EHR-AUDIT-001
title: EHR systems must maintain a tamper-resistant audit trail of EHI access
vertical: ehr
lifecycle_phase: development
binding_tier: binding
source: "ONC 45 CFR 170.315(d)(2) — Auditable events and tamper-resistance"
citation_url: https://www.healthit.gov/test-method/auditable-events-and-tamper-resistance
version: "ONC Certification Criteria, 2015 Edition (Cures Update)"
effective_date: 2020-05-01
supersedes: null
related_ids: [GR-HIPAA-SEC-001]
applicability_tags: [ehr-platform-feature, certified-health-it, audit-logging, phi]
owner: compliance-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [audit-mechanism-present]
summary: >
  Certified EHR functionality must record who accessed/modified EHI, what action
  was taken, and when, in a log that cannot be altered or deleted by the actions
  it records — a broader, EHR-certification-specific requirement than
  GR-HIPAA-SEC-001's general "has audit controls" technical safeguard.
---

## Requirement

This is the EHR-certification-specific sibling of
[GR-HIPAA-SEC-001](../../../cross-cutting/hipaa/security-rule-technical-safeguards.md):
HIPAA's Security Rule requires "audit controls" in general terms, while ONC's
§170.315(d)(2) criterion is specific about what "certified" means here — the
audit log itself must be tamper-resistant (append-only, not writable/deletable
through the same application code path that generates the events it logs), and
must capture enough detail (who, what, when, outcome) to reconstruct an access
history for a patient record.

## Agent Guidance

- **MUST**: Record an audit entry for every create/read/update/delete of EHI,
  capturing the actor, the action, the specific record/resource, the timestamp,
  and the outcome.
- **MUST**: Write audit entries through a path the same application code cannot
  also use to modify or delete prior entries — a genuinely separate,
  append-only store or table, not just "a log table the app can also UPDATE/
  DELETE like any other."
- **MUST NOT**: Allow an audit-log write to fail silently — a failed audit write
  for a PHI access is itself a condition that needs surfacing, not a swallowed
  exception.
- **Flag for human review if**: the project's audit mechanism doesn't yet
  enforce tamper-resistance at the data layer (e.g. a normal mutable table today)
  — that's a certification-readiness gap to record, not something this
  guardrail alone fixes.

## Evidence to capture

- Confirmation that new EHI-touching code paths write to the project's audit
  mechanism, and a note on whether that mechanism is genuinely tamper-resistant.

## Automated checks

`checks/GR-EHR-AUDIT-001/audit-mechanism-present.js` (run via
`tooling/compliance-checks/run-checks.js`) is a presence check: it looks for a
recognizable audit-logging call site (a function/module named like `audit`,
`auditLog`, `recordAccess`) anywhere in the project. It confirms a plausible
audit mechanism exists at all — it cannot verify tamper-resistance (an
append-only store vs. a normal mutable table) or that every EHI access path
actually calls it; both require human/architectural review.
