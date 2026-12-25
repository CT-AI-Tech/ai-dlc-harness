---
id: GR-ENG-AUTHZ-001
title: Every data-access route must enforce authorization, not just authentication
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Top 10 (A01:2021 — Broken Access Control); CWE-862 (Missing Authorization)"
citation_url: https://owasp.org/Top10/A01_2021-Broken_Access_Control/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, authorization, access-control, api-design, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [route-authz-scan]
summary: >
  Knowing who a caller is (authentication) is not the same as knowing what they're
  allowed to see or do (authorization) — every route that reads or writes
  per-user/per-record data must check the caller's authorization for that specific
  resource, not only that they're logged in.
---

## Requirement

Broken access control is consistently the most commonly exploited web
vulnerability class. The specific agent-relevant failure mode: asked to "add an
endpoint that returns the user's order," an agent will readily add
authentication (a login check) and stop there, without adding the authorization
check that the order being fetched actually belongs to the authenticated caller —
an insecure direct object reference (IDOR).

## Agent Guidance

- **MUST**: For every route/handler that reads or writes a specific record (by
  id, by owner, by tenant), verify the authenticated caller is authorized for
  *that specific record* — not just that they are authenticated at all.
- **MUST**: Apply the project's existing authorization mechanism (middleware,
  guard, policy check) consistently — a new route must use the same mechanism as
  comparable existing routes, not skip it because "this one's simple."
- **MUST NOT**: Rely on a client-supplied id or role field with no server-side
  check as the sole authorization decision.
- **Flag for human review if**: a route genuinely has no authorization model to
  attach to yet (greenfield feature, no existing pattern to follow) — that's a
  design gap to resolve, not something to leave unenforced.

## Evidence to capture

- Confirmation that new per-record routes verify the caller's authorization for
  the specific resource, referencing the project's existing authorization
  mechanism.

## Automated checks

`checks/GR-ENG-AUTHZ-001/route-authz-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) is a heuristic, framework-shape scan:
for each recognizable route-registration call (Express-style `app.get/post/...`,
NestJS-style `@Get()/@Post()` decorators) carrying a path parameter (e.g. `:id`),
it looks for a nearby authorization-shaped reference (`auth`, `guard`, `policy`,
`authorize`, `can(`, `requireRole`, `@UseGuards`) in the same file. It only fires
when such a route is found at all, and it confirms the presence of a plausible
authorization reference, not that the check is actually correct for that
resource — a misapplied or trivially-true guard would still pass.
