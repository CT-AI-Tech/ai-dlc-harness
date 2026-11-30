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
const { buildJourneyModel } = require("../out/dataSources");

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

const payload = {
  architect: buildJourneyModel(projectRoot, null, "architect"),
  dev: buildJourneyModel(projectRoot, null, "dev"),
  qa: buildJourneyModel(projectRoot, null, "qa"),
  skills: buildJourneyModel(projectRoot, null, "skills"),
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
