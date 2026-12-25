(function () {
  "use strict";

  // Works both inside the real VS Code webview and when opened directly in a
  // plain browser for visual QA (acquireVsCodeApi doesn't exist there).
  const vscodeApi =
    typeof acquireVsCodeApi === "function"
      ? acquireVsCodeApi()
      : { postMessage: (msg) => console.log("[dev preview] postMessage", msg) };

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function openFile(p) {
    if (!p) return;
    vscodeApi.postMessage({ type: "openFile", path: p });
  }

  // A skill's own root folder, derived from its path rather than assumed to
  // be at the workspace top level — a skill's path is always
  // "<...any depth...>/.claude/skills/<id>/SKILL.md" (or .devin/skills), so
  // dropping the last two segments (id, SKILL.md) always recovers the root,
  // nested or not.
  function skillRootFromPath(s) {
    const parts = s.path.split("/");
    return parts.slice(0, -2).join("/") + "/";
  }

  const EMPTY_MODEL = {
    viewMode: "architect",
    featureDirectory: null,
    slug: null,
    isActiveFeature: true,
    availableFeatures: [],
    compliance: null,
    guardrails: [],
    projectLevelGuardrails: [],
    flightPlan: null,
    testResults: [],
    agentTrace: null,
    agentJudgment: null,
    skills: [],
    skillQuality: null,
    artifacts: {},
    scorecard: { guardrails: { passed: 0, flagged: 0, blocked: 0, notChecked: 0, scriptVerified: 0 }, tests: null },
    notes: ["No model data was provided to this view."],
  };

  const EMPTY_AUTOMATED_CHECKS = {
    configured: false,
    harnessPath: null,
    vertical: null,
    report: null,
    running: false,
    notes: [],
    harnessLoopEvents: [],
  };

  const EMPTY_PAYLOAD = {
    architect: EMPTY_MODEL,
    dev: EMPTY_MODEL,
    qa: EMPTY_MODEL,
    skills: EMPTY_MODEL,
    automatedChecks: EMPTY_AUTOMATED_CHECKS,
  };

  // Which top-level tab (Journey/Skills/Eval) and, within Journey, which
  // persona sub-tab is active — both client-side-only UI state. The
  // extension host no longer knows or cares which tab is showing; it always
  // sends all four sub-models (architect/dev/qa/skills) in one payload.
  let activeTab = "journey";
  let activePersona = "architect";
  // Eval's own sub-tab: "process" (Agent Process), "loop" (Context & Retry
  // Loop), or "skills" (Skill Quality) — same pattern as the persona
  // sub-tabs, one level deeper.
  let evalSubTab = "process";

  function renderHeader(model) {
    const title = document.getElementById("feature-title");
    const sub = document.getElementById("feature-sub");
    const links = document.getElementById("artifact-links");

    const viewLabel = { architect: "Architect View", dev: "Dev / Lead View", qa: "QA View", skills: "Skills" }[model.viewMode] || "Architect View";

    if (model.viewMode === "skills") {
      const skillsFound = model.skills || [];
      // Roots actually represented, derived from each skill's own path
      // rather than a hardcoded list — stays correct as more agent
      // conventions are added without touching this line.
      const rootsFound = [...new Set(skillsFound.map(skillRootFromPath))];
      title.textContent = "AI-DLC Skills";
      sub.textContent = rootsFound.length
        ? `${skillsFound.length} skill(s) found under ${rootsFound.join(", ")}`
        : "No skills found yet";
      links.innerHTML = "";
      return;
    }

    if (activeTab === "checks") {
      // Project-root-level, not feature-scoped — showing the active
      // feature's title here would wrongly imply these checks are specific
      // to it, when they're really whole-project/whole-root.
      title.textContent = "AI-DLC Automated Checks";
      sub.textContent = "Deterministic, non-LLM checks — triggered by file saves, not by an agent or a Speckit hook.";
      links.innerHTML = "";
      return;
    }

    title.textContent = model.flightPlan?.epic?.title
      ? model.flightPlan.epic.title
      : model.slug
      ? `Feature: ${model.slug}`
      : `AI-DLC Journey — ${viewLabel}`;

    const vertical = model.compliance?.vertical || "(no vertical configured)";
    sub.textContent = model.slug
      ? `${model.slug} · vertical: ${vertical}`
      : "No active Speckit feature detected.";

    const artifactEntries = [
      ["Constitution", model.artifacts?.constitution],
      ["Spec", model.artifacts?.spec],
      ["Plan", model.artifacts?.plan],
      ["Tasks", model.artifacts?.tasks],
    ].filter(([, p]) => !!p);

    links.innerHTML = artifactEntries
      .map(([label, p]) => `<a data-path="${esc(p)}">${esc(label)}</a>`)
      .join("");
    links.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => openFile(a.getAttribute("data-path")));
    });
  }

  // One slim row of counts, hidden entirely when no compliance config is
  // wired up (every count would just be a meaningless zero). The "Tests"
  // group only ever appears on the QA view — scorecard.tests is null
  // everywhere else, same reasoning as model.testResults being QA-only.
  function scChip(cls, count, title) {
    return `<span class="sc-chip ${cls}" title="${esc(title)}">${esc(count)}</span>`;
  }

  function formatTokens(n) {
    n = n || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "K";
    return String(n);
  }

  // Process metrics, not guardrail substance — a different axis ("how the
  // agent worked" vs "did the result comply"), so this group renders even on
  // a project with no compliance-config.yml at all.
  function agentProcessChipsHtml(trace) {
    const m = trace.metrics;
    const totalTokens = (m.tokens.total_input || 0) + (m.tokens.total_output || 0);
    return (
      `<span class="sc-group"><span class="sc-group-label">Agent Process</span>` +
      scChip("sc-ap-calls", m.total_tool_calls, `${m.unique_tools} unique tool(s) across ${m.total_turns} turn(s)`) +
      scChip(m.redundant_call_count > 0 ? "sc-flagged" : "sc-ap-ok", m.redundant_call_count, "Exact-duplicate tool calls (same tool, same input, called again)") +
      scChip(m.error_count > 0 ? "sc-blocked" : "sc-ap-ok", m.error_count, "Tool calls that errored") +
      scChip("sc-ap-tokens", formatTokens(totalTokens), "Total input+output tokens across this window") +
      `</span>`
    );
  }

  function renderScorecard(model, tab) {
    const el = document.getElementById("scorecard");
    const sc = model.scorecard;
    // Guardrail counts belong to the Journey tab; agent-process counts moved
    // out to their own Eval tab — each scorecard group only ever shows on
    // the tab that actually explains what it's counting.
    const hasGuardrailData = tab === "journey" && !!model.compliance && !!sc;
    const hasAgentData = tab === "eval" && !!model.agentTrace;
    if (!hasGuardrailData && !hasAgentData) {
      el.classList.add("hidden");
      el.innerHTML = "";
      return;
    }

    let html = "";

    if (hasGuardrailData) {
      const g = sc.guardrails;
      html +=
        `<span class="sc-group"><span class="sc-group-label">Guardrails</span>` +
        scChip("sc-passed", g.passed, "Passed") +
        scChip("sc-flagged", g.flagged, "Flagged") +
        scChip("sc-blocked", g.blocked, "Blocked") +
        scChip("sc-unknown", g.notChecked, "Not yet checked") +
        `</span>`;

      // Separate group, not folded into the pass/flag/block counts above — this
      // answers a different question ("how many were a script, not just agent
      // judgment") that cuts across all four statuses above.
      if (g.scriptVerified > 0) {
        html +=
          `<span class="sc-group"><span class="sc-group-label">Script-verified</span>` +
          scChip("sc-script", g.scriptVerified, "Backed by a deterministic check script, not agent judgment alone") +
          `</span>`;
      }

      if (sc.tests) {
        const t = sc.tests;
        html +=
          `<span class="sc-group"><span class="sc-group-label">Tests</span>` +
          scChip("sc-passed", t.passed, "Passed") +
          scChip("sc-blocked", t.failed, "Failed") +
          scChip("sc-flagged", t.notVerified, "Not verified") +
          scChip("sc-unknown", t.notImplemented, "Not implemented") +
          `</span>`;
      }
    }

    if (hasAgentData) {
      html += agentProcessChipsHtml(model.agentTrace);
    }

    el.innerHTML = html;
    el.classList.remove("hidden");
  }

  function featureLabel(f) {
    const bits = [];
    if (f.hasPlan) bits.push("plan ready");
    else if (f.hasSpec) bits.push("spec only");
    if (!f.hasFlightPlan && f.hasPlan) bits.push("no design graph yet");
    return bits.length ? `${f.slug} (${bits.join(", ")})` : f.slug;
  }

  // feature.json (Windows) stores backslashes; listFeatures() always returns
  // forward slashes — normalize before comparing, this is display logic only.
  const normSlashes = (p) => String(p || "").replace(/\\/g, "/");

  function renderFeatureSwitcher(model) {
    const sel = document.getElementById("feature-switcher");
    const badge = document.getElementById("viewing-badge");
    const features = model.availableFeatures || [];

    if (model.viewMode === "skills" || activeTab === "checks" || features.length === 0) {
      sel.classList.add("hidden");
      badge.classList.add("hidden");
      return;
    }
    sel.classList.remove("hidden");

    const current = normSlashes(model.featureDirectory);
    sel.innerHTML = features
      .map(
        (f) =>
          `<option value="${esc(f.directory)}"${normSlashes(f.directory) === current ? " selected" : ""}>${esc(featureLabel(f))}</option>`
      )
      .join("");

    sel.onchange = () => {
      vscodeApi.postMessage({ type: "selectFeature", featureDirectory: sel.value });
    };

    badge.classList.toggle("hidden", model.isActiveFeature !== false);
  }

  // --- graph: layered-by-dependency-depth, same approach as Flight Plan's
  // own public/app.js layout()/renderGraphShell()/drawEdges(), trimmed to the
  // structural parts (no pricing/gate synthesis — plan.nodes map 1:1). ---
  function layerNodes(nodes) {
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const depth = {};
    const depthOf = (id, seen) => {
      if (depth[id] !== undefined) return depth[id];
      if (seen.has(id)) return 0; // cycle guard
      seen.add(id);
      const n = byId[id];
      const deps = (n && n.deps) || [];
      const d = deps.length
        ? 1 + Math.max(...deps.filter((x) => byId[x]).map((x) => depthOf(x, seen)))
        : 0;
      depth[id] = d;
      return d;
    };
    nodes.forEach((n) => depthOf(n.id, new Set()));
    const layers = [];
    nodes.forEach((n) => {
      const d = depth[n.id];
      (layers[d] = layers[d] || []).push(n);
    });
    return layers;
  }

  function riskClass(risk) {
    return risk === "high" ? "risk-high" : risk === "low" ? "risk-low" : "risk-med";
  }

  function renderGraph(model) {
    const graphEl = document.getElementById("graph");
    const emptyEl = document.getElementById("graph-empty");
    const detailEl = document.getElementById("detail");
    detailEl.classList.add("hidden");
    detailEl.innerHTML = "";
    const plan = model.flightPlan;

    if (!plan || !Array.isArray(plan.nodes) || plan.nodes.length === 0) {
      graphEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.featureDirectory
        ? "No flight-plan.json found for this feature yet. It's written automatically by the compliance-check skill right after /speckit-plan runs — run that if you haven't yet."
        : "Open a Speckit feature to view its design plan here.";
      return;
    }

    const layers = layerNodes(plan.nodes);
    const cols = Math.max(...layers.map((l) => (l ? l.length : 0)));
    graphEl.style.gridTemplateColumns = `repeat(${Math.max(cols, 1)}, minmax(160px, 1fr))`;

    graphEl.innerHTML =
      '<svg class="edges" aria-hidden="true"><defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z"/></marker></defs><g id="edgeG"></g></svg>';

    layers.forEach((layer, rowIdx) => {
      (layer || []).forEach((n) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `node ${riskClass(n.risk)}`;
        btn.id = "node-" + n.id;
        btn.style.gridRow = rowIdx + 1;
        btn.innerHTML = `<span class="n-type">${esc(n.type || "node")}</span><span class="n-name">${esc(n.name || n.id)}</span><span class="n-reqs">${(n.reqs || []).map(esc).join(", ")}</span>`;
        btn.addEventListener("click", () => renderDetail(n));
        graphEl.appendChild(btn);
      });
    });

    requestAnimationFrame(() => drawEdges(plan.nodes));
    emptyEl.classList.add("hidden");
    graphEl.classList.remove("hidden");
  }

  function drawEdges(nodes) {
    const g = document.getElementById("edgeG");
    if (!g) return;
    const graphEl = document.getElementById("graph");
    const box = (id) => {
      const el = document.getElementById("node-" + id);
      if (!el) return null;
      return {
        x: el.offsetLeft,
        y: el.offsetTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
      };
    };
    let html = "";
    nodes.forEach((n) => {
      (n.deps || []).forEach((d) => {
        const s = box(d);
        const t = box(n.id);
        if (!s || !t) return;
        const sx = s.x + s.w / 2,
          sy = s.y + s.h;
        const tx = t.x + t.w / 2,
          ty = t.y;
        const dy = ty - sy;
        html += `<path d="M${sx},${sy} C${sx},${sy + dy * 0.5} ${tx},${ty - dy * 0.5} ${tx},${ty}" marker-end="url(#arrow)"/>`;
      });
    });
    g.innerHTML = html;
    const svg = graphEl.querySelector("svg.edges");
    if (svg) {
      svg.setAttribute("width", graphEl.scrollWidth);
      svg.setAttribute("height", graphEl.scrollHeight);
    }
  }

  function renderDetail(n) {
    const el = document.getElementById("detail");
    const list = (arr) => (arr && arr.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "<em>none</em>");
    el.innerHTML = `
      <h3>${esc(n.name || n.id)} <span style="color:var(--muted);font-size:11px;">(${esc(n.type || "node")}, ${esc(n.risk || "med")} risk)</span></h3>
      <div class="d-row"><div class="d-label">Task</div>${esc(n.task || "—")}</div>
      <div class="d-row"><div class="d-label">Inputs</div>${list(n.inputs)}</div>
      <div class="d-row"><div class="d-label">Outputs</div>${list(n.outputs)}</div>
      <div class="d-row"><div class="d-label">Checks</div>${list(n.checks)}</div>
      <div class="d-row"><div class="d-label">Done when</div>${esc(n.done || "—")}</div>
      <div class="d-row"><div class="d-label">Covers requirements</div>${(n.reqs || []).map(esc).join(", ") || "—"}</div>
    `;
    el.classList.remove("hidden");
  }

  function statusClass(evidence) {
    if (!evidence) return "unknown";
    if (evidence.status === "passed") return "passed";
    if (evidence.status === "flagged") return "flagged";
    if (evidence.status === "blocked") return "blocked";
    return "unknown";
  }

  function statusLabel(evidence) {
    if (!evidence) return "not yet checked";
    return { passed: "addressed", flagged: "flagged", blocked: "blocked" }[evidence.status] || evidence.status;
  }

  function refLabel(ref) {
    return /^https?:\/\//i.test(ref) ? ref.replace(/^https?:\/\//i, "") : ref;
  }

  // Promoted to a full, always-visible section rather than a row of chips
  // whose only detail lived in a hover tooltip (title="...") — this is the
  // one place on a guardrail card where a machine, not the agent, is making
  // the claim, so it gets shown with the same weight as the finding itself:
  // the check's own name, the exact script that ran, its result, its full
  // message, and whichever real files it inspected — nothing requires a
  // hover to see.
  function deterministicChecksSectionHtml(checkResults) {
    if (!checkResults || checkResults.length === 0) return "";
    const items = checkResults
      .map((r) => {
        const fileChips = (r.files || [])
          .map((f) => `<span class="chip chip-link" data-openpath="${esc(f)}">${esc(f)}</span>`)
          .join("");
        return `
          <div class="dc-item dc-item-${esc(r.result)}">
            <div class="dc-item-row">
              <span class="dc-check-name">${esc(r.check)}</span>
              <span class="dc-badge dc-badge-${esc(r.result)}">${esc(r.result)}</span>
            </div>
            ${r.script ? `<span class="dc-script" data-scriptpath="${esc(r.script)}">${esc(r.script)}</span>` : ""}
            <div class="dc-message">${esc(r.message || "(no message)")}</div>
            ${fileChips ? `<div class="chips">${fileChips}</div>` : ""}
          </div>`;
      })
      .join("");
    return `
      <div class="dc-section">
        <div class="dc-heading">⚙ Deterministic Checks <span class="dc-count">${checkResults.length}</span></div>
        ${items}
      </div>`;
  }

  // --- Automated Checks tab: the non-LLM-driven tier, triggered by file
  // saves/activation (see extension.ts's runAutomatedChecksNow), never by an
  // agent. Reuses deterministicChecksSectionHtml — same rendering as the
  // "⚙ Deterministic Checks" block on a Journey guardrail card, since it's
  // the exact same CheckResult shape, just not attached to any LLM evidence.
  function checksCardHtml(g) {
    const tier = g.binding_tier === "binding" ? "binding" : "advisory";
    return `
      <div class="g-card ${tier}">
        <div class="g-row1">
          <span class="g-id">${esc(g.id)}</span>
          <span class="g-tier ${tier}">${esc(tier)}</span>
        </div>
        <span class="g-title" data-path="${esc(g.path)}">${esc(g.title)}</span>
        ${deterministicChecksSectionHtml(g.checks)}
      </div>`;
  }

  function renderChecksContent(ac) {
    const listEl = document.getElementById("checks-list");
    const emptyEl = document.getElementById("checks-empty");
    const subEl = document.getElementById("checks-sub");
    const runBtn = document.getElementById("checks-run-btn");

    runBtn.disabled = !!ac.running;
    runBtn.textContent = ac.running ? "⟳ Running…" : "⟳ Run now";
    runBtn.onclick = () => vscodeApi.postMessage({ type: "runAutomatedChecksNow" });

    // Always available, not just pre-configuration — a compliance-config.yml
    // can exist and still point at the wrong/stale harness_path (e.g. a
    // second project whose auto-fetch landed somewhere unexpected), and
    // re-running the wizard is the only in-UI way to fix that without
    // hand-editing YAML.
    const reconfigBtn = document.getElementById("checks-reconfigure-btn");
    if (reconfigBtn) reconfigBtn.onclick = () => vscodeApi.postMessage({ type: "configureAutomatedChecks" });

    const setupHooksBtn = document.getElementById("checks-setup-hooks-btn");
    if (setupHooksBtn) setupHooksBtn.onclick = () => vscodeApi.postMessage({ type: "setupClaudeCodeHooks" });

    const setupDevinHooksBtn = document.getElementById("checks-setup-devin-hooks-btn");
    if (setupDevinHooksBtn) setupDevinHooksBtn.onclick = () => vscodeApi.postMessage({ type: "setupDevinHooks" });

    if (!ac.configured) {
      listEl.classList.add("hidden");
      listEl.innerHTML = "";
      subEl.textContent = "";
      emptyEl.classList.remove("hidden");
      emptyEl.innerHTML = `No compliance-config.yml found — nothing to run yet. <button type="button" id="checks-configure-btn" class="checks-configure-btn">Configure…</button>`;
      const cfgBtn = document.getElementById("checks-configure-btn");
      if (cfgBtn) cfgBtn.onclick = () => vscodeApi.postMessage({ type: "configureAutomatedChecks" });
      return;
    }

    const report = ac.report;
    if (!report) {
      listEl.classList.add("hidden");
      listEl.innerHTML = "";
      subEl.textContent = `vertical: ${ac.vertical}`;
      emptyEl.classList.remove("hidden");
      // Deliberately generic here — the specific reason (runner not found,
      // nothing matched this vertical, parse failure, ...) shows once, in the
      // footer notes below, not duplicated here too.
      emptyEl.textContent = ac.running ? "Running the first pass now…" : "No automated-checks.json yet.";
      return;
    }

    const when = new Date(report.generated_at);
    const whenText = isNaN(when.getTime()) ? report.generated_at : when.toLocaleString();
    subEl.textContent = `vertical: ${report.vertical} · last run: ${whenText} (${report.triggered_by}) · root: ${report.project_root}`;

    if (report.guardrails.length === 0) {
      listEl.classList.add("hidden");
      listEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = `No guardrails with automated checks matched vertical "${report.vertical}".`;
      return;
    }

    emptyEl.classList.add("hidden");
    listEl.classList.remove("hidden");
    listEl.innerHTML = report.guardrails.map(checksCardHtml).join("");
    wireGuardrailTitleClicks(listEl, ac.harnessPath);
  }

  // Shared by the Architect rail, Dev view's groupings, and QA's "Review
  // Guardrails" mini-rail — same card, same click-to-open behavior everywhere.
  //
  // The whole point of showing `evidence.finding` here (not just the status
  // dot) is answering "why is this addressed/flagged/blocked" without a
  // second click — and `evidence_refs`, when present, is what makes that
  // finding checkable rather than just asserted.
  function guardrailCardHtml(g) {
    const tier = g.binding_tier === "binding" ? "binding" : "advisory";
    const st = statusClass(g.evidence);
    const tasks = g.evidence?.related_tasks || [];
    const files = g.evidence?.related_files || [];
    const refs = g.evidence?.evidence_refs || [];
    const taskChips = tasks.map((t) => `<span class="chip">${esc(t)}</span>`).join("");
    const fileChips = files
      .map((f) => `<span class="chip chip-link" data-openpath="${esc(f)}">${esc(f)}</span>`)
      .join("");
    const refLinks = refs
      .map((r) => `<span class="chip chip-link chip-evidence" data-openpath="${esc(r)}">${esc(refLabel(r))}</span>`)
      .join("");
    const finding = g.evidence?.finding;
    const isAutomated = g.evidence?.verification === "automated";
    const checkResults = g.evidence?.check_results || [];
    // Shown whenever this guardrail HAS checks registered, even before any
    // evidence exists yet — "this one is mechanically checkable" is useful to
    // know on its own, separate from whether it has actually been run.
    const hasRegisteredChecks = (g.automated_checks || []).length > 0;
    return `
        <div class="g-card ${tier}">
          <div class="g-row1">
            <span class="g-id">${esc(g.id)}</span>
            ${isAutomated ? `<span class="g-verified" title="status set/confirmed by a deterministic check, not agent judgment alone">⚙ script-verified</span>` : hasRegisteredChecks ? `<span class="g-checkable" title="this guardrail has deterministic checks registered, not yet run this pass">⚙ checkable</span>` : ""}
            <span class="g-tier ${tier}">${tier}</span>
          </div>
          <span class="g-title" data-path="${esc(g.path)}">${esc(g.title)}</span>
          <div class="g-summary">${esc(g.summary)}</div>
          <div class="g-status ${st}"><span class="dot"></span>${esc(statusLabel(g.evidence))}</div>
          ${finding ? `<div class="g-finding"><span class="g-finding-label">Why:</span> ${esc(finding)}</div>` : ""}
          ${deterministicChecksSectionHtml(checkResults)}
          ${refLinks ? `<div class="g-evidence-row"><span class="g-finding-label">Evidence:</span> ${refLinks}</div>` : ""}
          ${taskChips || fileChips ? `<div class="chips">${taskChips}${fileChips}</div>` : ""}
        </div>`;
  }

  function wireGuardrailTitleClicks(containerEl, harnessPath) {
    containerEl.querySelectorAll(".g-title").forEach((elm) => {
      elm.addEventListener("click", () => {
        const rel = elm.getAttribute("data-path");
        if (!harnessPath || !rel) return;
        openFile(harnessPath.replace(/\/$/, "") + "/" + rel);
      });
    });
    // related_files chips and evidence_refs both point at workspace-relative
    // paths or URLs — openFile/extension.ts already handles both cases, no
    // harness_path prefix needed (unlike the guardrail's own definition file).
    containerEl.querySelectorAll(".chip-link").forEach((elm) => {
      elm.addEventListener("click", () => openFile(elm.getAttribute("data-openpath")));
    });
    // A check's own script lives in the harness (same resolution as .g-title),
    // not the workspace — e.g. checks/GR-HIPAA-SEC-001/audit-call-present.js.
    containerEl.querySelectorAll(".dc-script").forEach((elm) => {
      elm.addEventListener("click", () => {
        const rel = elm.getAttribute("data-scriptpath");
        if (!harnessPath || !rel) return;
        openFile(harnessPath.replace(/\/$/, "") + "/" + rel);
      });
    });
  }

  // Constitution-phase guardrails checked before any feature existed —
  // recovered from whatever fallback evidence folder the agent used (see
  // loadProjectLevelEvidence), shown here so a reviewer doesn't have to know
  // that distinction exists just to find it.
  function renderConstitutionSection(model) {
    const listEl = document.getElementById("constitution-list");
    const emptyEl = document.getElementById("constitution-empty");
    const guardrails = model.projectLevelGuardrails || [];

    if (guardrails.length === 0) {
      listEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.compliance
        ? "No constitution-phase guardrails found yet — run /speckit-constitution to generate this."
        : "No compliance-config.yml found — install the ai-dlc-compliance Speckit extension to see this here.";
      return;
    }

    emptyEl.classList.add("hidden");
    listEl.classList.remove("hidden");
    listEl.innerHTML = guardrails.map(guardrailCardHtml).join("");
    wireGuardrailTitleClicks(listEl, model.compliance?.harness_path);
  }

  function renderGuardrails(model) {
    const listEl = document.getElementById("guardrails-list");
    const emptyEl = document.getElementById("guardrails-empty");
    const guardrails = model.guardrails || [];

    if (guardrails.length === 0) {
      listEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.compliance
        ? "No guardrails apply to this vertical/phase."
        : "No compliance-config.yml found — install the ai-dlc-compliance Speckit extension to see guardrails here.";
      return;
    }

    emptyEl.classList.add("hidden");
    listEl.classList.remove("hidden");
    listEl.innerHTML = guardrails.map(guardrailCardHtml).join("");
    wireGuardrailTitleClicks(listEl, model.compliance?.harness_path);
  }

  // --- dev view: same guardrail data as Architect, grouped by file/task
  // instead of shown as one flat list. A guardrail with no related_files and
  // no related_tasks (e.g. a constitution-phase one) falls into "applies
  // broadly" rather than being hidden — empty attribution is still honest
  // data, not nothing.
  // Groups a guardrail list by related_files -> related_tasks -> "applies to
  // the whole feature", same logic used for either persona-section below.
  function groupByFileTaskBroad(guardrails) {
    const byFile = new Map();
    const byTask = new Map();
    const broad = [];
    guardrails.forEach((g) => {
      const files = g.evidence?.related_files || [];
      const tasks = g.evidence?.related_tasks || [];
      if (files.length) {
        files.forEach((f) => {
          if (!byFile.has(f)) byFile.set(f, []);
          byFile.get(f).push(g);
        });
      } else if (tasks.length) {
        tasks.forEach((t) => {
          if (!byTask.has(t)) byTask.set(t, []);
          byTask.get(t).push(g);
        });
      } else {
        broad.push(g);
      }
    });

    let html = "";
    for (const [file, gs] of byFile) {
      html += `<div class="group-section"><div class="group-heading">${esc(file)}</div>${gs.map(guardrailCardHtml).join("")}</div>`;
    }
    for (const [task, gs] of byTask) {
      html += `<div class="group-section"><div class="group-heading">Task ${esc(task)}</div>${gs.map(guardrailCardHtml).join("")}</div>`;
    }
    if (broad.length) {
      html += `<div class="group-section"><div class="group-heading">Applies to the whole feature</div>${broad.map(guardrailCardHtml).join("")}</div>`;
    }
    return html;
  }

  // category is absent on all the pilot's original (regulatory) content —
  // only cross-cutting/engineering-standards/ sets category: engineering.
  const isEngineering = (g) => g.category === "engineering";

  function renderDevContent(model) {
    const groupsEl = document.getElementById("dev-groups");
    const emptyEl = document.getElementById("dev-empty");
    const guardrails = model.guardrails || [];

    if (guardrails.length === 0) {
      groupsEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.compliance
        ? "No development/review-phase guardrails apply to this vertical yet."
        : "No compliance-config.yml found — install the ai-dlc-compliance Speckit extension to see this here.";
      return;
    }
    emptyEl.classList.add("hidden");
    groupsEl.classList.remove("hidden");

    const engineering = guardrails.filter(isEngineering);
    const regulatory = guardrails.filter((g) => !isEngineering(g));

    let html = "";
    if (engineering.length) {
      html += `<h3 class="persona-section-title">Engineering Standards</h3>${groupByFileTaskBroad(engineering)}`;
    }
    if (regulatory.length) {
      html += `<h3 class="persona-section-title">Regulatory / Compliance</h3>${groupByFileTaskBroad(regulatory)}`;
    }
    groupsEl.innerHTML = html;
    wireGuardrailTitleClicks(groupsEl, model.compliance?.harness_path);
  }

  // --- qa view: acceptance-scenario verification status, plus the
  // review-phase guardrails rail for cross-reference. ---
  function scenarioStatusLabel(status) {
    return (
      { passed: "passed", failed: "failed", not_verified: "not verified", not_implemented: "not implemented" }[status] ||
      status
    );
  }

  function renderQaContent(model) {
    const scenariosEl = document.getElementById("qa-scenarios");
    const emptyEl = document.getElementById("qa-empty");
    const results = model.testResults || [];

    if (results.length === 0) {
      scenariosEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.featureDirectory
        ? "No test-results.json yet for this feature — it's written automatically at the after_implement hook, once /speckit-implement has run."
        : "Open a Speckit feature to view its test verification status here.";
    } else {
      emptyEl.classList.add("hidden");
      scenariosEl.classList.remove("hidden");

      const byStory = new Map();
      results.forEach((r) => {
        if (!byStory.has(r.user_story)) byStory.set(r.user_story, []);
        byStory.get(r.user_story).push(r);
      });

      let html = "";
      for (const [story, scenarios] of byStory) {
        html += `<div class="scenario-group-title">${esc(story)}</div>`;
        scenarios
          .sort((a, b) => a.scenario_index - b.scenario_index)
          .forEach((r) => {
            const refs = r.evidence_refs || [];
            const refLinks = refs
              .map((ref) => `<span class="chip chip-link chip-evidence" data-openpath="${esc(ref)}">${esc(refLabel(ref))}</span>`)
              .join("");
            html += `
          <div class="scenario-card status-${esc(r.status)}">
            <div class="scenario-text">#${esc(r.scenario_index)} ${esc(r.scenario_text)}</div>
            <div class="scenario-status-row status-${esc(r.status)}"><span class="dot"></span>${esc(scenarioStatusLabel(r.status))}</div>
            ${r.note ? `<div class="scenario-note">${esc(r.note)}</div>` : ""}
            ${refLinks ? `<div class="g-evidence-row"><span class="g-finding-label">Evidence:</span> ${refLinks}</div>` : ""}
          </div>`;
          });
      }
      scenariosEl.innerHTML = html;
      scenariosEl.querySelectorAll(".chip-link").forEach((elm) => {
        elm.addEventListener("click", () => openFile(elm.getAttribute("data-openpath")));
      });
    }

    // Review-phase guardrails, same card component as Architect/Dev.
    const gListEl = document.getElementById("qa-guardrails-list");
    const gEmptyEl = document.getElementById("qa-guardrails-empty");
    const guardrails = model.guardrails || [];
    if (guardrails.length === 0) {
      gListEl.classList.add("hidden");
      gEmptyEl.classList.remove("hidden");
      gEmptyEl.textContent = "No review-phase guardrails apply to this vertical yet.";
    } else {
      gEmptyEl.classList.add("hidden");
      gListEl.classList.remove("hidden");
      gListEl.innerHTML = guardrails.map(guardrailCardHtml).join("");
      wireGuardrailTitleClicks(gListEl, model.compliance?.harness_path);
    }
  }

  // Deterministic agent-process drill-down — same data as the scorecard's
  // "Agent Process" chips, expanded. Shown on every persona view (not gated
  // by body[data-view], same as the scorecard/notes above it), since this is
  // about how the agent worked on this feature, not a persona-specific lens.
  function renderAgentProcess(model) {
    const panelEl = document.getElementById("agent-process-panel");
    const emptyEl = document.getElementById("agent-process-empty");
    const contentEl = document.getElementById("agent-process-content");
    const trace = model.agentTrace;

    panelEl.classList.remove("hidden");

    if (!trace) {
      contentEl.classList.add("hidden");
      contentEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = model.featureDirectory
        ? "No agent-trace.json yet for this feature — run tooling/agent-eval/run-trace.js against the hook's transcript window to see agent process metrics here."
        : "Open a Speckit feature to view its agent process metrics here.";
      return;
    }

    emptyEl.classList.add("hidden");
    contentEl.classList.remove("hidden");

    const m = trace.metrics;
    const byToolChips = Object.entries(m.by_tool || {})
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `<span class="ap-tool-chip">${esc(name)} <b>${esc(count)}</b></span>`)
      .join("");

    // Tier-2 (LLM-judge) findings, matched back onto their tier-1 (mechanical)
    // counterpart by the same identifying fields the judge was given — never
    // matched by array position, since the judge may have judged a different
    // subset or order than what's in the trace today.
    const judgment = model.agentJudgment;
    const redundancyFinding = (g) =>
      (judgment?.redundancy_findings || []).find((f) => f.name === g.name && f.input_summary === g.input_summary);
    const errorFinding = (e) =>
      (judgment?.error_findings || []).find((f) => f.name === e.name && f.timestamp === e.timestamp);

    const verdictBadge = (verdict) => `<span class="aj-badge aj-verdict-${esc(verdict)}">${esc(verdict)}</span>`;
    const causeBadge = (cause, adaptedWell) => {
      const adapted =
        adaptedWell === true ? `<span class="aj-badge aj-adapted-yes">adapted</span>` : adaptedWell === false ? `<span class="aj-badge aj-adapted-no">repeated</span>` : "";
      return `<span class="aj-badge aj-cause-${esc(cause)}">${esc(cause)}</span>${adapted}`;
    };

    // Native <details>/<summary> — a one-line summary by default (tool,
    // what, verdict), full reasoning only on click. No JS wiring needed for
    // the toggle itself, and it reads as a familiar disclosure control
    // rather than a wall of text shown all at once.
    const redundantRows = (m.redundant_calls || [])
      .slice(0, 8)
      .map((g) => {
        const f = redundancyFinding(g);
        return `
          <details class="ap-flag-item">
            <summary>
              <span class="chip">${esc(g.name)}</span>
              <span class="ap-flag-summary">${esc(g.count)}× identical — ${esc(g.input_summary)}</span>
              ${f ? verdictBadge(f.verdict) : ""}
            </summary>
            ${f ? `<div class="aj-reasoning">${esc(f.reasoning)}</div>` : `<div class="aj-reasoning">No judgment recorded for this redundant call yet.</div>`}
          </details>`;
      })
      .join("");

    const errorRows = (m.errors || [])
      .slice(0, 8)
      .map((e) => {
        const f = errorFinding(e);
        return `
          <details class="ap-flag-item ap-error">
            <summary>
              <span class="chip">${esc(e.name)}</span>
              <span class="ap-flag-summary">${esc(e.summary)}</span>
              ${f ? causeBadge(f.root_cause, f.adapted_well) : ""}
            </summary>
            ${f ? `<div class="aj-reasoning">${esc(f.reasoning)}</div>` : `<div class="aj-reasoning">No judgment recorded for this error yet.</div>`}
          </details>`;
      })
      .join("");

    const tokens = m.tokens || {};
    const totalTokens = (tokens.total_input || 0) + (tokens.total_output || 0);
    contentEl.innerHTML = `
      <div class="ap-stats-line">
        <span class="ap-stat-item"><strong>${esc(m.total_tool_calls)}</strong> calls</span>
        <span class="ap-stat-item"><strong>${esc(m.unique_tools)}</strong> tools</span>
        <span class="ap-stat-item"><strong>${esc(m.total_turns)}</strong> turns</span>
        <span class="ap-stat-item"><strong>${esc(formatTokens(totalTokens))}</strong> tokens</span>
        <span class="ap-stat-item ap-stat-muted" title="Cache-read tokens (reused context, not re-processed)">${esc(formatTokens(tokens.total_cache_read))} cache read</span>
      </div>
      <div class="ap-tool-chips">${byToolChips || "<span class=\"ap-none\">none</span>"}</div>
      <div class="ap-columns">
        <div class="ap-col">
          <div class="ap-col-title">Redundant calls (${esc(m.redundant_call_count)})</div>
          ${redundantRows ? `<div class="ap-flag-list">${redundantRows}</div>` : `<div class="ap-none">No exact-duplicate calls.</div>`}
        </div>
        <div class="ap-col">
          <div class="ap-col-title">Errors (${esc(m.error_count)})</div>
          ${errorRows ? `<div class="ap-flag-list">${errorRows}</div>` : `<div class="ap-none">No tool-call errors.</div>`}
        </div>
      </div>
      ${judgment ? renderJudgmentSummaryHtml(judgment) : `<div class="aj-none-block">No agent-judgment.json yet — the LLM-judge pass (tooling/agent-eval/judge-prompt.md) hasn't been run against this trace.</div>`}
      <div class="ap-footer">
        Window: ${esc(trace.window?.since || "session start")} → ${esc(trace.window?.until || "session end")}
        · <span class="chip chip-link" id="ap-open-raw">open full trace JSON</span>
        ${judgment ? `· <span class="chip chip-link" id="ap-open-judgment">open judgment JSON</span>` : ""}
      </div>
    `;
    const evidenceDir = model.compliance?.evidence_dir || ".specify/compliance";
    const openRaw = document.getElementById("ap-open-raw");
    if (openRaw && model.slug) {
      // Same evidence folder this panel's own data came from — resolved the
      // same workspace-relative way related_files/evidence_refs chips already are.
      openRaw.addEventListener("click", () => openFile(`${evidenceDir}/${model.slug}/agent-trace.json`));
    }
    const openJudgment = document.getElementById("ap-open-judgment");
    if (openJudgment && model.slug) {
      openJudgment.addEventListener("click", () => openFile(`${evidenceDir}/${model.slug}/agent-judgment.json`));
    }
  }

  // Tier-2 findings that don't attach to a specific tier-1 row — the overall
  // pattern across flagged items, the token-efficiency verdict, and grounded
  // recommendations. Shown once, below the by-tool/redundant/error columns.
  function renderJudgmentSummaryHtml(judgment) {
    const te = judgment.token_efficiency || {};
    const recs = (judgment.recommendations || [])
      .map((r) => `<div class="aj-rec"><div class="aj-rec-issue">${esc(r.issue)}</div><div class="aj-rec-text">${esc(r.recommendation)}</div></div>`)
      .join("");
    return `
      <div class="aj-summary">
        <div class="aj-summary-row">
          <span class="aj-summary-label">Judgment (LLM)</span>
          <span class="aj-badge aj-te-${esc(te.verdict || "unknown")}" title="${esc(te.reasoning || "")}">${esc(te.verdict || "unknown")}</span>
        </div>
        ${judgment.pattern_summary ? `<div class="aj-pattern">${esc(judgment.pattern_summary)}</div>` : ""}
        ${recs ? `<div class="aj-recs">${recs}</div>` : `<div class="aj-none">No grounded recommendations this run.</div>`}
      </div>
    `;
  }

  // --- skills view: a browsable catalog of .claude/skills/, not a remote
  // control for Claude's chat (no extension can invoke or insert into it —
  // see the note rendered in index.html and the copySkill handler in
  // extension.ts). Category/search state lives here, outside the DOM nodes
  // renderSkillsList rebuilds each call, so a file-watcher-triggered refresh
  // doesn't reset what the person was filtering by.
  let skillsActiveCategory = "all";

  function copySkill(name) {
    vscodeApi.postMessage({ type: "copySkill", name });
  }

  function skillCardHtml(s) {
    return `
      <div class="skill-card">
        <div class="skill-row1">
          <span class="skill-name-group">
            <span class="skill-name" data-path="${esc(s.path)}">${esc(s.name)}</span>
            <span class="chip skill-source" title="Found under ${esc(skillRootFromPath(s))}">${esc(s.source)}</span>
          </span>
          <span class="skill-slash">/${esc(s.name)}</span>
        </div>
        <div class="skill-desc">${esc(s.description || "(no description in frontmatter)")}</div>
        ${s.argumentHint ? `<div class="skill-hint"><span class="g-finding-label">Args:</span> ${esc(s.argumentHint)}</div>` : ""}
        <div class="skill-actions">
          <button type="button" class="skill-copy-btn" data-skill="${esc(s.name)}">Copy /${esc(s.name)}</button>
          <span class="chip chip-link skill-open" data-path="${esc(s.path)}">open SKILL.md</span>
          ${!s.userInvocable ? `<span class="chip" title="disable-model-invocation / user-invocable:false in frontmatter">model-only</span>` : ""}
        </div>
      </div>`;
  }

  function renderSkillsList(model) {
    const listEl = document.getElementById("skills-list");
    const emptyEl = document.getElementById("skills-empty");
    const all = model.skills || [];

    if (all.length === 0) {
      listEl.classList.add("hidden");
      listEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = "No skills found under .claude/skills/ or .devin/skills/ in this workspace yet.";
      return;
    }
    emptyEl.classList.add("hidden");

    const query = (document.getElementById("skills-search")?.value || "").trim().toLowerCase();
    const filtered = all.filter((s) => {
      if (skillsActiveCategory !== "all" && s.category !== skillsActiveCategory) return false;
      if (!query) return true;
      return s.name.toLowerCase().includes(query) || (s.description || "").toLowerCase().includes(query);
    });

    if (filtered.length === 0) {
      listEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = "No skills match this search/category.";
      return;
    }
    listEl.classList.remove("hidden");

    const byCategory = new Map();
    filtered.forEach((s) => {
      if (!byCategory.has(s.category)) byCategory.set(s.category, []);
      byCategory.get(s.category).push(s);
    });

    let html = "";
    for (const [category, items] of byCategory) {
      html += `<div class="group-section"><div class="group-heading">${esc(category)} <span class="skill-count">${items.length}</span></div>${items.map(skillCardHtml).join("")}</div>`;
    }
    listEl.innerHTML = html;

    listEl.querySelectorAll(".skill-copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        copySkill(btn.getAttribute("data-skill"));
        const original = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = original), 1200);
      });
    });
    listEl.querySelectorAll(".skill-name, .skill-open").forEach((elm) => {
      elm.addEventListener("click", () => openFile(elm.getAttribute("data-path")));
    });
  }

  function renderSkillsContent(model) {
    const categoriesEl = document.getElementById("skills-categories");
    const categories = ["all", ...new Set((model.skills || []).map((s) => s.category))];
    categoriesEl.innerHTML = categories
      .map(
        (c) =>
          `<button type="button" class="skills-cat-chip${c === skillsActiveCategory ? " active" : ""}" data-cat="${esc(c)}">${esc(c === "all" ? "All" : c)}</button>`
      )
      .join("");
    categoriesEl.querySelectorAll(".skills-cat-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        skillsActiveCategory = btn.getAttribute("data-cat");
        renderSkillsContent(model);
      });
    });

    const searchEl = document.getElementById("skills-search");
    searchEl.oninput = () => renderSkillsList(model);

    // Lets someone who just dropped a new skill into .claude/skills/ force
    // an immediate re-scan from right here, rather than hunting for the
    // view's native toolbar refresh icon or waiting on the file watcher
    // (which can miss an externally-created folder+file on some setups).
    const refreshBtn = document.getElementById("skills-refresh-btn");
    refreshBtn.onclick = () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "⟳ Refreshing…";
      vscodeApi.postMessage({ type: "refresh" });
      setTimeout(() => {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "⟳ Refresh";
      }, 800);
    };

    // One-time project setup, not a per-render action — just posts a message
    // the extension host handles with native VS Code prompts (no webview
    // state to manage here, same as copySkill's clipboard write above).
    const connectBtn = document.getElementById("connect-atlassian-btn");
    if (connectBtn) {
      connectBtn.onclick = () => vscodeApi.postMessage({ type: "connectAtlassianMcp" });
    }

    renderSkillsList(model);
  }

  // '/' focuses the skills search box, same convention the Skills Marketplace
  // UI this was modeled on uses — only when not already typing somewhere else.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || document.body.dataset.view !== "skills") return;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    e.preventDefault();
    document.getElementById("skills-search")?.focus();
  });

  function renderNotes(model) {
    const el = document.getElementById("notes");
    const notes = model.notes || [];
    el.innerHTML = notes.map((n) => `<div>· ${esc(n)}</div>`).join("");
  }

  function renderTopTabs() {
    document.querySelectorAll(".top-tab-btn").forEach((btn) => {
      const isActive = btn.getAttribute("data-tab") === activeTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
      btn.onclick = () => {
        activeTab = btn.getAttribute("data-tab");
        renderAll(lastPayload);
      };
    });
  }

  function renderPersonaTabs() {
    document.querySelectorAll(".persona-tab-btn").forEach((btn) => {
      const isActive = btn.getAttribute("data-persona") === activePersona;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
      btn.onclick = () => {
        activePersona = btn.getAttribute("data-persona");
        renderAll(lastPayload);
      };
    });
  }

  function renderEvalTabs() {
    document.querySelectorAll(".eval-tab-btn").forEach((btn) => {
      const isActive = btn.getAttribute("data-evaltab") === evalSubTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
      btn.onclick = () => {
        evalSubTab = btn.getAttribute("data-evaltab");
        renderAll(lastPayload);
      };
    });
  }

  // Eval > Context & Retry Loop sub-tab: renders
  // _harness-loop/harness-loop-metrics.json (written by the tooling/agent-hooks
  // adapters, never by this watcher) — the proof that a configured host-level
  // hook (UserPromptSubmit/Stop, shared logic across Claude Code and Devin
  // today) is actually firing, not just wired up. Events from either host
  // interleave in the same log, distinguished by each event's own `tool`
  // field. Takes the automatedChecks view model (same place
  // harness_path/vertical/the hooks-setup buttons live), not the persona model.
  // Shared by context-injection, pii-scan and tool-call events — renders the
  // turn's best-effort token usage (see tooling/agent-hooks/lib/token-usage.js's
  // header for why this is an estimate, never a documented Claude Code
  // field) as a small muted suffix, or "" when no usage was readable this turn.
  function hlTokensSuffix(e) {
    if (!e.tokens) return "";
    const used = (e.tokens.input_tokens || 0) + (e.tokens.output_tokens || 0) + (e.tokens.cache_read_input_tokens || 0);
    const pct = e.context_window_size ? Math.round((used / e.context_window_size) * 100) : null;
    return ` <span class="hl-tokens" title="Best-effort estimate read from the session transcript — not an official Claude Code field, can be stale or missing.">· ~${esc(formatTokens(used))} tokens${pct !== null ? ` (${esc(pct)}% of ${esc(formatTokens(e.context_window_size))} window)` : ""}</span>`;
  }

  function hlFindingBadges(findings) {
    if (!findings || findings.length === 0) return "";
    return findings
      .map((f) => `<span class="hl-finding hl-finding-${esc(f.severity)}" title="${esc(f.path ? `in ${f.path}` : "")}">${f.severity === "block" ? "⛔" : "⚠"} ${esc(f.label)}</span>`)
      .join(" ");
  }

  function hlEventSummaryHtml(e) {
    if (e.kind === "context-injection") {
      const addedCount = (e.injected_guardrail_ids || []).length;
      const piiNote = (e.pii_flags || []).length > 0 ? ` ${hlFindingBadges(e.pii_flags)}` : "";
      if (addedCount === 0) {
        const skippedCount = (e.skipped_duplicate_ids || []).length;
        return `<span class="hl-decision hl-decision-context-dedup">matched, nothing new</span> — ${esc(skippedCount)} already shown this session (0 chars)${piiNote}${hlTokensSuffix(e)}`;
      }
      return `<span class="hl-decision hl-decision-context-injection">context injected</span> — ${esc(addedCount)} new guardrail${addedCount === 1 ? "" : "s"} (${esc(e.injected_chars || 0)} chars)${piiNote}${hlTokensSuffix(e)}`;
    }
    if (e.kind === "pii-scan") {
      const decision = e.decision || "unknown";
      const label = decision === "block" ? "blocked — credential/card in prompt" : "flagged — possible PHI in prompt";
      return `<span class="hl-decision hl-decision-${esc(decision)}">${esc(label)}</span> ${hlFindingBadges(e.findings)}${hlTokensSuffix(e)}`;
    }
    if (e.kind === "tool-call") {
      const decision = e.decision || "unknown";
      const label =
        decision === "deny" ? `denied — ${e.tool_name}` : decision === "block" ? `blocked — ${e.tool_name} result flagged` : `${e.tool_name}`;
      return `<span class="hl-decision hl-decision-${esc(decision)}">${esc(label)}</span> ${hlFindingBadges(e.findings)}`;
    }
    const decision = e.decision || "unknown";
    const label =
      decision === "block" ? "blocked — retry forced" : decision === "allow-after-cap" ? "retry cap hit, allowed" : decision === "allow" ? "allowed (clean pass)" : decision;
    const capNote = (decision === "block" || decision === "allow-after-cap") && e.max_retries ? ` / cap ${esc(e.max_retries)}` : "";
    return `<span class="hl-decision hl-decision-${esc(decision)}">${esc(label)}</span>${e.attempt ? ` (attempt ${esc(e.attempt)}${capNote})` : ""}`;
  }

  function hlJsonDetails(summaryText, value) {
    if (value == null) return "";
    let text;
    try {
      text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    } catch {
      text = String(value);
    }
    return `<details class="hl-raw-context"><summary>${esc(summaryText)}</summary><pre>${esc(text)}</pre></details>`;
  }

  function hlEventDetailHtml(e) {
    if (e.kind === "context-injection") {
      const added = e.injected_guardrail_ids || [];
      const skipped = e.skipped_duplicate_ids || [];
      const parts = [];
      if (added.length > 0) {
        parts.push(`<div class="hl-detail-line"><span class="hl-detail-label">Added:</span> ${added.map((id) => `<code>${esc(id)}</code>`).join(" ")}</div>`);
      }
      if (skipped.length > 0) {
        parts.push(`<div class="hl-detail-line hl-detail-muted"><span class="hl-detail-label">Already shown this session (skipped):</span> ${skipped.map((id) => `<code>${esc(id)}</code>`).join(" ")}</div>`);
      }
      if (e.additional_context) {
        parts.push(hlJsonDetails("Exact text injected into the prompt", e.additional_context));
      }
      return parts.length > 0 ? `<div class="hl-detail">${parts.join("")}</div>` : "";
    }
    if (e.kind === "pii-scan") {
      return `<div class="hl-detail">${(e.findings || []).map((f) => `${f.severity === "block" ? "⛔" : "⚠"} ${esc(f.label)}`).join("<br>")}</div>`;
    }
    if (e.kind === "tool-call") {
      const parts = [hlJsonDetails("Arguments sent to this tool", e.tool_input)];
      if (e.tool_response !== undefined) parts.push(hlJsonDetails("Result returned by this tool", e.tool_response));
      if ((e.findings || []).length > 0) {
        parts.push(`<div class="hl-detail-line">${e.findings.map((f) => `${f.severity === "block" ? "⛔" : "⚠"} ${esc(f.label)}${f.path ? ` (${esc(f.path)})` : ""}`).join("<br>")}</div>`);
      }
      return `<div class="hl-detail">${parts.join("")}</div>`;
    }
    const failing = e.failing_checks || [];
    if (failing.length === 0) return "";
    return `<div class="hl-detail">${failing.map((f) => `[${esc(f.guardrail_id)}] ${esc(f.check)}: ${esc(f.message)}`).join("<br>")}</div>`;
  }

  function renderHarnessLoop(ac) {
    const panelEl = document.getElementById("harness-loop-panel");
    const emptyEl = document.getElementById("harness-loop-empty");
    const contentEl = document.getElementById("harness-loop-content");
    const events = (ac && ac.harnessLoopEvents) || [];

    panelEl.classList.remove("hidden");

    if (events.length === 0) {
      contentEl.classList.add("hidden");
      contentEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.innerHTML = ac && ac.configured
        ? `No hook events logged yet. Hooks are wired automatically for Claude Code and Devin once <strong>Configure…</strong> has been run (Checks tab) — reload the project (or restart the Devin CLI session), then use it normally and this fills in.`
        : `Click <strong>Configure…</strong> on the Checks tab first — it sets the harness path/vertical and wires the hooks automatically in one step.`;
      return;
    }

    emptyEl.classList.add("hidden");
    contentEl.classList.remove("hidden");

    const injections = events.filter((e) => e.kind === "context-injection");
    const retries = events.filter((e) => e.kind === "eval-retry");
    const blocked = retries.filter((e) => e.decision === "block").length;
    const allowedClean = retries.filter((e) => e.decision === "allow").length;
    const cappedOut = retries.filter((e) => e.decision === "allow-after-cap").length;
    const passRate = retries.length > 0 ? Math.round(((allowedClean + cappedOut) / retries.length) * 100) : null;
    // How much the per-session dedup actually saved: every id in
    // skipped_duplicate_ids is one guardrail summary that would have been
    // re-injected (and stayed in the transcript forever) without it.
    const dedupSavedCount = injections.reduce((sum, e) => sum + (e.skipped_duplicate_ids || []).length, 0);
    const turnsWithNothingNew = injections.filter((e) => (e.injected_guardrail_ids || []).length === 0 && (e.skipped_duplicate_ids || []).length > 0).length;

    // Tool-call + PHI/PII observability layer (PreToolUse/PostToolUse +
    // prompt-level scanning) — a different axis from the guardrail-context/
    // eval-retry stats above, so it gets its own stat group.
    const toolCalls = events.filter((e) => e.kind === "tool-call");
    const piiScans = events.filter((e) => e.kind === "pii-scan");
    const deniedCalls = toolCalls.filter((e) => e.decision === "deny").length;
    const blockedResults = toolCalls.filter((e) => e.decision === "block").length;
    const allFindings = events.flatMap((e) => e.findings || e.pii_flags || []);
    const flaggedCount = allFindings.filter((f) => f.severity === "flag").length;
    const blockedFindingCount = allFindings.filter((f) => f.severity === "block").length;
    // Most recent first — that's what "is this working right now" needs.
    // Computed before the stats line so the latest turn's token snapshot can
    // be shown there too.
    const sorted = [...events].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
    const latestWithTokens = sorted.find((e) => e.tokens);

    const statsHtml = `
      <div class="ap-stats-line">
        <span class="ap-stat-item"><strong>${esc(injections.length)}</strong> context injections</span>
        <span class="ap-stat-item"><strong>${esc(retries.length)}</strong> eval-retry checks</span>
        <span class="ap-stat-item"><strong>${esc(blocked)}</strong> blocked (forced retry)</span>
        ${passRate !== null ? `<span class="ap-stat-item"><strong>${esc(passRate)}%</strong> <span class="ap-stat-muted">eventually passed</span></span>` : ""}
        ${cappedOut > 0 ? `<span class="ap-stat-item ap-stat-muted">${esc(cappedOut)} hit the retry cap</span>` : ""}
        ${dedupSavedCount > 0 ? `<span class="ap-stat-item ap-stat-dedup">${esc(dedupSavedCount)} repeat injection${dedupSavedCount === 1 ? "" : "s"} avoided by dedup</span>` : ""}
        ${turnsWithNothingNew > 0 ? `<span class="ap-stat-item ap-stat-muted">${esc(turnsWithNothingNew)} turn${turnsWithNothingNew === 1 ? "" : "s"} injected nothing (all already shown)</span>` : ""}
        ${latestWithTokens ? `<span class="ap-stat-item ap-stat-muted">latest turn${hlTokensSuffix(latestWithTokens)}</span>` : ""}
      </div>
      <div class="ap-stats-line">
        <span class="ap-stat-item"><strong>${esc(toolCalls.length)}</strong> tool calls logged</span>
        ${deniedCalls > 0 ? `<span class="ap-stat-item hl-stat-block">${esc(deniedCalls)} denied before running</span>` : ""}
        ${blockedResults > 0 ? `<span class="ap-stat-item hl-stat-block">${esc(blockedResults)} result(s) blocked from reaching the model</span>` : ""}
        ${blockedFindingCount > 0 ? `<span class="ap-stat-item hl-stat-block">⛔ ${esc(blockedFindingCount)} credential/card finding(s)</span>` : ""}
        ${flaggedCount > 0 ? `<span class="ap-stat-item hl-stat-flag">⚠ ${esc(flaggedCount)} possible-PHI finding(s) flagged</span>` : ""}
        ${toolCalls.length === 0 && piiScans.length === 0 && blockedFindingCount === 0 && flaggedCount === 0 ? `<span class="ap-stat-item ap-stat-muted">no PHI/PII-shaped content seen yet</span>` : ""}
      </div>`;
    const eventsHtml = sorted
      .map((e) => {
        const when = new Date(e.timestamp);
        const whenText = isNaN(when.getTime()) ? e.timestamp : when.toLocaleTimeString();
        return `
          <div class="hl-event">
            <div class="hl-event-row1">
              <span class="hl-tool-badge">${esc(e.tool)}</span>
              ${hlEventSummaryHtml(e)}
              <span class="hl-time">${esc(whenText)}</span>
            </div>
            ${hlEventDetailHtml(e)}
          </div>`;
      })
      .join("");

    contentEl.innerHTML = `${statsHtml}<div class="hl-events">${eventsHtml}</div>`;
  }

  function sqScoreTier(score, max) {
    if (!max) return "mixed";
    const pct = score / max;
    if (pct >= 0.8) return "good";
    if (pct >= 0.5) return "mixed";
    return "poor";
  }

  // LLM-judge scorecards per installed skill against a fixed rubric
  // (Philipp Schmid's "8 Tips for Writing Agent Skills") — every criterion's
  // score + reason shown directly, same "section, not a tooltip" treatment
  // as the Deterministic Checks section on a guardrail card.
  function renderSkillQuality(model) {
    const listEl = document.getElementById("skill-quality-list");
    const emptyEl = document.getElementById("skill-quality-empty");
    const report = model.skillQuality;

    if (!report || !report.skills || report.skills.length === 0) {
      listEl.classList.add("hidden");
      listEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = "No skill-quality.json yet — run the skill-quality judge pass to see per-skill scorecards here.";
      return;
    }

    emptyEl.classList.add("hidden");
    listEl.classList.remove("hidden");

    // Match each skill's quality entry back to its catalog entry (for the
    // display name) by id — never by array position, same discipline as the
    // agent-judgment/trace matching elsewhere in this file.
    const skillsById = new Map((model.skills || []).map((s) => [s.id, s]));

    listEl.innerHTML = report.skills
      .map((entry) => {
        const skill = skillsById.get(entry.skill_id);
        const displayName = skill ? skill.name : entry.skill_id;
        const tier = sqScoreTier(entry.overall_score, entry.overall_max);
        const criteriaHtml = (entry.criteria || [])
          .map((c) => {
            const scoreClass = c.score >= c.max ? "sq-score-full" : c.score <= 0 ? "sq-score-zero" : "";
            return `
              <div class="sq-criterion">
                <div class="sq-criterion-row">
                  <span class="sq-rule-name">${esc(c.rule)}</span>
                  <span class="sq-score ${scoreClass}">${esc(c.score)}/${esc(c.max)}</span>
                </div>
                <div class="sq-reason">${esc(c.reason)}</div>
              </div>`;
          })
          .join("");
        return `
          <div class="sq-card">
            <div class="sq-card-header">
              <span class="sq-skill-name">${esc(displayName)}</span>
              <span class="sq-overall sq-tier-${tier}">${esc(entry.overall_score)}/${esc(entry.overall_max)}</span>
            </div>
            ${criteriaHtml}
          </div>`;
      })
      .join("");
  }

  // Kept so a tab/persona click (which re-renders without a fresh message
  // from the extension host) always has the last real payload to redraw —
  // never re-renders stale EMPTY_PAYLOAD data after the real one arrived.
  let lastPayload = EMPTY_PAYLOAD;

  function renderAll(payload) {
    lastPayload = payload;
    document.body.dataset.tab = activeTab;

    // Journey and Eval both key off whichever persona is selected (Eval has
    // no persona switcher of its own — agentTrace/agentJudgment are
    // identical across architect/dev/qa, so reusing the current selection
    // is correct, not a compromise); Skills is its own, persona-independent
    // sub-model.
    const model = activeTab === "skills" ? payload.skills : payload[activePersona] || payload.architect;
    document.body.dataset.view = model.viewMode || "architect";

    renderTopTabs();
    renderHeader(model);
    renderScorecard(model, activeTab);
    renderFeatureSwitcher(model);

    if (activeTab === "journey") {
      renderPersonaTabs();
      if (activePersona === "dev") {
        renderDevContent(payload.dev);
      } else if (activePersona === "qa") {
        renderQaContent(payload.qa);
      } else {
        renderGraph(payload.architect);
        renderConstitutionSection(payload.architect);
        renderGuardrails(payload.architect);
      }
    } else if (activeTab === "skills") {
      renderSkillsContent(payload.skills);
    } else if (activeTab === "checks") {
      renderChecksContent(payload.automatedChecks);
    } else if (activeTab === "eval") {
      renderEvalTabs();
      document.body.dataset.evaltab = evalSubTab;
      if (evalSubTab === "skills") {
        // skillQuality is only ever populated on the "skills" sub-model
        // (loaded alongside the skills catalog itself), not on
        // architect/dev/qa — reuse that model here rather than `model`.
        renderSkillQuality(payload.skills);
      } else if (evalSubTab === "loop") {
        // harnessLoopEvents lives on automatedChecks (project-level, same
        // place harness_path/vertical/the hooks-setup button live), not on
        // any persona model.
        renderHarnessLoop(payload.automatedChecks);
      } else {
        renderAgentProcess(model);
      }
    }
    // Checks' notes describe automated-checks state (configured/running/
    // last-run), not the persona model's own — using `model.notes` here
    // would show e.g. "no active feature" underneath a project-level tab
    // that was never feature-scoped to begin with.
    renderNotes(activeTab === "checks" ? payload.automatedChecks : model);
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (msg && msg.type === "model" && msg.payload) {
      renderAll(msg.payload);
    } else if (msg && msg.type === "automatedChecksRunning") {
      // Instant feedback while the (possibly multi-second) run is in
      // flight, ahead of the full payload refresh that lands when it's done.
      lastPayload = { ...lastPayload, automatedChecks: { ...lastPayload.automatedChecks, running: !!msg.running } };
      if (activeTab === "checks") renderChecksContent(lastPayload.automatedChecks);
    }
  });

  renderAll(window.__AIDLC_MODEL__ || EMPTY_PAYLOAD);
  // Tell the extension host we're ready — it re-sends the current payload in
  // case it changed between the initial HTML render and this script running.
  vscodeApi.postMessage({ type: "ready" });
})();
