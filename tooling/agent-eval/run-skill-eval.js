#!/usr/bin/env node
'use strict';

// CLI: node run-skill-eval.js --cases <cases.json> --traces-dir <dir> [--project <dir>] [--out <file>]
//
// Batch-scores every case in cases.json against however many recorded trials
// exist for it under --traces-dir, aggregating a pass rate per case — the
// talk's own "3-6 repeats per case, because a first-run success may not
// recur." Trial files are matched by naming convention:
//   <case-id>.json              (a single trial)
//   <case-id>.trial<N>.json     (one of several trials)
// Each file is a compact agent-trace.json from run-trace.js, one per
// isolated session. A case with no matching trial files is reported as
// "no-trials-found", never silently skipped or scored as a pass.

const fs = require('fs');
const path = require('path');
const { scoreCase } = require('./lib/score-case');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cases') args.cases = argv[++i];
    else if (a === '--traces-dir') args.tracesDir = argv[++i];
    else if (a === '--project') args.project = argv[++i];
    else if (a === '--out') args.out = argv[++i];
  }
  return args;
}

function trialFilesFor(caseId, allFiles) {
  return allFiles
    .filter((f) => f === `${caseId}.json` || f.startsWith(`${caseId}.trial`))
    .sort();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cases || !args.tracesDir) {
    console.error('Usage: node run-skill-eval.js --cases <cases.json> --traces-dir <dir> [--project <dir>] [--out <file>]');
    process.exit(1);
  }

  const casesFile = JSON.parse(fs.readFileSync(args.cases, 'utf8'));
  const casesDir = path.dirname(path.resolve(args.cases));
  const allFiles = fs.readdirSync(args.tracesDir).filter((f) => f.endsWith('.json'));

  const report = {
    schema_version: '1.0',
    skill_id: casesFile.skill_id,
    cases_file: args.cases,
    traces_dir: args.tracesDir,
    generated_at: new Date().toISOString(),
    cases: [],
  };

  for (const caseDef of casesFile.cases || []) {
    const trialFiles = trialFilesFor(caseDef.id, allFiles);
    if (trialFiles.length === 0) {
      report.cases.push({ case_id: caseDef.id, should_trigger: !!caseDef.should_trigger, trials_run: 0, status: 'no-trials-found' });
      continue;
    }
    const trials = trialFiles.map((f) => {
      const trace = JSON.parse(fs.readFileSync(path.join(args.tracesDir, f), 'utf8'));
      return { trial_file: f, ...scoreCase(caseDef, trace, { skillId: casesFile.skill_id, casesDir, projectRoot: args.project }) };
    });
    const trialsPassed = trials.filter((t) => t.pass).length;
    report.cases.push({
      case_id: caseDef.id,
      should_trigger: !!caseDef.should_trigger,
      trials_run: trials.length,
      trials_passed: trialsPassed,
      pass_rate: Number((trialsPassed / trials.length).toFixed(2)),
      trials,
    });
  }

  const withTrials = report.cases.filter((c) => c.trials_run > 0);
  report.summary = {
    total_cases: report.cases.length,
    cases_with_trials: withTrials.length,
    cases_fully_passing: withTrials.filter((c) => c.pass_rate === 1).length,
    cases_with_no_trials: report.cases.length - withTrials.length,
  };

  const json = JSON.stringify(report, null, 2);
  if (args.out) {
    fs.writeFileSync(args.out, json);
    console.error(
      `[skill-eval] ${report.summary.cases_fully_passing}/${report.summary.cases_with_trials} case(s) fully passing ` +
        `(${report.summary.cases_with_no_trials} with no trials recorded yet) -> ${args.out}`
    );
  } else {
    process.stdout.write(json);
  }
}

main();
