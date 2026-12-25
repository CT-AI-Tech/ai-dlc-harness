---
id: GR-ENG-INJECTION-001
title: Database and shell commands must never be built by concatenating untrusted input
vertical: cross-cutting
lifecycle_phase: development
binding_tier: binding
category: engineering
source: "OWASP Top 10 (A03:2021 — Injection); CWE-89 (SQL Injection); CWE-78 (OS Command Injection)"
citation_url: https://owasp.org/Top10/A03_2021-Injection/
version: "OWASP Top 10:2021"
effective_date: 2021-09-24
supersedes: null
related_ids: []
applicability_tags: [security, database, sql, shell-execution, code-generation, injection]
owner: security-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [injection-scan]
summary: >
  SQL/NoSQL queries and shell commands must be built with parameterized queries or
  a safe API, never by string-concatenating or template-interpolating untrusted
  input directly into the command text.
---

## Requirement

Injection remains the most common and most severe class of vulnerability in
generated code, because the naive, "obviously correct" way to build a query or a
shell command — string interpolation — is also the unsafe way, and an agent asked
to "look up the record matching this input" will reach for it by default unless
told otherwise.

## Agent Guidance

- **MUST**: Use parameterized queries / prepared statements (or an ORM/query
  builder's own parameter-binding API) for every SQL or NoSQL query that includes
  any value originating outside the code itself (user input, another service's
  response, a config value that isn't a fixed literal).
- **MUST**: Use an argument-array form of process spawning (e.g. `execFile`/`spawn`
  with an args array, never `exec`/`system` with a concatenated string) whenever a
  shell command includes untrusted input.
- **MUST NOT**: Build a query or command string with `+`, template literals, or
  `.format()`/`%`-style interpolation when any part of it comes from outside the
  code.
- **Flag for human review if**: a legacy code path already concatenates input into
  a query/command and the fix is out of scope for the current task — note it rather
  than silently leaving it.

## Evidence to capture

- Confirmation that new/changed query and shell-command sites use
  parameterization, not string-building.

## Automated checks

`checks/GR-ENG-INJECTION-001/injection-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) scans for string-concatenated or
template-interpolated SQL-shaped statements, and for `exec()`/`child_process.exec`
calls built from interpolated strings. A pattern scan, not a data-flow analysis —
it flags the textually recognizable "obviously unsafe" shape and will miss
injection built up across multiple variables or an unusual ORM escape hatch; treat
a `pass` as "no obvious unparameterized query/command found," not a guarantee.
