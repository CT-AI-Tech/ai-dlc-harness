---
id: GR-EHR-CONSENT-001
title: Sharing patient data with a third party requires a tracked consent/authorization record
vertical: ehr
lifecycle_phase: development
binding_tier: binding
source: "45 CFR 164.508 (HIPAA Authorization); 42 CFR Part 2 (Confidentiality of Substance Use Disorder Records, where applicable)"
citation_url: https://www.hhs.gov/hipaa/for-professionals/privacy/guidance/disclosures-authorization/index.html
version: "HIPAA Privacy Rule; 42 CFR Part 2"
effective_date: 2003-04-14
supersedes: null
related_ids: [GR-HIPAA-PRIV-001]
applicability_tags: [ehr-platform-feature, ehr-interoperability-app, third-party-app, data-export, phi]
owner: compliance-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [consent-reference-scan]
summary: >
  Code that exports or shares patient data with a third party must check/record
  a specific consent or authorization for that disclosure — a general "the user
  is logged in" check is not consent for a *specific* third-party release, and
  substance-use-disorder records carry an even stricter 42 CFR Part 2 standard.
---

## Requirement

Authentication tells you who's asking; it says nothing about whether the
specific patient consented to a specific third party receiving their data. An
agent implementing a "share with" or "export to" feature will readily build the
data-transfer logic while treating "the requesting user is authenticated" as
sufficient — it is not, for a disclosure the patient hasn't specifically
authorized.

## Agent Guidance

- **MUST**: Before any code path that sends patient data to a third party
  (export, a connected app, a referral), check for and record a consent/
  authorization specific to that disclosure and that recipient.
- **MUST**: Treat substance use disorder treatment records as subject to the
  stricter 42 CFR Part 2 consent standard where applicable (re-disclosure
  prohibition notice, no blanket "treatment, payment, operations" exception).
- **MUST NOT**: Treat a general login/session check, or a broad one-time
  "terms of service" acceptance, as consent for a specific third-party data
  release.
- **Flag for human review if**: the project has no consent/authorization model
  yet and a data-sharing feature is being built — that's a design gap to close
  before, not after, the export path ships.

## Evidence to capture

- Confirmation that new third-party data-sharing code paths check/record a
  specific consent or authorization.

## Automated checks

`checks/GR-EHR-CONSENT-001/consent-reference-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates files where an
external-sharing/export-shaped pattern is detected (a function/route named like
`export`, `share`, `sendTo`, `release`, or an outbound HTTP call alongside
patient-data variables) — a project with none passes trivially. When found, it
checks for a nearby consent/authorization reference. A naming/proximity
heuristic — it cannot verify the consent check is actually enforced correctly
or scoped to the right recipient, only that some reference exists nearby.
