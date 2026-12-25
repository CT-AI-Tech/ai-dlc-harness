---
id: GR-ENG-A11Y-001
title: User-facing markup must meet baseline accessibility requirements
vertical: cross-cutting
lifecycle_phase: development
binding_tier: advisory
category: engineering
source: "WCAG 2.1 Level AA (W3C); Section 508"
citation_url: https://www.w3.org/TR/WCAG21/
version: "WCAG 2.1"
effective_date: 2018-06-05
supersedes: null
related_ids: []
applicability_tags: [accessibility, ui, frontend, code-generation]
owner: frontend-engineering
last_reviewed: 2026-12-23
review_due: 2027-12-23
automated_checks: [a11y-markup-scan]
summary: >
  Images need alt text and form inputs need an associated label at minimum —
  the baseline, mechanically-checkable slice of WCAG 2.1 AA, not a substitute
  for a full accessibility audit.
---

## Requirement

An agent generating UI markup optimizes for "it renders correctly," which an
`<img>` with no `alt` or an `<input>` with no label satisfies just as well as a
properly labeled one — the gap is invisible unless something is specifically
checking for it, and it directly blocks screen-reader users.

## Agent Guidance

- **MUST**: Give every `<img>` a meaningful `alt` attribute (or `alt=""` only
  when the image is genuinely decorative).
- **MUST**: Associate every form `<input>`/`<select>`/`<textarea>` with a
  `<label>` (via `for`/`id`, wrapping, or `aria-label`/`aria-labelledby`).
- **SHOULD**: Use semantic HTML elements (`<button>`, `<nav>`, headings in
  order) over generic `<div>`s with click handlers and ARIA roles bolted on.
- **Flag for human review if**: a full accessibility audit (color contrast,
  keyboard navigation, screen-reader testing) hasn't been done — this guardrail
  only covers the mechanically-checkable baseline, not WCAG 2.1 AA in full.

## Evidence to capture

- Confirmation that new UI markup includes image alt text and labeled form
  inputs.

## Automated checks

`checks/GR-ENG-A11Y-001/a11y-markup-scan.js` (run via
`tooling/compliance-checks/run-checks.js`) only evaluates projects with
HTML/template markup — a project with none passes trivially. It scans for
`<img>` tags with no `alt` attribute and `<input>`/`<select>`/`<textarea>`
elements with no `id`, `aria-label`, or `aria-labelledby` and not nested inside a
`<label>`. A structural scan, not a real screen-reader test — it cannot judge
whether an `alt` value is actually meaningful, only that one is present, and it
does not check color contrast, keyboard navigation, or focus order at all.
