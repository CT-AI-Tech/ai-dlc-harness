// Plain-node verification script — no vscode API involved.
// Run from tooling/vscode-journey/: node test-fixtures/verify.js
const fs = require("fs");
const path = require("path");
const {
  buildJourneyModel,
  installBundledSkillIfNeeded,
  loadGuardrailIndex,
  filterAutomatedCheckGuardrails,
  runAutomatedChecks,
  writeAutomatedChecksReport,
  loadAutomatedChecksReport,
  ensureAtlassianMcpConfig,
  ensureClaudeCodeHooksConfigured,
  ensureDevinHooksConfigured,
  ensureHarnessCheckout,
  githubCodeloadZipUrl,
  findSkillRoots,
  loadSkills,
} = require("../out/dataSources");

const projectRoot = path.join(__dirname, "sample-project");
const model = buildJourneyModel(projectRoot);

console.log(JSON.stringify(model, null, 2));

console.log("\n--- sanity checks ---");
console.log("featureDirectory:", model.featureDirectory);
console.log("slug:", model.slug);
console.log("compliance loaded:", !!model.compliance);
console.log("guardrails matched:", model.guardrails.length);
console.log(
  "guardrails by status:",
  model.guardrails.map((g) => `${g.id}:${g.evidence ? g.evidence.status : "unchecked"}`)
);
console.log("flightPlan loaded:", !!model.flightPlan, "nodes:", model.flightPlan?.nodes?.length);
console.log("artifacts:", model.artifacts);
console.log("notes:", model.notes);

console.log("\n--- feature switcher checks ---");
console.log("isActiveFeature (default, no override):", model.isActiveFeature);
console.log(
  "availableFeatures:",
  model.availableFeatures.map((f) => `${f.slug} (spec:${f.hasSpec} plan:${f.hasPlan} fp:${f.hasFlightPlan})`)
);
const assert = (cond, msg) => {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
};
assert(model.availableFeatures.length === 2, "expected 2 fixture features");
assert(model.isActiveFeature === true, "default model should be the active feature");

const overridden = buildJourneyModel(projectRoot, "specs/002-second-feature");
console.log(
  "override to 002-second-feature -> featureDirectory:",
  overridden.featureDirectory,
  "isActiveFeature:",
  overridden.isActiveFeature
);
assert(overridden.isActiveFeature === false, "viewing a non-pointer feature must report isActiveFeature=false");
assert(overridden.slug === "002-second-feature", "override must actually switch which feature loads");

console.log("\nAll feature-switcher assertions passed.");

console.log("\n--- dev view ---");
const devModel = buildJourneyModel(projectRoot, null, "dev");
console.log("viewMode:", devModel.viewMode);
console.log("flightPlan loaded (should be null — dev view skips it):", devModel.flightPlan);
console.log(
  "guardrails (development+review phases):",
  devModel.guardrails.map((g) => `${g.id} tasks=${JSON.stringify(g.evidence?.related_tasks || [])} files=${JSON.stringify(g.evidence?.related_files || [])}`)
);
assert(devModel.viewMode === "dev", "viewMode must round-trip");
assert(devModel.flightPlan === null, "dev view must not load flightPlan");
const sdlc = devModel.guardrails.find((g) => g.id === "GR-MD-SDLC-001");
assert(!!sdlc, "GR-MD-SDLC-001 (development phase) must be in the dev view");
assert(sdlc.evidence?.related_files?.includes("src/integration/payer-retry.ts"), "related_files must round-trip from evidence");
const trace = devModel.guardrails.find((g) => g.id === "GR-MD-TRACE-001");
assert(!!trace, "GR-MD-TRACE-001 (review phase) must be in the dev view too");
assert(!devModel.guardrails.some((g) => g.id === "GR-MD-CLASS-001"), "constitution-phase guardrails must NOT be in the dev view");

console.log("\n--- qa view ---");
const qaModel = buildJourneyModel(projectRoot, null, "qa");
console.log("viewMode:", qaModel.viewMode);
console.log("testResults:", qaModel.testResults.map((r) => `${r.user_story} #${r.scenario_index}: ${r.status}`));
console.log(
  "guardrails (review phase only):",
  qaModel.guardrails.map((g) => g.id)
);
assert(qaModel.testResults.length === 4, "expected 4 fixture test-result entries");
// GR-GEN-AUDIT-001 is lifecycle_phase: cross-cutting, so it correctly shows up
// in every phase filter, QA's included — only GR-MD-TRACE-001 is "review"
// specifically, and no constitution/development-only guardrail should appear.
const qaAllowedIds = new Set(["GR-MD-TRACE-001", "GR-GEN-AUDIT-001", "GR-ENG-TESTHONESTY-001"]);
assert(
  qaModel.guardrails.every((g) => qaAllowedIds.has(g.id)),
  "qa view must show only review-phase (+ cross-cutting) guardrails"
);
assert(qaModel.guardrails.some((g) => g.id === "GR-MD-TRACE-001"), "GR-MD-TRACE-001 must be in the qa view");
assert(!qaModel.guardrails.some((g) => g.id === "GR-MD-CLASS-001" || g.id === "GR-MD-SDLC-001"), "constitution/development-only guardrails must not leak into qa view");
assert(qaModel.testResults.some((r) => r.status === "failed"), "fixture must include a failed scenario");
assert(qaModel.testResults.some((r) => r.status === "not_verified"), "fixture must include a not_verified scenario");

console.log("\nAll dev/qa view-mode assertions passed.");

console.log("\n--- engineering-standards category split ---");
const engGuardrails = devModel.guardrails.filter((g) => g.category === "engineering");
const regGuardrails = devModel.guardrails.filter((g) => g.category !== "engineering");
console.log("engineering:", engGuardrails.map((g) => g.id));
console.log("regulatory:", regGuardrails.map((g) => g.id));
assert(engGuardrails.length === 2, "expected 2 engineering-category guardrails in dev view (GR-ENG-SECRETS-001, GR-ENG-TESTHONESTY-001)");
assert(engGuardrails.some((g) => g.id === "GR-ENG-SECRETS-001"), "GR-ENG-SECRETS-001 must be categorized as engineering");
assert(regGuardrails.every((g) => g.category !== "engineering"), "regulatory bucket must not contain engineering guardrails");
assert(!regGuardrails.some((g) => g.id.startsWith("GR-ENG-")), "no GR-ENG- guardrail should leak into the regulatory bucket");

console.log("\nAll engineering-category assertions passed.");

console.log("\n--- finding + evidence_refs (the \"why\" and \"proof\") ---");
const secretsGuardrail = devModel.guardrails.find((g) => g.id === "GR-ENG-SECRETS-001");
assert(!!secretsGuardrail.evidence?.finding, "GR-ENG-SECRETS-001 must carry a finding explaining why its status was assigned");
assert(
  secretsGuardrail.evidence.evidence_refs?.includes("src/config/secrets.ts"),
  "GR-ENG-SECRETS-001's evidence_refs must round-trip from the fixture"
);
const flaggedCyber = qaModel.guardrails
  .concat(buildJourneyModel(projectRoot, null, "architect").guardrails)
  .find((g) => g.id === "GR-MD-CYBER-001");
