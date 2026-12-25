import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import {
  buildJourneyModel,
  installBundledSkillIfNeeded,
  JourneyModel,
  loadComplianceConfig,
  runAutomatedChecks,
  writeAutomatedChecksReport,
  loadAutomatedChecksReport,
  AutomatedChecksReport,
  ensureAtlassianMcpConfig,
  ensureHarnessCheckout,
  ensureClaudeCodeHooksConfigured,
  ensureDevinHooksConfigured,
  resolveHarnessPath,
  loadHarnessLoopMetrics,
  HarnessLoopEvent,
  DEFAULT_HARNESS_REPO_URL,
} from "./dataSources";

// Extensions a file-save might affect — broad and deliberately framework
// agnostic, since "automated checks" runs regardless of what's in this repo.
// Narrowed further at the watcher callback by directory, not extension.
const SOURCE_FILE_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,py,java,cs,go,rb,php,rs,kt,kts,swift,c,cpp,h,hpp}";
// Same convention checks/GR-ENG-SECRETS-001/secret-scan.js uses for its own
// walk — a file under any of these never warrants a fresh automated-checks
// run, since none of them hold application code these guardrails care about.
const SOURCE_WATCH_EXCLUDE_SEGMENTS = [
  "/node_modules/",
  "/.git/",
  "/.specify/",
  "/.claude/",
  "/dist/",
  "/dist-test/",
  "/out/",
  "/coverage/",
  "/.angular/",
  "/var/",
];

// Skills this extension ships with and installs on activation, so they're
// available as /<id> without a manual copy step. Add future bundled skills
// to this list — the install logic itself (installBundledSkillIfNeeded) is
// already generic.
const BUNDLED_SKILLS = ["code-context-builder", "skill-quality-judge", "compliance-check"];

// Where bundled skills get installed. `.claude/skills` is always installed
// into — the long-standing default — and is the one root this extension will
// create from nothing. `.devin/skills` is additive: only written to when
// `detectDir` already exists, i.e. this already looks like a Devin project,
// so a Claude-only project never gets an unsolicited `.devin/` folder.
const SKILL_INSTALL_ROOTS: Array<{ dir: string; detectDir?: string }> = [
  { dir: ".claude/skills" },
  { dir: ".devin/skills", detectDir: ".devin" },
];

function installBundledSkills(
  workspaceRoot: string,
  extensionUri: vscode.Uri,
  output: vscode.OutputChannel
) {
  const enabled = vscode.workspace
    .getConfiguration("aidlcJourney")
    .get<boolean>("installBundledSkills", true);
  if (!enabled) return;

  for (const root of SKILL_INSTALL_ROOTS) {
    if (root.detectDir && !fs.existsSync(path.join(workspaceRoot, root.detectDir))) continue;
    for (const skillId of BUNDLED_SKILLS) {
      const bundledDir = vscode.Uri.joinPath(extensionUri, "resources", "skills", skillId).fsPath;
      const result = installBundledSkillIfNeeded(workspaceRoot, bundledDir, skillId, root.dir);
      if (result === "installed") {
        output.appendLine(`[skills] installed bundled skill "${skillId}" into ${root.dir}/${skillId}/`);
      } else if (result === "updated") {
        output.appendLine(`[skills] updated bundled skill "${skillId}" in ${root.dir}/${skillId}/ to a newer version`);
      } else if (result === "bundle-missing") {
        output.appendLine(`[skills] WARNING: bundled skill "${skillId}" is missing from the extension package (${bundledDir})`);
      }
    }
  }
}

/**
 * One feature selection shared across the Architect/Dev/QA sub-tabs — so
 * picking a feature in one keeps the others in sync, since they're all
 * different lenses on the same feature. Purely in-memory: never writes
 * .specify/feature.json (see JourneyViewProvider).
 */
class FeatureSelector {
  private selected: string | null = null;
  private listeners: Array<() => void> = [];

  get(): string | null {
    return this.selected;
  }

