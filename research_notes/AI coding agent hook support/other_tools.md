# AI Coding Agent Hook Support — Additional Tools (Replit Agent, Amazon Q Developer, Aider, Continue.dev, Zed)

Research date: 2026-12-21. Verdicts distinguish (A) PRE-generation context/prompt injection (dynamic, automatic, content-bearing — not just allow/block) from (B) POST-generation output evaluation that automatically triggers a retry with **no human in the loop**.

## One-line verdicts

- **Replit Agent**: (A) No documented pre-generation hook/extension point for injecting custom context into the model prompt. (B) Has an automatic, no-human-in-the-loop verify-and-fix loop (Agent 3's browser-based self-testing), but this is a built-in product feature, not an exposed hook/extension point developers can plug their own judge into.
- **Amazon Q Developer**: (A) Yes — static always-loaded rules files (`.amazonq/rules/*.md`) plus a documented `hooks` field (`agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse`, `stop`) that injects command output as context; `userPromptSubmit`/`agentSpawn` are genuine pre-generation injection points. (B) No evidence of an automatic judge-and-retry mechanism; the `stop` hook fires after the response but its documented behavior is informational only (no confirmed feedback-into-retry mechanism, unlike Gemini CLI's analogous hook — see below).
- **Aider**: (A) Only a static always-included conventions file (`--read CONVENTIONS.md` / `.aider.conf.yml`), not dynamic/query-aware retrieval. (B) Yes, in a narrow sense — `--auto-lint`/`--auto-test` run linters/tests automatically after edits and feed failures back to the LLM to retry fixes; this is a real automatic check-and-retry loop, bounded by an internal reflection cap, though it is a fixed lint/test command, not a general "LLM-judge" evaluation.
- **Continue.dev**: (A) Yes, and it's Continue's signature feature — "Context Providers" (`@docs`, `@codebase`/successor guidance, custom HTTP/MCP providers) do dynamic, query-aware retrieval (e.g., `@docs` uses similarity search against the user's query) injected into the prompt before generation. (B) No documented post-generation judge/auto-retry hook was found.
- **Zed**: (A) Partial/static only — "Rules" (`.rules`, `AGENTS.md`, `CLAUDE.md`, etc., or the Rules Library) are static text inserted at the start of every agent thread; no dynamic/query-aware retrieval mechanism is documented. (B) No official lifecycle-hooks feature exists yet; an agent-hooks system (including pre/post-tool-use events) is only a GitHub discussion **proposal** (#57943), not a shipped feature.
- **Flagged tool not on the original list — Gemini CLI**: Genuinely significant and arguably the strongest example of both mechanisms found across all tools researched (not just this batch): (A) `BeforeAgent` hook injects `additionalContext` into the prompt before the agent starts planning, fully dynamic/programmable. (B) `AfterAgent` hook: exit code 2 (or `decision: "deny"` with a `reason`) **automatically rejects the response and triggers a retry turn**, feeding the hook's stderr/`reason` back to the agent as the correction — a true automatic judge-and-retry loop with no human approval step.
- **Flagged tool not on the original list — Cline**: Has an official plugin/hooks SDK (`beforeRun`/`afterRun`, `beforeTool`/`afterTool`, `beforeModel`/`afterModel`, `onEvent`) where `beforeModel` supports prompt shaping/injection and `afterModel` is described for "response checks," but the official blog post does not document any hook-driven automatic retry — worth tracking as it may add this later.

---

## Key Question: Replit Agent — pre-task context injection or post-task automatic evaluation/retry?

### Takeaway
Replit Agent 3 ships a powerful **built-in** autonomous test-fix loop (browser-based self-verification with no human approval needed to retry), but neither this nor any pre-generation context mechanism is exposed as a general developer-facing hook/extension point in Replit's official docs.

### Cited Findings
- Replit Agent 3's changelog states it "self-tests in a real browser, finds issues, and fixes them in a reflection loop." — [Replit changelog, 2025-09-12](https://docs.replit.com/updates/2025/09/12/changelog)
- Replit's own launch post: "Agent 3 can periodically test your app in the browser and automatically fix issues," claimed 3x faster and 10x more cost-effective than computer-use models (Replit's own benchmark claim). — [Introducing Agent 3](https://replit.com/blog/introducing-agent-3-our-most-autonomous-agent-yet)
- Replit's engineering blog frames the motivation as catching "Potemkin interfaces" (features that look functional but aren't), and describes the main agent loop spawning a disposable sub-agent to perform testing, discarding that sub-agent's context, and returning only a final observation to the main loop — architecture described via a third-party (ZenML) summary of a Replit conference talk, not Replit's own primary docs for this specific architectural detail. — [Replit blog: Enabling Agent 3 to Self-Test at Scale](https://replit.com/blog/automated-self-testing); [ZenML LLMOps summary](https://www.zenml.io/llmops-database/building-fully-autonomous-coding-agents-for-non-technical-users)
- Official docs describe App Testing as the agent "navigating through your application like a real user would" — a user-facing product description, not a developer extension point. — [Replit App Testing docs](https://docs.replit.com/replitai/app-testing)
- Replit's Checkpoints feature creates automatic snapshots at "feature completion and major milestones," but the English docs do not state that checkpoints are triggered by automatic test verification (a Japanese-language version of the same page does mention post-test/verification triggers, a discrepancy between locales). — [Checkpoints and rollbacks docs](https://docs.replit.com/core-concepts/agent/checkpoints-and-rollbacks)
- No official Replit documentation on a general "Agent hooks" or extensibility API for injecting custom context before generation was found; search results returned only third-party/community material (e.g., a community "replit-pack" skill describing deployment lifecycle hooks and the Extensions API) and Replit's Agent/Integrations overview pages, none of which document a pre-generation context-injection hook. — [docs.replit.com/replitai/integrations](https://docs.replit.com/replitai/integrations.md); [Replit Agent plugins blog (third-party)](https://www.sidetool.co/post/building-custom-plugins-for-replit-agents-extend-your-coding-assistant-s-power/)

### Inferences
- Replit's self-test/fix loop is functionally a (B)-type mechanism (automatic, no human needed to trigger a retry) but it is a closed product capability tuned for Replit's own "verify this is a real, working feature" use case — not a general hook where a developer can plug in their own custom judge/eval logic or arbitrary retry policy.
- The absence of any public "Agent extension/hook" doc (contrasted with Zed's, Amazon Q's, and Gemini CLI's explicit hook docs) suggests Replit currently keeps its agent internals closed, consistent with Replit Agent being a hosted/managed product rather than a locally-run, config-driven CLI tool.

### Gaps
- Could not confirm whether Replit exposes any API/webhook for developers to inject custom retrieved context (e.g., company policy docs, internal code snippets) before Agent 3 starts a task — no such doc surfaced in search.
- Could not confirm the retry limit or exact trigger conditions of the self-test loop (how many fix attempts before giving up) — the sources describe the loop qualitatively, not the iteration bound.

---

## Key Question: Amazon Q Developer — custom rules/context files, MCP, or lifecycle hooks for pre/post generation?

### Takeaway
Amazon Q Developer CLI has the most formally documented hook system among the "official five" tools researched — static rules files, MCP support, and a declared 5-stage hook lifecycle (`agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse`, `stop`) — but its documentation does not describe any hook output feeding back into an automatic judge-and-retry cycle; the only hook with documented control-flow power (`preToolUse`) can merely block a tool call, not re-trigger generation with corrective feedback.

### Cited Findings
- Project rules are Markdown files in `{project-root}/.amazonq/rules/`; Q applies them as context in chats within that project. — [Creating project rules for use with Amazon Q Developer chat](https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/context-project-rules.html)
- The CLI's `/context add` command adds files as temporary context; for persistence, docs recommend listing files in a custom agent's `resources` field (supports glob patterns like `file://.amazonq/rules/**/*.md`). — [Context management docs](https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/command-line-context.html)
- MCP is described as "an open standard for connecting AI assistants to external tools and services," configured via `mcp.json` files shared between IDE and CLI; Pro-tier/IAM-Identity-Center customers can govern MCP access org-wide (allow-list registry or full disable). — [Using MCP with Amazon Q Developer](https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/qdev-mcp.html); [MCP governance docs](https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/mcp-governance.html)
- The custom-agent "Agent Format" documents a `hooks` field with five lifecycle triggers: `agentSpawn` ("Triggered when the agent is initialized"), `userPromptSubmit` ("Triggered when the user submits a message"), `preToolUse` ("Triggered before a tool is executed. Can block the tool use"), `postToolUse` ("Triggered after a tool is executed"), and `stop` ("Triggered when the assistant finishes responding"). Each hook entry has a required `command` and optional `matcher` (tool-name pattern, for `preToolUse`/`postToolUse` only). — [Agent Format docs](https://aws.github.io/amazon-q-developer-cli/agent-format.html)
- The Agent Format page explicitly defers hook input/output-format details to a separate "Hooks documentation" page, which could not be located/confirmed in this research pass (search returned only the deprecated "context hooks" page and non-English mirrors). — [Agent Format docs](https://aws.github.io/amazon-q-developer-cli/agent-format.html)
- The older, separate "context hooks" feature (`conversation_start` / `per_prompt` triggers that inject command output as context, running in parallel to minimize latency impact) is now deprecated in favor of the agent-format hooks field, per a third-party (Classmethod, Japanese-language) article quoting the deprecation notice shown by `/context hooks`. — [Using context hooks (official, marked deprecated)](https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/command-line-context-hooks.html); [Classmethom deprecation writeup (secondary, Japanese)](https://dev.classmethod.jp/articles/qdev-cli-contexthook-deprecated/)
- No official page was found describing what the `stop` hook's output does — whether it can feed back into the conversation to force a retry — unlike Gemini CLI's explicitly documented equivalent (see flagged-tool section below).

### Inferences
- `agentSpawn` and `userPromptSubmit` qualify as genuine (A)-type pre-generation injection points: they run command output and feed it in as context before/at the start of generation, which is dynamic (command-driven) rather than merely a static file, assuming the command itself does retrieval.
- Because the canonical Hooks reference page for the current agent-format hooks could not be reached, Amazon Q Developer's (B) capability is unconfirmed rather than confirmed-absent; it is plausible `stop` hook output is only informational/logging given the deprecated context-hooks feature's framing as a context-injection mechanism, not a control-flow one.

### Gaps
- Could not locate/fetch the canonical "Hooks documentation" page referenced by the Agent Format docs (input/output schema, whether `stop`/`postToolUse` output can trigger another generation turn). This is the single most important unresolved question for a complete (B) verdict on Amazon Q.
- Unconfirmed, single-source (blog) claim that Amazon Q Developer CLI has been renamed/relaunched as "Kiro CLI" — flagged as unverified and not used in the verdict above; if true, Kiro CLI's own hooks docs (which reportedly include a "block decision" on stop) would be the more current reference.

---

## Key Question: Aider — conventions file, pre-commit/post-commit hook, or lint/test auto-fix loop as judge-retry?

### Takeaway
Aider has no dynamic context-injection mechanism (only a static conventions file), but its lint/test automation is a genuine, documented automatic check-and-fix loop: failing lint or test commands are detected by exit code, and Aider sends the LLM the failure output to retry a fix, bounded by an internal reflection cap — though by default the *test* side still requires a human to invoke `/test` unless `--auto-test` is set, and the official docs do not state whether lint fixes require a user confirmation.

### Cited Findings
- "Aider can lint and test your code every time it makes changes" using built-in linters per language, or a custom command via `--lint-cmd`/`--lint "language: cmd"`; linting can be disabled with `--no-auto-lint`. — [Aider lint/test docs](https://aider.chat/docs/usage/lint-test.html)
- "Aider will run the test command without any arguments. If there are test errors, aider expects the command to print them on stdout/stderr and return a non-zero exit code," and then "Aider will try and fix any errors if the command returns a non-zero exit code." Testing is manual via `/test <cmd>` by default, or automatic after every edit with `--test-cmd` + `--auto-test`. — [Aider lint/test docs](https://aider.chat/docs/usage/lint-test.html)
- Conventions: docs describe always loading a conventions file via the `read:` setting in `.aider.conf.yml` (e.g., `read: CONVENTIONS.md`), which is static — loaded every session regardless of the query. — [Aider conventions docs](https://aider.chat/docs/usage/conventions.html) (page referenced via search; not independently re-fetched this pass)
- Third-party source-level analysis (not official docs, unverified against source) claims Aider's only automatic iteration is a "reflection cycle" capped at `max_reflections = 3`, and that lint-fix/test-fix rounds each ask the user first — this would mean Aider's loop is NOT fully automatic/no-human-in-the-loop by default, contradicting a naive reading of "Aider will try and fix any errors." — [DEV Community guide (secondary, unverified against Aider source)](https://dev.to/yigit-konur/complete-guide-how-to-set-ai-coding-rules-for-aider-2j11)
- The official lint/test page's only explicit confirmation-prompt example is for adding `/run` command output to the chat ("Add the output to the chat? y"), a different, unrelated feature from the lint/test auto-fix flow. — [Aider lint/test docs](https://aider.chat/docs/usage/lint-test.html)

### Inferences
- Aider's lint/test loop is the clearest real-world example in this batch of a "linter/test exit code as judge" pattern, but it is a fixed, deterministic judge (exit code of a shell command), not an LLM-as-judge evaluation — worth distinguishing from Gemini CLI's/Replit's more general judge mechanisms.
- Whether this loop is "fully automatic, no human in the loop" is genuinely ambiguous from official docs alone (the third-party claim of a user-confirmation step before each fix round could not be corroborated against aider.chat's own pages in this pass).

### Gaps
- Could not confirm from official docs whether lint-fix and test-fix retries require a per-round user "yes" confirmation, or run with zero human involvement when `--auto-lint`/`--auto-test` are set — this materially changes the (B) verdict and should be checked directly against Aider's source (`aider/coders/base_coder.py`) or a changelog entry if a definitive answer is needed.
- Could not confirm whether the conventions file supports any dynamic/query-aware inclusion (e.g., including only relevant sections) — all evidence points to it being a flat always-included static file.

---

## Key Question: Continue.dev — context providers (dynamic, query-aware) and any post-generation hook?

### Takeaway
Continue.dev's "Context Providers" are confirmed genuinely dynamic and query-aware (e.g., `@docs` runs similarity search against the user's actual question before injecting results), making Continue the strongest (A)-type example among the five researched tools — but no official post-generation evaluation/auto-retry hook mechanism was found in docs.

### Cited Findings
- "Context Providers allow you to type '@' and see a dropdown of content that can all be fed to the LLM as context." — [Continue.dev Context Providers docs](https://docs.continue.dev/customize/context-providers)
- For the `@docs` provider: "Continue will use similarity search to automatically find important sections when answering your question," confirming query-time dynamic retrieval rather than static inclusion; the docs also note indexed docs are not auto-refreshed ("we do not automatically re-index your docs") and must be manually re-indexed via a command. — [Continue.dev Context Providers docs](https://docs.continue.dev/customize/context-providers)
- The older `@Codebase` and `@Folder` providers are deprecated; Continue now directs users to a dedicated "codebase and documentation awareness" guide and recommends MCP servers / HTTP context providers / Prompts as the current extensibility mechanisms, rather than the deprecated `CustomContextProvider` (`config.ts`) approach. — [Deprecated @Codebase reference](https://docs.continue.dev/reference/deprecated-codebase); [Codebase & documentation awareness guide](https://docs.continue.dev/guides/codebase-documentation-awareness)
- Continue publishes its own "Continue Docs MCP" server ("search and retrieve information from the Continue documentation directly within your agent conversations"), configured via a YAML file in `.continue/mcpServers/`, illustrating the current recommended pattern for custom dynamic context sources (an MCP server rather than a built-in provider). — [Continue Documentation MCP reference](https://docs.continue.dev/reference/continue-mcp)
- Continue "Prompts" become invokable as slash commands when `invokable: true` is set in markdown frontmatter — a user-triggered, not automatic/pre-generation, mechanism. — per search summary citing a Continue PR/cookbook (not independently re-fetched this pass)
- A GitHub issue notes the custom-providers documentation is unclear about how to configure providers in practice, suggesting some rough edges in current docs. — [GitHub issue #8766](https://github.com/continuedev/continue/issues/8766)
- No search result or fetched page described a post-generation evaluation/judge mechanism that automatically triggers a retry in Continue.dev.

### Inferences
- Continue.dev is the one tool in this batch where the "dynamic, query-aware context injection" bar is unambiguously met by an officially documented, named feature (`@docs` similarity search) — this is a materially stronger (A) finding than Amazon Q's or Zed's static-file approaches.
- Continue's shift toward recommending MCP + guides over built-in deprecated providers suggests the product's current philosophy is to delegate dynamic retrieval and any custom logic (including, hypothetically, output evaluation) to MCP servers rather than a native hook API — meaning a (B)-type eval/retry loop, if desired, would likely have to be built as a custom MCP tool/prompt rather than found as a built-in Continue feature.

### Gaps
- Could not find any Continue.dev documentation describing agent-mode "self-correction," output grading, or an automatic retry-on-failure loop (e.g., analogous to Aider's lint/test auto-fix or Gemini CLI's AfterAgent hook). This appears to be a genuine gap in Continue's current feature set, not just a research miss, but should be treated as "not found" rather than "confirmed absent."
- Did not independently verify the Prompts/slash-command frontmatter claim (`invokable: true`) against a primary Continue.dev docs page — it came from a secondary summary of a GitHub PR.

---

## Key Question: Zed editor's AI agent — hook/extension point for context injection or post-generation evaluation?

### Takeaway
Zed's documented "Rules" system is a static, always-included context mechanism (not dynamic/query-aware), and Zed has **no shipped** lifecycle-hooks feature for either pre- or post-generation control — a hooks system (including pre/post-tool-use style events) exists only as an open GitHub discussion proposal, not implemented functionality, as of this research date.

### Cited Findings
- "Rules are prompts inserted at the beginning of each agent interaction." They come from `.rules`-style files in the project worktree or the Rules Library; default rules in the Rules Library "are automatically inserted into context for every new Agent Panel interaction." — [Zed Rules docs](https://zed.dev/docs/ai/rules)
- A newer "Instructions" page (apparently superseding "Rules" terminology) lists the recognized project-instruction filenames as `.rules`, `.cursorrules`, `.windsurfrules`, `.clinerules` (first match wins) — this list conflicts with the older Rules page's list, which separately includes `AGENTS.md` and `CLAUDE.md`; the docs do not fully agree with each other, and the Instructions page appears to be the more current source given its naming. — [Zed Instructions docs (search-summarized; note the official .md source could not be re-fetched directly in this pass — it 404'd)](https://zed.dev/docs/ai/instructions)
- Context in the Agent Panel is added by typing `@` in the message editor or selecting text and using an "add-selection-to-thread" action; Text Threads additionally support slash commands (e.g., `/diagnostics`, `/prompt`), and "Additional slash commands can be provided by extensions" — this is user-triggered context addition, not automatic/query-aware retrieval at generation time. — [Zed Agent Panel docs](https://zed.dev/docs/ai/agent-panel.md) (per search summary)
- "AI Agent extensibility — Custom Commands, Lifecycle Hooks, and Skills" is an open GitHub Discussion (#57943) proposing an `agent.hooks` settings.json configuration for events like session-start and pre/post-tool-use — explicitly a proposal, and the discussion itself flags that its own analysis "might be incorrect." No official Zed docs describe a shipped hooks feature. — [Zed GitHub Discussion #57943](https://github.com/zed-industries/zed/discussions/57943)
- The Zed Extensions docs are only a navigational index to "developing extensions" and "extension capabilities" sub-pages; their content (whether extensions can hook into agent pre/post-generation) could not be confirmed in this research pass. — [Zed Extensions docs](https://zed.dev/docs/extensions)

### Inferences
- Zed's rules mechanism is comparable in kind to Aider's conventions file and Amazon Q's project rules: static, not dynamic/query-aware — none of these three tools do Continue.dev-style similarity-search retrieval at generation time.
- Given that Zed's own community/discussion explicitly frames lifecycle hooks as a feature gap to be proposed and built, Zed is currently the weakest of the five researched tools on both (A) dynamic injection and (B) post-generation evaluation — both are unimplemented as of 2026-12-21.

### Gaps
- Could not fetch Zed's official Rules/Instructions pages directly (both returned HTTP 404 on direct fetch in this pass, likely due to doc-site routing/versioning — content was reconstructed from search-result snippets only); recommend a follow-up direct fetch of `https://zed.dev/docs/ai/instructions.html` or the nightly/preview doc variants before treating details (exact filename list, ordering rules) as final.
- Could not confirm the content of Zed's "developing extensions" and "extension capabilities" pages, so it remains unconfirmed (not ruled out) whether the general Extension API allows a third-party extension to intercept/modify the prompt before generation or evaluate output after generation outside of the proposed-but-unshipped hooks system.

---

## Flagged tool (not on original list): Gemini CLI — genuinely significant hook system

### Takeaway
Gemini CLI is the single clearest, most complete example found across this entire research pass of both target mechanisms in one officially documented hook system: dynamic pre-generation context injection via `BeforeAgent`, and a fully automatic (no human approval) post-generation judge-and-retry loop via `AfterAgent`. It should be considered a priority addition to any comparative matrix on this topic.

### Cited Findings
- Gemini CLI's hooks reference documents 11 lifecycle events grouped as: Agent (`BeforeAgent`, `AfterAgent`), Model (`BeforeModel`, `BeforeToolSelection`, `AfterModel`), Tool (`BeforeTool`, `AfterTool`), and Lifecycle/system (`SessionStart`, `SessionEnd`, `Notification`, `PreCompress`). — [Gemini CLI Hooks reference](https://geminicli.com/docs/hooks/reference.md)
- `BeforeAgent` "runs before generation... after the user submits a prompt but before the agent starts planning." Its `hookSpecificOutput.additionalContext` is appended to the prompt for that turn only — a genuine dynamic, programmable, pre-generation content-injection point (a hook script can run retrieval/policy logic and return whatever text is appropriate for that specific query). It can also block a turn via `decision: "deny"` (discards the message from history) or `continue: false` (blocks but keeps the message). — [Gemini CLI Hooks reference](https://geminicli.com/docs/hooks/reference.md)
- `AfterAgent`: exit code 2 "rejects the response and triggers an automatic retry turn," using the hook's stderr as the feedback prompt sent back to the agent; alternatively, `decision: "deny"` with a `reason` forces a retry and that `reason` is sent to the agent as a new prompt. This is described with no human-approval step in the loop — the hook's own logic is the judge, and a failed judgment automatically triggers a corrective retry. `stop_hook_active` signals when a hook is already part of a retry sequence (useful for a hook script to detect it's being re-invoked and avoid infinite loops); `continue: false` stops the session outright rather than retrying. — [Gemini CLI Hooks reference](https://geminicli.com/docs/hooks/reference.md)
- `BeforeModel` can also override the outgoing request via `hookSpecificOutput.llm_request` — described as a request override mechanism distinct from `BeforeAgent`'s additive context injection. — [Gemini CLI Hooks reference](https://geminicli.com/docs/hooks/reference.md)
- No publish/last-updated date was present on the fetched reference page itself, so currency/staleness could not be independently confirmed from the page; this should be cross-checked against Gemini CLI's release notes/changelog.

### Inferences
- `BeforeAgent` + `AfterAgent` together form exactly the "retrieve context → generate → judge → auto-correct" loop the overall research task is investigating, implemented as first-class, documented product functionality rather than a proposal or a narrow built-in product feature (contrast with Replit's closed self-test loop) — Gemini CLI's hook system is therefore a strong existence-proof that this pattern is achievable with today's tool architectures, and a useful reference design when evaluating what "good support" for this pattern looks like in other tools.

### Gaps
- Could not confirm a retry iteration limit/cap in the fetched reference (unlike Aider's documented `max_reflections` cap, if that third-party claim is accurate) — unclear if Gemini CLI's AfterAgent retry loop has any built-in guard against infinite retry besides the hook author's own logic checking `stop_hook_active`.
- Did not independently verify this against Gemini CLI's primary docs site (`docs/hooks/reference` was fetched via the unofficial-looking `geminicli.com` mirror domain rather than a confirmed `ai.google.dev`/`github.com/google-gemini` canonical source) — recommend the report writer flag this domain for verification, since `geminicli.com` is not obviously Google's own property; treat the above as credible but not fully primary-source-confirmed.

---

## Flagged tool (not on original list): Cline — official hooks/plugin SDK, eval capability unconfirmed

### Takeaway
Cline (VS Code extension) ships an official plugin/hooks SDK with model-call and tool-call wrapping events, including a hook explicitly described for "response checks," but Cline's own documentation does not confirm whether a failed check can automatically trigger a retry — making it a notable tool to watch but not (yet) a confirmed (B)-type example.

### Cited Findings
- Cline's official blog post describes seven lifecycle hooks: `beforeRun`/`afterRun` (wrap the whole run; `afterRun` also fires for "failed or aborted runs"), `beforeTool`/`afterTool` (wrap a single tool call), `beforeModel`/`afterModel` (wrap a model call — explicitly captioned "Prompt shaping, redaction, response checks"), and `onEvent` (streams runtime events). — [Cline: Extend Cline with Plugins and Hooks](https://cline.bot/blog/extend-cline-with-plugins-and-hooks) (dated 2026-06-15, with example code timestamps from 2026-07-09)
- `beforeTool` can block an action by returning a skip result with a reason — a documented, enforceable control point (similar in spirit to Amazon Q's `preToolUse` block capability). — [Cline: Extend Cline with Plugins and Hooks](https://cline.bot/blog/extend-cline-with-plugins-and-hooks)
- The post states the SDK "already handles retries, stop conditions etc.," but does not document hooks themselves triggering a retry, nor describe what happens when an `afterModel` "response check" fails. — [Cline: Extend Cline with Plugins and Hooks](https://cline.bot/blog/extend-cline-with-plugins-and-hooks)
- Separately, Cline's "Memory Bank" feature (manually maintained markdown files for project knowledge/context persistence) is unrelated to hooks or evaluation — it is a static, manually-updated context mechanism, not a dynamic pre-generation injection or post-generation eval feature. A third-party integration ("Hindsight") layers automatic memory-injection hooks (`TaskStart`, `UserPromptSubmit`, `TaskComplete`, `TaskCancel`) on top of Cline, but these are for memory retention, not output evaluation, and don't run on Windows per that source. — [Hindsight: Cline Persistent Memory](https://hindsight.vectorize.io/blog/2026/06/09/cline-persistent-memory); [Cline Memory Bank docs](https://docs.cline.bot/features/memory-bank.md)
- A third-party project (`tailtest-cline`) layers an external MCP-based testing server on top of Cline: on every file edit, it generates and runs test scenarios and returns structured failure data back to Cline — the closest analog found to a (B)-type loop for Cline, but it is an unofficial, external MCP add-on, not a native Cline capability. — per search summary (README not independently re-fetched this pass)

### Inferences
- Cline's `afterModel` "response checks" hook is architecturally positioned to support a (B)-type judge mechanism, but as documented it is described only as a checkpoint, not as something wired to force a retry — this is a plausible near-term feature gap rather than a confirmed absence, given how recently (mid-2026) this hooks SDK itself shipped.

### Gaps
- Could not confirm whether `afterModel`'s "response check" can cause a re-generation/retry, or whether that is left entirely to the hook author to implement by directly calling the model API again themselves outside Cline's own control flow — this distinction matters for the (B) verdict and should be checked against Cline's hooks SDK reference docs (not just the blog announcement) if available.
- One source (a `tailtest-cline` README) reportedly claims "Cline does not have hooks," directly contradicting the official blog post — flagged as an unresolved conflict; the blog post is official and more recent-sounding, so it was treated as authoritative here, but this discrepancy should be noted to the report writer rather than silently resolved.
