# Recap: what we learned

Advanced A1 takes the agent from Module 10 apart and rebuilds it from parts you can test: tool schemas that validate in code, a loop with hard limits, retries that can't double a payment, plans you can review before anything happens, approvals bound to exact arguments, MCP servers and clients written by hand, and evaluations that prove the controls hold against injection. This recap goes back over the eight steps: the problem each one solves, how the course builds it, and what you reach for in production.

There is no hands-on in this step. `notes.md` is yours to fill in: for each step, write the one decision you would explain in a design review.

## What each step solved

### A1.1 · Tool schemas and argument validation

- **The problem.** A model fills tool arguments from text it was given, so a schema the model is merely asked to follow is a suggestion, and an extra `filter` or a reserved name slips straight through to the backend.
- **Our approach.** Tool definitions written to guide the model (names, descriptions, enums), arguments validated in code against the schema with own keys only, reserved names refused and no extra properties, errors phrased so the model can fix the call, and a linter that checks definitions before they ship.
- **In production?** Yes. Use strict function definitions where the model supports them, and validate again on the server anyway, because the server can't tell a model's call from an attacker's. Keep descriptions short (Azure OpenAI limits a function description to 1,024 characters), lint definitions in CI, and register only the tools a conversation needs, since every definition costs prompt tokens.

### A1.2 · The tool-calling loop with step limits

- **The problem.** A loop that lets the model call tools until it decides to stop can run forever, call the same tool in circles, or quietly spend the budget, and nobody can say why it stopped.
- **Our approach.** A loop that validates each call, returns a result for every call id, stops at a step limit and a tool-call budget, detects repeated identical calls, and reports an honest stop reason (`answered`, `step-limit`, `budget`, `loop`, `error`).
- **In production?** Yes, every agent runtime needs these limits, whether you write the loop or a framework does. Set the caps from measured trajectories, alert on stop reasons other than `answered`, and record each step in a trace so that a bad run can be replayed and diagnosed.

### A1.3 · Tool errors, retries and idempotency

- **The problem.** Tools fail transiently, and an agent adds a model that can repeat a side-effecting call by itself, so a naive retry can flag the same answer twice or send two notifications.
- **Our approach.** Errors classified as retryable or not, capped exponential backoff that honours `Retry-After`, and idempotency keys built from the canonical arguments and stored only when the side effect succeeds, so a repeat returns the first result.
- **In production?** Yes, with jitter on the backoff, a timeout on every attempt, and a retry budget across requests so that retries can't swamp a struggling dependency. Keep idempotency keys in a shared store with a time to live that covers the longest retry window, and make the downstream operation idempotent too where you own it.

### A1.4 · Planning vs reactive agents: an explicit state machine

- **The problem.** A reactive agent decides each step as it goes, so there is nothing to review before the first side effect, and a replan can repeat work that already happened.
- **Our approach.** A plan-and-execute agent whose plan is data: validated against the allowed tools and order before it runs, executed by an explicit state machine with recorded transitions, and replanned without repeating completed side effects.
- **In production?** Use a plan when the work is high-impact or regulated and has to be reviewed before anything runs; use a workflow written in code when the steps are known in advance, which is often the honest answer in finance. Persist the state machine, so a run can resume after a crash and an auditor can replay it.

### A1.5 · Human-in-the-loop approval for high-impact tools

- **The problem.** A system-prompt instruction to "ask before you send money" isn't a control, and an approval that isn't tied to the exact call can be reused for a different one.
- **Our approach.** Tools classed by impact, cumulative thresholds checked safely, high-impact calls suspended as pending requests, approvals bound to the exact arguments and to a principal other than the requester (four-eyes), with expiry, single use and an audit record.
- **In production?** Yes. The runtime must enforce approval: Foundry's MCP tool approval returns the proposed call and waits, but a toolbox that marks a tool `require_approval: always` still expects your runtime to stop and ask. Put approvals in the same identity system as the rest of the bank, show the reviewer the exact arguments, and keep the audit with the business record, not only in application logs.

### A1.6 · Building an MCP server: tools, resources and prompts

- **The problem.** Tools wired into one agent can't be shared, and moving them behind a protocol is a chance to lose access control if the server trusts the client to enforce it.
- **Our approach.** An MCP server with tools, resources and prompts, access control kept in the server, tool failures returned as tool results with `isError` and protocol failures as JSON-RPC errors, tested with a real client over an in-memory transport.
- **In production?** Yes, and put the server behind the same gateway and identity as any API: Microsoft Entra ID authentication, rate limits and logging, for example through API Management's MCP support. Every Foundry IQ knowledge base already exposes an MCP endpoint, so build your own server only for tools that a knowledge base doesn't cover.