console.log("GR-MD-CYBER-001 finding:", flaggedCyber?.evidence?.finding);
assert(flaggedCyber?.evidence?.finding === "SBOM present, but threat model section still a placeholder.", "flagged guardrail's finding must round-trip exactly");

const testHonestyGuardrail = qaModel.guardrails.find((g) => g.id === "GR-ENG-TESTHONESTY-001");
assert(testHonestyGuardrail.evidence.evidence_refs.length === 2, "GR-ENG-TESTHONESTY-001 must carry both a log path and a PR URL");
assert(testHonestyGuardrail.evidence.evidence_refs.some((r) => r.startsWith("https://")), "a URL-form evidence_ref must round-trip unchanged");

const firstScenario = qaModel.testResults.find((r) => r.scenario_index === 1 && r.user_story.includes("prior authorization"));
assert(firstScenario.evidence_refs?.length === 1, "test-results.json entries must also support evidence_refs");

console.log("\nAll finding/evidence_refs assertions passed.");

console.log("\n--- project-level (constitution-phase, pre-feature) evidence ---");
// Fixture adds .specify/compliance/sample-project/ (the project's own folder
// name, matching what the real agent improvised against ehr-demo) alongside
// the per-feature .specify/compliance/001-sample/ — this must NOT be mistaken
// for a feature slug just because it's a sibling directory.
console.log(
  "architect projectLevelGuardrails:",
  model.projectLevelGuardrails.map((g) => `${g.id}:${g.evidence ? g.evidence.status : "unchecked"}`)
);
assert(model.projectLevelGuardrails.length === 3, "expected 3 constitution-phase guardrails for vertical medical-devices (GR-MD-CLASS-001, GR-MD-CYBER-001, GR-GEN-AUDIT-001)");
const classGuardrail = model.projectLevelGuardrails.find((g) => g.id === "GR-MD-CLASS-001");
assert(classGuardrail?.evidence?.status === "passed", "GR-MD-CLASS-001 must round-trip as passed from the project-level evidence file");
assert(classGuardrail.evidence.evidence_refs?.includes("docs/regulatory/samd-classification.md"), "project-level evidence_refs must round-trip too");
const auditGuardrail = model.projectLevelGuardrails.find((g) => g.id === "GR-GEN-AUDIT-001");
assert(auditGuardrail?.evidence?.status === "flagged", "GR-GEN-AUDIT-001 must round-trip as flagged");
const cyberGuardrail = model.projectLevelGuardrails.find((g) => g.id === "GR-MD-CYBER-001");
assert(cyberGuardrail && cyberGuardrail.evidence === null, "GR-MD-CYBER-001 has no evidence entry in the fixture — must show as not-yet-checked, not be dropped");
assert(
  !model.projectLevelGuardrails.some((g) => g.id === "GR-MD-SDLC-001" || g.id === "GR-MD-TRACE-001"),
  "development/review-phase guardrails must not leak into the constitution-phase rail"
);

// Dev/QA views don't show this rail at all — it would just be noise there.
assert(devModel.projectLevelGuardrails.length === 0, "dev view must not load projectLevelGuardrails");
assert(qaModel.projectLevelGuardrails.length === 0, "qa view must not load projectLevelGuardrails");

console.log("\nAll project-level evidence assertions passed.");

console.log("\n--- scorecard ---");
// Architect's scorecard counts BOTH guardrails (6: CLASS/CYBER/SDLC/UX-004/
// AUDIT/SECRETS) and projectLevelGuardrails (3: CLASS/CYBER/AUDIT) — so
// CLASS-001 and CYBER-001, each checked at both the project level and again
// for this specific feature, are deliberately counted twice (two real cards
// on screen, two real evidence entries, not one guardrail deduplicated).
console.log("architect scorecard:", JSON.stringify(model.scorecard));
assert(model.scorecard.tests === null, "architect view must not score tests");
assert(
  JSON.stringify(model.scorecard.guardrails) ===
    JSON.stringify({ passed: 4, flagged: 2, blocked: 1, notChecked: 2, scriptVerified: 1 }),
  "architect guardrail scorecard must combine guardrails+projectLevelGuardrails (4 passed/2 flagged/1 blocked/2 not-checked/1 script-verified)"
);

console.log("dev scorecard:", JSON.stringify(devModel.scorecard));
assert(devModel.scorecard.tests === null, "dev view must not score tests");
assert(
  JSON.stringify(devModel.scorecard.guardrails) ===
    JSON.stringify({ passed: 3, flagged: 1, blocked: 1, notChecked: 1, scriptVerified: 1 }),
  "dev guardrail scorecard must count only its own 6 guardrails (3 passed/1 flagged/1 blocked/1 not-checked/1 script-verified)"
);

console.log("qa scorecard:", JSON.stringify(qaModel.scorecard));
assert(
  JSON.stringify(qaModel.scorecard.guardrails) ===
    JSON.stringify({ passed: 1, flagged: 1, blocked: 1, notChecked: 0, scriptVerified: 0 }),
  "qa guardrail scorecard must count only its own 3 guardrails (1 passed/1 flagged/1 blocked/0 not-checked/0 script-verified — GR-MD-SDLC-001 is development phase, not in qa's review+cross-cutting filter)"
);
assert(
  JSON.stringify(qaModel.scorecard.tests) === JSON.stringify({ passed: 1, failed: 1, notVerified: 1, notImplemented: 1 }),
  "qa test scorecard must count all 4 fixture test-result entries by status"
);

console.log("\nAll scorecard assertions passed.");

console.log("\n--- deterministic-check verification (automated_checks + verification/check_results) ---");
// GR-MD-SDLC-001 has a registered check AND evidence marking it script-verified.
const sdlcDev = devModel.guardrails.find((g) => g.id === "GR-MD-SDLC-001");
assert(
  JSON.stringify(sdlcDev.automated_checks) === JSON.stringify(["safety-class-tag-present"]),
  "GR-MD-SDLC-001's automated_checks must round-trip from the guardrail index"
);
assert(sdlcDev.evidence?.verification === "automated", "GR-MD-SDLC-001's evidence must round-trip verification=automated");
assert(
  sdlcDev.evidence?.check_results?.[0]?.check === "safety-class-tag-present" &&
    sdlcDev.evidence.check_results[0].result === "pass",
  "GR-MD-SDLC-001's check_results must round-trip the per-script result"
);
// GR-ENG-SECRETS-001 has a registered check but NO evidence.verification yet —
// "checkable" must be distinguishable from "actually verified this run."
const secretsDev = devModel.guardrails.find((g) => g.id === "GR-ENG-SECRETS-001");
assert(
  JSON.stringify(secretsDev.automated_checks) === JSON.stringify(["secret-scan"]),
  "GR-ENG-SECRETS-001's automated_checks must round-trip even though it hasn't been run this pass"
);
assert(
  secretsDev.evidence?.verification !== "automated",
  "GR-ENG-SECRETS-001 must NOT be marked automated — it's checkable, not yet script-verified"
);
// A guardrail with no automated_checks at all (the common case) must round-trip cleanly too.
const cyberArchitect = model.guardrails.find((g) => g.id === "GR-MD-CYBER-001");
assert(
  !cyberArchitect.automated_checks || cyberArchitect.automated_checks.length === 0,
  "GR-MD-CYBER-001 has no automated_checks in the fixture — must be absent/empty, not fabricated"
);

