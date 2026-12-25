---
id: GR-EHR-CDS-001
title: Clinical decision support interventions must disclose their source and rationale
vertical: ehr
lifecycle_phase: development
binding_tier: binding
source: "ONC 45 CFR 170.315(a)(9) — Clinical decision support (CDS source attribute)"
citation_url: https://www.healthit.gov/test-method/clinical-decision-support
version: "ONC Certification Criteria, 2015 Edition (Cures Update)"
effective_date: 2020-05-01
supersedes: null
related_ids: []
applicability_tags: [ehr-platform-feature, clinical-decision-support, cds]
owner: clinical-informatics
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [cds-source-attribution-scan]
summary: >
  A CDS alert, recommendation, or intervention must carry a visible source
  attribution (developer/publisher, evidence basis, release date) so a clinician
  can judge its trustworthiness, not present a bare recommendation with no
  provenance.
---

## Requirement

ONC's CDS certification criterion exists because a clinician acting on an alert
or recommendation needs to know where it came from — a locally authored rule, a
vendor's bundled content, a specific clinical guideline — to weigh how much to
trust it. An agent implementing a CDS-shaped feature (an alert, a flagged
recommendation, a risk score) can easily build the logic itself while leaving
out the attribution metadata entirely, since the feature "works" without it.

## Agent Guidance

- **MUST**: Every CDS intervention's output must carry a source attribution:
  developer/publisher identity, a brief evidence/rationale summary, and a
  release/last-reviewed date.
- **MUST**: Make the source attribution visible to the clinician at the point of
  the intervention (inline with the alert/recommendation), not buried in
  documentation elsewhere.
- **Flag for human review if**: the underlying clinical logic/evidence basis for
  a new CDS rule isn't itself documented yet — that's a content gap independent
  of this guardrail's interface requirement.

## Evidence to capture

- Confirmation that new CDS-shaped interventions include source attribution in
  their output.

## Automated checks

`checks/GR-EHR-CDS-001/cds-source-attribution-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates files that look
CDS-shaped by naming convention (`cds`, `clinical-decision`, `alert`,
`recommendation` in the path or an exported function name) — a project with
none passes trivially. When found, it looks for a nearby
`source`/`rationale`/`reference`/`evidence` field in the same returned/emitted
object shape. A naming-convention heuristic, not a semantic check of whether the
attribution content is actually meaningful — it will miss CDS logic that doesn't
follow a recognizable naming pattern.
