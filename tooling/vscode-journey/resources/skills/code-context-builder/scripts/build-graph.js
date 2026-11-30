#!/usr/bin/env node
'use strict';

// CLI: node build-graph.js --project <dir> [--out <file>] [--extensions .ts,.tsx,...] [--excludes node_modules,dist,...]
// Writes a heuristic import/export graph of a codebase — nodes = source files
// (with their exported symbol names), edges = resolved local import
// relationships. Default output: <project>/.specify/code-graph/code-graph.json
// (same evidence-directory convention as the rest of this harness), or
// --out for a specific path / stdout.

const fs = require('fs');
const path = require('path');
const { extractGraph, DEFAULT_EXTENSIONS, DEFAULT_EXCLUDES } = require('./lib/extract-graph');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') args.project = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--extensions') args.extensions = argv[++i].split(',');
    else if (a === '--excludes') args.excludes = argv[++i].split(',');
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) {
    console.error('Usage: node build-graph.js --project <dir> [--out <file>] [--extensions .ts,.tsx] [--excludes node_modules,dist]');
    process.exit(1);
  }
  const projectRoot = path.resolve(args.project);
  const extensions = args.extensions || DEFAULT_EXTENSIONS;
  const excludes = args.excludes || DEFAULT_EXCLUDES;

  const graph = extractGraph(projectRoot, { extensions, excludes });

  const output = {
    schema_version: '1.0',
    project_root: projectRoot,
    generated_at: new Date().toISOString(),
    extraction_method: 'heuristic-regex',
    extensions_scanned: extensions,
    excluded_dirs: excludes,
    node_count: graph.nodes.length,
    edge_count: graph.edges.length,
    external_package_count: graph.externals.length,
    nodes: graph.nodes,
    edges: graph.edges,
    externals: graph.externals,
  };

  const json = JSON.stringify(output, null, 2);
  let outPath = args.out;
  if (!outPath) {
    const dir = path.join(projectRoot, '.specify', 'code-graph');
    fs.mkdirSync(dir, { recursive: true });
    outPath = path.join(dir, 'code-graph.json');
  }
  if (outPath === '-') {
    process.stdout.write(json);
    return;
  }
  fs.writeFileSync(outPath, json);
  console.error(
    `[code-context-builder] ${output.node_count} file(s), ${output.edge_count} resolved local import edge(s), ${output.external_package_count} external package(s) -> ${outPath}`
  );
}

main();