console.log("\nAll deterministic-check verification assertions passed.");

console.log("\n--- agent-trace (process metrics, independent of compliance) ---");
assert(!!model.agentTrace, "001-sample has an agent-trace.json fixture — must load");
assert(model.agentTrace.metrics.total_tool_calls === 165, "agent-trace metrics must round-trip unchanged");
assert(model.agentTrace.metrics.redundant_call_count === 7, "redundant_call_count must round-trip");
assert(model.agentTrace.metrics.error_count === 7, "error_count must round-trip");
assert(
  model.agentTrace.metrics.by_tool.Write === 52,
  "by_tool breakdown must round-trip per-tool counts"
);

// 002-second-feature has no agent-trace.json fixture at all — must degrade to
// null + a note, never throw, same as every other sidecar here.
const noTraceModel = buildJourneyModel(projectRoot, "specs/002-second-feature");
assert(noTraceModel.agentTrace === null, "a feature with no agent-trace.json must report agentTrace=null, not throw");
assert(
  noTraceModel.notes.some((n) => n.includes("agent-trace.json")),
  "missing agent-trace.json must produce a human-readable note"
);

// Agent-trace loading must not depend on compliance-config.yml being present
// at all — it's a separate concern. Can't easily remove the fixture's config
// file mid-test, so this is checked structurally instead: loadAgentTrace is
// called with evidenceDirResolved computed via `compliance?.evidence_dir ||
// default`, never gated behind `if (compliance)` — see dataSources.ts.
console.log("agentTrace present on every view mode (same feature, same data, not persona-filtered):");
const devAgentTrace = buildJourneyModel(projectRoot, null, "dev").agentTrace;
const qaAgentTrace = buildJourneyModel(projectRoot, null, "qa").agentTrace;
assert(!!devAgentTrace && devAgentTrace.metrics.total_tool_calls === 165, "dev view must load the same agentTrace data");
assert(!!qaAgentTrace && qaAgentTrace.metrics.total_tool_calls === 165, "qa view must load the same agentTrace data");

console.log("\nAll agent-trace assertions passed.");

console.log("\n--- agent-judgment (LLM-judge findings over agent-trace) ---");
assert(!!model.agentJudgment, "001-sample has an agent-judgment.json fixture — must load");
assert(model.agentJudgment.redundancy_findings.length === 2, "redundancy_findings must round-trip");
assert(
  model.agentJudgment.redundancy_findings.find((f) => f.name === "mcp__Claude_Browser__computer")?.verdict === "justified",
  "a specific redundancy verdict must round-trip unchanged"
);
assert(
  model.agentJudgment.error_findings[0]?.root_cause === "approach" && model.agentJudgment.error_findings[0]?.adapted_well === true,
  "error_findings root_cause/adapted_well must round-trip"
);
assert(model.agentJudgment.token_efficiency.verdict === "proportional", "token_efficiency must round-trip");
assert(model.agentJudgment.recommendations.length === 1, "recommendations must round-trip");

// 002-second-feature has neither agent-trace.json nor agent-judgment.json —
// judgment loading must not even be attempted (it's gated on agentTrace
// existing, since there's nothing to judge without a trace), and must not
// produce a second, redundant "no judgment" note on top of the "no trace" one.
assert(noTraceModel.agentJudgment === null, "a feature with no agent-trace.json must report agentJudgment=null too");
assert(
  !noTraceModel.notes.some((n) => n.includes("agent-judgment.json")),
  "judgment loading must be skipped entirely (not just degrade) when there's no trace to judge"
);

console.log("\nAll agent-judgment assertions passed.");

console.log("\n--- skills view (multi-root: .claude/skills/ + .devin/skills/) ---");
// Skills loading is view-specific — same reasoning as flightPlan/testResults.
// Must be empty on every non-skills view, never leak into their notes either.
assert(model.skills.length === 0, "architect view must not load skills");
assert(devModel.skills.length === 0, "dev view must not load skills");
assert(qaModel.skills.length === 0, "qa view must not load skills");
assert(
  !model.notes.some((n) => n.includes(".claude/skills")),
  "non-skills views must not surface a skills-related note"
);

const skillsModel = buildJourneyModel(projectRoot, null, "skills");
console.log("viewMode:", skillsModel.viewMode);
console.log(
  "skills:",
  skillsModel.skills.map((s) => `${s.name} [${s.category}] <${s.source}>${s.userInvocable ? "" : " (model-only)"}`)
);
assert(skillsModel.viewMode === "skills", "viewMode must round-trip");
assert(
  skillsModel.skills.length === 5,
  "expected 5 fixture skills: speckit-plan, code-context-builder, hidden-helper, no-frontmatter-skill (.claude/skills) + add-shell-route (.devin/skills)"
);
assert(skillsModel.flightPlan === null, "skills view must not load flightPlan");
assert(skillsModel.guardrails.length === 0, "skills view must not load guardrails");
assert(skillsModel.agentTrace === null, "skills view must not load agentTrace");

const speckitPlanSkill = skillsModel.skills.find((s) => s.id === "speckit-plan");
assert(speckitPlanSkill.category === "Speckit Lifecycle", "a speckit-* id must default to the Speckit Lifecycle category");
assert(speckitPlanSkill.argumentHint === "Planning context or constraints", "argument-hint must round-trip");
assert(speckitPlanSkill.userInvocable === true, "user-invocable:true must round-trip");
assert(speckitPlanSkill.source === "Claude Code", "a skill under .claude/skills/ must report source \"Claude Code\"");

const ccbSkill = skillsModel.skills.find((s) => s.id === "code-context-builder");
assert(ccbSkill.category === "Harness Tools", "an explicit metadata.category must override the id-prefix default");

const devinSkill = skillsModel.skills.find((s) => s.id === "add-shell-route");
assert(!!devinSkill, "a skill under .devin/skills/ must be discovered too, not just .claude/skills/");
assert(devinSkill.source === "Devin", "a skill under .devin/skills/ must report source \"Devin\"");
assert(devinSkill.path === ".devin/skills/add-shell-route/SKILL.md", "its path must reflect the root it was actually found under");

