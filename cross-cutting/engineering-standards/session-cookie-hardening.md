---
id: GR-ENG-SESSION-001
title: Session and authentication cookies must be set with secure hardening flags
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Session Management Cheat Sheet; CWE-614 (Sensitive Cookie Without 'Secure' Attribute); CWE-1004 (Sensitive Cookie Without 'HttpOnly' Flag)"
citation_url: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
version: "OWASP Cheat Sheet Series (current)"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, session-management, cookies, authentication, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [session-cookie-scan]
summary: >
  A session/authentication cookie must be set with httpOnly, secure, and an
  explicit sameSite policy — omitting any of these exposes the cookie to script
  access, plaintext transmission, or cross-site request forgery.
---

## Requirement

Cookie-based session code works identically in local development whether or not
hardening flags are set, so there is no natural signal prompting an agent to add
them — the gap only becomes visible as a real exposure once the application is
deployed.

## Agent Guidance

- **MUST**: Set `httpOnly: true` on any cookie carrying a session identifier or
  auth token, so client-side script cannot read it (mitigates XSS-driven theft).
- **MUST**: Set `secure: true` (sent only over HTTPS) for any session/auth cookie
  outside pure local development.
- **MUST**: Set an explicit `sameSite` policy (`'lax'` or `'strict'` for most
  applications) rather than leaving it at the framework default.
- **Flag for human review if**: a specific cross-site flow genuinely requires
  `sameSite: 'none'` — that must pair with `secure: true` and be a deliberate,
  reviewed exception.

## Evidence to capture

- Confirmation that new session/auth cookie-setting code includes httpOnly,
  secure, and an explicit sameSite value.

## Automated checks

`checks/GR-ENG-SESSION-001/session-cookie-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates projects where
cookie/session-setting code is actually detected (`res.cookie(`,
`express-session`, `cookie-session`) — a project with none passes trivially,
nothing to check. When found, it requires `httpOnly`, `secure`, and `sameSite` to
all appear somewhere in the same project. A presence check across the project,
not a verification that every individual cookie call sets all three — a mix of
one hardened and one unhardened cookie call would still pass.
