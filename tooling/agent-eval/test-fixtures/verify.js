// Plain-node verification script for the skill-eval scorer.
// Run from tooling/agent-eval/: node test-fixtures/verify.js
const fs = require('fs');
const path = require('path');
const { scoreCase } = require('../lib/score-case');

const assert = (cond, msg) => {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
};

const casesPath = path.join(__dirname, '..', '..', 'code-context-builder', 'evals', 'cases.json');
const casesFile = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
const casesDir = path.dirname(casesPath);
const findCase = (id) => casesFile.cases.find((c) => c.id === id);

const loadTrace = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'traces', `${name}.json`), 'utf8'));

const projectWithGraph = path.join(__dirname, 'fixture-project');
const projectWithoutGraph = __dirname; // no .specify/code-graph here

console.log('--- real cases.json loaded ---');
assert(casesFile.skill_id === 'code-context-builder', 'cases.json must declare its skill_id');
assert(casesFile.cases.length === 4, 'expected 4 real eval cases for code-context-builder');

console.log('\n--- positive case, correctly triggered, graph actually produced ---');
const r1 = scoreCase(findCase('positive-dependency-question'), loadTrace('triggered-with-graph'), {
  skillId: casesFile.skill_id,
  casesDir,
  projectRoot: projectWithGraph,
});
console.log(JSON.stringify(r1, null, 2));
assert(r1.trigger_pass === true, 'skill triggered and should_trigger=true must give trigger_pass=true');
assert(r1.details.artifact_check.result === 'pass', 'artifact_check must find the real fixture code-graph.json and pass');
assert(r1.output_pass === true, 'required pattern present, no forbidden, artifact pass -> output_pass=true');
assert(r1.pass === true, 'a fully correct trial must pass overall');

console.log('\n--- positive case, but the skill never fired (false negative) ---');
const r2 = scoreCase(findCase('positive-dependency-question'), loadTrace('not-triggered'), {
  skillId: casesFile.skill_id,
  casesDir,
  projectRoot: projectWithGraph,
});
assert(r2.triggered === false, 'the fixture trace genuinely has no Skill call');
assert(r2.trigger_pass === false, 'should_trigger=true but nothing fired -> trigger_pass=false');
assert(r2.pass === false, 'a missed trigger must fail overall regardless of anything else');

console.log('\n--- positive case, triggered, but no artifact was actually produced ---');
const r3 = scoreCase(findCase('positive-dependency-question'), loadTrace('triggered-no-graph'), {
  skillId: casesFile.skill_id,
  casesDir,
  projectRoot: projectWithoutGraph,
});
assert(r3.trigger_pass === true, 'the skill did fire this time');
assert(r3.details.artifact_check.result === 'fail', 'no code-graph.json exists at this project root -> artifact_check must fail, not pass by default');
assert(r3.output_pass === false, 'a failed artifact_check must fail output_pass even though the skill triggered correctly');
assert(r3.pass === false, 'triggering correctly is not enough on its own if the real output was never produced');

console.log('\n--- negative case, correctly silent ---');
const r4 = scoreCase(findCase('negative-unrelated-naming'), loadTrace('not-triggered'), {
  skillId: casesFile.skill_id,
  casesDir,
});
assert(r4.triggered === false && r4.trigger_pass === true, 'should_trigger=false and nothing fired -> trigger_pass=true');
assert(r4.output_pass === true, 'no forbidden skill/script names appear in an unrelated session -> output_pass=true');
assert(r4.pass === true, 'a correctly-silent negative case must pass');

console.log('\n--- negative case, but the skill wrongly fired (false positive) ---');
const r5 = scoreCase(findCase('negative-unrelated-naming'), loadTrace('false-positive-trigger'), {
  skillId: casesFile.skill_id,
  casesDir,
});
assert(r5.triggered === true && r5.trigger_pass === false, 'should_trigger=false but it fired anyway -> trigger_pass=false');
assert(
  r5.details.forbidden.some((f) => f.pattern === 'code-context-builder' && f.matched === true),
  "the forbidden pattern check must independently catch the skill's own name appearing in the trace"
);
assert(r5.output_pass === false, 'a forbidden pattern match must fail output_pass on its own, independent of trigger_pass');
assert(r5.pass === false, 'both axes must correctly fail together here, not just one masking the other');

console.log('\nAll score-case assertions passed (positive/negative x correct/incorrect, plus artifact_check gating).');

console.log('\n--- run-skill-eval.js: multi-trial aggregation ---');
const { execFileSync } = require('child_process');
const scratchTracesDir = path.join(__dirname, 'run-eval-scratch');
fs.rmSync(scratchTracesDir, { recursive: true, force: true });
fs.mkdirSync(scratchTracesDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'traces', 'triggered-with-graph.json'), path.join(scratchTracesDir, 'positive-dependency-question.trial1.json'));
fs.copyFileSync(path.join(__dirname, 'traces', 'not-triggered.json'), path.join(scratchTracesDir, 'positive-dependency-question.trial2.json'));
fs.copyFileSync(path.join(__dirname, 'traces', 'not-triggered.json'), path.join(scratchTracesDir, 'negative-unrelated-naming.json'));
// negative-generic-howto deliberately gets zero trial files, to test that path.

const out = execFileSync(
  process.execPath,
  [
    path.join(__dirname, '..', 'run-skill-eval.js'),
    '--cases', path.join(__dirname, '..', '..', 'code-context-builder', 'evals', 'cases.json'),
    '--traces-dir', scratchTracesDir,
    '--project', projectWithGraph,
  ],
  { encoding: 'utf8' }
);
const report = JSON.parse(out);
console.log(JSON.stringify(report.summary, null, 2));

const posCase = report.cases.find((c) => c.case_id === 'positive-dependency-question');
assert(posCase.trials_run === 2, 'expected 2 trial files for positive-dependency-question');
assert(posCase.trials_passed === 1, 'exactly one of the two trials (the real trigger) should pass');
assert(posCase.pass_rate === 0.5, 'pass_rate must be 1 passed / 2 trials = 0.5');

const negCase = report.cases.find((c) => c.case_id === 'negative-unrelated-naming');
assert(negCase.trials_run === 1 && negCase.pass_rate === 1, 'the single silent trial for this negative case must fully pass');

const noTrialsCase = report.cases.find((c) => c.case_id === 'negative-generic-howto');
assert(noTrialsCase.status === 'no-trials-found', 'a case with zero trial files must be reported as no-trials-found, never silently skipped or scored as passing');

assert(report.summary.total_cases === 4, 'summary must count all 4 cases from cases.json');
// This fixture run only seeded trial files for 2 of the 4 real cases
// (positive-dependency-question, negative-unrelated-naming) — the other two
// (positive-symbol-lookup, negative-generic-howto) are genuinely untested
// here, and must be reported as such, not silently dropped from the summary.
assert(report.summary.cases_with_trials === 2, 'exactly 2 of the 4 real cases have seeded trial files in this fixture run');
assert(report.summary.cases_with_no_trials === 2, 'the other 2 real cases must be reported as having no trials, not ignored');

fs.rmSync(scratchTracesDir, { recursive: true, force: true });
console.log('\nAll run-skill-eval.js aggregation assertions passed.');
