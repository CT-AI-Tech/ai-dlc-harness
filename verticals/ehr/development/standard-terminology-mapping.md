---
id: GR-EHR-TERMINOLOGY-001
title: Coded clinical data fields must use standard terminologies, not ad hoc codes
vertical: ehr
lifecycle_phase: development
binding_tier: binding
source: "ONC USCDI v3; HL7 FHIR CodeableConcept (SNOMED CT, LOINC, RxNorm, ICD-10-CM binding)"
citation_url: https://www.healthit.gov/isa/united-states-core-data-interoperability-uscdi
version: "USCDI v3"
effective_date: 2023-07-01
supersedes: null
related_ids: [GR-EHR-USCDI-001]
applicability_tags: [ehr-platform-feature, ehr-interoperability-app, fhir-data-exchange, clinical-terminology]
owner: clinical-informatics
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [coded-field-terminology-scan]
summary: >
  A clinical data field representing a condition, medication, lab result, or
  procedure must carry a standard terminology binding (SNOMED CT, LOINC, RxNorm,
  ICD-10-CM) and its code system, not a free-text string or an ad hoc internal
  enum — this is the field-level sibling of GR-EHR-USCDI-001's data-class mapping.
---

## Requirement

Clinical interoperability depends on codes meaning the same thing everywhere
they're exchanged. An agent modeling "the patient's condition" as a free-text
string or an internal enum (`"diabetes"`, `status: 2`) produces something that
works within the one application but cannot be exchanged, compared, or queried
against any other system — the FHIR `CodeableConcept` pattern (a `code` paired
with its `system` URI) exists specifically to avoid this.

## Agent Guidance

- **MUST**: Model a condition/diagnosis field as SNOMED CT or ICD-10-CM coded
  (with the code system URI alongside the code, not just the bare code value).
- **MUST**: Model a medication field as RxNorm coded, and a lab/observation
  result as LOINC coded, following the same `{code, system}` pairing.
- **MUST NOT**: Introduce a new free-text or ad hoc internal-enum field for data
  that USCDI/FHIR already defines a standard terminology binding for.
- **Flag for human review if**: the specific terminology binding for a new
  clinical concept isn't obvious — that's a modeling decision for a human with
  clinical-informatics context, not a default to skip.

## Evidence to capture

- Confirmation that new coded clinical fields carry both a code and its
  terminology system.

## Automated checks

`checks/GR-EHR-TERMINOLOGY-001/coded-field-terminology-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates data-model files
containing a `code`/`coding` field — a project with none passes trivially. It
flags a `code`/`coding` field defined with no adjacent `system` field. A
structural pattern scan — it cannot judge whether the `system` URI used is
actually correct for the clinical concept (e.g. SNOMED CT vs. ICD-10-CM chosen
appropriately), only that a code-system pairing exists at all.