const hiddenSkill = skillsModel.skills.find((s) => s.id === "hidden-helper");
assert(hiddenSkill.userInvocable === false, "user-invocable:false must round-trip, not default to true");

const noFrontmatterSkill = skillsModel.skills.find((s) => s.id === "no-frontmatter-skill");
assert(!!noFrontmatterSkill, "a SKILL.md with no frontmatter block at all must still load, not crash or be skipped");
assert(noFrontmatterSkill.name === "no-frontmatter-skill", "name must default to the directory name when frontmatter is absent");
assert(noFrontmatterSkill.description === "", "description must default to empty string, never fabricated from the body text");
assert(noFrontmatterSkill.userInvocable === true, "user-invocable must default to true (Claude Code's own default) when absent");
assert(noFrontmatterSkill.category === "Harness Tools", "a non-speckit-* id with no declared category must default to Harness Tools");

console.log("\nAll skills-view assertions passed.");

console.log("\n--- skill quality (LLM-judge scorecards per installed skill) ---");
assert(skillsModel.skillQuality !== null, "skills view must load skill-quality.json when it exists");
assert(skillsModel.skillQuality.skills.length === 1, "expected 1 fixture skill-quality entry");
const ccbQuality = skillsModel.skillQuality.skills.find((s) => s.skill_id === "code-context-builder");
assert(!!ccbQuality, "code-context-builder's quality entry must round-trip");
assert(ccbQuality.overall_score === 11 && ccbQuality.overall_max === 16, "overall score/max must round-trip unchanged");
assert(ccbQuality.criteria.length === 8, "all 8 rubric criteria must round-trip, never dropped");
assert(
  ccbQuality.criteria[0].rule_id === "skill-type-clarity" && ccbQuality.criteria[0].score === 1,
  "a specific criterion's rule_id/score must round-trip exactly"
);

assert(model.skillQuality === null, "architect view must not load skillQuality (skills-view-only, same as skills itself)");
assert(devModel.skillQuality === null, "dev view must not load skillQuality");
assert(qaModel.skillQuality === null, "qa view must not load skillQuality");

console.log("\nAll skill-quality assertions passed.");

console.log("\n--- bundled-skill auto-install (installBundledSkillIfNeeded) ---");
const scratchRoot = path.join(__dirname, "install-scratch");
fs.rmSync(scratchRoot, { recursive: true, force: true });
fs.mkdirSync(scratchRoot, { recursive: true });
const bundledV1 = path.join(__dirname, "bundled-skill-v1");
const bundledV2 = path.join(__dirname, "bundled-skill-v2");
const installedSkillMd = path.join(scratchRoot, ".claude", "skills", "test-skill", "SKILL.md");

const r1 = installBundledSkillIfNeeded(scratchRoot, bundledV1, "test-skill");
assert(r1 === "installed", `first install must report "installed", got "${r1}"`);
assert(fs.existsSync(installedSkillMd), "SKILL.md must actually be copied to .claude/skills/test-skill/");
assert(fs.readFileSync(installedSkillMd, "utf8").includes("v1 body"), "copied content must match the bundled v1 source");

const r2 = installBundledSkillIfNeeded(scratchRoot, bundledV1, "test-skill");
assert(r2 === "unchanged", `re-running with the same bundled version must report "unchanged", got "${r2}"`);

const r3 = installBundledSkillIfNeeded(scratchRoot, bundledV2, "test-skill");
assert(r3 === "updated", `a strictly newer bundled version must report "updated", got "${r3}"`);
assert(fs.readFileSync(installedSkillMd, "utf8").includes("v2 body"), "the on-disk copy must now be the v2 content");

// Simulate a person's own newer/customized copy (e.g. version bumped by hand,
// or a future extension version's skill) — must never be clobbered by an
// older or equal bundled version.
fs.writeFileSync(
  installedSkillMd,
  '---\nname: "test-skill"\nmetadata:\n  version: "9.9.9"\n---\n\ncustomized body.\n'
);
const r4 = installBundledSkillIfNeeded(scratchRoot, bundledV2, "test-skill");
assert(r4 === "unchanged", `a newer on-disk version must never be overwritten by an older bundled one, got "${r4}"`);
assert(fs.readFileSync(installedSkillMd, "utf8").includes("customized body"), "the customized/newer copy must survive untouched");

const r5 = installBundledSkillIfNeeded(scratchRoot, path.join(__dirname, "no-such-bundle"), "test-skill");
assert(r5 === "bundle-missing", `a missing bundle source must report "bundle-missing", got "${r5}"`);

// A custom skillsRootDir (e.g. ".devin/skills") must install there instead of
// the default — same install/update/unchanged logic, just a different root,
// so the same bundled skill can be installed for more than one agent.
const devinInstalledSkillMd = path.join(scratchRoot, ".devin", "skills", "test-skill", "SKILL.md");
const r6 = installBundledSkillIfNeeded(scratchRoot, bundledV1, "test-skill", ".devin/skills");
assert(r6 === "installed", `installing into a custom root with nothing there yet must report "installed", got "${r6}"`);
assert(fs.existsSync(devinInstalledSkillMd), "SKILL.md must be copied under the custom .devin/skills/ root, not .claude/skills/");
assert(
  fs.readFileSync(installedSkillMd, "utf8").includes("customized body"),
  "installing into a different root must not touch the sibling .claude/skills/ install at all"
);

fs.rmSync(scratchRoot, { recursive: true, force: true });
console.log("\nAll bundled-skill auto-install assertions passed.");

console.log("\n--- automated checks (the non-LLM, event-triggered tier) ---");
const fixtureHarness = path.join(projectRoot, "harness");
const fixtureIndex = loadGuardrailIndex(fixtureHarness, []);
const matched = filterAutomatedCheckGuardrails(fixtureIndex, "medical-devices");
console.log("filterAutomatedCheckGuardrails matched:", matched.map((g) => g.id));
assert(
  JSON.stringify(matched.map((g) => g.id).sort()) ===
    JSON.stringify(["GR-ENG-SECRETS-001", "GR-MD-SDLC-001"]),
  "medical-devices vertical must match GR-MD-SDLC-001 (own vertical) and GR-ENG-SECRETS-001 (cross-cutting), both carrying automated_checks"
);
assert(
  !matched.some((g) => g.id === "GR-MD-CYBER-001" || g.id === "GR-MD-UX-004"),
  "a guardrail with no automated_checks must never be returned by filterAutomatedCheckGuardrails, even if vertical/cross-cutting matches"
);

const fixtureCompliance = {
  harness_path: "harness",
  vertical: "medical-devices",
  evidence_dir: ".specify/compliance",
};

