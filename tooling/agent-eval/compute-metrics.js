#!/usr/bin/env node
'use strict';

// CLI: node compute-metrics.js --transcript <path-to-jsonl> [--since <iso>] [--until <iso>] [--main-only]
// Deterministic, mechanical process metrics only — no judgment calls. Anything
// requiring "was this the right decision" is explicitly out of scope here; that
// is a separate LLM-judge pass layered on top of this, same two-tier split as
// the guardrail checks.

const { parseTranscript } = require('./lib/transcript-parser');

function hashInput(input) {
  try {
    return JSON.stringify(input);
  } catch {
    return String(input);
  }
}

function computeMetrics(parsed) {
  const { toolCalls, turns } = parsed;

  const byTool = {};
  for (const c of toolCalls) {
    byTool[c.name] = (byTool[c.name] || 0) + 1;
  }

  // Exact-match redundancy only: same tool, byte-identical input, called more
  // than once. Fuzzy/semantic redundancy ("asked the same thing two ways") is a
  // judgment call, not a deterministic one — left to a future LLM-judge pass.
  const groups = new Map();
  for (const c of toolCalls) {
    const key = `${c.name}::${hashInput(c.input)}`;
    if (!groups.has(key)) {
      groups.set(key, { name: c.name, input_summary: c.summary, count: 0, timestamps: [] });
    }
    const g = groups.get(key);
    g.count++;
    g.timestamps.push(c.timestamp_called);
  }
  const redundantCalls = [...groups.values()]
    .filter((g) => g.count > 1)
    .sort((a, b) => b.count - a.count)
    .map((g) => ({ name: g.name, input_summary: g.input_summary, count: g.count, timestamps: g.timestamps }));

  const errors = toolCalls
    .filter((c) => c.is_error)
    .map((c) => ({ name: c.name, summary: c.summary, timestamp: c.timestamp_called }));

  const tokens = turns.reduce(
    (acc, t) => {
      if (!t.usage) return acc;
      acc.total_input += t.usage.input_tokens;
      acc.total_output += t.usage.output_tokens;
      acc.total_cache_read += t.usage.cache_read_input_tokens;
      acc.total_cache_creation += t.usage.cache_creation_input_tokens;
      acc.total_thinking += t.usage.thinking_tokens;
      return acc;
    },
    { total_input: 0, total_output: 0, total_cache_read: 0, total_cache_creation: 0, total_thinking: 0 }
  );
  tokens.turns_counted = turns.filter((t) => t.usage).length;

  const callTimestamps = toolCalls.map((c) => c.timestamp_called).filter(Boolean).map(Date.parse);
  const durationMsTotal = callTimestamps.length ? Math.max(...callTimestamps) - Math.min(...callTimestamps) : 0;

  return {
    total_tool_calls: toolCalls.length,
    unique_tools: Object.keys(byTool).length,
    by_tool: byTool,
    redundant_calls: redundantCalls,
    redundant_call_count: redundantCalls.reduce((n, g) => n + (g.count - 1), 0),
    errors,
    error_count: errors.length,
    tokens,
    total_turns: turns.length,
    avg_tool_calls_per_turn: turns.length ? Number((toolCalls.length / turns.length).toFixed(2)) : 0,
    duration_ms_total: durationMsTotal,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const args = { mainOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--transcript') args.transcript = argv[++i];
    else if (a === '--since') args.since = argv[++i];
    else if (a === '--until') args.until = argv[++i];
    else if (a === '--main-only') args.mainOnly = true;
  }
  if (!args.transcript) {
    console.error('Usage: node compute-metrics.js --transcript <path-to-jsonl> [--since <iso>] [--until <iso>] [--main-only]');
    process.exit(1);
  }
  const parsed = await parseTranscript(args.transcript, args);
  process.stdout.write(JSON.stringify(computeMetrics(parsed), null, 2));
}

module.exports = { computeMetrics };

if (require.main === module) {
  main().catch((err) => {
    console.error('[agent-eval] compute-metrics failed:', err.message);
    process.exit(1);
  });
}
