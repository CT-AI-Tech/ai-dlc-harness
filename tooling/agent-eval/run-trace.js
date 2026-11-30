#!/usr/bin/env node
'use strict';

// CLI: node run-trace.js --transcript <jsonl> (--project <dir> --slug <feature-slug> | --out <file>)
//            [--since <iso>] [--until <iso>] [--main-only]
//
// The orchestrating entrypoint: parses the transcript once, computes metrics
// from the full-fidelity parse, then writes the compact evidence file a
// visual tooling surface (the Journey extension) would read — same role as
// compliance-checks/run-checks.js plays for guardrail evidence, but for agent
// process/efficiency rather than guardrail substance.

const fs = require('fs');
const path = require('path');
const { parseTranscript } = require('./lib/transcript-parser');
const { computeMetrics } = require('./compute-metrics');

function parseArgs(argv) {
  const args = { mainOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--transcript') args.transcript = argv[++i];
    else if (a === '--project') args.project = argv[++i];
    else if (a === '--slug') args.slug = argv[++i];
    else if (a === '--since') args.since = argv[++i];
    else if (a === '--until') args.until = argv[++i];
    else if (a === '--main-only') args.mainOnly = true;
    else if (a === '--out') args.out = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.transcript || !(args.out || (args.project && args.slug))) {
    console.error(
      'Usage: node run-trace.js --transcript <jsonl> (--project <dir> --slug <feature-slug> | --out <file>) ' +
        '[--since <iso>] [--until <iso>] [--main-only]'
    );
    process.exit(1);
  }

  const parsed = await parseTranscript(args.transcript, args);
  const metrics = computeMetrics(parsed);

  const evidence = {
    schema_version: '1.0',
    transcript_source: args.transcript,
    session_id: parsed.sessionId,
    window: {
      since: args.since || null,
      until: args.until || null,
      line_start: parsed.lineStart,
      line_end: parsed.lineEnd,
      main_only: !!args.mainOnly,
    },
    generated_at: new Date().toISOString(),
    tool_calls: parsed.toolCalls.map((c) => ({
      turn_uuid: c.turn_uuid,
      name: c.name,
      summary: c.summary,
      timestamp_called: c.timestamp_called,
      timestamp_result: c.timestamp_result,
      duration_ms: c.duration_ms,
      is_error: c.is_error,
      permission_decision: c.permission_decision,
      is_sidechain: c.is_sidechain,
    })),
    turns: parsed.turns.map((t) => ({
      turn_uuid: t.turn_uuid,
      timestamp: t.timestamp,
      model: t.model,
      effort: t.effort,
      is_sidechain: t.is_sidechain,
      tool_count: t.tool_count,
      usage: t.usage,
    })),
    metrics,
  };

  const json = JSON.stringify(evidence, null, 2);

  let outPath = args.out;
  if (!outPath) {
    const dir = path.join(args.project, '.specify', 'compliance', args.slug);
    fs.mkdirSync(dir, { recursive: true });
    outPath = path.join(dir, 'agent-trace.json');
  }

  fs.writeFileSync(outPath, json);
  console.error(
    `[agent-eval] wrote ${evidence.tool_calls.length} tool call(s) across ${evidence.turns.length} turn(s) to ${outPath}`
  );
  console.error(
    `[agent-eval] ${metrics.unique_tools} unique tool(s), ${metrics.redundant_call_count} redundant call(s), ` +
      `${metrics.error_count} error(s), ${metrics.tokens.total_input + metrics.tokens.total_output} input+output tokens`
  );
}

main().catch((err) => {
  console.error('[agent-eval] run-trace failed:', err.message);
  process.exit(1);
});