(async () => {
  console.log("\n--- runAutomatedChecks: graceful degradation (no run-checks.js, auto-fetch also fails) ---");
  const missingNotes = [];
  // A deliberately invalid repo URL: not a real github.com URL, so the zip
  // fallback can't even try, and `git clone` rejects it immediately without
  // touching the network — keeps this test offline and deterministic while
  // still exercising runAutomatedChecks' auto-fetch-then-give-up path.
  const missingReport = await runAutomatedChecks(
    projectRoot,
    { ...fixtureCompliance, harness_path: "no-such-harness", harness_repo_url: "not-a-valid-repo-url" },
    ".",
    "test",
    missingNotes
  );
  assert(missingReport === null, "runAutomatedChecks must return null when run-checks.js can't be found, never throw");
  assert(
    !fs.existsSync(path.join(projectRoot, "no-such-harness")),
    "a failed auto-fetch must leave no partial directory behind in the fixture"
  );
  assert(
    missingNotes.some((n) => n.includes("Automated-checks runner not found")),
    "a missing runner must produce a human-readable note"
  );
  console.log("degradation note:", missingNotes[missingNotes.length - 1]);

  console.log("\n--- runAutomatedChecks: real round-trip against the fixture's stub run-checks.js ---");
  const runNotes = [];
  const report = await runAutomatedChecks(projectRoot, fixtureCompliance, ".", "manual-run", runNotes);
  assert(!!report, "runAutomatedChecks must return a report when the runner exists and guardrails matched");
  assert(report.vertical === "medical-devices", "report.vertical must round-trip from the compliance config");
  assert(report.triggered_by === "manual-run", "report.triggered_by must round-trip the caller's trigger name");
  assert(report.guardrails.length === 2, "expected 2 guardrails with automated_checks for medical-devices (GR-MD-SDLC-001, GR-ENG-SECRETS-001)");

  const sdlcCheck = report.guardrails.find((g) => g.id === "GR-MD-SDLC-001");
  assert(!!sdlcCheck, "GR-MD-SDLC-001 must be present in the report");
  assert(sdlcCheck.path === "verticals/medical-devices/development/software-lifecycle-iec62304.md", "each report guardrail must carry its own index path, for click-to-open");
  assert(sdlcCheck.checks[0]?.result === "pass", "the fixture stub's pass result for GR-MD-SDLC-001 must round-trip");

  const secretsCheck = report.guardrails.find((g) => g.id === "GR-ENG-SECRETS-001");
  assert(!!secretsCheck, "GR-ENG-SECRETS-001 must be present in the report");
  assert(secretsCheck.checks[0]?.result === "fail", "the fixture stub's fail result for GR-ENG-SECRETS-001 must round-trip");
  assert(secretsCheck.checks[0]?.files?.includes("src/config/secrets.ts"), "a failing check's files list must round-trip");

  console.log("\n--- writeAutomatedChecksReport / loadAutomatedChecksReport round-trip ---");
  const scratchEvidenceRoot = path.join(__dirname, "automated-checks-scratch");
  fs.rmSync(scratchEvidenceRoot, { recursive: true, force: true });
  fs.mkdirSync(scratchEvidenceRoot, { recursive: true });
  writeAutomatedChecksReport(scratchEvidenceRoot, ".specify/compliance", report);
  const reloaded = loadAutomatedChecksReport(scratchEvidenceRoot, ".specify/compliance");
  assert(!!reloaded, "a just-written automated-checks.json must load back, not report null");
  assert(JSON.stringify(reloaded) === JSON.stringify(report), "the reloaded report must be byte-for-byte identical to what was written");
  const noReport = loadAutomatedChecksReport(scratchEvidenceRoot, ".specify/compliance-nonexistent");
  assert(noReport === null, "loadAutomatedChecksReport must return null, not throw, when no file exists yet");
  fs.rmSync(scratchEvidenceRoot, { recursive: true, force: true });

  console.log("\nAll automated-checks assertions passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

console.log("\n--- ensureAtlassianMcpConfig (project-level MCP config, additive/idempotent) ---");
const mcpScratchRoot = path.join(__dirname, "mcp-config-scratch");
fs.rmSync(mcpScratchRoot, { recursive: true, force: true });
fs.mkdirSync(mcpScratchRoot, { recursive: true });
const mcpJsonPath = path.join(mcpScratchRoot, ".mcp.json");

const firstRun = ensureAtlassianMcpConfig(mcpScratchRoot);
assert(firstRun.status === "added", `first run with no .mcp.json must report "added", got "${firstRun.status}"`);
const firstWritten = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
assert(
  firstWritten.mcpServers?.atlassian?.type === "http" &&
    firstWritten.mcpServers.atlassian.url === "https://mcp.atlassian.com/v1/mcp",
  "the written .mcp.json must contain the atlassian http server entry with the official hosted URL"
);

const secondRun = ensureAtlassianMcpConfig(mcpScratchRoot);
assert(secondRun.status === "already-configured", `re-running once already configured must report "already-configured", got "${secondRun.status}"`);

// A human/other tool's own MCP servers must never be clobbered — this must
// be additive, not a blind overwrite.
fs.writeFileSync(
  mcpJsonPath,
  JSON.stringify({ mcpServers: { "some-other-server": { type: "http", url: "https://example.com/mcp" } } }, null, 2)
);
const thirdRun = ensureAtlassianMcpConfig(mcpScratchRoot);
assert(thirdRun.status === "added", `adding atlassian alongside an existing unrelated server must still report "added", got "${thirdRun.status}"`);
const mergedWritten = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
assert(!!mergedWritten.mcpServers["some-other-server"], "an existing, unrelated mcpServers entry must survive untouched");
assert(!!mergedWritten.mcpServers.atlassian, "the atlassian entry must be added alongside it");

// A broken/unparsable .mcp.json must never be silently replaced.
fs.writeFileSync(mcpJsonPath, "{ this is not valid json");
const brokenRun = ensureAtlassianMcpConfig(mcpScratchRoot);
assert(brokenRun.status === "unparsable-existing-file", `an unparsable .mcp.json must report "unparsable-existing-file", got "${brokenRun.status}"`);
assert(fs.readFileSync(mcpJsonPath, "utf8") === "{ this is not valid json", "an unparsable .mcp.json must be left completely untouched, never overwritten");

fs.rmSync(mcpScratchRoot, { recursive: true, force: true });
console.log("\nAll ensureAtlassianMcpConfig assertions passed.");

console.log("\n--- ensureClaudeCodeHooksConfigured (.claude/settings.json hook wiring, additive/idempotent) ---");
// Regression test for a real bug found via a live `claude -p` run against
// tooling/agent-hooks (2026-12-22): an earlier version of this function
// wrote {command:"node", args:[scriptPath]}. Claude Code's hook executor
// only runs `command` as a single, directly-runnable command line — `args`
// is appended, not merged into a spawn() argv — so that shape ran plain
// `node` with NO script file while still piping the hook's JSON to its
// stdin. With nothing to run, Node fell back to its own "evaluate stdin as
// a script" behavior and threw a SyntaxError on the JSON's first `:`
// (confirmed via `claude -d hooks`'s debug log: "node:internal/main/eval_stdin").
// Both real hooks (UserPromptSubmit, Stop) silently never fired. The fix
// puts the full invocation in `command` and leaves `args` empty, matching
// Claude Code's own hooks.json examples (format.sh/block-rm.sh).
const hooksScratchRoot = path.join(__dirname, "claude-hooks-scratch");
fs.rmSync(hooksScratchRoot, { recursive: true, force: true });
fs.mkdirSync(hooksScratchRoot, { recursive: true });
const hooksSettingsPath = path.join(hooksScratchRoot, ".claude", "settings.json");
const fakeHarnessPath = path.join(hooksScratchRoot, "fake-harness");

const hooksFirstRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, fakeHarnessPath);
assert(hooksFirstRun.status === "configured", `first run with no settings.json must report "configured", got "${hooksFirstRun.status}"`);
const hooksWritten = JSON.parse(fs.readFileSync(hooksSettingsPath, "utf8"));
const upsHook = hooksWritten.hooks.UserPromptSubmit[0].hooks[0];
const stopHook = hooksWritten.hooks.Stop[0].hooks[0];
// Regression test for a real bug found live against ehr-demo-6 (2026-12-23),
// confirmed via the VS Code extension's own log
// (Claude VSCode.log): its hook engine spawns `command` directly via
// uv_spawn with no shell, so a crammed single string like
// node "<path>" fails with ENOENT (the whole string, quotes
// included, is treated as one literal executable name). command and args
// must be genuinely split for this engine to spawn the hook at all.
assert(
  upsHook.command === "node" && Array.isArray(upsHook.args) && upsHook.args.length === 1 && upsHook.args[0].includes("user-prompt-submit.js"),
  `UserPromptSubmit's command must be split as command:"node", args:[scriptPath] (crammed into one string fails with ENOENT in the VS Code extension's hook engine), got ${JSON.stringify(upsHook)}`
);
assert(
  stopHook.command === "node" && Array.isArray(stopHook.args) && stopHook.args.length === 1 && stopHook.args[0].includes("stop.js"),
  `Stop's command must likewise be split as command:"node", args:[scriptPath], got ${JSON.stringify(stopHook)}`
);
// PreToolUse/PostToolUse: the tool-call + PHI/PII observability layer, wired
// the same way as UserPromptSubmit/Stop above.
const preToolHook = hooksWritten.hooks.PreToolUse[0].hooks[0];
const postToolHook = hooksWritten.hooks.PostToolUse[0].hooks[0];
assert(
  preToolHook.command === "node" && Array.isArray(preToolHook.args) && preToolHook.args[0].includes("pre-tool-use.js"),
  `PreToolUse's command must be split the same way, got ${JSON.stringify(preToolHook)}`
);
assert(
  postToolHook.command === "node" && Array.isArray(postToolHook.args) && postToolHook.args[0].includes("post-tool-use.js"),
  `PostToolUse's command must be split the same way, got ${JSON.stringify(postToolHook)}`
);

const hooksSecondRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, fakeHarnessPath);
assert(hooksSecondRun.status === "already-configured", `re-running once both hooks exist must report "already-configured", got "${hooksSecondRun.status}"`);

const gitignoreWritten = fs.readFileSync(path.join(hooksScratchRoot, ".gitignore"), "utf8");
assert(gitignoreWritten.includes(".ai-dlc-harness/"), "a successful configure must also gitignore the ephemeral retry-state directory");

// A human/other tool's own hooks for a DIFFERENT event must never be
// clobbered — this must be additive, not a blind overwrite.
fs.writeFileSync(
  hooksSettingsPath,
  JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo hi" }] }] } }, null, 2)
);
const hooksThirdRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, fakeHarnessPath);
assert(hooksThirdRun.status === "configured", `adding our hooks alongside an existing unrelated PreToolUse hook must still report "configured", got "${hooksThirdRun.status}"`);
const mergedHooksWritten = JSON.parse(fs.readFileSync(hooksSettingsPath, "utf8"));
assert(!!mergedHooksWritten.hooks.PreToolUse, "an existing, unrelated PreToolUse hook must survive untouched");
// We manage PreToolUse too (for the tool-call/PHI observability layer), so
// this must be additive within the SAME event's array: the pre-existing
// unrelated group stays, and our own group is appended alongside it — never
// a replacement.
assert(
  mergedHooksWritten.hooks.PreToolUse.length === 2 && mergedHooksWritten.hooks.PreToolUse[0].matcher === "Bash" && mergedHooksWritten.hooks.PreToolUse[0].hooks[0].command === "echo hi",
  `the pre-existing unrelated PreToolUse group must be left byte-for-byte in place, got ${JSON.stringify(mergedHooksWritten.hooks.PreToolUse)}`
);
assert(mergedHooksWritten.hooks.UserPromptSubmit.length === 1 && mergedHooksWritten.hooks.Stop.length === 1, "our two per-turn hooks must be added alongside it");
assert(mergedHooksWritten.hooks.PostToolUse.length === 1, "our PostToolUse hook must also be added");

