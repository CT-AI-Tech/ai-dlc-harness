'use strict';

const fs = require('fs');
const path = require('path');

// Heuristic, regex-based import/export extraction for TS/JS/TSX/JSX — not a
// real AST parse. Deliberately dependency-free (same convention as
// compliance-checks and agent-eval) so this runs against ANY target project
// without needing a parser installed there. Documented limitation: misses
// dynamic `import()` expressions built from variables, re-exports inside
// conditional blocks, and any non-JS/TS language entirely (Python/Java/etc.
// are a known gap, not silently pretended to work).

const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const DEFAULT_EXCLUDES = ['node_modules', 'dist', 'build', 'out', '.git', 'coverage', '.specify'];

const IMPORT_RE = /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const EXPORT_FROM_RE = /\bexport\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const REQUIRE_RE = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

const EXPORT_NAMED_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
const EXPORT_LIST_RE = /\bexport\s*\{([^}]+)\}/g;
const EXPORT_DEFAULT_RE = /\bexport\s+default\b/;

function walkFiles(root, extensions, excludes) {
  const results = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (excludes.includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (extensions.includes(path.extname(entry.name))) {
        results.push(full);
      }
    }
  }
  return results;
}

function extractImports(source) {
  const specifiers = new Set();
  for (const re of [IMPORT_RE, EXPORT_FROM_RE, REQUIRE_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(source))) specifiers.add(m[1]);
  }
  return [...specifiers];
}

function extractExports(source) {
  const names = new Set();
  EXPORT_NAMED_RE.lastIndex = 0;
  let m;
  while ((m = EXPORT_NAMED_RE.exec(source))) names.add(m[1]);
  EXPORT_LIST_RE.lastIndex = 0;
  while ((m = EXPORT_LIST_RE.exec(source))) {
    m[1]
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/).pop().trim())
      .filter(Boolean)
      .forEach((n) => names.add(n));
  }
  const hasDefault = EXPORT_DEFAULT_RE.test(source);
  return { names: [...names], hasDefault };
}

/** Resolves a relative/absolute specifier to a real file under `root`, probing
 *  extensions and `/index.*`. Returns null (an external/package import, or
 *  unresolvable) rather than guessing — an unresolved edge is dropped, never
 *  fabricated as pointing somewhere it doesn't. */
function resolveSpecifier(fromFile, specifier, extensions) {
  if (!specifier.startsWith('.')) return null; // bare/package specifier — external
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [base, ...extensions.map((ext) => base + ext), ...extensions.map((ext) => path.join(base, 'index' + ext))];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/**
 * Builds a heuristic import/export graph for `root`.
 * Returns { nodes: [{id, path, exports, hasDefaultExport, loc}], edges: [{from, to, specifier}], externals: [specifier,...] }
 * `id`/`path`/`from`/`to` are all workspace-relative, forward-slashed.
 */
function extractGraph(root, opts = {}) {
  const extensions = opts.extensions || DEFAULT_EXTENSIONS;
  const excludes = opts.excludes || DEFAULT_EXCLUDES;
  const files = walkFiles(root, extensions, excludes);

  const rel = (abs) => path.relative(root, abs).split(path.sep).join('/');

  const nodes = [];
  const edges = [];
  const externals = new Set();

  for (const file of files) {
    let source;
    try {
      source = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const specifiers = extractImports(source);
    const { names, hasDefault } = extractExports(source);
    nodes.push({
      id: rel(file),
      path: rel(file),
      exports: names,
      hasDefaultExport: hasDefault,
      loc: source.split('\n').length,
    });
    for (const spec of specifiers) {
      const resolved = resolveSpecifier(file, spec, extensions);
      if (resolved) {
        edges.push({ from: rel(file), to: rel(resolved), specifier: spec });
      } else if (!spec.startsWith('.')) {
        externals.add(spec);
      }
    }
  }

  return { nodes, edges, externals: [...externals].sort() };
}

module.exports = { extractGraph, walkFiles, extractImports, extractExports, resolveSpecifier, DEFAULT_EXTENSIONS, DEFAULT_EXCLUDES };
