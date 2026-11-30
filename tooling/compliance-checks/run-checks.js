#!/usr/bin/env node
/**
 * Runs every deterministic check registered for a set of guardrail ids against
 * a project, and prints a consolidated JSON result.
 *
 * Checks are discovered purely by convention — no manifest, no YAML parsing,
 * zero npm dependencies (so this runs in any target project with nothing but
 * a Node install): every .js file under
 *   <harnessPath>/checks/<guardrail-id>/
 * is treated as one automated check for that guardrail, invoked as
 *   node <script> <projectRoot>
 * and expected to print one JSON line: {"result":"pass"|"fail"|"error","message":"...","files":[...]}
 *
 * This is the same script the ai-dlc-compliance-check skill's Step 5 invokes
 * at the after_implement hook, and the one a CI job would call independently
 * of any agent (see the harness's compliance-gate pitch) — one implementation,
 * two callers, so "the agent ran the checks" and "CI ran the checks" can never
 * silently drift apart.
 *
 * Usage:
 *   node run-checks.js --harness <harnessPath> --project <projectRoot> --guardrails GR-ID-1,GR-ID-2
 *
 * Prints a JSON array to stdout:
 *   [{"id":"GR-HIPAA-SEC-001","checks":[{"check":"no-phi-in-logs","script":"checks/GR-HIPAA-SEC-001/no-phi-in-logs.js","result":"pass","message":"...","files":[]}]}]
 *
 * Exit code is 0 unless any check's result is "fail" or "error", so this is
 * drop-in usable as a CI gate on its own exit code, without parsing its JSON.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      args[key] = val;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.harness || !args.project || !args.guardrails) {
  process.stderr.write(
    "Usage: node run-checks.js --harness <harnessPath> --project <projectRoot> --guardrails GR-ID-1,GR-ID-2\n"
  );
  process.exit(2);
}

const harness = path.resolve(args.harness);
const project = path.resolve(args.project);
const guardrailIds = args.guardrails
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

let anyFailOrError = false;
const results = [];

for (const id of guardrailIds) {
  const dir = path.join(harness, "checks", id);
  let scriptFiles;
  try {
    scriptFiles = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".js"))
      .map((e) => e.name)
      .sort();
  } catch {
    continue; // no automated checks registered for this guardrail — not an error
  }
  if (scriptFiles.length === 0) continue;

  const checks = [];
  for (const file of scriptFiles) {
    const checkId = path.basename(file, ".js");
    const scriptPath = path.join(dir, file);
    const relScript = path.relative(harness, scriptPath).replace(/\\/g, "/");
    let result = "error";
    let message = "";
    let resultFiles = [];
    try {
      const output = execFileSync(process.execPath, [scriptPath, project], {
        encoding: "utf8",
        // A check script that hangs (e.g. an accidental infinite walk) must
        // not hang the whole gate — fail it instead of blocking forever.
        timeout: 30000,
      });
      const lastLine = output.trim().split("\n").filter(Boolean).pop() || "{}";
      const parsed = JSON.parse(lastLine);
      result = parsed.result === "pass" || parsed.result === "fail" ? parsed.result : "error";
      message = parsed.message || "";
      resultFiles = Array.isArray(parsed.files) ? parsed.files : [];
    } catch (err) {
      result = "error";
      const stdout = err.stdout ? err.stdout.toString() : "";
      const stderr = err.stderr ? err.stderr.toString() : err.message || "";
      message = `check script failed to run: ${(stderr || stdout).slice(0, 500)}`;
    }
    if (result !== "pass") anyFailOrError = true;
    checks.push({ check: checkId, script: relScript, result, message, files: resultFiles });
  }
  results.push({ id, checks });
}

process.stdout.write(JSON.stringify(results, null, 2) + "\n");
process.exit(anyFailOrError ? 1 : 0);