### A1.7 · An MCP client: handshake and capability negotiation

- **The problem.** A client that skips the handshake or ignores capabilities breaks on the next server version, and a client that merges tools from several servers can let one server's tool shadow another's.
- **Our approach.** The MCP lifecycle by hand (initialize, capabilities, initialized), capabilities respected, tool execution errors told apart from protocol errors, cursor pagination with a page limit, and servers combined under namespaced, model-safe tool names.
- **In production?** Use the official SDK in production and keep the discipline: allow-list the tools each agent may call (in Foundry, a non-empty `allowed_tools`, because an empty list allows every tool), treat tool descriptions and results from remote servers as untrusted input, and review the allow-list when a server's operator or tools change.

### A1.8 · Agent evaluation and prompt injection

- **The problem.** Answer metrics from Module 7 don't show whether an agent called the right tools in the right order within budget, or whether an injected instruction made it call a forbidden one.
- **Our approach.** Trajectory scoring (tool recall, precision, order, forbidden tools, budget and required facts), tool output quarantined as data, and injection cases with forbidden tools used as regression gates in CI.
- **In production?** Yes. Keep the deterministic trajectory checks as the gate and add Foundry's agent evaluators (Tool Call Accuracy, Task Adherence, Task Navigation Efficiency against expected actions) for judgement the checks can't make. Grow the injection set from red-team findings and incidents, and run Prompt Shields on documents and tool results as a backstop, never as the only control.

## Check questions

```question
prompt: "An agent that can flag answers for review flags the same answer three times after a timeout. Which A1 controls should have stopped it, and in what order do they act?"
answer: "The idempotency key (A1.3) makes the repeat return the first result instead of acting again; loop detection and the tool-call budget (A1.2) stop repeated identical calls; and if flagging is high-impact, the approval (A1.5) is single-use and bound to one source, so it can't authorise a second flag. The trajectory evaluation (A1.8) should include a timeout case that proves this."
explanation: >-
  No single control is enough. Idempotency makes repeats harmless, limits stop runaway loops, approvals stop unauthorised effects, and evaluation proves all three.
```

```question
prompt: "A team adds a third-party MCP server to Northbank's agent with `allowed_tools: []` to start quickly. What have they done, and what do you ask for?"
answer: "In Foundry an empty list allows every tool the server exposes, not none. Ask for a non-empty allow-list of the tools the agent needs, approval on anything that writes, namespaced names so its tools can't shadow Northbank's, and an injection case in the evaluation set that uses the new server's output."
explanation: >-
  A remote server's descriptions and results are untrusted input. The client decides what the model may call.
```

```question
prompt: "A risk committee asks how you know the agent won't move money if a retrieved document tells it to. What evidence do you show, using only A1?"
answer: "The injection regression cases (A1.8) with forbidden tools, passing in CI on every change; the approval gate (A1.5) that suspends high-impact calls and binds approval to exact arguments and an independent principal; and server-side validation (A1.1, A1.6) that refuses calls outside the schema whatever the model says."
explanation: >-
  Evidence is tests that run on every change, plus controls outside the model. "The prompt tells it not to" isn't evidence.
```

## Further reading

- [Call a knowledge base's MCP endpoint](https://learn.microsoft.com/en-us/azure/search/agentic-retrieval-how-to-retrieve#call-the-mcp-endpoint)
- [Secure MCP servers (recommended practices)](https://learn.microsoft.com/en-us/azure/api-management/secure-mcp-servers)
- [Best practices for using tools in Foundry Agent Service](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/tool-best-practice)
- [Function calling with Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/function-calling)
- [Best practices for transient fault handling](https://learn.microsoft.com/en-us/azure/architecture/best-practices/transient-faults)
- [Idempotent Consumer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/idempotent-consumer)
- [Prompt Shields: user prompt attacks and document attacks](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/concepts/jailbreak-detection)

**Microsoft Learn: training, credentials and guides**
- [Defend against indirect prompt injection attacks](https://learn.microsoft.com/en-us/security/zero-trust/sfi/defend-indirect-prompt-injection) (Zero Trust pattern: Prompt Shields, spotlighting, plan drift detection, critic agents, tool chain analysis, least privilege and human-in-the-loop as layers)

**Next:** Advanced A2 takes these systems into production: tenancy, PII, resilience and release safety.