  set(featureDirectory: string | null) {
    this.selected = featureDirectory;
    this.listeners.forEach((l) => l());
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }
}

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("AI-DLC Journey");
  context.subscriptions.push(output);
  output.appendLine(
    `[activate] AI-DLC Journey extension host started (pid ${process.pid}).`
  );

  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (workspaceRoot) {
    installBundledSkills(workspaceRoot, context.extensionUri, output);
  }

  const featureSelector = new FeatureSelector();
  const provider = new JourneyViewProvider(context.extensionUri, output, featureSelector);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(provider.viewId, provider),
    vscode.commands.registerCommand("aidlcJourney.refresh", () => provider.refresh()),
    vscode.commands.registerCommand("aidlcJourney.connectAtlassian", () => provider.connectAtlassianMcp()),
    vscode.commands.registerCommand("aidlcJourney.setupClaudeCodeHooks", () => provider.setupClaudeCodeHooks()),
    vscode.commands.registerCommand("aidlcJourney.setupDevinHooks", () => provider.setupDevinHooks())
  );

  // Watch exactly the files a Speckit hook run (via the compliance-check
  // skill) or a manual Flight Plan export touches. Any change re-pushes a
  // fresh combined payload into the already-open view — no re-opening, no
  // re-running a command by hand.
  const watchedGlobs = [
    "**/.specify/compliance/**/guardrails-applied.json",
    "**/.specify/compliance/**/test-results.json",
    "**/.specify/compliance/**/agent-trace.json",
    "**/.specify/compliance/**/agent-judgment.json",
    "**/.claude/skills/**/SKILL.md",
    "**/.devin/skills/**/SKILL.md",
    "**/specs/**/flight-plan.json",
    "**/specs/**/plan.md",
    "**/specs/**/tasks.md",
    "**/specs/**/spec.md",
    "**/.specify/feature.json",
  ];
  let debounceTimer: NodeJS.Timeout | undefined;
  const scheduleRefresh = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => provider.refresh(), 300);
  };
  for (const glob of watchedGlobs) {
    const watcher = vscode.workspace.createFileSystemWatcher(glob);
    watcher.onDidChange(scheduleRefresh);
    watcher.onDidCreate(scheduleRefresh);
    watcher.onDidDelete(scheduleRefresh);
    context.subscriptions.push(watcher);
  }

  // Automated Checks: the non-LLM-driven tier. A source-file edit is the
  // deterministic event — no agent has to remember to invoke anything, no
  // Speckit hook has to fire, no tokens are spent. Debounced longer than the
  // evidence-file watcher above (checks actually shell out to scripts, not
  // just re-read JSON) so a burst of saves doesn't spawn overlapping runs.
  let checksDebounceTimer: NodeJS.Timeout | undefined;
  const scheduleAutomatedChecks = (uri: vscode.Uri) => {
    const normalized = uri.fsPath.replace(/\\/g, "/");
    if (SOURCE_WATCH_EXCLUDE_SEGMENTS.some((seg) => normalized.includes(seg))) return;
    if (checksDebounceTimer) clearTimeout(checksDebounceTimer);
    checksDebounceTimer = setTimeout(() => provider.runAutomatedChecksNow("file-watch"), 2500);
  };
  const sourceWatcher = vscode.workspace.createFileSystemWatcher(SOURCE_FILE_GLOB);
  sourceWatcher.onDidChange(scheduleAutomatedChecks);
  sourceWatcher.onDidCreate(scheduleAutomatedChecks);
  sourceWatcher.onDidDelete(scheduleAutomatedChecks);
  context.subscriptions.push(sourceWatcher);

  // One run shortly after the project opens, so the tab already has
  // something to show before anyone edits a file — only if compliance is
  // already configured; an unconfigured project gets the "Configure" empty
  // state instead of a silent no-op.
  if (workspaceRoot) {
    setTimeout(() => provider.runAutomatedChecksNow("activation"), 1500);
  }
}

/**
 * One payload covering every tab the webview renders — Journey (with its
 * Architect/Dev/QA sub-tabs), Skills, and Eval (Agent Process). Each
 * sub-model is a full JourneyModel built the same way the old per-view
 * providers built theirs; the only thing that changed is WHERE the
 * tab-switching happens (client-side in app.js now, not by resolving a
 * different VS Code view). Skills and the agent-trace/judgment data don't
 * actually vary by persona, but building one JourneyModel per viewMode (vs.
 * threading a parallel "give me everything" code path through dataSources.ts)
 * keeps every existing loader/filter function completely unchanged.
 */
