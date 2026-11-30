#!/usr/bin/env node
'use strict';

// CLI: node query-graph.js --graph <code-graph.json> --file <relative/path.ts>
//      node query-graph.js --graph <code-graph.json> --symbol <ExportedName>
//
// Returns ONLY the queried node's immediate neighborhood — what it imports,
// what imports it, and (for --symbol) which files export a matching name —
// instead of an agent grepping or reading the whole codebase to answer "what
// touches this." This is the actual point of building the graph at all: a
// compact, indexed lookup instead of a token-hungry search.

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--graph') args.graph = argv[++i];
    else if (a === '--file') args.file = argv[++i];
    else if (a === '--symbol') args.symbol = argv[++i];
  }
  return args;
}

function normalize(p) {
  return p.split(path.sep).join('/').replace(/^\.\//, '');
}

function queryFile(graph, targetPath) {
  const target = normalize(targetPath);
  const node = graph.nodes.find((n) => n.path === target || n.path.endsWith('/' + target));
  if (!node) {
    return { found: false, message: `No node matching "${targetPath}" in this graph.` };
  }
  const dependsOn = graph.edges.filter((e) => e.from === node.path).map((e) => ({ path: e.to, via: e.specifier }));
  const dependedOnBy = graph.edges.filter((e) => e.to === node.path).map((e) => ({ path: e.from, via: e.specifier }));
  return {
    found: true,
    node,
    depends_on: dependsOn,
    depended_on_by: dependedOnBy,
  };
}

function querySymbol(graph, symbolName) {
  const definedIn = graph.nodes.filter((n) => n.exports.includes(symbolName)).map((n) => n.path);
  if (definedIn.length === 0) {
    return { found: false, message: `No node exports a symbol named "${symbolName}" in this graph.` };
  }
  // Every file that imports FROM one of the defining files — a heuristic
  // proxy for "likely uses this symbol" (the graph doesn't track which named
  // import was actually taken off a multi-export module, only that an import
  // edge to it exists; documented limitation, not silently overclaimed).
  const likelyUsedBy = graph.edges.filter((e) => definedIn.includes(e.to)).map((e) => ({ path: e.from, via: e.specifier }));
  return { found: true, defined_in: definedIn, likely_used_by: likelyUsedBy };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.graph || (!args.file && !args.symbol)) {
    console.error('Usage: node query-graph.js --graph <code-graph.json> (--file <relative/path.ts> | --symbol <ExportedName>)');
    process.exit(1);
  }
  const graph = JSON.parse(fs.readFileSync(args.graph, 'utf8'));
  const result = args.file ? queryFile(graph, args.file) : querySymbol(graph, args.symbol);
  process.stdout.write(JSON.stringify(result, null, 2));
  if (result.found === false) process.exitCode = 1;
}

main();
