---
id: GR-ENG-CORS-001
title: CORS must never combine a wildcard origin with credentialed requests
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Top 10 (A05:2021 — Security Misconfiguration); CWE-942 (Permissive Cross-domain Policy with Untrusted Domains)"
citation_url: https://owasp.org/Top10/A05_2021-Security_Misconfiguration/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, cors, api-design, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [cors-scan]
summary: >
  A CORS policy allowing origin "*" together with credentials:true lets any site
  on the internet make authenticated requests on a victim's behalf — origins must
  be an explicit allow-list whenever credentials are involved.
---

## Requirement

A wildcard CORS origin is a reasonable default for a fully public, unauthenticated
API. It becomes a serious vulnerability the moment the same configuration also
allows credentials (cookies, Authorization headers) — most CORS middleware will
in fact refuse to combine the two at the browser level, which an agent debugging
"CORS is blocking my request" can mistake for a config bug and "fix" by loosening
the origin to a literal wildcard reflection, defeating the protection entirely.

## Agent Guidance

- **MUST**: When a route/API requires credentialed cross-origin requests
  (cookies, `Authorization` headers, `credentials: 'include'`), configure CORS
  with an explicit allow-list of trusted origins, never `*` or a blanket
  reflection of the request's own `Origin` header.
- **MUST NOT**: "Fix" a CORS error by reflecting `Origin` back verbatim
  (`cors({ origin: true })`/manually echoing the header) on a credentialed route —
  that reproduces the wildcard problem under a different name.
- **Flag for human review if**: the set of trusted origins isn't yet known for a
  new integration — that's a configuration decision, not something to default to
  permissive.

## Evidence to capture

- Confirmation that any CORS configuration serving credentialed requests uses an
  explicit origin allow-list.

## Automated checks

`checks/GR-ENG-CORS-001/cors-scan.js` (run via `tooling/compliance-checks/run-checks.js`)
scans for CORS configuration (the `cors` middleware, manual
`Access-Control-Allow-Origin` header-setting) combining a wildcard/`true`/reflected
origin with `credentials: true` or `Access-Control-Allow-Credentials: true` in the
same file. A pattern scan — it misses a configuration assembled across files or
built dynamically from a variable whose value isn't visible statically.
