#!/usr/bin/env node
/**
 * Minimal, zero-dependency YAML reader for exactly the subset this harness's
 * own config files use: flat scalars, one level (or more) of nested mapping,
 * block sequences of mappings (`- id: ...` followed by indented sibling
 * keys), and inline flow arrays (`[a, b, c]`). No anchors, no multi-line
 * block scalars (`|`/`>`), no tags — deliberately not a general YAML engine.
 *
 * Why this exists instead of `js-yaml`: these hook scripts are invoked
 * directly as `node <script>` by a coding agent's own hook runner (Claude
 * Code, Codex, Devin, Cursor), inside whatever target project a developer
 * happens to be in — there is no guarantee of an `npm install` step, so
 * zero npm dependencies is a hard requirement, the same reasoning
 * tooling/compliance-checks/run-checks.js documents for itself.
 */
"use strict";

/** Strips a trailing `# comment`, but not a `#` inside a quoted string. */
function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inDouble) inSingle = !inSingle;
    else if (c === '"' && !inSingle) inDouble = !inDouble;
    else if (c === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) return line.slice(0, i);
    }
  }
  return line;
}

function indentOf(line) {
  const m = line.match(/^( *)/);
  return m[1].length;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "") return null;
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1);
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
  return s;
}

function parseFlowArray(raw) {
  const s = raw.trim();
  const inner = s.slice(1, -1).trim();
  if (inner === "") return [];
  return inner.split(",").map((part) => parseScalar(part));
}

/** Finds the first unquoted, non-bracketed ": " (or trailing ":") splitting
 *  a `key: value` line — so a quoted value containing ": " (e.g. a URL with
 *  "://") never gets mistaken for the key/value separator. */
function splitKeyValue(content) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (c === "'" && !inDouble) inSingle = !inSingle;
    else if (c === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth--;
      else if (c === ":" && depth === 0 && (i + 1 === content.length || content[i + 1] === " ")) {
        return [content.slice(0, i).trim(), content.slice(i + 1).trim()];
      }
    }
  }
  return [content.trim(), ""];
}

function parseYaml(text) {
  const lines = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const noComment = stripComment(rawLine);
    if (noComment.trim() === "") continue;
    lines.push({ indent: indentOf(noComment), text: noComment.trim() });
  }

  let pos = 0;

  function parseBlock(minIndent) {
    if (pos >= lines.length) return null;
    const indent = lines[pos].indent;
    if (indent < minIndent) return null;
    if (isSequenceLine(lines[pos].text)) return parseSequence(indent);
    return parseMapping(indent);
  }

  function isSequenceLine(t) {
    return t === "-" || t.startsWith("- ");
  }

  function parseSequence(indent) {
    const arr = [];
    while (pos < lines.length && lines[pos].indent === indent && isSequenceLine(lines[pos].text)) {
      const content = lines[pos].text === "-" ? "" : lines[pos].text.slice(2);
      if (content.trim() === "") {
        pos++;
        arr.push(parseBlock(indent + 1));
        continue;
      }
      const [key, rest] = splitKeyValue(content);
      const hasKey = key !== content || rest !== "";
      if (hasKey && content.includes(":")) {
        // Item is a mapping: `content` is its first "key: value" pair, and
        // sibling keys follow as real lines indented to align with where
        // `content` started (two columns past the dash).
        const itemIndent = indent + 2;
        lines[pos] = { indent: itemIndent, text: content };
        arr.push(parseMapping(itemIndent));
        continue;
      }
      arr.push(parseScalar(content));
      pos++;
    }
    return arr;
  }

  function parseMapping(indent) {
    const obj = {};
    while (pos < lines.length && lines[pos].indent === indent && !isSequenceLine(lines[pos].text)) {
      const [key, rest] = splitKeyValue(lines[pos].text);
      pos++;
      if (rest === "") {
        if (pos < lines.length && lines[pos].indent > indent) {
          obj[key] = parseBlock(indent + 1);
        } else {
          obj[key] = null;
        }
      } else if (rest.startsWith("[")) {
        obj[key] = parseFlowArray(rest);
      } else {
        obj[key] = parseScalar(rest);
      }
    }
    return obj;
  }

  const result = parseBlock(0);
  return result === null ? {} : result;
}

module.exports = { parseYaml };
