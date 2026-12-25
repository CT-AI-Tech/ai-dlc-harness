---
id: GR-EHR-PATIENTACCESS-001
title: Patient-facing data access must implement the CMS Patient Access API without unreasonable restriction
vertical: ehr
lifecycle_phase: development
binding_tier: binding
source: "CMS Interoperability and Patient Access Final Rule (CMS-9115-F); HL7 FHIR Patient Access API"
citation_url: https://www.cms.gov/regulations-and-guidance/guidance/interoperability/index
version: "CMS-9115-F"
effective_date: 2021-07-01
supersedes: null
related_ids: [GR-EHR-INFOBLOCK-001, GR-EHR-SMART-001]
applicability_tags: [ehr-platform-feature, health-information-network, patient-facing-access, api-access-restriction]
owner: compliance-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [patient-access-endpoint-scan]
summary: >
  Where a patient-facing FHIR API is in scope, it must expose the patient's own
  data through a standards-based (FHIR) endpoint without unreasonable delay,
  cost, or technical restriction — distinct from GR-EHR-INFOBLOCK-001's broader
  "don't gate EHI exchange" rule, this guardrail is about actually having a
  compliant mechanism, not just avoiding restricting one.
---

## Requirement

CMS-9115-F requires a payer/provider in scope to give patients electronic access
to their own health information through a standards-based API, not merely "some
way to request a copy." An agent building a "patient portal" feature can
satisfy the surface-level product requirement (a page showing the patient's
data) while never actually implementing the FHIR-based API this rule requires
underneath it.

## Agent Guidance

- **MUST**: When building patient-facing data access in a project where this
  applies (confirmed as applicable per the project's own constitution/
  certification-scope determination), expose it through a FHIR-based endpoint
  (e.g. `Patient/$everything` or equivalent resource-level access), not only a
  proprietary UI-only data pull.
- **MUST NOT**: Impose a restriction on a patient's access to their own data
  (an artificial delay, a paywall, a manual-approval step) without a documented,
  reviewed basis — see GR-EHR-INFOBLOCK-001 for the applicable exceptions.
- **Flag for human review if**: whether this rule applies to the project at all
  hasn't been settled — that's a certification-scope question, not something to
  assume either way.

## Evidence to capture

- Confirmation that patient-facing data access, where applicable, goes through a
  FHIR-based endpoint.

## Automated checks

`checks/GR-EHR-PATIENTACCESS-001/patient-access-endpoint-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates projects where a
patient-facing route is actually detected (a route path containing `patient`
and a plausible "self access"/"my records" shape) — a project with none passes
trivially. When found, it checks whether a FHIR-resource-shaped path segment
(`/fhir/`, `Patient/$everything`, `/Patient/`) is present anywhere nearby. A
route-naming heuristic — it cannot verify the endpoint is actually
FHIR-conformant, only that something resembling one exists.