// Re-running Configure against a DIFFERENT harness checkout (e.g. the
// wizard was re-run to fix a stale harness_path) must update our existing
// entry's command in place, never leave a stale duplicate alongside the
// new one — this is what lets the extension's "Configure" button safely
// re-wire hooks on every run instead of only the first.
const otherHarnessPath = path.join(hooksScratchRoot, "other-fake-harness");
const hooksFourthRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, otherHarnessPath);
assert(hooksFourthRun.status === "configured", `pointing at a different harness path must report "configured" (something changed), got "${hooksFourthRun.status}"`);
const repointedWritten = JSON.parse(fs.readFileSync(hooksSettingsPath, "utf8"));
assert(repointedWritten.hooks.UserPromptSubmit.length === 1, `re-pointing must update the existing entry in place, not add a duplicate — got ${repointedWritten.hooks.UserPromptSubmit.length} UserPromptSubmit groups`);
assert(repointedWritten.hooks.Stop.length === 1, `re-pointing must update the existing entry in place, not add a duplicate — got ${repointedWritten.hooks.Stop.length} Stop groups`);
assert(
  repointedWritten.hooks.UserPromptSubmit[0].hooks[0].args[0].includes(otherHarnessPath.split(path.sep).join("/")),
  "the updated args must point at the new harness path"
);
const hooksFifthRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, otherHarnessPath);
assert(hooksFifthRun.status === "already-configured", `re-running once settled on the new harness path must report "already-configured", got "${hooksFifthRun.status}"`);

