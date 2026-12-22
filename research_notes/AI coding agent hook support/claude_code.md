# Claude Code: Hook/Extension System — PRE-generation Context Injection and POST-generation Eval/Retry

Research date: 2026-12-21. Primary sources are Anthropic's official current docs at `code.claude.com/docs/en/hooks-reference` and `code.claude.com/docs/en/hooks.md` (same underlying content, fetched via automated retrieval which truncates at ~100k-char chunks — multiple chunks were fetched and cross-checked). No explicit "last updated" date is exposed on the page itself; freshness is inferred from version gates mentioned inline (e.g. "Requires Claude Code v2.1.336 or later"), which indicate the content is maintained against a recent (v2.1.x) release line.

## What hook events does Claude Code currently support?

### Takeaway
The current list is far larger than the commonly-cited "8 events" (UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStop, SessionStart, SessionEnd, PreCompact, Notification). The official reference table lists 35 named events as of this fetch, including many newer/less-documented ones (lifecycle, teammate/task, config, worktree, model-switch, and elicitation events). The originally-expected 8 are all still present and not renamed.

### Cited Findings
- The events table on the official hooks reference lists exactly these 35 events, verbatim as named: `SessionStart`, `Setup`, `UserPromptSubmit`, `UserPromptExpansion`, `PreSkillShellCommand`, `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Notification`, `MessageDisplay`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure`, `Interrupt`, `TeammateIdle`, `InstructionsLoaded`, `ConfigChange`, `CwdChanged`, `DirectoryAdded`, `FileChanged`, `WorktreeCreate`, `WorktreeRemove`, `PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`, `Elicitation`, `ElicitationResult`, `SessionEnd` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- The 8 "expected" events (UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStop, SessionStart, SessionEnd, PreCompact) all appear unchanged in name in this list — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `Notification` is present; it is not described as removed or renamed — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)

### Inferences
- The event surface has grown substantially beyond the commonly-documented set (e.g., `TeammateIdle`, `TaskCreated`/`TaskCompleted`, `FileChanged`, `PreModelSwitch`/`PostModelSwitch`, `Elicitation`/`ElicitationResult` suggest Claude Code now supports multi-agent/teammate orchestration, structured task tracking, and richer session lifecycle hooks beyond the original tool-use-centric model).
- `PostToolBatch` and `PostToolUseFailure` as distinct events suggest finer-grained control was added since the original PostToolUse-only design.

### Gaps
- No explicit page metadata (e.g., "last updated" date or changelog diff) was found confirming exactly when events were added/renamed relative to an earlier baseline; the only freshness signals are inline version gates (v2.1.x).

---

## UserPromptSubmit: exact input/output schema and context injection

### Takeaway
UserPromptSubmit **does** support true content injection, confirmed via the official docs: a hook can return `additionalContext` nested under `hookSpecificOutput` (with `hookEventName` set to the event name), which Anthropic's docs describe as being wrapped in a "[system reminder]" and inserted into the conversation at the point the hook fired — reaching the model on its next request, without appearing as a visible chat message. Plain stdout text is also added as context Claude can see and act on. This directly answers objective (A): yes, pre-generation context injection is supported and documented, not merely block/allow.

### Cited Findings
- Common input fields for all hook events include: `session_id`, `prompt_id`, `transcript_path`, `cwd`, `scratchpad_dir`, `permission_mode`, `effort`, `hook_event_name` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Common output fields across hooks: `continue`, `stopReason`, `suppressOutput`, `systemMessage`, `terminalSequence` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "`hookSpecificOutput` is a nested object for events that need richer control. It requires a `hookEventName` field set to the event name." — [Claude Code Hooks Reference (markdown)](https://code.claude.com/docs/en/hooks.md)
- The docs describe `additionalContext` as being "wrapped in a [system reminder] and inserted into the conversation at the point where the hook fired. Claude reads the reminder on the next model request, but it doesn't appear as a chat message in the interface." For `UserPromptSubmit` specifically, this reminder sits "alongside the submitted prompt." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "On `UserPromptSubmit`, Claude Code adds plain-text stdout as context that Claude can see and act on." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Exit code 2 on `UserPromptSubmit` "Blocks the prompt" (pure block, no content shown) — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- A verified `PostToolUse` example shows the exact nesting pattern that applies to `additionalContext` generally: `{"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": "..."}}` — [Claude Code Hooks Reference (markdown)](https://code.claude.com/docs/en/hooks.md)
- No single official example JSON specifically for `hookEventName: "UserPromptSubmit"` with `additionalContext` was retrieved verbatim in this research (the page section exists but was not captured in the fetched chunks); third-party/community sources (a JSR package, a Go SDK, a Ruby SDK) independently confirm the same shape: `{"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "<string>"}}` — [jsr.io](https://jsr.io/@tlockney/claude-code-hook/doc/~/userPromptSubmit), [pkg.go.dev hookshot](https://pkg.go.dev/github.com/CorridorSecurity/hookshot/claude), [rubydoc.info ClaudeAgentSDK](https://rubydoc.info/gems/claude-agent-sdk/ClaudeAgentSDK/UserPromptSubmitHookSpecificOutput)
- A GitHub issue reports a specific bug: in the VS Code extension (v2.1.109+), a `UserPromptSubmit` hook returning valid `{"additionalContext": "..."}` executed successfully, but the content never reached the model — while the identical hook worked correctly in the CLI. Not confirmed fixed as of this research. — [github.com/anthropics/claude-code/issues/49063](https://github.com/anthropics/claude-code/issues/49063)

### Inferences
- The injected context is a real, documented first-class mechanism (not a workaround) — this is exactly the "retrieved documents / policy snippets / relevant code" injection capability the objective asks about, applicable before the agent starts generating its response to the user's prompt.
- The VS Code-specific bug report suggests the mechanism's reliability may vary by client surface (CLI vs. VS Code extension vs. other IDE integrations) even though the documented behavior is uniform.

### Gaps
- The exact official example JSON for the `UserPromptSubmit` event specifically (as opposed to the structurally-identical `PostToolUse` example that was captured) was not retrieved verbatim from the primary source due to page length/truncation during automated fetching. The nesting pattern is verified as identical across events via the general `hookSpecificOutput` rule, so this is a low-risk gap, but a literal quote of the `UserPromptSubmit`-specific example could not be captured.
- Whether the VS Code bug (GitHub issue #49063) is currently fixed as of 2026-12-21 is unconfirmed.

---

## PostToolUse: can it inspect a Write/Edit change and feed back structured feedback causing a same-turn retry?

### Takeaway
Yes — PostToolUse fires after the tool (e.g. Write/Edit) has already run, receives the tool's input/output, and can return a `decision: "block"` with a `reason` that is shown to Claude next to the tool result, or `additionalContext` for added context, or `updatedToolOutput`/`updatedMCPToolOutput` to actually replace what Claude sees as the tool's result. This is real structured feedback within the same turn, not just a passive log — but note the tool call itself cannot be "undone" or prevented (it already executed); the mechanism works at the feedback/next-action level, not by rolling back the write.

### Cited Findings
- PostToolUse input fields: `tool_name`, `tool_input` (arguments sent to the tool), `tool_response` (the result; for a failed call, this is the error text as a string), `tool_use_id`, and optional `duration_ms` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- PostToolUse output fields (inside `hookSpecificOutput`):
  - `decision`: `"block"` adds the `reason` next to the tool result; Claude still sees the original output — to replace it, use `updatedToolOutput`
  - `reason`: explanation shown to Claude when `decision` is `"block"`
  - `additionalContext`: string added to Claude's context alongside the tool result
  - `classifierContext`: note for the auto mode classifier, not for Claude (requires v2.1.236+)
  - `updatedToolOutput`: replaces the tool's output before Claude sees it; must match the tool's output shape
  - `updatedMCPToolOutput`: replaces output for MCP tools only; `updatedToolOutput` is preferred
  — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Official example:
  ```json
  {
    "hookSpecificOutput": {
      "hookEventName": "PostToolUse",
      "additionalContext": "Additional information for Claude",
      "updatedToolOutput": {
        "stdout": "[redacted]",
        "stderr": "",
        "interrupted": false,
        "isImage": false
      }
    }
  }
  ```
  — [Claude Code Hooks Reference (markdown)](https://code.claude.com/docs/en/hooks.md)
- Exit code 2 on `PostToolUse`: "Shows stderr to Claude; the tool already ran." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- The decision-pattern summary table groups these events as using a top-level `decision` pattern: `UserPromptSubmit`, `UserPromptExpansion`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Stop`, `SubagentStop`, `ConfigChange`, `PreCompact` with values `decision: "block"`, `reason` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- A GitHub issue notes conflicting documentation: the docs reportedly call the root-level `decision`/`reason` fields "deprecated" for `PreToolUse`, while the `Stop` section still documents and uses them; the issue author states PostToolUse and Stop hooks "still currently require the root-level decision and reason keys to trigger a block" — this specific claim was not independently re-verified against the live page in this research session. — [github.com/anthropics/claude-code/issues/19115](https://github.com/anthropics/claude-code/issues/19115) (title: "Documentation Type")

### Inferences
- Because the tool has already executed by the time PostToolUse runs, this hook cannot prevent a bad write from happening — it can only (a) show Claude a correction/critique via `reason`/`additionalContext` so Claude can self-correct with a follow-up action (e.g., a subsequent Edit), or (b) swap what Claude itself perceives the tool returned via `updatedToolOutput`. This is sufficient to build an LLM-as-judge-and-feedback loop (judge the diff, inject a critique, let Claude retry/fix in the same turn with a new tool call) but is not a true "veto" of the write/edit.
- There appears to be some unresolved ambiguity/documentation inconsistency about whether `decision`/`reason` must be at the JSON root vs. nested under `hookSpecificOutput` for `PostToolUse` specifically (the deprecation note applies confirmedly to `PreToolUse`; the official example captured here nests everything under `hookSpecificOutput` without a root-level `decision` key, which is some indirect evidence the nested form is now preferred/supported, but this isn't a conclusive confirmation).

### Gaps
- Whether `decision: "block"` must appear at the JSON root or nested in `hookSpecificOutput` for PostToolUse is not fully disambiguated — the official example shown uses only `additionalContext`/`updatedToolOutput` under `hookSpecificOutput` and doesn't demonstrate the `decision: "block"` case in the same snippet, while a GitHub issue claims root-level `decision` is still required for this event. Sources disagree / the exact current schema position of `decision` for `PostToolUse` was not conclusively pinned down from the primary source.

---

## Stop hook: can it block stopping and force retry, and how is `reason` delivered?

### Takeaway
Yes — this is the clearest, most explicitly-confirmed mechanism in the whole research. A `Stop` hook returning `{"decision": "block", "reason": "..."}` prevents Claude from ending its turn; the `reason` text is delivered to Claude as the explanation for why it should continue, and Claude keeps working in response to it. There is a documented, built-in loop-prevention cap (8 consecutive continuations) plus a `stop_hook_active` flag hook authors can check themselves.

### Cited Findings
- Stop hook additional input fields (beyond the common fields): `stop_hook_active`, `last_assistant_message`, `background_tasks`, `session_crons` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "The `stop_hook_active` field is `true` when Claude Code is already continuing as a result of a stop hook. Check this value or process the transcript to avoid blocking on a condition that will never resolve." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `last_assistant_message` "contains the text content of Claude's final response." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Output field `decision`: `"block"` prevents Claude from stopping; omit the field to allow Claude to stop. Output field `reason`: "Tells Claude why it should continue." Output field `hookSpecificOutput.additionalContext`: "Non-error feedback for Claude. The conversation continues so Claude can act on it." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Official example:
  ```json
  {
    "decision": "block",
    "reason": "The tests still fail. Fix them before you stop."
  }
  ```
  — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "A hook that blocks by exiting 2 routes the same way as `reason`: Claude receives the stderr message as the explanation for why it should continue." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `additionalContext` example:
  ```json
  {
    "hookSpecificOutput": {
      "hookEventName": "Stop",
      "additionalContext": "Please run the test suite before finishing"
    }
  }
  ```
  with the terminal transcript showing: `Stop hook says: Please run the test suite before finishing` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "When Claude returns structured output that matches your JSON schema, the turn ends. Your `Stop` hook runs, but it can't keep Claude working." (an edge case where Stop can't force continuation) — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Built-in loop cap: "Claude Code applies an 8-consecutive-continuation cap: after stop hooks have continued the turn eight times in a row, Claude Code overrides the next block and ends the turn. The count of consecutive continuations resets each time Claude calls a tool. To raise the cap, set `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `continue: false` (a common/universal output field) takes precedence over `decision: "block"` for Stop and SubagentStop — Claude or the subagent ends its turn regardless — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference) (confirmed via earlier WebSearch summary of the same reference page, consistent with the general `continue` field's documented precedence)
- `stopReason` accompanies `continue` with a reason shown to the **user**, not shown to Claude (contrast with the Stop-specific `reason` field, which is shown to Claude) — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference) (via WebSearch summary of same page)

### Inferences
- This is precisely the "LLM-as-judge → feedback → forced retry" mechanism the user's objective (B) describes: a `Stop` hook can run an evaluation (e.g., call another LLM or script to grade the final response), and if it fails, return `decision: "block"` + `reason` describing what's wrong, which Claude then must address before it can end its turn again — functionally an automatic eval-and-retry loop, bounded by an 8-iteration safety cap unless explicitly raised via env var.
- The structured-output exception (`Stop` hook "can't keep Claude working" when Claude returns schema-matched structured output) is a notable limitation for eval/retry designs that rely on structured final outputs.

### Gaps
- None significant for the core question — this mechanism is thoroughly documented and directly confirms objective (B) is supported today.

---

## SubagentStop: same mechanism for subagents?

### Takeaway
Yes, SubagentStop mirrors Stop's block/reason/additionalContext mechanism for subagents specifically, with its own subagent-scoped input fields; it is grouped with Stop under the same `decision`/`reason` pattern in the official decision-pattern table, though the official text does not explicitly state whether the 8-continuation cap applies to SubagentStop too.

### Cited Findings
- SubagentStop additional input fields: `stop_hook_active`, `agent_id`, `agent_type`, `agent_transcript_path`, `last_assistant_message`; also receives `background_tasks` and `session_crons`, which "are scoped to the parent session, not the subagent." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- "To keep the subagent running, return `decision: "block"` with a `reason` field, or return a `hookSpecificOutput.additionalContext` field, as for Stop hooks. The subagent receives that text. In the `hookSpecificOutput` object, also set the `hookEventName` field to `"SubagentStop"`." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Exit code 2 on `SubagentStop`: "Prevents the subagent from stopping." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `continue: false` takes precedence over `decision: "block"` for both `Stop` and `SubagentStop` — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)

### Inferences
- The eval-and-retry pattern described for Stop applies equally to subagents, which is relevant if the user's envisioned eval layer runs per-subagent (e.g., a dev-coding subagent that gets judged and retried before handing control back).

### Gaps
- The page explicitly states the 8-consecutive-continuation cap "only under Stop" in the captured text — it is unconfirmed whether this same numeric cap (or an analogous one) applies to SubagentStop, or whether SubagentStop has no cap at all / a different one.

---

## Where are hooks configured, and can they be bundled into a distributable plugin?

### Takeaway
Hooks can be configured at multiple settings layers (user, project, project-local/gitignored, enterprise-managed) and can be bundled into a distributable Claude Code plugin via a `hooks/hooks.json` file, which merges with user/project hooks when the plugin is enabled. This directly confirms hooks are already a vehicle other teams/devs can install as a packaged guardrail system, not something each engineer must hand-build per repo.

### Cited Findings
- Settings/hook locations and scope, per the official reference table:
  | Location | Scope | Shareable |
  |---|---|---|
  | `~/.claude/settings.json` | All your projects | No, local to your machine |
  | `.claude/settings.json` | Single project | Yes, can be committed to the repo |
  | `.claude/settings.local.json` | Single project | No, gitignored when Claude Code saves a setting to it |
  | Managed policy settings | Organization-wide | Yes, admin-controlled |
  | Plugin `hooks/hooks.json` | When plugin is enabled | Yes, bundled with the plugin |
  | Skill frontmatter | While that skill is active | Yes, defined in the skill file |
  | Subagent frontmatter | While that subagent is running | Yes, defined in the subagent file |
  — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- The enterprise/org tier is called "Managed policy settings" in this table (not literally "enterprise managed settings"), delivered as **server-managed settings** from the claude.ai admin console, or as **endpoint-managed settings** via MDM or a `managed-settings.json` file (plus a `managed-settings.d/` drop-in directory merged alphabetically) — [Manage Claude Code plugins for your organization](https://code.claude.com/docs/en/plugins/org)
- Plugin hooks: "Define plugin hooks in `hooks/hooks.json` with an optional top-level `description` field. When a plugin is enabled, its hooks merge with your user and project hooks." Verbatim example:
  ```json
  {
    "description": "Automatic code formatting",
    "hooks": {
      "PostToolUse": [
        {
          "matcher": "Write|Edit",
          "hooks": [
            {
              "type": "command",
              "command": "${CLAUDE_PLUGIN_ROOT}/scripts/format.sh",
              "args": [],
              "timeout": 30
            }
          ]
        }
      ]
    }
  }
  ```
  — [Claude Code Hooks Reference (markdown)](https://code.claude.com/docs/en/hooks.md)
- Plugins use `${CLAUDE_PLUGIN_ROOT}` to reference files inside the plugin bundle (vs. `${CLAUDE_PROJECT_DIR}` for project-scoped hooks) — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference) (project-hook example also captured):
  ```json
  {
    "hooks": {
      "PreSkillShellCommand": [
        {
          "matcher": "Bash|PowerShell",
          "hooks": [
            {
              "type": "command",
              "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/block-rm.sh",
              "args": [],
              "onFailure": "block"
            }
          ]
        }
      ]
    }
  }
  ```
- Organizations can force-install/enable a hook-bearing plugin fleet-wide: set `extraKnownMarketplaces` (registers a marketplace) and `enabledPlugins` (names plugins to install/enable) together in managed settings; a managed `enabledPlugins` entry overrides what an individual user tries to disable locally — [Manage Claude Code plugins for your organization](https://code.claude.com/docs/en/plugins/org)
- `allowManagedHooksOnly` (a managed-settings key): "Restricts which hooks run" — when set, loading is limited to managed hooks, SDK hooks, and hooks from plugins that managed settings force-enable; user, project, and other plugin hooks are blocked — [Manage Claude Code plugins for your organization](https://code.claude.com/docs/en/plugins/org); also summarized via WebSearch of the same control matrix
- `strictPluginOnlyCustomization`: can block hooks (among skills/agents/MCP) from user and project sources entirely, restricting customization to plugin-delivered-only — [Manage Claude Code plugins for your organization](https://code.claude.com/docs/en/plugins/org)
- Hooks load at session start; changing hook configuration requires restarting Claude Code (per community/third-party sources, not independently re-verified against the primary page in this session) — [tessl.io Hook Development skill mirror](https://tessl.io/registry/skills/github/anthropics/claude-code/Hook%20Development)

### Inferences
- The plugin + managed-settings combination means an organization (or a third-party tool vendor) could ship a "context-injection + eval/retry guardrail" plugin as a single installable unit (`hooks/hooks.json` containing a `UserPromptSubmit` hook for context injection and a `Stop` hook for eval/retry), and an enterprise admin can force every developer's Claude Code session to load it via `enabledPlugins` in managed settings — this is a complete, existing distribution path for the kind of system the user described, requiring no core product changes.
- Because `hooks/hooks.json` "merges with your user and project hooks," a vendor plugin and a project's own hooks for the same event would both run (as multiple matched hooks execute, reportedly in parallel, with a cap of ~12 concurrent prompt/agent hooks per the earlier search-summarized docs) — teams should check for event/matcher collisions when combining a vendor guardrail plugin with their own existing hooks.

### Gaps
- Whether `plugin.json` requires an explicit `"hooks"` field pointing at `hooks/hooks.json`, or whether that file is purely auto-discovered by convention/path, was not confirmed from the primary source in this session (the fetched chunk of `hooks.md` explicitly says "the page says nothing" on this point and defers to `code.claude.com/docs/en/plugins/components.md#hooks`, which was not fetched). This is a minor completeness gap, not a contradiction.

---

## Retry-count cap / loop-prevention: built-in or DIY?

### Takeaway
Claude Code has a genuinely built-in, documented loop-prevention mechanism for the Stop-hook retry pattern (the 8-consecutive-continuation cap, adjustable via an environment variable), plus a `stop_hook_active` flag for hook authors to implement their own additional guards. This is a real product-level safety net, not something an engineer must build entirely from scratch — though engineers are still expected to use `stop_hook_active` themselves for finer-grained control, and other event types (e.g. `FileChanged`) have documented pitfalls where the author must build their own guard (no universal cap applies to every event).

### Cited Findings
- "Claude Code applies an 8-consecutive-continuation cap: after stop hooks have continued the turn eight times in a row, Claude Code overrides the next block and ends the turn. The count of consecutive continuations resets each time Claude calls a tool. To raise the cap, set `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`." — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- `stop_hook_active` is provided specifically so a hook author can "avoid blocking on a condition that will never resolve" — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Prompt-type hooks support an `impossible: true` + `ok: false` response; on `Stop`/`SubagentStop`, this makes "Claude Code allows the stop and the turn ends instead" (an author-side escape hatch from an unsatisfiable eval condition) — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- Counter-example showing no universal cap exists for every event: for `FileChanged`, the docs warn a loosely-written hook "loops forever, because `perl -i` rewrites the file even when it substitutes nothing and Claude Code runs the hook again after every rewrite" — i.e., the author must build their own guard for this event type — [Claude Code Hooks Reference](https://code.claude.com/docs/en/hooks-reference)
- It is unconfirmed whether the 8-continuation cap (documented only under `Stop`) also applies to `SubagentStop` (see gap noted in the SubagentStop section above).

### Inferences
- For the Stop-hook eval/retry use case specifically (which is the one most directly analogous to "judge then retry"), the cap is a real, built-in, tunable safeguard — a team building an eval layer on top of Claude Code would not need to reinvent iteration-limiting for that path, though they would still want to use `stop_hook_active` to avoid wasted judge calls and may need their own guard logic for other hook event types that lack an equivalent cap.

### Gaps
- Whether the SubagentStop path has its own numeric cap, a shared cap with Stop, or no cap, is unconfirmed.

---

## Overall synthesis for the objective

### Takeaway
Claude Code today supports both halves of the user's objective natively, via documented, non-exotic mechanisms: (A) `UserPromptSubmit` hooks can inject arbitrary additional context (`hookSpecificOutput.additionalContext`) before Claude responds, and (B) `Stop`/`SubagentStop` hooks can run a post-generation judge and force a retry by returning `decision: "block"` + `reason`, with a built-in 8-continuation loop cap. Additionally, `PostToolUse` hooks allow inline judging/feedback immediately after any Write/Edit tool call, within the same turn. All of this can be packaged into a distributable plugin (`hooks/hooks.json`) and pushed fleet-wide via enterprise managed settings (`enabledPlugins`), meaning a vendor or platform team could ship this as an installable guardrail layer rather than requiring every developer/team to hand-roll it.

### Cited Findings
(see per-question sections above for full citations)

### Inferences
- This substantiates the premise behind "Knewron"-style context-injection + judge-and-retry architectures as directly buildable on top of Claude Code's existing hook system, with no need to wait for a new product feature — the primitives (content-injecting UserPromptSubmit, content-inspecting/replacing PostToolUse, retry-forcing Stop with a safety cap) are all present and documented today.
- The main open engineering question is less "does the capability exist" and more "where exactly does the eval logic run" (inside the hook script itself, calling out to a separate judge LLM/service synchronously, since hooks are documented as having timeouts — default 600s for command/http/mcp_tool hooks, 30s for prompt hooks, 60s for agent hooks, per earlier-captured summary) and how to avoid event/matcher collisions when multiple plugins hook the same event.

### Gaps
- Exact official UserPromptSubmit example JSON (verbatim), exact plugin.json-to-hooks.json linkage mechanism, and whether SubagentStop shares the Stop event's 8-continuation cap remain unconfirmed from primary sources in this research pass (see gaps noted above). None of these gaps weaken the core yes/no answer to the objective's (A)/(B) question, which is affirmatively and directly confirmed by primary sources.
