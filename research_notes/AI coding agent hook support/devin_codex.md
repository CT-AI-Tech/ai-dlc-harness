# Devin (Cognition AI) and OpenAI Codex — Extension Points for Context Control and Output Evaluation

Research date: 2026-12-21. All findings below are from official vendor documentation unless marked "third-party." Docs pages frequently appear in multiple language mirrors (e.g. `docs.devin.ai/ja/...`, `developers.openai.com/pt-BR/...`); findings cite the English canonical URL where available.

## Devin — Does it support a PRE-generation hook that injects/modifies context before Devin starts working?

### Takeaway
Yes. Devin's CLI has a Claude-Code-like lifecycle hooks system (`.devin/hooks.v1.json`) with `SessionStart` and `UserPromptSubmit` events that explicitly support `additionalContext` injection — this is a genuine, automatic, no-human-needed context-injection mechanism, not just block/allow. Separately, Devin's cloud/API product has "Playbooks" (now rebranded "Skills") and "Knowledge" objects that are attached to a session at creation time and are also supported by a security-profile hierarchy and org-wide "AI Guardrails" message screen — but those are pre-set configuration/retrieval objects, not dynamic injection hooks.

### Cited Findings
- Devin CLI hooks are configured in `.devin/hooks.v1.json` (project-trusted), or nested under a `"hooks"` key in `.devin/config.json`, `.claude/settings.json`, or `~/.config/devin/config.json` — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- Hook events include `PreToolUse`, `PostToolUse`, `PermissionRequest`, `UserPromptSubmit`, `Stop`, `PreCompact`, `PostCompaction`, `SessionStart`, `SessionTitle`, `SessionEnd` — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- `SessionStart`, `UserPromptSubmit`, and `PostToolUse` hooks can return `hookSpecificOutput.additionalContext`, described as "text injected into the agent's context" — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- `PreToolUse` hooks can rewrite tool arguments before execution via `hookSpecificOutput.updatedInput` — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- Command hooks receive JSON on stdin (`hook_event_name`, `tool_name`, `tool_input`, `session_id`, `prompt_id`) and can block via exit code 2 or a `{"decision":"block"}` JSON response; other non-zero exit codes are logged as errors but don't block — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- Devin's "Playbooks" product guide states playbooks have moved to "Skills" (found on the Customize page); the Playbooks API still works (reads return the skill's content, writes update the skill) — [Using Playbooks](https://docs.devin.ai/product-guides/using-playbooks)
- The `POST /v1/sessions` API accepts a `knowledge_ids` array and a singular `playbook_id` string at session-creation time; omitting `knowledge_ids` uses all knowledge, an empty list uses none — [Create a new session](https://docs.devin.ai/api-reference/v1/sessions/create-a-new-devin-session)
- Devin's "Security Profiles" apply a policy hierarchy at session start: the most specific binding wins unless a mandatory profile higher up locks things down; org admins manage org-level profiles — [Security Profiles](https://docs.devin.ai/product-guides/security-profiles)
- "AI Guardrails" (enterprise feature, configured at Settings > Guardrails) screens incoming user messages (initial messages, follow-ups, PR comments) in real time, before Devin processes them, for prompt injection, data exfiltration, and policy violations; actions are Off / Log only / Warn user / Block message, configured per guardrail at the enterprise level and applied automatically to every org under that enterprise — [AI Guardrails](https://docs.devin.ai/enterprise/features/ai-guardrails)

### Inferences
- The CLI hooks mechanism (`SessionStart`/`UserPromptSubmit` → `additionalContext`) is functionally equivalent to what the user described Knewron building: an automatic, pre-generation context-injection point that a third party (or an internal platform team) could wire up to a RAG/retrieval system, policy snippets, or relevant-code lookup, without the developer having to trigger anything manually.
- The Playbooks/Knowledge/Security-Profile mechanisms are closer to static, pre-configured context (skills, docs, policy) attached at session creation, not a dynamic per-query injection hook — useful for the "backlog of what to build" framing but distinct from (A) as the user's prompt defines it.
- AI Guardrails is a pre-processing filter on the *user's* message, not on the context assembled for the LLM's generation step — it's an input firewall, not a context-optimization/injection layer.

### Gaps
- Could not confirm whether the CLI hooks system (`.devin/hooks.v1.json`) is available identically in Devin's cloud/async sessions, or is CLI-only — the docs note some events (`SessionTitle`, `SessionEnd`) are explicitly "not in cloud sessions," implying the hooks system has reduced scope in the cloud product.
- Did not find a page specifying size limits, latency budgets, or trust/signing requirements for hook-injected `additionalContext` content (analogous to Codex's `project_doc_max_bytes` or `additionalContextLimit`).

## Devin — Does it have an automatic judge-and-retry loop (output automatically judged and fed back for retry, with no human)?

### Takeaway
Partially, but narrowly scoped and not a general "LLM-judge evaluates arbitrary output" mechanism: the CLI's `Stop` hook can programmatically block Devin from stopping and inject a reason (e.g., "run tests first"), which functions as an automatic retry-with-feedback loop within a single session — but Devin's headline feedback loops (confidence scoring, PR autofix) are explicitly human-in-the-loop or scoped to a narrow deterministic class of problems (CI/lint/review-bot comments), not a general automatic judge model.

### Cited Findings
- `Stop` fires when the agent decides to stop/end its turn; a `Stop` command hook can return `{"decision":"block", "reason": "..."}`, and the documented example uses this to "remind the agent to run tests before stopping" — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks); event description via search of [Lifecycle Hooks](https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks)
- Stop hooks receive a `stop_hook_active` field on stdin (apparently to prevent infinite re-blocking), and Devin's docs explicitly warn that "blocking stop hooks can cause the agent to loop if the condition is never satisfied" — [Lifecycle Hooks](https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks) (via search snippet; full page not directly fetched)
- Devin reports a confidence score (green/yellow/red) at session start, after planning, and when answering code questions; Devin pauses for user approval when confidence is low ("unsure about its plan") and proceeds with async feedback otherwise — [Devin 2.1](https://cognition.ai/blog/devin-2-1)
- A February 2026 Cognition blog post describes Devin "autofixing" comments left by Devin Review and other review bots, feeding the fix back into the PR ("a true feedback loop between the coding agent and the bug catcher"), including lint/CI issues, without a human in the loop for these mechanical fixes — [Closing the Agent Loop: Devin Autofixes Review Comments](https://cognition.ai/blog/closing-the-agent-loop-devin-autofixes-review-comments)
- Cognition's own annual review states human review is "still necessary, because code quality is not straightforwardly verifiable" — [Devin Annual Performance Review 2025](https://cognition.ai/blog/devin-annual-performance-review-2025)
- AI Guardrails violations are recorded for audit/alerting (`ai_guardrail_violation` audit event, guardrail-violations API with session ID, guardrail name, confidence score, action taken) but the docs describe no automatic feedback of a violation back into Devin's generation to trigger a retry — [AI Guardrails](https://docs.devin.ai/enterprise/features/ai-guardrails)

### Inferences
- The `Stop` hook is the one piece of Devin's surface area that matches the user's Knewron description structurally (agent tries to finish → external check runs → check fails → feedback is injected → agent retries automatically) — but it requires a developer to write the check/judge script themselves; Devin does not ship a built-in LLM-judge for this.
- The PR-autofix loop (review-bot comment → Devin fixes → resubmits) is the closest *product-level* analog to an automatic judge-retry loop, but it's bounded to reacting to an external review bot's comments on a PR, not a general in-session eval-and-retry of the agent's own reasoning/response before it even produces output.
- Distinguish clearly: confidence scoring is a self-reported heuristic surfaced to a human for a go/no-go decision (human-in-the-loop), not an automatic judge model with no human involved.

### Gaps
- Did not find documentation of a deterministic/LLM "judge" tool built into Devin (CLI or cloud) that automatically scores a generated diff/response against a rubric and triggers a retry without any external script or human — the `Stop` hook requires the user to supply that judge logic themselves, so it's an extension *point*, not a built-in eval layer.
- Could not verify whether AI Guardrails screens Devin's own generated output (PRs, messages back to the user) in addition to incoming user messages — the docs page language ("incoming user messages") suggests input-only, but this should be confirmed directly with Cognition if it matters for the design.

## Devin — Does it support custom guardrails / org-level policies applied automatically to every session?

### Takeaway
Yes — Devin has two distinct, documented org-level automatic-policy mechanisms: "Security Profiles" (permission/network/tool policy hierarchy applied at session start) and "AI Guardrails" (enterprise-wide message-screening policy), both enterprise features requiring admin configuration, both applied automatically with no per-session opt-in needed.

### Cited Findings
- Security Profiles form a hierarchy; when a session starts, Devin walks it top-down, and the most specific binding wins unless a mandatory profile higher up locks things down; a mid-session network grant can't exceed what the mandatory profile allows — [Security Profiles](https://docs.devin.ai/product-guides/security-profiles)
- AI Guardrails are configured once at the enterprise level and apply to every organization within that enterprise (cannot be set per-org); enabling requires contacting the account team — [AI Guardrails](https://docs.devin.ai/enterprise/features/ai-guardrails)
- Org-level Playbook management requires specific permissions (e.g., `ManageOrgPlaybooks` for v1 playbook creation, `ManageAccountPlaybooks` at the enterprise level for v3 enterprise playbooks) — [Create Playbook (v1)](https://docs.devin.ai/api-reference/v1/playbooks/create-playbook), [Enterprise Playbooks (v3)](https://docs.devin.ai/api-reference/v3/playbooks/post-enterprise-playbooks)

### Inferences
- These are genuine "guardrails as code/config applied org-wide" primitives the Knewron-style eval layer could piggyback on (e.g., a mandatory security profile combined with a `UserPromptSubmit`/`SessionStart` hook that injects policy snippets), but they are two separate systems (policy/permissions vs. message content screening) rather than one unified pre-generation context/eval layer.

### Gaps
- None significant for this question; this is well-documented in Devin's enterprise docs.

## Codex (CLI / cloud agent) — Does it support a config file with lifecycle hooks (pre-task / post-task / notify)?

### Takeaway
Yes, and more extensively than a simple notify hook: Codex has a full lifecycle hooks system (distinct from the `notify` desktop-notification setting) covering session, turn, tool-use, model-request, compaction, and interrupt events, configurable via `hooks.json` files at system/user/project scope or inline `[hooks]` tables in `config.toml`.

### Cited Findings
- `notify` is a simple external-notifier setting (an argv array, e.g. `notify-send`), disabled when unset, and documented as belonging in user-level `~/.codex/config.toml` rather than project-local config — [Sample Configuration](https://developers.openai.com/codex/config-sample.md), [Advanced Configuration](https://developers.openai.com/codex/config-advanced)
- The hooks system is organized as event → matcher group → handlers; handler types are `command` (with `command`, `timeout`, `statusMessage`, `async`, `additionalContextLimit`) and `mcp_tool` (`server`, `tool`, `input`) — [Hooks](https://learn.chatgpt.com/docs/hooks.md) (canonical `developers.openai.com/codex/hooks` redirects here)
- Hook events: `SessionStart`, `SessionEnd` (main thread only), `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `Stop`, `PreModelRequest`, `PostModelRequest` (run per model-request attempt), `PreCompact`, `PostCompact`, `Interrupt` — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- Config locations: `/etc/codex/hooks.json` (system), `$CODEX_HOME/hooks.json` (user), `.codex/hooks.json` (trusted project), or inline `[[hooks.PreToolUse]]`-style tables in `config.toml`; mixing both formats in one layer triggers a warning — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- Hooks are enabled by default; can be disabled via `[features] hooks = false` — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- Non-managed hooks must be explicitly trusted; "Codex records trust against the hook's current hash," so a changed hook is skipped until re-reviewed — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- Project-local `.codex/config.toml` ignores certain keys (including `notify`) with a startup warning; those belong in user-level config — [Advanced Configuration](https://developers.openai.com/codex/config-advanced)

### Inferences
- Codex's hooks system is architecturally very close to (and likely a sibling implementation of) Claude Code's own hooks system — same event names (`PreToolUse`, `PostToolUse`, `SessionStart`, `PreCompact`, `Stop`, `UserPromptSubmit`) and same JSON stdin/stdout contract, which suggests a shared internal convention across OpenAI's and Anthropic's CLI agent products (and Devin's CLI, per the Devin findings above) rather than a Codex-specific design.

### Gaps
- None significant; this is well documented across the two fetched pages.

## Codex — Can hooks inject/modify context pre-generation, and is there automatic judge-and-retry?

### Takeaway
Yes to context injection — `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, and `SubagentStart` can all inject `additionalContext` (extra developer-role context) before/during generation, and plain stdout from `SessionStart`/`UserPromptSubmit`/`SubagentStart` is also appended as context automatically. But there is **no mechanism for a hook to directly retry or rewrite a model's completed response** — `PreModelRequest`/`PostModelRequest` are explicitly diagnostic-only (can't change context or block the request), and the closest thing to "automatic retry with corrective feedback" is `Stop`/`SubagentStop` blocking (which continues the *agent's turn*, not a judged re-generation of a specific output) and `PostToolUse` blocking (replaces a tool result with feedback, doesn't undo a completed action).

### Cited Findings
- `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SubagentStart` support `hookSpecificOutput.additionalContext` as "extra developer context"; raw stdout from `SessionStart`/`UserPromptSubmit`/`SubagentStart` is also added as context — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- `PreToolUse` can rewrite tool input via `updatedInput`, but only together with `permissionDecision: "allow"` — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- `PreModelRequest` and `PostModelRequest` run on every model-request attempt but are explicitly "diagnostic only. They can't change context or block a request." — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- `Stop: decision:"block"` makes Codex continue, using the hook's `reason` as a new continuation prompt; `SubagentStop: decision:"block"` similarly continues the subagent flow — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- `PostToolUse: decision:"block"` replaces the tool result with feedback text and the model continues from there, but does not undo the already-completed tool action — [Hooks](https://learn.chatgpt.com/docs/hooks.md)
- OpenAI's own cookbook describes a "Review, Repair, Validate" pattern built on top of `codex exec`: a review step emits structured (JSON-schema) findings, a repair step makes edits, and validation feeds remaining issues into the next pass — this is a user-built orchestration script around Codex, not a built-in Codex feature — [Build iterative repair loops with Codex](https://developers.openai.com/cookbook/examples/codex/build_iterative_repair_loops_with_codex) (published ~May 2026 per a third-party mirror's dateline — treat the exact publish date as unverified since it wasn't on the OpenAI page itself)
- Third-party/community reports describe a `codex goal set` looping mode where the agent iterates until an evaluation says "done" or a token budget runs out, and note that a shell command's exit code (0/non-zero) can drive that self-check — this is reported by a DEV Community post, not confirmed in OpenAI's own docs, so treat as unverified/third-party
- A Substack explainer (third-party, unverified) describes the Codex cloud agent running in an isolated sandbox where the model edits code and runs tests in a loop until they pass — this describes an internal coding-loop behavior (run tests, see failures, fix), not an externally-hookable judge-model mechanism

### Inferences
- The "agent runs tests and iterates" behavior that is widely reported for Codex (and OpenAI's own marketing) is the narrower, built-in behavior the task description warned about distinguishing: it's Codex's own internal test-driven loop, not a third-party-pluggable "judge model evaluates arbitrary output against a rubric and injects corrective feedback" mechanism. The only way to build the latter on Codex today is to script it externally (as OpenAI's own cookbook does) using `codex exec` with structured output, calling it repeatedly — there's no single hook event that does "judge-then-retry" as one atomic, automatic operation.
- For the user's stated interest ("eval layer and a matrix without the user triggering this explicitly"), `PostToolUse` (fires automatically after every tool/file edit, no user action) is the most promising Codex hook to attach a deterministic or LLM-judge check to, since its `decision:"block"` return feeds text back to the model in the same turn automatically.

### Gaps
- Could not find an official OpenAI statement characterizing whether `Stop`-hook blocking can itself be driven by an LLM-as-judge call (vs. only deterministic scripts) — the hook mechanism is command/MCP-tool based, so an LLM judge could in principle be invoked from within the hook's own command script, but OpenAI's docs don't discuss this pattern explicitly; this is an inference from the general-purpose "any command" nature of a `command` hook type, not a confirmed built-in capability.
- Did not independently verify the OpenAI cookbook page's publish date or current status (it may have changed since the search snippet was captured); recommend the report-writer re-check directly if the exact date matters.

## Codex — Does it support AGENTS.md (or similar) auto-included context files?

### Takeaway
Yes, and it is OpenAI's primary, officially documented pre-generation context mechanism: Codex automatically discovers and concatenates `AGENTS.md`-family files from the project root down to the current working directory (plus a global `~/.codex` file) before any work begins, with explicit precedence rules and a default 32 KiB size cap.

### Cited Findings
- "Codex reads AGENTS.md files before doing any work," building the instruction chain once per run (once per launched session in the TUI) — [Custom instructions with AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md) (canonical `developers.openai.com/codex/guides/agents-md` redirects here)
- Global scope: in `$CODEX_HOME` (default `~/.codex`), Codex uses `AGENTS.override.md` if present and non-empty, else `AGENTS.md`; only one file is used at this level — [AGENTS.md guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md)
- Project scope: Codex walks from the project root (typically the Git root) down to the current working directory; in each directory it checks `AGENTS.override.md`, then `AGENTS.md`, then names listed in `project_doc_fallback_filenames`; at most one file is used per directory — [AGENTS.md guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md)
- Files are concatenated root-to-leaf, separated by blank lines; files closer to the current directory appear later in the combined prompt and override broader guidance (a nested `AGENTS.override.md` can replace a parent `AGENTS.md`'s rules) — [AGENTS.md guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md)
- Default size cap: once combined content reaches `project_doc_max_bytes` (32 KiB default), Codex stops adding files; empty files are skipped; filenames not in `project_doc_fallback_filenames` are ignored during discovery; the chain is not cached, so edits take effect on the next run — [AGENTS.md guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md)
- OpenAI's Codex Code Review product can use custom repository rules defined in `AGENTS.md` — [Custom Code Review rules for Codex](https://developers.openai.com/blog/custom-code-review-rules-for-codex)
- Third-party sources note user chat prompts always take precedence over `AGENTS.md` instructions, and recommend the test command as the single highest-value line in an `AGENTS.md` file (unverified against OpenAI's own docs directly, flagged as third-party) — [Mintlify Codex custom instructions](https://www.mintlify.com/openai/codex/advanced/custom-instructions), [HackerNoon beginner's guide](https://hackernoon.com/a-beginners-guide-to-writing-agentsmd-files-for-codex)

### Inferences
- `AGENTS.md` auto-inclusion plus the `PreToolUse`/`SessionStart`/`UserPromptSubmit` hook `additionalContext` injection together give Codex two layers of automatic pre-generation context control: a static, file-based layer (AGENTS.md) and a dynamic, event-driven layer (hooks) — a harness-level context-optimization layer could target either, but the hooks layer is the one that could pull in *retrieved* (non-static) content per query.

### Gaps
- None significant; this is thoroughly documented.

## Cross-cutting comparison note for the report writer

### Takeaway
Both Devin (CLI) and Codex independently converged on the same hook taxonomy (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`) with the same JSON-stdin/JSON-stdout contract and the same `additionalContext`-injection capability — this strongly suggests a shared/converged convention (likely originating from or shared with Claude Code's own hooks system) rather than either vendor having a unique advantage; a third-party harness wrapping "pre-generation context optimization + post-generation judge/retry" could likely target Devin CLI and Codex with near-identical hook-script logic, differing mainly in config file location/format.

### Cited Findings
- Devin CLI hook events/JSON contract: `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `SessionStart`, `Stop`, `PreCompact`, exit-code-2/`{"decision":"block"}` blocking — [Devin CLI Hooks](https://docs.devin.ai/cli/extensibility/hooks)
- Codex hook events/JSON contract: same named events plus `PreModelRequest`/`PostModelRequest`/`Interrupt`/`SubagentStart`/`SubagentStop`, same blocking semantics — [Codex Hooks](https://learn.chatgpt.com/docs/hooks.md)

### Inferences
- Neither vendor's hooks system includes a built-in LLM-judge-and-retry primitive; both require the third-party/developer to write the judge logic themselves and wire it to `PostToolUse`/`Stop` (or Devin's `Stop`) blocking. This is the clearest gap an external "eval layer" product could fill for both tools simultaneously, using largely the same hook-script code.

### Gaps
- Did not research a third tool (e.g. Claude Code's own hooks, Cursor, Windsurf) for this comparison since the assignment was scoped to Devin and Codex only — flagging for the report writer in case the broader synthesis (per the user's "do this for all the tools in the market" framing) needs that comparison from another researcher's notes.
