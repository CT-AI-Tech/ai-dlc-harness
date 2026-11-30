#!/usr/bin/env node
'use strict';

// Usage: node graph-produced.js <project-root>
// Deterministic artifact check, same {result, message, files} contract as
// tooling/compliance-checks' guardrail scripts — verifies the skill actually
// produced a non-empty code graph, not just that it was invoked. Called by
// score-case.js's expected_checks.artifact_check.

const fs = require('fs');
const path = require('path');

const projectRoot = process.argv[2];
const graphPath = path.join(projectRoot || '.', '.specify', 'code-graph', 'code-graph.json');

function report(result, message, files) {
  console.log(JSON.stringify({ result, message, files: files || [] }));
}

if (!projectRoot) {
  report('error', 'Usage: node graph-produced.js <project-root>', []);
  process.exit(0);
}

if (!fs.existsSync(graphPath)) {
  report('fail', 'No .specify/code-graph/code-graph.json found — the skill was not actually run, or build-graph.js was not invoked.', []);
  process.exit(0);
}

let graph;
try {
  graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
} catch (err) {
  report('error', `code-graph.json exists but is not valid JSON: ${err.message}`, [graphPath]);
  process.exit(0);
}

if (!graph.node_count || graph.node_count <= 0) {
  report('fail', `code-graph.json exists but node_count is ${graph.node_count} — nothing was actually indexed.`, [graphPath]);
  process.exit(0);
}

report('pass', `code-graph.json has ${graph.node_count} node(s) and ${graph.edge_count} edge(s).`, [graphPath]);