// A broken/unparsable settings.json must never be silently replaced.
fs.writeFileSync(hooksSettingsPath, "{ this is not valid json");
const hooksBrokenRun = ensureClaudeCodeHooksConfigured(hooksScratchRoot, fakeHarnessPath);
assert(hooksBrokenRun.status === "unparsable-existing-file", `an unparsable settings.json must report "unparsable-existing-file", got "${hooksBrokenRun.status}"`);
assert(fs.readFileSync(hooksSettingsPath, "utf8") === "{ this is not valid json", "an unparsable settings.json must be left completely untouched, never overwritten");

// Regression test for a real bug found live against ehr-demo-7 (2026-12-22):
// a harnessPathResolved with a lowercase drive letter (e.g. from a workspace
// folder VS Code itself resolved with a lowercase drive) produced a
// lowercase-drive path, and Claude Code's own hook dispatcher silently never
// fired it — confirmed via `claude -d hooks`: zero hook debug output, no
// evidence log entries, no error, while the byte-for-byte same path with an
// uppercase drive letter worked end to end. The fix must normalize every
// written path to an uppercase drive letter regardless of the case
// harnessPathResolved happens to arrive in.
const lowercaseDriveHarnessPath = "c" + fakeHarnessPath.slice(1); // "C:\..." -> "c:\..."
assert(lowercaseDriveHarnessPath !== fakeHarnessPath, "the test fixture must itself be on a drive letter for this test to mean anything");
const lowercaseDriveScratchRoot = hooksScratchRoot; // settings.json state doesn't matter here, only the written path
fs.rmSync(path.join(lowercaseDriveScratchRoot, ".claude"), { recursive: true, force: true });
const lowercaseDriveRun = ensureClaudeCodeHooksConfigured(lowercaseDriveScratchRoot, lowercaseDriveHarnessPath);
assert(lowercaseDriveRun.status === "configured", `first run must report "configured", got "${lowercaseDriveRun.status}"`);
const lowercaseDriveWritten = JSON.parse(fs.readFileSync(path.join(lowercaseDriveScratchRoot, ".claude", "settings.json"), "utf8"));
const writtenArgPath = lowercaseDriveWritten.hooks.UserPromptSubmit[0].hooks[0].args[0];
assert(
  !/^c:/.test(writtenArgPath) && /^C:/.test(writtenArgPath),
  `the written script path must always have an uppercase drive letter regardless of harnessPathResolved's own casing, got: ${writtenArgPath}`
);
console.log("drive-letter normalization regression assertion passed.");

fs.rmSync(hooksScratchRoot, { recursive: true, force: true });
console.log("\nAll ensureClaudeCodeHooksConfigured assertions passed.");

console.log("\n--- ensureDevinHooksConfigured (.devin/hooks.v1.json hook wiring, additive/idempotent) ---");
// Same test shape as ensureClaudeCodeHooksConfigured above, but for Devin's
// own hooks file — whose root is the event map DIRECTLY (confirmed against
// https://docs.devin.ai/cli/extensibility/hooks, fetched 2026-12-22: "the
// hooks object is the entire file, no wrapper key needed"), unlike Claude
// Code's settings.json which nests it under a "hooks" key.
const devinHooksScratchRoot = path.join(__dirname, "devin-hooks-scratch");
fs.rmSync(devinHooksScratchRoot, { recursive: true, force: true });
fs.mkdirSync(devinHooksScratchRoot, { recursive: true });
const devinHooksFilePath = path.join(devinHooksScratchRoot, ".devin", "hooks.v1.json");
const fakeDevinHarnessPath = path.join(devinHooksScratchRoot, "fake-harness");

const devinHooksFirstRun = ensureDevinHooksConfigured(devinHooksScratchRoot, fakeDevinHarnessPath);
assert(devinHooksFirstRun.status === "configured", `first run with no hooks.v1.json must report "configured", got "${devinHooksFirstRun.status}"`);
const devinHooksWritten = JSON.parse(fs.readFileSync(devinHooksFilePath, "utf8"));
assert(!devinHooksWritten.hooks, "the file's root must be the event map directly — no wrapper 'hooks' key, unlike Claude Code's settings.json");
const devinUpsHook = devinHooksWritten.UserPromptSubmit[0].hooks[0];
const devinStopHook = devinHooksWritten.Stop[0].hooks[0];
assert(
  typeof devinUpsHook.command === "string" && devinUpsHook.command.startsWith("node ") && devinUpsHook.command.includes("devin/user-prompt-submit.js"),
  `UserPromptSubmit's command must point at the devin adapter, got ${JSON.stringify(devinUpsHook)}`
);
assert(
  typeof devinStopHook.command === "string" && devinStopHook.command.startsWith("node ") && devinStopHook.command.includes("devin/stop.js"),
  `Stop's command must point at the devin adapter, got ${JSON.stringify(devinStopHook)}`
);

const devinHooksSecondRun = ensureDevinHooksConfigured(devinHooksScratchRoot, fakeDevinHarnessPath);
assert(devinHooksSecondRun.status === "already-configured", `re-running once both hooks exist must report "already-configured", got "${devinHooksSecondRun.status}"`);

// Re-pointing at a different harness checkout must upsert in place, not
// leave a stale duplicate — same discipline as the Claude Code side.
const otherDevinHarnessPath = path.join(devinHooksScratchRoot, "other-fake-harness");
const devinHooksThirdRun = ensureDevinHooksConfigured(devinHooksScratchRoot, otherDevinHarnessPath);
assert(devinHooksThirdRun.status === "configured", `pointing at a different harness path must report "configured", got "${devinHooksThirdRun.status}"`);
const devinRepointedWritten = JSON.parse(fs.readFileSync(devinHooksFilePath, "utf8"));
assert(devinRepointedWritten.UserPromptSubmit.length === 1, `re-pointing must update the existing entry in place, not add a duplicate — got ${devinRepointedWritten.UserPromptSubmit.length} UserPromptSubmit groups`);
assert(
  devinRepointedWritten.UserPromptSubmit[0].hooks[0].command.includes(otherDevinHarnessPath.split(path.sep).join("/")),
  "the updated command must point at the new harness path"
);

// A broken/unparsable hooks.v1.json must never be silently replaced.
fs.writeFileSync(devinHooksFilePath, "{ this is not valid json");
const devinHooksBrokenRun = ensureDevinHooksConfigured(devinHooksScratchRoot, fakeDevinHarnessPath);
assert(devinHooksBrokenRun.status === "unparsable-existing-file", `an unparsable hooks.v1.json must report "unparsable-existing-file", got "${devinHooksBrokenRun.status}"`);
assert(fs.readFileSync(devinHooksFilePath, "utf8") === "{ this is not valid json", "an unparsable hooks.v1.json must be left completely untouched, never overwritten");

fs.rmSync(devinHooksScratchRoot, { recursive: true, force: true });
console.log("\nAll ensureDevinHooksConfigured assertions passed.");

