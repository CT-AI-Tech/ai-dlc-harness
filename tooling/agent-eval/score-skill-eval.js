#!/usr/bin/env node
'use strict';

// CLI: node score-skill-eval.js --cases <cases.json> --case-id <id> --trace <agent-trace.json> [--project <dir>]
// Scores ONE eval case against ONE recorded trial (a compact agent-trace.json
// from run-trace.js — run that first against the transcript of an isolated
// session where you asked the case's own `prompt`). For scoring every case
// across multiple trials at once, see run-skill-eval.js.

const fs = require('fs');
const path = require('path');
const { scoreCase } = require('./lib/score-case');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cases') args.cases = argv[++i];
    else if (a === '--case-id') args.caseId = argv[++i];
    else if (a === '--trace') args.trace = argv[++i];
    else if (a === '--project') args.project = argv[++i];
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cases || !args.caseId || !args.trace) {
    console.error('Usage: node score-skill-eval.js --cases <cases.json> --case-id <id> --trace <agent-trace.json> [--project <dir>]');
    process.exit(1);
  }

  const casesFile = JSON.parse(fs.readFileSync(args.cases, 'utf8'));
  const caseDef = (casesFile.cases || []).find((c) => c.id === args.caseId);
  if (!caseDef) {
    console.error(`[skill-eval] no case "${args.caseId}" found in ${args.cases}`);
    process.exit(1);
  }

  const trace = JSON.parse(fs.readFileSync(args.trace, 'utf8'));
  const result = scoreCase(caseDef, trace, {
    skillId: casesFile.skill_id,
    casesDir: path.dirname(path.resolve(args.cases)),
    projectRoot: args.project,
  });

  process.stdout.write(JSON.stringify(result, null, 2));
  console.error(
    `\n[skill-eval] ${result.case_id}: ${result.pass ? 'PASS' : 'FAIL'} ` +
      `(trigger_pass=${result.trigger_pass}, output_pass=${result.output_pass})`
  );
  if (!result.pass) process.exitCode = 1;
}

main();
