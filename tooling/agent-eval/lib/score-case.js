'use strict';

const path = require('path');
const { execFileSync } = require('child_process');

// Scores one skill-eval case (per "Don't Ship Skills Without Evals",
// Philipp Schmid, AI Engineer Europe 2026) against one recorded trial — a
// compact agent-trace.json produced by run-trace.js, NOT the raw session
// transcript. Two separate pass/fail axes, never collapsed into one:
//   - trigger_pass: did the skill fire when it should, and NOT fire when it
//     shouldn't — a diagnostic read directly off the trace's own tool_calls.
//   - output_pass: did the result check out — a best-effort text scan of the
//     trace's own (already-truncated) summaries, optionally backed by a real
//     on-disk artifact_check for skills whose output is a file, not prose.

/** True if a `Skill` tool_use for exactly this skill id appears anywhere in
 *  the trace. Compact trace summaries for Skill calls are written by
 *  transcript-parser.js as "<skill-id> :: <args>", so the id is always the
 *  text before the first " :: " — this never needs the raw transcript. */
function didSkillTrigger(trace, skillId) {
  return (trace.tool_calls || []).some(
    (c) => c.name === 'Skill' && typeof c.summary === 'string' && c.summary.split(' :: ')[0].trim() === skillId
  );
}

/** Every checkable string the compact trace carries — tool name + its
 *  (already ~200-char-truncated) call summary and result summary. This is a
 *  best-effort corpus, not the full session: a compact trace deliberately
 *  doesn't keep full tool output, so a required/forbidden pattern can miss
 *  content that lived in a truncated or omitted part of a real result. Use
 *  expected_checks.artifact_check for anything that needs the real artifact,
 *  not a scan of truncated summaries. */
function textCorpusFromTrace(trace) {
  return (trace.tool_calls || [])
    .map((c) => `${c.name} ${c.summary || ''} ${c.result_summary || ''}`)
    .join('\n');
}

function checkPatterns(corpus, patterns, mode) {
  const results = (patterns || []).map((p) => {
    let re;
    try {
      re = new RegExp(p, 'i');
    } catch (err) {
      return { pattern: p, matched: false, error: `invalid regex: ${err.message}` };
    }
    return { pattern: p, matched: re.test(corpus) };
  });
  const ok = mode === 'required' ? results.every((r) => r.matched && !r.error) : results.every((r) => !r.matched && !r.error);
  return { ok, results };
}

/** Runs a deterministic artifact-check script — same {result, message, files}
 *  contract as tooling/compliance-checks' guardrail scripts, reused rather
 *  than inventing a second output-checking convention. Never throws: a
 *  script that fails to run scores as "error", same as a genuine fail would
 *  block output_pass, but the reason is visible in the returned message.
 *
 *  `checkDef.script` is resolved relative to `casesDir` (the directory
 *  holding cases.json, i.e. the skill's own evals/ folder) — the check
 *  script ships WITH the skill, it does not live inside whatever project is
 *  being evaluated. `projectRoot` is passed to the script as its own first
 *  argument, exactly like run-checks.js already does for guardrail scripts. */
function runArtifactCheck(checkDef, casesDir, projectRoot) {
  if (!checkDef || !checkDef.script) return null;
  if (!projectRoot) {
    return { result: 'error', message: 'artifact_check is registered but no --project was given to resolve it against.' };
  }
  const scriptPath = path.isAbsolute(checkDef.script) ? checkDef.script : path.join(casesDir || '.', checkDef.script);
  try {
    const out = execFileSync(process.execPath, [scriptPath, projectRoot, ...(checkDef.args || [])], {
      timeout: 30000,
      encoding: 'utf8',
    }).trim();
    const lastLine = out.split('\n').filter(Boolean).pop() || '{}';
    const parsed = JSON.parse(lastLine);
    return { result: parsed.result, message: parsed.message, files: parsed.files || [] };
  } catch (err) {
    return { result: 'error', message: `artifact_check failed to run: ${err.message}` };
  }
}

/**
 * Scores one case against one trial. `opts.skillId` overrides caseDef's own
 * (cases.json carries skill_id once at the file level, not per case).
 * `opts.casesDir` and `opts.projectRoot` are required only if the case
 * registers an artifact_check; omit either and that check reports "error",
 * never fabricates a pass.
 */
function scoreCase(caseDef, trace, opts = {}) {
  const skillId = opts.skillId || caseDef.skill_id;
  const triggered = didSkillTrigger(trace, skillId);
  const trigger_pass = triggered === !!caseDef.should_trigger;

  const corpus = textCorpusFromTrace(trace);
  const checks = caseDef.expected_checks || {};
  const requiredResult = checkPatterns(corpus, checks.required, 'required');
  const forbiddenResult = checkPatterns(corpus, checks.forbidden, 'forbidden');
  const artifactResult = runArtifactCheck(checks.artifact_check, opts.casesDir, opts.projectRoot);
  // No artifact_check registered at all means nothing to block on; a
  // registered one that didn't return "pass" does block.
  const artifact_pass = !checks.artifact_check || (artifactResult && artifactResult.result === 'pass');

  const output_pass = requiredResult.ok && forbiddenResult.ok && artifact_pass;

  return {
    case_id: caseDef.id,
    triggered,
    should_trigger: !!caseDef.should_trigger,
    trigger_pass,
    output_pass,
    pass: trigger_pass && output_pass,
    details: {
      required: requiredResult.results,
      forbidden: forbiddenResult.results,
      artifact_check: artifactResult,
      text_scanned_chars: corpus.length,
    },
  };
}

module.exports = { scoreCase, didSkillTrigger, textCorpusFromTrace, checkPatterns, runArtifactCheck };
