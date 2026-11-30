---
name: "code-context-builder"
description: "Build and query a compact source-grounded code knowledge graph (files, exports, import edges) for this project, so questions like \"what imports this\" or \"what does this depend on\" are answered from a small indexed lookup instead of grepping or reading the whole codebase."
argument-hint: "A file path or exported symbol name to look up, or 'rebuild' to regenerate the graph"
compatibility: "Node.js available on PATH; TS/JS/TSX/JSX projects only (see Limitations)"
metadata:
  author: "ai-dlc-harness"
  source: "tooling/code-context-builder"
  version: "1.0.0"
  category: "Harness Tools"
user-invocable: true
disable-model-invocation: false
---

# Code Context Builder

Builds a heuristic **import/export graph** of this project's source — one node
per file (its exported symbol names), one edge per resolved local import — and
lets you query just the neighborhood of a file or symbol instead of grepping
or reading broadly. This is the deterministic, dependency-free half of the
job: no LLM tokens spent building or storing the graph itself, only spent on
the small slice a query actually returns.

Same philosophy as this harness's other tooling (`compliance-checks`,
`agent-eval`): mechanical and cheap where mechanical is possible, never an LLM
re-deriving something a script can compute exactly.

## When to use this

- "What does `<file>` depend on, and what depends on it?"
- "Where is `<ExportedSymbol>` defined, and what else imports it?"
- Before a refactor or a cross-file change, to see the actual blast radius
  instead of guessing from file names.
- As a cheaper first step than `Grep`/`Glob` across an unfamiliar area of a
  large codebase.

Not a substitute for reading the actual file once you know which one matters
— this only gets you to the right file(s) fast, it doesn't replace reading
them.

This skill is **self-contained** — its scripts live under this same skill
directory (`.claude/skills/code-context-builder/scripts/`), not in a separate
harness checkout. It works in any project this skill is installed into,
whether or not the ai-dlc-compliance harness extension is also installed.

## Step 1 — Check for an existing graph, build if missing or stale

Look for `<project-root>/.specify/code-graph/code-graph.json`. If it doesn't
exist, or its `generated_at` predates recent source changes you're aware of
(e.g. a large diff since then), rebuild it:

```
node .claude/skills/code-context-builder/scripts/build-graph.js --project <project-root>
```

This writes the graph and prints a one-line summary (file/edge/external
counts) to stderr. Takes a few seconds even on a few hundred files — it's a
single pass of regex extraction, no type-checking, no LLM calls.

## Step 2 — Query, don't dump

Never read the whole `code-graph.json` into context for a single question —
it can run to hundreds of nodes on a real project, which defeats the point.
Query it instead:

```
node .claude/skills/code-context-builder/scripts/query-graph.js --graph <project-root>/.specify/code-graph/code-graph.json --file <relative/path.ts>
node .claude/skills/code-context-builder/scripts/query-graph.js --graph <project-root>/.specify/code-graph/code-graph.json --symbol <ExportedName>
```

`--file` returns that node's `exports`, `depends_on` (what it imports,
resolved to real files), and `depended_on_by` (what imports it) — nothing
else. `--symbol` returns which file(s) export a name and which files import
from those file(s) (a heuristic "likely uses this" proxy — see Limitations).

## Limitations (documented, not silently papered over)

- **Heuristic regex extraction, not a real parser.** Misses: dynamic
  `import()` built from a variable, re-exports inside conditional blocks,
  decorators/metadata-driven DI wiring (e.g. NestJS/Angular module
  registration) that doesn't show up as a plain `import` statement.
- **TS/JS/TSX/JSX only** (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`).
  Python, Java, C#, Go, etc. are not covered — a graph built against a
  non-JS/TS project will report 0 nodes, not a fabricated result.
- **`--symbol`'s "likely used by" is an edge-level proxy, not a true
  reference check** — it reports every file that imports *from* the file(s)
  defining that symbol, not confirmed uses of that specific name over another
  export from the same file (a multi-export module can over-report here).
- **External packages are named, not traversed** — `externals` in the graph
  output lists every bare specifier imported (e.g. `express`, `@angular/core`)
  so you can see what the project depends on externally, but the graph never
  reaches into `node_modules`.

If a query comes back empty or `found: false` on a file/symbol you know
exists, suspect one of the above before assuming the codebase doesn't have it
— say so plainly rather than guessing.

## Output schema (`code-graph.json`)

```json
{
  "schema_version": "1.0",
  "project_root": "<absolute path>",
  "generated_at": "<ISO 8601>",
  "extraction_method": "heuristic-regex",
  "node_count": 0,
  "edge_count": 0,
  "external_package_count": 0,
  "nodes": [{ "id": "<relative path>", "path": "<relative path>", "exports": ["Name"], "hasDefaultExport": false, "loc": 0 }],
  "edges": [{ "from": "<relative path>", "to": "<relative path>", "specifier": "<the import string used>" }],
  "externals": ["express", "@angular/core"]
}
```
