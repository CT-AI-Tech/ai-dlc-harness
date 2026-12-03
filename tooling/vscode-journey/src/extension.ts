import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { buildJourneyModel, installBundledSkillIfNeeded, JourneyModel } from "./dataSources";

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
interface CombinedPayload {
  architect: JourneyModel | { notes: string[] };
  dev: JourneyModel | { notes: string[] };
  qa: JourneyModel | { notes: string[] };
  skills: JourneyModel | { notes: string[] };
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
      return { architect: notes, dev: notes, qa: notes, skills: notes };
    }
    const featureOverride = this.featureSelector.get();
    return {
      architect: buildJourneyModel(root, featureOverride, "architect"),
      dev: buildJourneyModel(root, featureOverride, "dev"),
      qa: buildJourneyModel(root, featureOverride, "qa"),
      skills: buildJourneyModel(root, featureOverride, "skills"),
    };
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
