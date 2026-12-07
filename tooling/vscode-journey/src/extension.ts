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

// Skills this extension ships with and installs into a workspace's own
// .claude/skills/ on activation, so they're available as /<id> without a
// manual copy step. Add future bundled skills to this list — the install
// logic itself (installBundledSkillIfNeeded) is already generic.
const BUNDLED_SKILLS = ["code-context-builder", "skill-quality-judge", "compliance-check"];

function installBundledSkills(
  workspaceRoot: string,
  extensionUri: vscode.Uri,
  output: vscode.OutputChannel
) {
  const enabled = vscode.workspace
    .getConfiguration("aidlcJourney")
    .get<boolean>("installBundledSkills", true);
  if (!enabled) return;

  for (const skillId of BUNDLED_SKILLS) {
    const bundledDir = vscode.Uri.joinPath(extensionUri, "resources", "skills", skillId).fsPath;
    const result = installBundledSkillIfNeeded(workspaceRoot, bundledDir, skillId);
    if (result === "installed") {
      output.appendLine(`[skills] installed bundled skill "${skillId}" into .claude/skills/${skillId}/`);
    } else if (result === "updated") {
      output.appendLine(`[skills] updated bundled skill "${skillId}" in .claude/skills/${skillId}/ to a newer version`);
    } else if (result === "bundle-missing") {
      output.appendLine(`[skills] WARNING: bundled skill "${skillId}" is missing from the extension package (${bundledDir})`);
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
    vscode.commands.registerCommand("aidlcJourney.refresh", () => provider.refresh())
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
      };
    }
    const evidenceDir = compliance.evidence_dir || ".specify/compliance";
    const report = loadAutomatedChecksReport(root, evidenceDir);
    if (!report && !this.automatedChecksRunning) {
      notes.push(
        "No automated-checks.json yet — it runs automatically shortly after this project opens and again whenever a source file changes, or click Run now."
      );
    }
    return {
      configured: true,
      harnessPath: compliance.harness_path,
      vertical: compliance.vertical,
      report,
      running: this.automatedChecksRunning,
      notes,
    };
  }

  private automatedChecksRunning = false;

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
    } catch (err) {
      this.output.appendLine(`[automated-checks] run failed: ${err}`);
    } finally {
      this.automatedChecksRunning = false;
      this.refresh();
    }
  }

  /** Bootstraps compliance-config.yml with nothing but native VS Code
   *  prompts — no chat, no agent, no LLM call. Mirrors the shape
   *  /compliance-check's own Step 1 bootstrap writes, so either path
   *  produces a config the other recognizes identically. */
  private async configureAutomatedChecks() {
    const root = this.activeWorkspaceRoot();
    if (!root) return;

    const harnessPathInput = await vscode.window.showInputBox({
      title: "AI-DLC harness location",
      prompt: "Path to the ai-dlc-harness checkout (relative to this project, or absolute)",
      value: "../ai-dlc-harness",
    });
    if (!harnessPathInput) return;

    const resolved = path.isAbsolute(harnessPathInput) ? harnessPathInput : path.join(root, harnessPathInput);
    let verticals: string[];
    try {
      verticals = fs
        .readdirSync(path.join(resolved, "verticals"), { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== "_template")
        .map((e) => e.name);
    } catch {
      vscode.window.showErrorMessage(
        `Could not find verticals/ under ${resolved}. Clone the harness there first (or run /compliance-check once — it auto-fetches the harness via git, including when Speckit isn't installed).`
      );
      return;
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
      `harness_repo_url: "https://github.com/CT-AI-Tech/ai-dlc-harness.git"`,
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
