---
id: GR-ENG-TLS-001
title: Sensitive data must never be sent over plaintext HTTP
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Top 10 (A02:2021 — Cryptographic Failures); CWE-319 (Cleartext Transmission of Sensitive Information)"
citation_url: https://owasp.org/Top10/A02_2021-Cryptographic_Failures/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, encryption, tls, https, data-storage, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [tls-scan]
summary: >
  A URL that carries credentials, personal data, or any sensitive payload must
  use https://, never a hardcoded http:// endpoint (loopback-only development
  traffic is the sole exception).
---

## Requirement

An agent wiring up a new integration will often copy an endpoint URL verbatim
from documentation or a quick local test and leave it as `http://`, especially
when prototyping against `localhost`. That habit is low-risk on loopback traffic
but becomes a real cleartext-transmission exposure the moment the same URL
pattern is reused against a real host.

## Agent Guidance

- **MUST**: Use `https://` for every non-loopback endpoint URL that carries
  authentication, personal data, or any payload not meant to be publicly
  readable in transit.
- **MUST**: Enforce TLS at the server level for any endpoint handling sensitive
  data (redirect/reject plain HTTP), not rely on clients always choosing HTTPS.
- **MUST NOT**: Hardcode a production or staging hostname with `http://` — this
  is never a reasonable default outside local development.
- **Flag for human review if**: a required third-party integration genuinely
  only offers an HTTP endpoint — that's a vendor-risk decision for a human, not
  something to route around unnoticed.

## Evidence to capture

- Confirmation that new non-loopback endpoint URLs use `https://`.

## Automated checks

`checks/GR-ENG-TLS-001/tls-scan.js` (run via `tooling/compliance-checks/run-checks.js`)
scans for hardcoded `http://` URLs whose host is not `localhost`/`127.0.0.1`/`::1`
and not a private/internal placeholder. A literal-string scan, not a runtime
traffic inspection — it misses a URL assembled at runtime from a config value, and
a project that genuinely has no hardcoded external URLs passes trivially.
