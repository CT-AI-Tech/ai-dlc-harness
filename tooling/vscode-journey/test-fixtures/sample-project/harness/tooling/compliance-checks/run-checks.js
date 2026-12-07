#!/usr/bin/env node
// Minimal stand-in for the harness's real tooling/compliance-checks/run-checks.js,
// used only to prove dataSources.ts's runAutomatedChecks() shells out, parses
// stdout, and maps results back onto guardrails correctly — not to re-test
// run-checks.js's own per-script invocation logic (that's the harness's own
// test suite's job; see the real script at
// ai-dlc-harness/tooling/compliance-checks/run-checks.js).
const args = process.argv.slice(2);
const idx = args.indexOf("--guardrails");
const ids = (idx >= 0 ? args[idx + 1] : "").split(",").filter(Boolean);

const output = ids.map((id) => {
  if (id === "GR-MD-SDLC-001") {
    return {
      id,
      checks: [
        {
          check: "safety-class-tag-present",
          script: "safety-class-tag-present.js",
          result: "pass",
          message: "safety-class tag present in plan.md",
          files: [],
        },
      ],
    };
  }
  return {
    id,
    checks: [
      {
        check: "secret-scan",
        script: "secret-scan.js",
        result: "fail",
        message: "found a hardcoded key",
        files: ["src/config/secrets.ts"],
      },
    ],
  };
});

console.log(JSON.stringify(output));
process.exitCode = output.some((o) => o.checks.some((c) => c.result !== "pass")) ? 1 : 0;
