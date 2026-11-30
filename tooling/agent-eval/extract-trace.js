#!/usr/bin/env node
'use strict';

// CLI: node extract-trace.js --transcript <path-to-jsonl> [--out <path>] [--since <iso>] [--until <iso>] [--main-only]
// Prints (or writes) the compact, disk-safe trace: tool calls summarized (no raw
// command/file-content payloads) and per-turn token usage. This is the "what
// happened" artifact; compute-metrics.js is the "what does it mean" layer on top.

const fs = require('fs');
const { parseTranscript } = require('./lib/transcript-parser');

function parseArgs(argv) {
  const args = { mainOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--transcript') args.transcript = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--since') args.since = argv[++i];
    else if (a === '--until') args.until = argv[++i];
    else if (a === '--main-only') args.mainOnly = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.transcript) {
    console.error(
      'Usage: node extract-trace.js --transcript <path-to-jsonl> [--out <path>] [--since <iso>] [--until <iso>] [--main-only]'
    );
    process.exit(1);
  }

  const parsed = await parseTranscript(args.transcript, args);

  const trace = {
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
    turns: parsed.turns,
    tool_calls: parsed.toolCalls.map((c) => ({
      turn_uuid: c.turn_uuid,
      name: c.name,
      summary: c.summary,
      timestamp_called: c.timestamp_called,
      timestamp_result: c.timestamp_result,
      duration_ms: c.duration_ms,
      is_error: c.is_error,
      result_summary: c.result_summary,
      permission_decision: c.permission_decision,
      is_sidechain: c.is_sidechain,
    })),
  };

  const json = JSON.stringify(trace, null, 2);
  if (args.out) {
    fs.writeFileSync(args.out, json);
    console.error(
      `[agent-eval] wrote ${trace.tool_calls.length} tool call(s) across ${trace.turns.length} turn(s) to ${args.out}` +
        (parsed.skippedUnparsable ? ` (skipped ${parsed.skippedUnparsable} unparsable line(s))` : '')
    );
  } else {
    process.stdout.write(json);
  }
}

main().catch((err) => {
  console.error('[agent-eval] extract-trace failed:', err.message);
  process.exit(1);
});