console.log("\n--- githubCodeloadZipUrl (pure, offline) ---");
assert(
  githubCodeloadZipUrl("https://github.com/CT-AI-Tech/ai-dlc-harness.git", "main") ===
    "https://codeload.github.com/CT-AI-Tech/ai-dlc-harness/zip/refs/heads/main",
  "a plain github.com .git URL must rewrite to its codeload zip form"
);
assert(
  githubCodeloadZipUrl("https://github.com/CT-AI-Tech/ai-dlc-harness", "main") ===
    "https://codeload.github.com/CT-AI-Tech/ai-dlc-harness/zip/refs/heads/main",
  "a plain github.com URL without .git must also rewrite correctly"
);
assert(
  githubCodeloadZipUrl("git@github.com:CT-AI-Tech/ai-dlc-harness.git", "main") === null,
  "a non-https (SSH) URL must return null, not a guessed codeload URL"
);
assert(
  githubCodeloadZipUrl("https://gitlab.com/someone/somewhere.git", "main") === null,
  "a non-github.com host must return null"
);
console.log("All githubCodeloadZipUrl assertions passed.");

console.log("\n--- ensureHarnessCheckout (offline branches only — no real network call here) ---");
(async () => {
  const harnessScratchRoot = path.join(__dirname, "harness-checkout-scratch");
  fs.rmSync(harnessScratchRoot, { recursive: true, force: true });

  // Already a real checkout (has registry/guardrail-index.yaml) — must never be touched.
  const alreadyPresentPath = path.join(harnessScratchRoot, "already-present");
  fs.mkdirSync(path.join(alreadyPresentPath, "registry"), { recursive: true });
  fs.writeFileSync(path.join(alreadyPresentPath, "registry", "guardrail-index.yaml"), "guardrails: []\n");
  const alreadyPresentResult = await ensureHarnessCheckout(alreadyPresentPath, "https://github.com/example/example.git", []);
  assert(
    alreadyPresentResult === "already-present",
    `a path with an existing guardrail-index.yaml must report "already-present", got "${alreadyPresentResult}"`
  );
  assert(
    fs.readFileSync(path.join(alreadyPresentPath, "registry", "guardrail-index.yaml"), "utf8") === "guardrails: []\n",
    "an already-present checkout must be left completely untouched"
  );

  // Path exists but isn't a real checkout — must never be auto-fetched over.
  const incompletePath = path.join(harnessScratchRoot, "incomplete");
  fs.mkdirSync(incompletePath, { recursive: true });
  fs.writeFileSync(path.join(incompletePath, "some-other-file.txt"), "not a harness checkout\n");
  const incompleteNotes = [];
  const incompleteResult = await ensureHarnessCheckout(incompletePath, "https://github.com/example/example.git", incompleteNotes);
  assert(
    incompleteResult === "fetch-failed",
    `a path that exists but has no guardrail-index.yaml must report "fetch-failed", got "${incompleteResult}"`
  );
  assert(
    fs.existsSync(path.join(incompletePath, "some-other-file.txt")),
    "an existing-but-incomplete path must be left untouched, never wiped and re-fetched over"
  );
  assert(
    incompleteNotes.some((n) => n.includes("already exists but has no registry/guardrail-index.yaml")),
    "a note must explain why an incomplete existing path was not auto-fetched over"
  );

  fs.rmSync(harnessScratchRoot, { recursive: true, force: true });
  console.log("All ensureHarnessCheckout (offline branches) assertions passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

console.log("\n--- findSkillRoots / loadSkills: nested (not-top-level) skill folders ---");
const nestedScratchRoot = path.join(__dirname, "nested-skills-scan-scratch");
fs.rmSync(nestedScratchRoot, { recursive: true, force: true });

// A top-level Claude Code root (the common case) ...
fs.mkdirSync(path.join(nestedScratchRoot, ".claude", "skills", "root-level-skill"), { recursive: true });
fs.writeFileSync(
  path.join(nestedScratchRoot, ".claude", "skills", "root-level-skill", "SKILL.md"),
  '---\nname: "root-level-skill"\ndescription: "A top-level skill."\n---\n\nbody\n'
);

// ... alongside a Devin root nested several levels down under a sub-app, the
// real-world layout this fix is for (e.g. care-orchestration-smart-shell/.devin/skills/).
fs.mkdirSync(
  path.join(nestedScratchRoot, "apps", "care-orchestration-smart-shell", ".devin", "skills", "add-shell-route"),
  { recursive: true }
);
fs.writeFileSync(
  path.join(nestedScratchRoot, "apps", "care-orchestration-smart-shell", ".devin", "skills", "add-shell-route", "SKILL.md"),
  '---\nname: "add-shell-route"\ndescription: "Add a route."\n---\n\nbody\n'
);

// ... and a decoy under node_modules that must never be surfaced.
fs.mkdirSync(path.join(nestedScratchRoot, "node_modules", "some-pkg", ".devin", "skills", "decoy"), { recursive: true });
fs.writeFileSync(
  path.join(nestedScratchRoot, "node_modules", "some-pkg", ".devin", "skills", "decoy", "SKILL.md"),
  '---\nname: "decoy"\n---\n\nbody\n'
);

const nestedRoots = findSkillRoots(nestedScratchRoot);
assert(
  nestedRoots.some((r) => r.dir === ".claude/skills" && r.source === "Claude Code"),
  "findSkillRoots must find a top-level .claude/skills"
);
assert(
  nestedRoots.some(
    (r) => r.dir === "apps/care-orchestration-smart-shell/.devin/skills" && r.source === "Devin"
  ),
  "findSkillRoots must find a .devin/skills folder nested several directories deep"
);
assert(
  !nestedRoots.some((r) => r.dir.includes("node_modules")),
  "findSkillRoots must never descend into node_modules"
);

const nestedSkillsNotes = [];
const nestedSkills = loadSkills(nestedScratchRoot, nestedSkillsNotes);
assert(nestedSkills.length === 2, `expected exactly 2 real skills found (root-level + nested), got ${nestedSkills.length}`);
const nestedDevinSkill = nestedSkills.find((s) => s.id === "add-shell-route");
assert(!!nestedDevinSkill, "the nested Devin skill must be present in loadSkills' results");
assert(
  nestedDevinSkill.path === "apps/care-orchestration-smart-shell/.devin/skills/add-shell-route/SKILL.md",
  `the nested skill's path must reflect its real, non-top-level location, got "${nestedDevinSkill?.path}"`
);
assert(nestedDevinSkill.source === "Devin", "the nested skill must still be correctly attributed to Devin");
assert(
  !nestedSkills.some((s) => s.id === "decoy"),
  "the node_modules decoy skill must never be surfaced by loadSkills"
);

fs.rmSync(nestedScratchRoot, { recursive: true, force: true });
console.log("All findSkillRoots / loadSkills (nested) assertions passed.");
