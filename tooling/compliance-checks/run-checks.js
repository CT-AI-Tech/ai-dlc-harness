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

/**
 * Parses a check script's own stdout contract — one JSON line (possibly with
 * other, ignorable lines before it, hence taking the last non-blank line):
 * {"result":"pass"|"fail"|"error","message":"...","files":[...]}. Returns
 * null, never throws, when the text isn't valid JSON or has no usable
 * `result` field at all (the "script produced nothing readable" case, a
 * genuine invocation failure, not a check result).
 */
function parseCheckOutput(output) {
  try {
    const lastLine = output.trim().split("\n").filter(Boolean).pop() || "";
    if (!lastLine) return null;
    const parsed = JSON.parse(lastLine);
    return {
      result: parsed.result === "pass" || parsed.result === "fail" ? parsed.result : "error",
      message: parsed.message || "",
      files: Array.isArray(parsed.files) ? parsed.files : [],
    };
  } catch {
    return null;
  }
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
      const parsed = parseCheckOutput(output);
      if (parsed) {
        result = parsed.result;
        message = parsed.message;
        resultFiles = parsed.files;
      } else {
        result = "error";
        message = "check script exited 0 but printed no parseable JSON result";
      }
    } catch (err) {
      // execFileSync THROWS on any non-zero exit — and every check script
      // here deliberately exits non-zero (1 for "fail", 2 for "error") to
      // stay a drop-in CI gate on its own exit code. That means a script
      // reporting a perfectly legitimate "fail" (e.g. it found a real
      // violation) lands here too, with its real, well-formed JSON result
      // sitting on err.stdout — parse that first, the same way a zero-exit
      // run is parsed, before concluding this was a genuine invocation
      // failure (couldn't spawn, crashed with no output, timed out, etc).
      const stdoutText = err.stdout ? err.stdout.toString() : "";
      const parsed = stdoutText ? parseCheckOutput(stdoutText) : null;
      if (parsed) {
        result = parsed.result;
        message = parsed.message;
        resultFiles = parsed.files;
      } else {
        result = "error";
        const stderrText = err.stderr ? err.stderr.toString() : "";
        const detail = stderrText || stdoutText || err.message || "";
        message = `check script failed to run: ${detail.slice(0, 500)}`;
      }
    }
    if (result !== "pass") anyFailOrError = true;
    checks.push({ check: checkId, script: relScript, result, message, files: resultFiles });
  }
  results.push({ id, checks });
}

process.stdout.write(JSON.stringify(results, null, 2) + "\n");
process.exit(anyFailOrError ? 1 : 0);
