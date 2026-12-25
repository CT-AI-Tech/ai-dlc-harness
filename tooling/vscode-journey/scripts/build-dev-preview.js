// Renders the webview standalone (no VS Code) against a fixture project, for
// visual QA in a plain browser. Run after `npm run compile`:
//   node scripts/build-dev-preview.js [path-to-project]
// Writes ONE index.html embedding the same combined payload
// ({architect, dev, qa, skills}) the real extension host sends — tab/persona
// switching all happens client-side now, so there's only ever one page to
// generate, not one per view mode. Defaults to test-fixtures/sample-project.
// Open it via a static server (e.g. `python -m http.server`, or the Claude
// Code built-in browser's preview_start) — file:// also works since nothing
// calls a real vscode API.
const path = require("path");
const fs = require("fs");
const { buildJourneyModel, loadComplianceConfig, loadAutomatedChecksReport, loadHarnessLoopMetrics } = require("../out/dataSources");

const projectRoot = path.resolve(
  __dirname,
  "..",
  process.argv[2] || "test-fixtures/sample-project"
);

const outDir = path.join(__dirname, "..", "dev-preview");
fs.mkdirSync(outDir, { recursive: true });

const template = fs.readFileSync(
  path.join(__dirname, "..", "webview", "index.html"),
  "utf8"
);

// Static snapshot only — this script never shells out to run-checks.js (no
// live "Run now"/file-watch loop outside the real extension host), it just
// shows whatever automated-checks.json is already on disk, same as the
// extension does before its own first run completes.
function buildAutomatedChecksViewModel(root) {
  const notes = [];
  const compliance = loadComplianceConfig(root, notes);
  if (!compliance) {
    return { configured: false, harnessPath: null, vertical: null, report: null, running: false, notes, harnessLoopEvents: [] };
  }
  const evidenceDir = compliance.evidence_dir || ".specify/compliance";
  const report = loadAutomatedChecksReport(root, evidenceDir);
  const harnessLoopEvents = loadHarnessLoopMetrics(root, evidenceDir, notes);
  return {
    configured: true,
    harnessPath: compliance.harness_path,
    vertical: compliance.vertical,
    report,
    running: false,
    notes,
    harnessLoopEvents,
  };
}

const payload = {
  architect: buildJourneyModel(projectRoot, null, "architect"),
  dev: buildJourneyModel(projectRoot, null, "dev"),
  qa: buildJourneyModel(projectRoot, null, "qa"),
  skills: buildJourneyModel(projectRoot, null, "skills"),
  automatedChecks: buildAutomatedChecksViewModel(projectRoot),
};

const html = template
  .replace("__STYLE_URI__", "styles.css")
  .replace("__SCRIPT_URI__", "app.js")
  .replace("__MODEL_JSON__", JSON.stringify(payload).replace(/</g, "\\u003c"));

fs.writeFileSync(path.join(outDir, "index.html"), html);
console.log("index.html written. notes (architect):", payload.architect.notes);

fs.copyFileSync(
  path.join(__dirname, "..", "webview", "app.js"),
  path.join(outDir, "app.js")
);
fs.copyFileSync(
  path.join(__dirname, "..", "webview", "styles.css"),
  path.join(outDir, "styles.css")
);

console.log(`dev-preview written to ${outDir}`);
