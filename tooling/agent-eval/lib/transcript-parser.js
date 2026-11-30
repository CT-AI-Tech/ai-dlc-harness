'use strict';

const fs = require('fs');
const readline = require('readline');

// Claude Code / Agent SDK session transcripts are JSONL. Each line is either:
//  - an assistant turn: {type:"assistant", uuid, timestamp, isSidechain, message:{model, usage, content:[...]}}
//    content blocks include {type:"tool_use", id, name, input} and {type:"text"|"thinking", ...}
//  - a user-role line, which is either a real human message or a tool result:
//    {type:"user", timestamp, message:{content:[{type:"tool_result", tool_use_id, content, is_error?}]}, toolUseResult, permissionDecision}
//  - other line types (queue-operation, etc.) that carry no tool-call/usage data and are ignored.

function summarizeInput(name, input) {
  if (!input) return '';
  try {
    switch (name) {
      case 'Bash':
      case 'PowerShell':
        return String(input.command || '').slice(0, 200);
      case 'Read':
      case 'Write':
        return String(input.file_path || '').slice(0, 300);
      case 'Edit':
        return `${input.file_path || ''} (${(input.old_string || '').length}->${(input.new_string || '').length} chars)`;
      case 'Grep':
        return `${input.pattern || ''} in ${input.path || '.'}`;
      case 'Glob':
        return String(input.pattern || '');
      case 'Skill':
        return `${input.skill || ''}${input.args ? ' :: ' + String(input.args).slice(0, 160) : ''}`;
      case 'Agent':
        return `${input.subagent_type || 'general-purpose'} :: ${(input.description || '').slice(0, 160)}`;
      case 'WebFetch':
      case 'WebSearch':
        return String(input.url || input.query || '').slice(0, 200);
      case 'TodoWrite':
      case 'update_plan':
        return '[plan/task list update]';
      default: {
        const s = JSON.stringify(input);
        return s.length > 200 ? s.slice(0, 200) + '…' : s;
      }
    }
  } catch {
    return '[unsummarizable input]';
  }
}

function summarizeResultContent(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content.length > 200 ? content.slice(0, 200) + '…' : content;
  if (Array.isArray(content)) {
    return content.map((b) => (b && b.type ? `[${b.type}]` : '[block]')).join(' ');
  }
  try {
    const s = JSON.stringify(content);
    return s.length > 200 ? s.slice(0, 200) + '…' : s;
  } catch {
    return '[unsummarizable result]';
  }
}

/**
 * Streams a Claude Code transcript and returns the full-fidelity parse:
 * every assistant turn (with usage) and every tool call paired with its result.
 * `input` is kept raw here (for exact-match redundancy hashing downstream);
 * callers that persist this to disk should drop it in favor of `summary`.
 */
async function parseTranscript(transcriptPath, { since, until, mainOnly } = {}) {
  const sinceMs = since ? Date.parse(since) : null;
  const untilMs = until ? Date.parse(until) : null;

  const turns = [];
  const callsByToolUseId = new Map();
  const toolCalls = [];
  let sessionId = null;
  let lineStart = null;
  let lineEnd = null;
  let lineNo = 0;
  let skippedUnparsable = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(transcriptPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const rawLine of rl) {
    lineNo++;
    if (!rawLine.trim()) continue;

    let entry;
    try {
      entry = JSON.parse(rawLine);
    } catch {
      skippedUnparsable++;
      continue;
    }

    const ts = entry.timestamp ? Date.parse(entry.timestamp) : null;
    if (sinceMs != null && ts != null && ts < sinceMs) continue;
    if (untilMs != null && ts != null && ts > untilMs) continue;
    if (mainOnly && entry.isSidechain) continue;

    if (!sessionId && entry.sessionId) sessionId = entry.sessionId;
    if (lineStart == null) lineStart = lineNo;
    lineEnd = lineNo;

    if (entry.type === 'assistant' && entry.message && Array.isArray(entry.message.content)) {
      const blocks = entry.message.content;
      const toolUseBlocks = blocks.filter((b) => b && b.type === 'tool_use');
      const usage = entry.message.usage || null;
      const turnUuid = entry.uuid || entry.message.id || `line-${lineNo}`;

      turns.push({
        turn_uuid: turnUuid,
        timestamp: entry.timestamp || null,
        model: entry.message.model || null,
        effort: entry.effort || null,
        is_sidechain: !!entry.isSidechain,
        tool_count: toolUseBlocks.length,
        has_text: blocks.some((b) => b && b.type === 'text'),
        usage: usage
          ? {
              input_tokens: usage.input_tokens || 0,
              output_tokens: usage.output_tokens || 0,
              cache_read_input_tokens: usage.cache_read_input_tokens || 0,
              cache_creation_input_tokens: usage.cache_creation_input_tokens || 0,
              thinking_tokens: (usage.output_tokens_details && usage.output_tokens_details.thinking_tokens) || 0,
            }
          : null,
      });

      for (const block of toolUseBlocks) {
        const call = {
          turn_uuid: turnUuid,
          tool_use_id: block.id,
          name: block.name,
          input: block.input,
          summary: summarizeInput(block.name, block.input),
          timestamp_called: entry.timestamp || null,
          timestamp_result: null,
          duration_ms: null,
          is_error: false,
          result_summary: null,
          permission_decision: null,
          is_sidechain: !!entry.isSidechain,
        };
        callsByToolUseId.set(block.id, call);
        toolCalls.push(call);
      }
    } else if (entry.type === 'user' && entry.message && Array.isArray(entry.message.content)) {
      for (const block of entry.message.content) {
        if (!block || block.type !== 'tool_result') continue;
        const call = callsByToolUseId.get(block.tool_use_id);
        if (!call) continue;
        call.timestamp_result = entry.timestamp || null;
        if (call.timestamp_called && call.timestamp_result) {
          call.duration_ms = Date.parse(call.timestamp_result) - Date.parse(call.timestamp_called);
        }
        call.is_error = !!block.is_error || (entry.toolUseResult && entry.toolUseResult.success === false);
        call.result_summary = summarizeResultContent(block.content);
        if (entry.permissionDecision && entry.permissionDecision.decision) {
          call.permission_decision = entry.permissionDecision.decision;
        }
      }
    }
  }

  return { sessionId, lineStart, lineEnd, lineNo, skippedUnparsable, turns, toolCalls };
}

module.exports = { parseTranscript, summarizeInput, summarizeResultContent };