/**
 * What the Automated Checks tab renders. Separate from JourneyModel/evidence
 * on purpose — this tier is written by this extension's own watcher (and,
 * later, a git hook or CI runner — see AutomatedChecksReport), never by an
 * LLM skill, so it must never be confused with or overwrite
 * guardrails-applied.json's LLM-judgment evidence.
 */
interface AutomatedChecksViewModel {
  configured: boolean;
  harnessPath: string | null;
  vertical: string | null;
  report: AutomatedChecksReport | null;
  running: boolean;
  notes: string[];
  // Written by tooling/agent-hooks (host-level hooks — Claude Code today),
  // not by this watcher's own runAutomatedChecks pass. Empty until a
  // configured hook actually fires. See loadHarnessLoopMetrics.
  harnessLoopEvents: HarnessLoopEvent[];
}

interface CombinedPayload {
  architect: JourneyModel | { notes: string[] };
  dev: JourneyModel | { notes: string[] };
  qa: JourneyModel | { notes: string[] };
  skills: JourneyModel | { notes: string[] };
  automatedChecks: AutomatedChecksViewModel;
}

const MAIN_VIEW_ID = "aidlcJourney.mainView";

class JourneyViewProvider implements vscode.WebviewViewProvider {
  public readonly viewId = MAIN_VIEW_ID;
  private view: vscode.WebviewView | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly output: vscode.OutputChannel,
    private readonly featureSelector: FeatureSelector
  ) {
    featureSelector.onChange(() => this.refresh());
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this.output.appendLine(`[resolveWebviewView] ${this.viewId} created/resolved.`);
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "webview")],
    };

    const payload = this.buildPayloadForActiveWorkspace();
    webviewView.webview.html = this.renderHtml(webviewView.webview, payload);

    webviewView.webview.onDidReceiveMessage((message) => {
      this.output.appendLine(`[message from webview] ${JSON.stringify(message)?.slice(0, 200)}`);
      if (message?.type === "openFile" && typeof message.path === "string") {
        // evidence_refs can be a URL (a PR link, a CI run) as well as a file
        // path — open it the right way rather than treating a URL as a path.
        if (/^https?:\/\//i.test(message.path)) {
          vscode.env.openExternal(vscode.Uri.parse(message.path));
          return;
        }
        const root = this.activeWorkspaceRoot();
        if (!root) return;
        const abs = path.isAbsolute(message.path)
          ? message.path
          : path.join(root, message.path);
        vscode.commands.executeCommand("vscode.open", vscode.Uri.file(abs));
      } else if (message?.type === "ready" || message?.type === "refresh") {
        // "ready": webview finished its own setup; send the current payload
        // once more in case it loaded after resolveWebviewView's initial
        // HTML render. "refresh": the user clicked an in-webview refresh
        // button (e.g. on the Skills view, after manually adding a skill)
        // to force an immediate re-scan rather than waiting on the file
        // watcher, which can miss an externally-created folder on some setups.
        this.refresh();
      } else if (message?.type === "copySkill" && typeof message.name === "string") {
        // The only honest action available here: there is no documented API
        // for one VS Code extension to insert text into, or invoke a skill
        // inside, Claude Code's own chat input from the outside. Copy +
        // paste is the real mechanism, not a placeholder for something
        // smarter we didn't get to.
        vscode.env.clipboard.writeText(`/${message.name}`);
        vscode.window.setStatusBarMessage(`Copied /${message.name} — paste it into Claude's chat.`, 4000);
      } else if (message?.type === "selectFeature") {
        // View-only: this never touches .specify/feature.json. Browsing
        // several devs' plans must not redirect what the next /speckit-plan
        // a dev runs actually targets.
        this.featureSelector.set(
          typeof message.featureDirectory === "string" && message.featureDirectory
            ? message.featureDirectory
            : null
        );
      } else if (message?.type === "runAutomatedChecksNow") {
        this.runAutomatedChecksNow("manual-run");
      } else if (message?.type === "configureAutomatedChecks") {
        this.configureAutomatedChecks();
      } else if (message?.type === "connectAtlassianMcp") {
        this.connectAtlassianMcp();
      } else if (message?.type === "setupClaudeCodeHooks") {
        this.setupClaudeCodeHooks();
      } else if (message?.type === "setupDevinHooks") {
        this.setupDevinHooks();
      }
    });

    // Picking up any change that happened while the view was collapsed.
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) this.refresh();
    });
  }

  refresh() {
    if (!this.view) return;
    const payload = this.buildPayloadForActiveWorkspace();
    this.view.webview.postMessage({ type: "model", payload });
  }

  private activeWorkspaceRoot(): string | null {
    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length > 0 ? folders[0].uri.fsPath : null;
  }

  private buildPayloadForActiveWorkspace(): CombinedPayload {
    const root = this.activeWorkspaceRoot();
    if (!root) {
      const notes = { notes: ["Open a Speckit project folder to see its journey here."] };
      return {
        architect: notes,
        dev: notes,
        qa: notes,
        skills: notes,
        automatedChecks: {
          configured: false,
          harnessPath: null,
          vertical: null,
          report: null,
          running: false,
          notes: ["Open a project folder to use Automated Checks."],
          harnessLoopEvents: [],
        },
      };
    }
    const featureOverride = this.featureSelector.get();
    return {
      architect: buildJourneyModel(root, featureOverride, "architect"),
      dev: buildJourneyModel(root, featureOverride, "dev"),
      qa: buildJourneyModel(root, featureOverride, "qa"),
      skills: buildJourneyModel(root, featureOverride, "skills"),
      automatedChecks: this.buildAutomatedChecksViewModel(root),
    };
  }

  private buildAutomatedChecksViewModel(root: string): AutomatedChecksViewModel {
    const notes: string[] = [];
    const compliance = loadComplianceConfig(root, notes);
    if (!compliance) {
      return {
        configured: false,
        harnessPath: null,
        vertical: null,
        report: null,
        running: this.automatedChecksRunning,
        notes: [
          "No compliance-config.yml found — click Configure to set the harness path and vertical directly (no agent or Speckit extension needed).",
        ],
        harnessLoopEvents: [],
      };
    }
    const evidenceDir = compliance.evidence_dir || ".specify/compliance";
    const report = loadAutomatedChecksReport(root, evidenceDir);
    const harnessLoopEvents = loadHarnessLoopMetrics(root, evidenceDir, notes);
    if (!report && !this.automatedChecksRunning) {
      // A completed run that still produced no report always has a specific
      // reason (runner not found, nothing matched, parse failure, ...) — show
      // that instead of a generic "just wait" message once we actually have
      // it. Only the true first-load-before-any-run state falls back to the
      // generic placeholder.
      if (this.lastAutomatedChecksRunNotes.length > 0) {
        notes.push(...this.lastAutomatedChecksRunNotes);
      } else if (!this.hasAttemptedAutomatedChecksRun) {
        notes.push(
          "No automated-checks.json yet — it runs automatically shortly after this project opens and again whenever a source file changes, or click Run now."
        );
      }
    }
    return {
      configured: true,
      harnessPath: compliance.harness_path,
      vertical: compliance.vertical,
      report,
      running: this.automatedChecksRunning,
      notes,
      harnessLoopEvents,
    };
  }

  private automatedChecksRunning = false;
  /** Diagnostic notes from the most recent run attempt (e.g. "runner not
   *  found at ...", "nothing matched vertical ..."), surfaced in
   *  buildAutomatedChecksViewModel so "why is there no report" has a real,
   *  specific answer in the UI instead of only the Output channel. Replaced
   *  wholesale on every attempt, cleared to [] on a run that actually
   *  produced a report. */
  private lastAutomatedChecksRunNotes: string[] = [];
  /** Distinguishes "never attempted a run yet" (generic placeholder is fine)
   *  from "attempted and produced no report with no notes either" (shouldn't
   *  happen in practice, but falls back to the placeholder rather than
   *  showing nothing). */
  private hasAttemptedAutomatedChecksRun = false;

  /** The one place this tier actually runs. Called on activation, on a
   *  debounced source-file change, or on the webview's "Run now" click —
   *  never by an LLM skill, never gated on Speckit being present at all. */
  async runAutomatedChecksNow(triggeredBy: string) {
    const root = this.activeWorkspaceRoot();
    if (!root || this.automatedChecksRunning) return;
    const notes: string[] = [];
    const compliance = loadComplianceConfig(root, notes);
    if (!compliance) return; // nothing configured yet — the empty state already points at Configure

    this.automatedChecksRunning = true;
    this.view?.webview.postMessage({ type: "automatedChecksRunning", running: true });
    try {
      const report = await runAutomatedChecks(root, compliance, ".", triggeredBy, notes);
      if (report) {
        writeAutomatedChecksReport(root, compliance.evidence_dir || ".specify/compliance", report);
      }
      notes.forEach((n) => this.output.appendLine(`[automated-checks] ${n}`));
      this.lastAutomatedChecksRunNotes = report ? [] : notes;
    } catch (err) {
      this.output.appendLine(`[automated-checks] run failed: ${err}`);
      this.lastAutomatedChecksRunNotes = [`The last automated-checks run failed unexpectedly: ${err}`];
    } finally {
      this.hasAttemptedAutomatedChecksRun = true;
      this.automatedChecksRunning = false;
      this.refresh();
    }
  }

  /** Bootstraps compliance-config.yml with nothing but native VS Code
   *  prompts — no chat, no agent, no LLM call. Mirrors the shape
   *  /compliance-check's own Step 1 bootstrap writes, so either path
   *  produces a config the other recognizes identically. Also wires the
   *  Claude Code hooks (see setupClaudeCodeHooks) once the config is
   *  written, so picking a vertical here is the only manual step —
   *  the harness fetch and the hook wiring both happen automatically
   *  right after, with no second button to remember to click. */
  private async configureAutomatedChecks() {
    const root = this.activeWorkspaceRoot();
    if (!root) return;

    // Pre-fill with whatever's already configured, not a fixed default — this
    // is also how a user re-runs the wizard to FIX a compliance-config.yml
    // that points at the wrong/stale harness checkout (e.g. a second project
    // whose auto-fetch landed somewhere unexpected), so they need to see the
    // current value to know what to change, not just a blank slate.
    const existing = loadComplianceConfig(root, []);
    const harnessPathInput = await vscode.window.showInputBox({
      title: "AI-DLC harness location",
      prompt: "Path to the ai-dlc-harness checkout (relative to this project, or absolute)",
      value: existing?.harness_path || "../ai-dlc-harness",
    });
    if (!harnessPathInput) return;

    const resolved = path.isAbsolute(harnessPathInput) ? harnessPathInput : path.join(root, harnessPathInput);
    const readVerticals = () =>
      fs
        .readdirSync(path.join(resolved, "verticals"), { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== "_template")
        .map((e) => e.name);

    let verticals: string[];
    try {
      verticals = readVerticals();
    } catch {
      vscode.window.setStatusBarMessage(`[ai-dlc-compliance] harness not found at ${resolved} — fetching it from GitHub...`, 5000);
      const fetchNotes: string[] = [];
      await ensureHarnessCheckout(resolved, DEFAULT_HARNESS_REPO_URL, fetchNotes);
      try {
        verticals = readVerticals();
      } catch {
        vscode.window.showErrorMessage(
          `Could not find or fetch the harness at ${resolved}. ${fetchNotes[fetchNotes.length - 1] || ""} ` +
            `Check your network connection, or clone it there by hand.`
        );
        return;
      }
    }
    if (verticals.length === 0) {
      vscode.window.showErrorMessage(`No verticals found under ${resolved}/verticals.`);
      return;
    }

    const vertical = await vscode.window.showQuickPick(verticals, {
      title: "Which vertical applies to this project?",
    });
    if (!vertical) return;

    const configDir = path.join(root, ".specify", "extensions", "ai-dlc-compliance");
    fs.mkdirSync(configDir, { recursive: true });
    const configYaml = [
      "# Bootstrapped by the AI-DLC Journey extension's Automated Checks tab.",
      "# No agent, Speckit extension, or LLM call was involved in writing this file.",
      `harness_path: "${harnessPathInput.replace(/\\/g, "/")}"`,
      `harness_repo_url: "${DEFAULT_HARNESS_REPO_URL}"`,
      `vertical: "${vertical}"`,
      "block_on_binding: true",
      "enabled_phases:",
      "  constitution: true",
      "  development: true",
      "  review: true",
      'evidence_dir: ".specify/compliance"',
      "",
    ].join("\n");
    fs.writeFileSync(path.join(configDir, "compliance-config.yml"), configYaml);
    vscode.window.setStatusBarMessage(
      `[ai-dlc-compliance] wrote compliance-config.yml (vertical: ${vertical})`,
      5000
    );
    this.runAutomatedChecksNow("manual-run");

    // Everything else a project needs — the harness fetch (already done
    // above if it wasn't there) and every host's own hook wiring — happens
    // automatically from here. Both setup*Hooks() calls re-read the config
    // we just wrote and are themselves idempotent, so re-running Configure
    // later (e.g. to fix a stale harness_path) safely leaves already-correct
    // hooks alone rather than erroring or duplicating entries. Both run
    // unconditionally: a project not actually using one of these hosts just
    // gets an unused hooks file sitting there, which costs nothing and saves
    // a second manual step the day that project adds the other host.
    await this.setupClaudeCodeHooks();
    await this.setupDevinHooks();
  }

  /** Project-level MCP config only — this extension never becomes an MCP
   *  client or stores a Jira/Confluence/Bitbucket credential itself. It just
   *  writes the one entry Claude Code (or any other MCP-capable agent) needs
   *  to reach Atlassian's official hosted connector, the same file a human
   *  would get from `claude mcp add --scope project`. Actually using those
   *  tools (e.g. filing a Jira issue for a blocking guardrail finding) is a
   *  skill's job, not this extension's — see compliance-check's own optional
   *  step for that. */
  async connectAtlassianMcp() {
    const root = this.activeWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage("Open a project folder first.");
      return;
    }
    const result = ensureAtlassianMcpConfig(root);
    if (result.status === "added") {
      vscode.window.showInformationMessage(
        "Added the Atlassian MCP connector (Jira, Confluence, Bitbucket Cloud) to .mcp.json. " +
          "Restart/reload Claude Code and approve the new project MCP server when prompted — " +
          "you'll sign in via OAuth the first time a skill actually uses it."
      );
      vscode.commands.executeCommand("vscode.open", vscode.Uri.file(result.path));
    } else if (result.status === "already-configured") {
      vscode.window.showInformationMessage("The Atlassian MCP connector is already configured in .mcp.json.");
    } else {
      vscode.window.showWarningMessage(
        `.mcp.json exists but isn't valid JSON, so it was left untouched — fix it by hand, then try again. (${result.path})`
      );
    }
  }

  /** Wires the tooling/agent-hooks/claude-code adapters into this project's
   *  .claude/settings.json — the automatic, no-skill-invocation context
   *  injection (UserPromptSubmit) and eval-retry (Stop) loop. Requires
   *  Automated Checks to already be configured (same harness_path/vertical
   *  the hooks themselves resolve at runtime), so points the user there
   *  first rather than duplicating that wizard. */
  async setupClaudeCodeHooks() {
    const root = this.activeWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage("Open a project folder first.");
      return;
    }
    const compliance = loadComplianceConfig(root, []);
    if (!compliance) {
      vscode.window.showWarningMessage(
        "Configure Automated Checks first (sets the harness path and vertical these hooks also need)."
      );
      return;
    }

    const harnessPathResolved = resolveHarnessPath(root, compliance.harness_path);
    if (!fs.existsSync(path.join(harnessPathResolved, "tooling", "agent-hooks", "claude-code", "stop.js"))) {
      vscode.window.setStatusBarMessage(`[agent-hooks] harness not found at ${harnessPathResolved} — fetching it from GitHub...`, 5000);
      const fetchNotes: string[] = [];
      await ensureHarnessCheckout(harnessPathResolved, compliance.harness_repo_url || DEFAULT_HARNESS_REPO_URL, fetchNotes);
      if (!fs.existsSync(path.join(harnessPathResolved, "tooling", "agent-hooks", "claude-code", "stop.js"))) {
        vscode.window.showErrorMessage(
          `Could not find tooling/agent-hooks under ${harnessPathResolved} even after fetching. ${fetchNotes[fetchNotes.length - 1] || ""}`
        );
        return;
      }
    }

    const result = ensureClaudeCodeHooksConfigured(root, harnessPathResolved);
    if (result.status === "configured") {
      vscode.window.showInformationMessage(
        "Wired UserPromptSubmit (context injection + PHI/PII scan of the prompt), PreToolUse/PostToolUse (tool-call logging + PHI/PII scan of tool arguments and results), and Stop (eval + automatic retry, capped at 3 attempts) hooks into .claude/settings.json " +
          "(and added .ai-dlc-harness/ — its local, ephemeral retry-count state — to .gitignore). " +
          "Reload this project in Claude Code for the new hooks to take effect. Metrics appear on the Eval tab's Context & Retry Loop view once a hook actually fires."
      );
      vscode.commands.executeCommand("vscode.open", vscode.Uri.file(result.path));
    } else if (result.status === "already-configured") {
      vscode.window.showInformationMessage("Claude Code hooks for this harness are already configured in .claude/settings.json.");
    } else {
      vscode.window.showWarningMessage(
        `.claude/settings.json exists but isn't valid JSON, so it was left untouched — fix it by hand, then try again. (${result.path})`
      );
    }
  }

  /** Same idea as setupClaudeCodeHooks(), targeting Devin CLI's own hooks
   *  file instead: wires tooling/agent-hooks/devin into .devin/hooks.v1.json.
   *  Both adapters share the exact same selection/dedup/eval-retry logic
   *  (lib/hook-core.js) — this just points Devin's own hook contract at it. */
  async setupDevinHooks() {
    const root = this.activeWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage("Open a project folder first.");
      return;
    }
    const compliance = loadComplianceConfig(root, []);
    if (!compliance) {
      vscode.window.showWarningMessage(
        "Configure Automated Checks first (sets the harness path and vertical these hooks also need)."
      );
      return;
    }

    const harnessPathResolved = resolveHarnessPath(root, compliance.harness_path);
    if (!fs.existsSync(path.join(harnessPathResolved, "tooling", "agent-hooks", "devin", "stop.js"))) {
      vscode.window.setStatusBarMessage(`[agent-hooks] harness not found at ${harnessPathResolved} — fetching it from GitHub...`, 5000);
      const fetchNotes: string[] = [];
      await ensureHarnessCheckout(harnessPathResolved, compliance.harness_repo_url || DEFAULT_HARNESS_REPO_URL, fetchNotes);
      if (!fs.existsSync(path.join(harnessPathResolved, "tooling", "agent-hooks", "devin", "stop.js"))) {
        vscode.window.showErrorMessage(
          `Could not find tooling/agent-hooks under ${harnessPathResolved} even after fetching. ${fetchNotes[fetchNotes.length - 1] || ""}`
        );
        return;
      }
    }

    const result = ensureDevinHooksConfigured(root, harnessPathResolved);
    if (result.status === "configured") {
      vscode.window.showInformationMessage(
        "Wired UserPromptSubmit (context injection) and Stop (eval + automatic retry, capped at 3 attempts) hooks into .devin/hooks.v1.json " +
          "(and added .ai-dlc-harness/ — its local, ephemeral retry-count state — to .gitignore). " +
          "Metrics appear on the Eval tab's Context & Retry Loop view once a hook actually fires, alongside any Claude Code hook events."
      );
      vscode.commands.executeCommand("vscode.open", vscode.Uri.file(result.path));
    } else if (result.status === "already-configured") {
      vscode.window.showInformationMessage("Devin hooks for this harness are already configured in .devin/hooks.v1.json.");
    } else {
      vscode.window.showWarningMessage(
        `.devin/hooks.v1.json exists but isn't valid JSON, so it was left untouched — fix it by hand, then try again. (${result.path})`
      );
    }
  }

  private renderHtml(webview: vscode.Webview, payload: CombinedPayload): string {
    const webviewDir = vscode.Uri.joinPath(this.extensionUri, "webview");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, "app.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, "styles.css"));
    let html = fs.readFileSync(
      vscode.Uri.joinPath(webviewDir, "index.html").fsPath,
      "utf8"
    );
    return html
      .replace("__SCRIPT_URI__", scriptUri.toString())
      .replace("__STYLE_URI__", styleUri.toString())
      .replace("__MODEL_JSON__", JSON.stringify(payload).replace(/</g, "\\u003c"));
  }
}

export function deactivate() {}
