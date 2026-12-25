---
id: GR-ENG-SECURITYHEADERS-001
title: HTTP servers should set standard security response headers
vertical: cross-cutting
lifecycle_phase: development
binding_tier: advisory
category: engineering
source: "OWASP Secure Headers Project; OWASP Top 10 (A05:2021 — Security Misconfiguration)"
citation_url: https://owasp.org/www-project-secure-headers/
version: "OWASP Secure Headers Project (current)"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, http-headers, api-design, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [security-headers-scan]
summary: >
  An HTTP server should set standard hardening headers (Content-Security-Policy,
  X-Content-Type-Options, X-Frame-Options/frame-ancestors, Strict-Transport-Security)
  rather than relying on browser defaults.
---

## Requirement

These headers are cheap, well-understood defenses against clickjacking, MIME
sniffing, and a range of injection-adjacent attacks, but they're easy to omit
entirely because the application works identically without them in normal
testing — nothing fails, so there's no natural prompt to add them.

## Agent Guidance

- **MUST**: When scaffolding a new HTTP server, add a standard security-headers
  middleware (e.g. `helmet` for Node/Express, or the framework's equivalent)
  rather than leaving headers to browser defaults.
- **SHOULD**: Set a `Content-Security-Policy` scoped to the application's actual
  needs (not a document-wide wildcard) once the server's real resource origins
  are known.
- **Flag for human review if**: a specific header must be relaxed for a genuine
  integration need (e.g. embedding in an iframe) — that's a scoped exception to
  record, not a reason to drop the header project-wide.

## Evidence to capture

- Confirmation that new HTTP servers include a security-headers middleware.

## Automated checks

`checks/GR-ENG-SECURITYHEADERS-001/security-headers-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates projects where an HTTP
server is actually detected (Express/Fastify/Koa app creation, or equivalent) —
a project with no HTTP server passes trivially, nothing to check. When a server is
found, it looks for a recognizable security-headers middleware (`helmet`, or
manual `X-Frame-Options`/`Content-Security-Policy`/`X-Content-Type-Options`
header-setting) anywhere in the project. A presence check, not a correctness
check — it confirms headers are being set at all, not that the policy values are
well-chosen.
