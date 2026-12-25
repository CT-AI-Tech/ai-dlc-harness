---
id: GR-ENG-DEPSEC-001
title: New dependencies must not pin a version with a well-known critical vulnerability
vertical: cross-cutting
lifecycle_phase: development
binding_tier: advisory
category: engineering
source: "OWASP Top 10 (A06:2021 — Vulnerable and Outdated Components)"
citation_url: https://owasp.org/Top10/A06_2021-Vulnerable_and_Outdated_Components/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, dependencies, supply-chain, code-generation]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [known-vulnerable-dep-scan]
summary: >
  Adding a dependency pinned to a version with a well-known, widely publicized
  critical vulnerability must be caught before merge, not discovered later by a
  separate vulnerability scanner.
---

## Requirement

An agent adding a dependency typically pins whatever version a tutorial or an
older example shows, which can be a version that was later found to carry a
severe, widely publicized vulnerability — this guardrail is a fast, pre-merge
tripwire for the handful of such cases well-known enough to hardcode, not a
replacement for a real vulnerability database.

## Agent Guidance

- **MUST**: Run (or have the project's CI run) a real dependency vulnerability
  scanner (`npm audit`, `pip-audit`, Dependabot/Snyk, or equivalent) before
  merge — this guardrail's own automated check is a narrow, deterministic
  tripwire, not a substitute for that.
- **MUST NOT**: Pin a dependency version specifically because an older
  tutorial/example used it, without checking whether a newer, patched version
  is available.
- **Flag for human review if**: upgrading a flagged dependency would be a
  breaking change — that's a scoped risk-acceptance decision, not something to
  silently leave pinned.

## Evidence to capture

- Confirmation that a real dependency vulnerability scan ran (tool + result),
  not just this guardrail's own narrow check.

## Automated checks

`checks/GR-ENG-DEPSEC-001/known-vulnerable-dep-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates projects with a
`package.json` — one with none passes trivially. It compares declared
dependency versions against a small, hardcoded list of package@version pairs
with a well-known, widely publicized critical CVE (e.g. `event-stream@3.3.6`,
`lodash<4.17.21`'s prototype-pollution range). Deliberately not a real
vulnerability database — it will miss the overwhelming majority of real
vulnerabilities; a `pass` here means "none of this check's small hardcoded list
matched," never "this project has no vulnerable dependencies."
